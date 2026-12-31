import type { SessionEntry } from "../protocol/pi-rpc";

export interface HistoryPage {
  session: string;
  leaf: string | null;
  start: string | null;
  next: string | null;
  entries: SessionEntry[];
  omitted: boolean;
  split: boolean;
}

export interface HistoryWindow extends Omit<HistoryPage, "start" | "entries"> {
  runtime: number;
  busy: boolean;
  failed: boolean;
}

interface Pending {
  seq: number;
  resolve: (page: HistoryPage) => void;
  reject: (err: Error) => void;
}

function validate(page: HistoryPage, session: string, older?: HistoryWindow) {
  if (!page || page.session !== session ||
      (older && (typeof page.leaf !== "string" || !page.leaf)) ||
      page.start !== (older ? older.next : page.leaf) || !Array.isArray(page.entries) ||
      page.entries.length > 512 || typeof page.omitted !== "boolean" || typeof page.split !== "boolean") {
    throw new Error("History page identity mismatch");
  }
  let id = page.start;
  const seen = new Set<string>();
  for (let i = page.entries.length - 1; i >= 0; i--) {
    const row = page.entries[i];
    if (!id || typeof id !== "string" || id !== row.id || seen.has(id)) throw new Error("Invalid history ancestry");
    seen.add(id);
    id = row.parentId;
  }
  if (id !== page.next || (id !== null && (!id || typeof id !== "string" || seen.has(id))) ||
      (!page.entries.length && page.start !== null)) throw new Error("Invalid history cursor");
  return page;
}

// Pi input IDs are single use. An offer both completes the last read and
// provides the next slot. Never route the reserved input to the dialog UI.
export class HistoryChannel {
  private slots = new Map<number, string>();
  private pending = new Map<number, Pending>();
  private known = new Set<number>();
  private seq = 0;
  private tails = new Map<number, Promise<void>>();
  constructor(private send: (line: string, runtime: number) => Promise<void>) {}

  supported(runtime: number) { return this.known.has(runtime); }

  close(runtime: number) {
    this.slots.delete(runtime);
    this.tails.delete(runtime);
    this.known.delete(runtime);
    this.pending.get(runtime)?.reject(new Error("History channel closed"));
  }

  receive(runtime: number, event: Record<string, unknown>) {
    if (event.method !== "input" || event.title !== "pi-desktop:history/v1") return false;
    const waiting = this.pending.get(runtime);
    try {
      if (typeof event.id !== "string" || !event.id || typeof event.placeholder !== "string" ||
          event.placeholder.length > 220 * 1024) throw new Error("Invalid history frame");
      const frame = JSON.parse(event.placeholder);
      if (frame.ready === true) {
        this.close(runtime);
        this.known.add(runtime);
      } else if (!waiting || waiting.seq !== frame.seq) {
        return true;
      }
      this.slots.set(runtime, event.id);
      if (!frame.ready && waiting) {
        if (frame.failed) waiting.reject(new Error("Stale history cursor"));
        else waiting.resolve(frame.page);
      }
    } catch {
      waiting?.reject(new Error("Malformed history reply"));
    }
    return true;
  }

  read(runtime: number, session: string, older?: HistoryWindow): Promise<HistoryPage> {
    // Serialize refresh/settled events with a concurrent older-page read.
    const previous = this.tails.get(runtime);
    const transfer = () => this.exchange(runtime, session, older);
    const result = previous ? previous.then(transfer) : transfer();
    const tail = result.then(() => {}, () => {});
    this.tails.set(runtime, tail);
    void tail.then(() => {
      if (this.tails.get(runtime) === tail) this.tails.delete(runtime);
    });
    return result;
  }

  private async exchange(runtime: number, session: string, older?: HistoryWindow) {
    const id = this.slots.get(runtime);
    if (!id || this.pending.has(runtime)) throw new Error("History channel unavailable");
    this.slots.delete(runtime);
    const seq = ++this.seq;
    const value = JSON.stringify({ seq, session, older: older?.next, leaf: older?.leaf });
    const page = await new Promise<HistoryPage>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        if (this.pending.get(runtime)?.seq === seq) this.pending.delete(runtime);
      };
      const timer = setTimeout(() => { finish(); reject(new Error("History read timed out")); }, 15000);
      this.pending.set(runtime, { seq,
        resolve: (page) => { finish(); resolve(page); },
        reject: (err) => { finish(); reject(err); },
      });
      this.send(JSON.stringify({ type: "extension_ui_response", id, value }), runtime)
        .catch((err) => { finish(); reject(err); });
    });
    return validate(page, session, older);
  }
}
