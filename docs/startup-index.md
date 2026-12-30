# Desktop startup and local session index

The first interactive surface is an in-memory scratch pad. Closing the window discards its contents. It is never sent or appended automatically. The normal composer waits for workspace/trust lookup and a matching Pi state response. Transcript, commands, models, levels and stats hydrate independently. This does not change Pi's own trust policy or implement a cross-process session lock.

Successful CLI version probes can be reused for up to 60 seconds within one process when the resolved files and metadata still match. This is not binary authentication. Unknown stamps and failed probes are not cached.

## Storage and privacy

The default cache is `session-index/summaries-v1.sqlite` under Tauri's per-user application cache directory. The SQLite DB is **not encrypted**. It contains the same summary fields as the sidebar, including paths, titles, model, counts, timestamps, first/last message previews (up to 120/200 characters), not complete transcripts. Treat it as sensitive. Set `PI_DESKTOP_NO_SESSION_INDEX=1` before launching to bypass all disk caching and use the original parser. This does not erase existing caches. With all desktop instances closed the session-index directory can be removed without affecting the authoritative JSONL files.

The walker enumerates the configured root and one level of children. It validates file metadata, not a content hash. Changes preserving every stamp may require a cache reset. A changed file is parsed in full, not incrementally by byte offset. An unreadable, malformed or concurrently changing record is not promoted to a stable cached result. Missing files are pruned on full reconciliation. Invalid rows are parsed again. Detected database corruption during initialization uses a separate rebuilt database, retaining the original. If unavailable, use uncached reads. Bump the versioned filenames when changing summary semantics.

The first scan can still be expensive. Startup with an explicit target does not wait for it; recency fallback uses the complete activity ordering unless the user chooses a new session. Pi still reads the selected session and `get_entries` still returns full history. No reverse pagination or GUI latency guarantee is implied.
