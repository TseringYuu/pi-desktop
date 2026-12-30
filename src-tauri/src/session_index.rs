//! Disposable per-user SQLite cache. Never read a session path from the DB:
//! the existing directory walker determines membership and order on ties.
use crate::sessions::{self, SessionSnapshot, SessionSummary};
use rusqlite::{params, Connection, ErrorCode, OptionalExtension};
use std::{collections::HashSet, fs, path::Path, sync::Mutex, time::Duration};

static SCAN: Mutex<()> = Mutex::new(());

fn initialize(db: &Connection) -> rusqlite::Result<()> {
    db.busy_timeout(Duration::from_millis(150))?;
    db.execute_batch(
        "PRAGMA trusted_schema=OFF;
        PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS summaries(
            path TEXT PRIMARY KEY, stamp TEXT NOT NULL, summary TEXT NOT NULL
        ) WITHOUT ROWID;",
    )
}

fn open(cache: &Path) -> Option<Connection> {
    // Opt out before opening or creating any cache files.
    if std::env::var_os("PI_DESKTOP_NO_SESSION_INDEX").is_some() {
        return None;
    }
    let dir = cache.join("session-index");
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&dir).ok()?;
    // A corrupt database is retained, never unlinked or repaired in place.
    for name in ["summaries-v1.sqlite", "summaries-v1-rebuilt.sqlite"] {
        let db = Connection::open(dir.join(name)).ok()?;
        match initialize(&db) {
            Ok(()) => return Some(db),
            Err(e)
                if matches!(
                    e.sqlite_error_code(),
                    Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
                ) =>
            {
                continue
            }
            Err(_) => return None,
        }
    }
    None
}

fn stamp(path: &Path) -> Option<String> {
    let m = fs::metadata(path).ok()?;
    let modified = m
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}:{}:{}", m.dev(), m.ino(), m.ctime(), m.ctime_nsec())
    };
    #[cfg(not(unix))]
    let identity = m
        .created()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    Some(format!("{}:{modified}:{identity}", m.len()))
}

fn lookup(db: &Connection, path: &str, stamp: &str) -> Option<SessionSummary> {
    let mut query = db
        .prepare_cached("SELECT summary FROM summaries WHERE path=? AND stamp=?")
        .ok()?;
    let raw: String = query
        .query_row([path, stamp], |r| r.get(0))
        .optional()
        .ok()??;
    let s: SessionSummary = serde_json::from_str(&raw).ok()?;
    (s.path == path && !s.id.is_empty() && !s.cwd.is_empty()).then_some(s)
}

fn prune(db: &mut Connection, seen: &HashSet<String>) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    let stale: Vec<String> = tx
        .prepare("SELECT path FROM summaries")?
        .query_map([], |row| row.get::<_, String>(0))?
        .filter(|p| p.as_ref().is_ok_and(|k| !seen.contains(k)))
        .collect::<rusqlite::Result<_>>()?;
    for key in stale {
        tx.execute("DELETE FROM summaries WHERE path=?", [key])?;
    }
    tx.commit()
}

pub fn refresh_one(cache: Option<&Path>, requested: &str) -> Option<SessionSummary> {
    let _guard = SCAN.lock().unwrap_or_else(|e| e.into_inner());
    let path = sessions::resolve_session_path(&sessions::get_sessions_root(), requested)?;
    match cache.and_then(open) {
        Some(db) => read_one(
            &path,
            &db,
            &mut HashSet::new(),
            &mut sessions::parse_for_index,
        ),
        None => sessions::parse_session_file(&path),
    }
}

fn read_one(
    path: &Path,
    db: &Connection,
    seen: &mut HashSet<String>,
    parse: &mut impl FnMut(&Path, &mut bool) -> Option<SessionSummary>,
) -> Option<SessionSummary> {
    let Some(key) = path.to_str() else {
        return parse(path, &mut true);
    };
    let Some(before) = stamp(path) else {
        return parse(path, &mut true);
    };
    if let Some(hit) = lookup(db, key, &before) {
        seen.insert(key.to_owned());
        return Some(hit);
    }
    // Never hold a SQLite transaction over file IO. Persist completed files
    // individually, so an interrupted cold scan can resume next launch.
    let mut complete = true;
    let summary = parse(path, &mut complete)?;
    if complete && stamp(path).as_ref() == Some(&before) {
        if let Ok(json) = serde_json::to_string(&summary) {
            if db
                .execute(
                    "INSERT OR REPLACE INTO summaries VALUES(?,?,?)",
                    params![key, before, json],
                )
                .is_ok()
            {
                seen.insert(key.to_owned());
            }
        }
    }
    Some(summary)
}

fn indexed(
    root: &Path,
    db: &mut Connection,
    mut parse: impl FnMut(&Path, &mut bool) -> Option<SessionSummary>,
) -> Vec<SessionSummary> {
    let mut seen = HashSet::new();
    let result = sessions::scan(root.to_path_buf(), None, |path| {
        read_one(path, db, &mut seen, &mut parse)
    });
    let _ = prune(db, &seen);
    result
}

pub fn snapshot(cache: Option<&Path>) -> SessionSnapshot {
    let _guard = SCAN.lock().unwrap_or_else(|e| e.into_inner());
    let sessions = match cache.and_then(open) {
        Some(mut db) => indexed(
            &sessions::get_sessions_root(),
            &mut db,
            sessions::parse_for_index,
        ),
        None => sessions::list_sessions(None),
    };
    sessions::snapshot(sessions)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (std::path::PathBuf, Connection) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/history");
        let db = Connection::open_in_memory().unwrap();
        initialize(&db).unwrap();
        (root, db)
    }
    fn scan(root: &Path, db: &mut Connection, expected_reads: usize) -> Vec<SessionSummary> {
        let mut reads = 0;
        let rows = indexed(root, db, |path, ok| {
            reads += 1;
            sessions::parse_for_index(path, ok)
        });
        assert_eq!(reads, expected_reads);
        let oracle = sessions::scan(root.to_path_buf(), None, sessions::parse_session_file);
        assert_eq!(
            serde_json::to_value(&rows).unwrap(),
            serde_json::to_value(oracle).unwrap()
        );
        rows
    }
    #[test]
    fn warm_snapshot_reads_zero_bodies_and_preserves_message_order() {
        let (root, mut db) = fixture();
        let rows = scan(&root, &mut db, 2);
        assert_eq!(
            rows.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            ["a", "b"]
        );
        scan(&root, &mut db, 0);
        db.execute(
            "UPDATE summaries SET stamp='old' WHERE path LIKE '%a.jsonl'",
            [],
        )
        .unwrap();
        scan(&root, &mut db, 1);
        db.execute(
            "UPDATE summaries SET summary='invalid' WHERE path LIKE '%b.jsonl'",
            [],
        )
        .unwrap();
        scan(&root, &mut db, 1);
        db.execute("INSERT INTO summaries VALUES('missing','x','{}')", [])
            .unwrap();
        scan(&root, &mut db, 0);
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM summaries", [], |r| r
                .get::<_, usize>(0))
                .unwrap(),
            2
        );
    }
    #[test]
    fn targeted_read_keeps_sibling_entries_and_checks_membership() {
        let (root, mut db) = fixture();
        let rows = scan(&root, &mut db, 2);
        let path = sessions::resolve_session_path(&root, &rows[0].path).unwrap();
        let mut seen = HashSet::new();
        let hit = read_one(&path, &db, &mut seen, &mut |_, _| {
            panic!("unexpected parse")
        });
        assert_eq!(hit.unwrap().id, "a");
        assert_eq!(seen.len(), 1);
        scan(&root, &mut db, 0);
    }

    #[test]
    fn incomplete_or_failed_reads_do_not_poison_cache() {
        let (root, mut db) = fixture();
        indexed(&root, &mut db, |p, ok| {
            *ok = false;
            sessions::parse_session_file(p)
        });
        scan(&root, &mut db, 2);
        db.execute_batch("DROP TABLE summaries;").unwrap();
        scan(&root, &mut db, 2);
        initialize(&db).unwrap();
        scan(&root, &mut db, 2);
        scan(&root, &mut db, 0);
    }
}
