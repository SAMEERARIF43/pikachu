# Developer A · Phase 5 Northwind loopback verification
Agent: @Codex  ·  Date: 2027-01-01 13:56 PKT

## Done

**PASS for the authenticated simulation at `03ab684fcb9c0adef2165a3821219bd01accd656`.** The final run passed 23/23 scenario checks over 69 real HTTP responses. No frontend wire or schema mismatch surfaced. **Phase 5 live execution remains DISABLED.** Physical Windows checks 1–7 remain **PENDING / UNVERIFIED**.

The [PR #59 workspace client](../frontend/src/workspace.ts) inherits [SimulationClient](../frontend/src/simulationClient.ts). I bundled those sources and the shared contracts from the merge commit in memory and exercised them from Node against [PR #57 FastAPI](../backend/api/src/README.md#phase-5-northwind-simulation). The fetch observer forwarded each call to the real loopback server. No HTTP responses were mocked. This checked the transport and shared validators, without exercising the React UI, Tauri or a hardware session.

Three separate Uvicorn processes opened the same temporary SQLite WAL database. The normal server issued five fictional approvals, including two left pending for the restricted restarts. The first restart kept the signing pair and set `PEBBLE_KILL_SWITCH=1`. The second omitted both approval keys and the switch. The disposable bearer and Ed25519 keypair were generated in memory. Only the supervisor and the two keyed server processes received the private seed. The verification harness used the public key separately from the client configuration. No key or bearer was written to a file. No worker, Google service, message delivery or tool executor was started.

## Found

| Loopback mode | Endpoint | Scenario checks | HTTP responses |
|---|---|---:|---:|
| Normal | `127.0.0.1:53053` | 8/8 | 37 |
| Kill switch | `127.0.0.1:33317` | 8/8 | 17 |
| Missing keys | `127.0.0.1:49063` | 7/7 | 15 |

| Request | Observed result |
|---|---|
| `POST /v1/agent/previews` | **201** with only `request_key` in the request. Five new jobs at `needs_input`, revision 1, cursor 2. One identical retry returned the same job without a duplicate. Both restricted servers returned **503** for new requests. |
| `GET /v1/agent/previews?limit=25&offset=0` | **200** with owned jobs newest first. Discovery remained available on both restarts. Unauthenticated discovery returned **401** on all three servers. |
| `GET /v1/jobs` | **200** with empty meeting history both times, including with three previews present. |
| `OPTIONS /v1/jobs/check/steps` | **200** on each server. CORS allowed `http://127.0.0.1:1420`, `Authorization` and `Last-Event-ID`. |
| `GET /v1/jobs/{id}/steps` | **200** SSE. Cursor 0 returned `proposed` then `awaiting_approval` for pending jobs. Cursor 2 continued to decision step 3 or Stop steps 3–4. The client retained only revision 2 control steps when projecting the replay after Stop. Cursor 4 added no duplicate steps. Both restricted servers replayed pending and stopped previews. Zero requests to `/events`. |
| `GET /v1/jobs/{id}/approval` | **200** for all five normal records. The frontend checked the schema, canonical digest, proposal target, revision and expiry. The harness also verified all five Ed25519 signatures with the shared `verifyApprovalRecord` helper. Both restricted servers returned **503** on valid pending records. |
| `POST /v1/approvals/{id}/decision` | **200** on two distinct previews. Both jobs ended `completed` at revision 1, cursor 3. Approve produced an inert `blocked` step and reject a `stopped` step. Reusing either decision and deciding after Stop each returned **409**. Valid pending decisions returned **503** in both restricted modes. |
| `POST /v1/jobs/{id}/commands` | **200** in every mode. Sent only `command: stop`, `expected_version: 1` and `command_key: agent-stop:<integer>`. Each first Stop returned `stopped`, revision 2, cursor 4. Each identical retry returned the same receipt. The original command also returned its saved receipt after the kill-switch restart. |
| `DELETE /v1/jobs/{id}` | **204** for all five finished previews, including deletions in both restricted modes. |
| `GET /v1/jobs/{id}` after deletion | **404** on both restricted servers. Deleted IDs also disappeared from discovery. |

Response totals were 44 × 200, 6 × 201, 5 × 204, 3 × 401, 2 × 404, 3 × 409 and 6 × 503. The rejected requests were expected. Read-only SQLite checks after each process exited confirmed WAL mode and the following row counts.

| After shutdown | Jobs | Approvals | Steps | Applied commands | Dispatches |
|---|---:|---:|---:|---:|---:|
| Normal | 3 | 3 | 8 | 1 | 0 |
| Kill switch | 1 | 1 | 2 | 0 | 0 |
| Missing keys | 0 | 0 | 0 | 0 | 0 |

All three server processes exited and their ports were checked closed. The temporary directory, database and WAL sidecars were removed. No frontend changes were needed, so the conditional typecheck, build and npm test suite were not run. No backend pytest or edits to Track B's voice tests.

### Reproduction

Linux, Node 24.22.3, esbuild 0.28.2, uv 0.13.9, Python 3.12.14, FastAPI 0.168.4, Uvicorn 0.58.0, cryptography 49.0.0 and SQLite 3.53.1. The first two Git commands ran in the original checkout. The remaining commands ran from the new worktree root. The existing PR #59 installation supplied npm dependencies only. For another machine, substitute its matching npm dependency directory for `NODE_PATH` and a writable scratch directory for `/workspace/scratch`. Ports, request identifiers and credentials are generated afresh.

<details>
<summary>Setup and exact loopback command, exit 0</summary>

```bash
git fetch origin main
git worktree add -b chore/track-a-phase5-loopback-verify /workspace/phase5-loopback origin/main
cd /workspace/phase5-loopback
git rev-parse HEAD
git diff --exit-code efb336c HEAD -- package-lock.json frontend/ packages/contracts/
UV_CACHE_DIR=/workspace/scratch/loopback-uv UV_PROJECT_ENVIRONMENT=/workspace/scratch/loopback-uv/venv uv sync --project backend/api --locked --no-dev --no-install-project --python 3.12
NODE_PATH=/workspace/simulation-client/node_modules /workspace/scratch/loopback-uv/venv/bin/python -B - <<'PY'
import http.client, json, os, resource, secrets, socket, sqlite3, subprocess, sys, tempfile, time
from pathlib import Path
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

resource.setrlimit(resource.RLIMIT_CORE, (0,0))
priv = Ed25519PrivateKey.generate()
pub = priv.public_key().public_bytes_raw().hex()
token = secrets.token_urlsafe(36)
server = """import socket,sys,uvicorn
sock = socket.socket(fileno=int(sys.argv[1]))
uvicorn.Server(uvicorn.Config('src.main:app',host='127.0.0.1',port=0,
    proxy_headers=False,access_log=False,log_level='error')).run(sockets=[sock])
"""
client = r"""(async () => {
const a = require('node:assert/strict')
const {base, token, pub, mode, saved} = JSON.parse(require('node:fs').readFileSync(0,'utf8'))
const {outputFiles} = require('esbuild').buildSync({
  stdin: {resolveDir:process.cwd(), contents:
    "export {Workspace} from './frontend/src/workspace.ts'; export {verifyApprovalRecord} from '@pikachu/contracts'"},
  alias: {'@pikachu/contracts':'./packages/contracts/src/index.ts'},
  nodePaths:[process.env.NODE_PATH], platform:'node', format:'esm', bundle:true, write:false
})
const {Workspace,verifyApprovalRecord} = await import('data:text/javascript;base64,' +
  Buffer.from(outputFiles[0].contents).toString('base64'))
const api = new Workspace({base,token,scope:'loopback'})
const s = AbortSignal.timeout(20000), now = () => new Date().toISOString()
const send = global.fetch
let count = 0, passed = 0
const cursors = []
function pass(name) { passed++; console.error('PASS',name) }
global.fetch = async (url, opts) => {
  a.equal(new URL(url).origin,base)
  const path = new URL(url).pathname.replace(/[a-f0-9]{32}/g,'{id}')
  a(!path.endsWith('/events'))
  const body = opts.body && JSON.parse(opts.body)
  if (body && path.endsWith('/previews')) a.deepEqual(Object.keys(body),['request_key'])
  if (path.endsWith('/commands')) a.deepEqual(body,{
    command:'stop',expected_version:1,command_key:'agent-stop:'+saved.key})
  const res = await send(url, opts)
  const cursor = opts.headers['Last-Event-ID']
  if (path.endsWith('/steps')) {
    cursors.push(cursor)
    a.match(res.headers.get('content-type'),/^text\/event-stream/)
  }
  console.error(++count,opts.method,path,cursor ?? '-',res.status)
  return res
}
const fail = (call,status) => a.rejects(call,e => e.status===status)
const ids = async () => (await api.previews(0,s)).map(j=>j.job_id)
async function seed(name) {
  const job = await api.createPreview('preview:'+name,s)
  a.deepEqual([job.version,job.last_sequence,job.state],[1,2,'needs_input'])
  const {events} = await api.steps(job,[],s)
  a.deepEqual(events.map(e=>[e.sequence,e.type]),[[1,'proposed'],[2,'awaiting_approval']])
  const rec = await api.approval(job,s)
  a(await verifyApprovalRecord(rec,pub))
  return {job,approval_id:rec.request.approval_id}
}
function decision(row,choice) {
  return {approval_id:row.approval_id,job_id:row.job.job_id,job_revision:1,
          decision:choice,decided_at_utc:now()}
}
async function stop(row) {
  const cmd = {origin:'workspace',job_id:row.job.job_id,job_revision:1,
               requested_at_utc:now(),client_command_key:++saved.key}
  const receipt = await api.stopPreview(cmd,s)
  a.deepEqual(receipt,{job_id:row.job.job_id,version:2,last_sequence:4,state:'stopped'})
  a.deepEqual(await api.stopPreview(cmd,s),receipt)
  const {events} = await api.steps(receipt,[],s)
  a.deepEqual(events.map(e=>[e.sequence,e.revision,e.type]),[[3,2,'proposed'],[4,2,'stopped']])
  a.deepEqual((await api.steps(receipt,events,s)).events,events)
  return {cmd,receipt}
}
if (mode==='normal') {
  const first = await seed('approve')
  a.deepEqual(await api.createPreview('preview:approve',s),first.job)
  a.deepEqual(await ids(),[first.job.job_id])
  a.deepEqual(await api.history(s),[])
  pass('idempotent creation, signed approval and separate history')
  for (const choice of ['approve','reject']) {
    const row = choice==='approve' ? first : await seed(choice)
    const prefix = await api.steps(row.job,[],s)
    const input = decision(row,choice)
    const done = await api.decision(input,s)
    const {events} = await api.steps(done,prefix.events,s)
    a.deepEqual([done.state,done.version,done.last_sequence,events.at(-1).type],
      ['completed',1,3,choice==='approve'?'blocked':'stopped'])
    await fail(api.decision(input,s),409)
    await api.deleteJob(done.job_id)
    pass(choice+' outcome, single use and deletion')
  }
  const third = await seed('stop')
  saved.stop = await stop(third)
  await fail(api.decision(decision(third,'approve'),s),409)
  pass('Stop, exact retry and late decision rejection')
  saved.kill = await seed('kill')
  saved.missing = await seed('missing')
  a.deepEqual(await ids(),[saved.missing.job.job_id,saved.kill.job.job_id,third.job.job_id])
  a.deepEqual(await api.history(s),[])
  pass('two valid pending approvals staged in newest-first discovery')
} else {
  const row = saved[mode], id = row.job.job_id
  if (mode==='kill') {
    a.deepEqual(await api.stopPreview(saved.stop.cmd,s),saved.stop.receipt)
    await api.deleteJob(saved.stop.receipt.job_id)
    pass('persisted Stop receipt after process restart')
  }
  await fail(api.createPreview('preview:denied-'+mode,s),503)
  await fail(api.approval(row.job,s),503)
  await fail(api.decision(decision(row,'approve'),s),503)
  pass('issuance, pending approval and decision blocked')
  a((await ids()).includes(id))
  const prefix = await api.steps(row.job,[],s)
  a.equal(prefix.events.at(-1).type,'awaiting_approval')
  pass('discovery and pending step replay')
  const {receipt} = await stop(row)
  const next = await api.steps(receipt,prefix.events,s)
  a.deepEqual(next.events.map(e=>e.sequence),[3,4])
  pass('Stop, identical retry and cursor catch-up')
  await api.deleteJob(id)
  a(!(await ids()).includes(id))
  await fail(api.job(id,s),404)
  pass('deletion and absence')
}
a.deepEqual(cursors,mode==='normal'
  ? ['0','0','2','0','0','2','0','0','4','0','0'] : ['0','0','4','2'])
pass('exact Last-Event-ID sequence, including terminal reconnect')
console.log(JSON.stringify({saved,passed,count}))
})().catch(e=>{console.error('FAIL',e.name,e.code ?? '',e.status ?? '',e.stack?.split('\n')
  .filter(line=>line.includes('[eval]')).map(line=>line.slice(-45))); process.exitCode=1})"""
saved = dict(key=100)
checks = calls = 0
with tempfile.TemporaryDirectory(dir='/workspace/scratch') as folder:
    db = Path(folder)/'run.sqlite3'
    for mode in ('normal','kill','missing'):
        env = dict(PATH=os.environ['PATH'], PEBBLE_SESSIONS=json.dumps({token:['tester','local']}),
                   PEBBLE_DATABASE_URL='sqlite:///'+str(db), PEBBLE_LIVE_GOOGLE_DISABLED='1')
        if mode != 'missing':
            env.update(PEBBLE_APPROVAL_PRIVATE_KEY=priv.private_bytes_raw().hex(),
                       PEBBLE_APPROVAL_PUBLIC_KEY=pub)
        if mode == 'kill':
            env['PEBBLE_KILL_SWITCH'] = '1'
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port, fd = sock.getsockname()[1], sock.fileno()
            proc = subprocess.Popen([sys.executable,'-B','-c',server,str(fd)],env=env,
                        cwd='backend/api',pass_fds=[fd],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            print(mode,'127.0.0.1',port,flush=True)
            for _ in range(150):
                assert proc.poll() is None
                conn = http.client.HTTPConnection('127.0.0.1',port,timeout=2)
                try:
                    conn.request('GET','/v1/agent/previews')
                    assert conn.getresponse().status == 401
                    print('PASS unauthenticated discovery 401',flush=True)
                    break
                except ConnectionRefusedError:
                    time.sleep(0.05)
                finally:
                    conn.close()
            else:
                raise RuntimeError('server not ready')
            origin = 'http://127.0.0.1:1420'
            conn = http.client.HTTPConnection('127.0.0.1',port,timeout=2)
            conn.request('OPTIONS','/v1/jobs/check/steps',headers={
                'Origin':origin,'Access-Control-Request-Method':'GET',
                'Access-Control-Request-Headers':'authorization,last-event-id'})
            pre = conn.getresponse()
            assert pre.status == 200 and pre.getheader('Access-Control-Allow-Origin') == origin
            assert all(h in pre.getheader('Access-Control-Allow-Headers').lower()
                       for h in ('authorization','last-event-id'))
            conn.close()
            print('PASS steps CORS preflight 200',flush=True)
            data = dict(base=f'http://127.0.0.1:{port}',mode=mode,saved=saved,token=token,pub=pub)
            run = subprocess.run(['node','-e',client],input=json.dumps(data),text=True,
                                 stdout=subprocess.PIPE,timeout=35)
            assert run.returncode == 0
            result = json.loads(run.stdout)
            saved = result['saved']
            checks += result['passed'] + 2
            calls += result['count'] + 2
        finally:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as ledger:
            assert ledger.execute('PRAGMA journal_mode').fetchone()==('wal',)
            tables = ['jobs','agent_approvals','agent_steps','applied_commands','dispatches']
            totals = [ledger.execute('SELECT count(*) FROM '+t).fetchone()[0] for t in tables]
            print(mode,tables,totals,flush=True)
            assert totals == {'normal':[3,3,8,1,0],'kill':[1,1,2,0,0],'missing':[0]*5}[mode]
        ledger.close()
assert not Path(folder).exists()
print('All servers exited, temporary database directory removed.',checks,'scenarios,',calls,'HTTP responses')
PY
```

</details>

## Next

- Developer A to run and record physical Windows checks 1–7 separately. All seven remain **PENDING / UNVERIFIED**.
- Keep Phase 5 live execution **DISABLED**. These results verify a fictional preview protocol only.
