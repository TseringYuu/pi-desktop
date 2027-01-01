// Optional local integration: node scripts/test-history-rpc.mjs <Pi package root>
// Real Pi JSONL loop and in-memory SessionManager; minimal synthetic runtime host.
import { strict as assert } from 'node:assert';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import bridge from '../src-tauri/resources/pi-desktop-bridge.mjs';

const expectedVersion = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).piCompatVersion;
const root = resolve(process.argv[2]);
assert.equal(JSON.parse(readFileSync(resolve(root,'package.json'),'utf8')).version, expectedVersion);
const count = 1000;
if (process.argv[3] === '--child') {
  const load = (file) => import(pathToFileURL(resolve(root,'dist',file)).href);
  const { SessionManager } = await load('core/session-manager.js');
  const { runRpcMode } = await load('modes/rpc/rpc-mode.js');
  const manager = SessionManager.inMemory();
  for (let i=0; i<count; i++) manager.appendMessage({role:'user',content:`${i}:`+'a'.repeat(2048),timestamp:1000+i});
  const handlers = new Map();
  bridge({ on: (name,cb) => handlers.set(name,cb), registerCommand() {} });
  const subscribe = () => () => {};
  const session = {
    sessionManager: manager, sessionId: manager.getSessionId(), messages: [], subscribe,
    agent: { subscribe }, bindExtensions: ({uiContext}) => handlers.get('session_start')({}, {
      hasUI: true, ui: uiContext, sessionManager: manager,
    }),
  };
  await runRpcMode({session, setRebindSession() {}, takeUnreportedDiagnostics: () => [],
    dispose: async () => handlers.get('session_shutdown')()});
} else {
  const child = spawn(process.execPath, [process.argv[1],root,'--child'], {
    env: {...process.env,PI_DESKTOP_HISTORY_V1:'1'}, stdio:['pipe','pipe','inherit'],
  });
  const closed = once(child,'close');
  const timer = setTimeout(() => child.kill(), 30000);
  const send = (obj) => child.stdin.write(JSON.stringify(obj)+'\n');
  const pages = [];
  let session, slot, older, maxBytes = 0, fullBytes = 0, reference;
  try {
    for await (const line of createInterface({input:child.stdout})) {
      const record = JSON.parse(line);
      if (record.type === 'extension_ui_request') {
        assert.equal(record.title,'pi-desktop:history/v1');
        assert.equal(record.method,'input');
        const frame = JSON.parse(record.placeholder);
        slot = record.id;
        if (frame.ready) { send({type:'get_state',id:'state'}); continue; }
        assert.equal(frame.seq,pages.length+1);
        assert.equal(frame.page.session,session);
        assert.equal(frame.page.omitted,false);
        assert.equal(frame.page.entries.length,Math.min(12,count-pages.length*12));
        maxBytes = Math.max(maxBytes,Buffer.byteLength(line));
        pages.push(frame.page.entries);
        older = frame.page.next;
        if (!older) { send({type:'get_entries',id:'reference'}); continue; }
      } else if (record.id === 'state') {
        assert.equal(record.success,true);
        session = record.data.sessionId;
      } else if (record.id === 'reference') {
        assert.equal(record.success,true);
        fullBytes = Buffer.byteLength(line);
        reference = record.data.entries;
        child.stdin.end();
        continue;
      } else throw new Error('unexpected frame');
      send({ type:'extension_ui_response', id:slot, value:JSON.stringify({session,seq:pages.length+1,older}) });
    }
    const [code,signal] = await closed;
    assert.equal(signal,null);
    assert.equal(code,0);
    assert.equal(reference?.length,count);
    assert.equal(pages.length,Math.ceil(count/12));
    assert.deepEqual(pages.reverse().flat(),reference);
    assert.ok(maxBytes < 210*1024 && fullBytes > 2000000);
    console.log(JSON.stringify({entries:count,pages:pages.length,maxBytes,fullBytes,exit:code}));
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null && !child.killed) child.kill();
  }
}
