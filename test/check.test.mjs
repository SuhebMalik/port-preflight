import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { check } from '../check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = (cwd, ...args) => {
  const result = spawnSync(process.execPath, [join(root, 'check.mjs'), ...args], { cwd, encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
};

function sandbox(t, env, map = { app: { env: '.env' } }) {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, '.env'), env);
  const file = join(dir, 'ports.json');
  writeFileSync(file, typeof map === 'string' ? map : JSON.stringify(map));
  return { dir, file };
}

const pair = {
  web: { env: '.env', links: { API_URL: 'api' } },
  api: { env: '.env', port: 'API_PORT' }
};

test('a shared example file serves six services', () => {
  const r = run(root, 'examples/hiring/ports.json', '--json');
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: true, services: 6, links: 5, problems: [] });
});

test('chat example catches both directions of a mismatch', () => {
  const r = run(root, 'examples/chat/ports.json');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /web.VITE_API_URL points to 3000. Use 3001/);
  assert.match(r.stdout, /api.CLIENT_ORIGIN points to 5173. Use 5174/);
});

test('missing and invalid ports cannot pass', t => {
  for (const v of ['', '0', '-1', '65536', '4.2', '1e3', '1234junk', '${PORT}']) {
    const { file } = sandbox(t, 'PORT=' + v);
    assert.equal(check(file).problems[0].code, 'INVALID_PORT');
  }
  assert.equal(check(sandbox(t, '').file).problems[0].code, 'INVALID_PORT');
});

test('both valid boundary ports work with quotes and CRLF', t => {
  for (const v of [1, 65535]) {
    const { file } = sandbox(t, `# comment\r\nPORT="${v}" # inline\r\n`);
    assert.equal(check(file).ok, true);
  }
});

test('shared port is flagged with both service names', t => {
  const { file } = sandbox(t, 'PORT=3001\nAPI_PORT=03001\nAPI_URL=http://localhost:3001', pair);
  assert.deepEqual(check(file).problems, [
    { code: 'DUPLICATE_PORT', service: 'api', key: 'API_PORT', port: 3001, other: 'web' }
  ]);
});

test('standard ports, loopback IPv6, paths, and sockets', t => {
  for (const [url, port] of [['https://localhost', 443], ['http://127.0.0.1/api', 80],
    ['ws://[::1]:3333/chat', 3333], ['wss://localhost', 443]]) {
    const { file } = sandbox(t, `PORT=3000\nAPI_PORT=${port}\nAPI_URL=${url}`, pair);
    assert.equal(check(file).ok, true);
  }
});

test('missing, remote and malformed URLs are rejected', t => {
  for (const url of ['', 'http://localhost:0', 'localhost:3001', 'ftp://localhost:3001', 'http://example.org:3001', 'ws://localhost:99999']) {
    const { file } = sandbox(t, `PORT=3000\nAPI_PORT=3001\nAPI_URL=${url}`, pair);
    assert.equal(check(file).problems[0].code, 'INVALID_LOCAL_URL');
  }
});

test('reports an invalid target once without guessing a replacement', t => {
  const { file } = sandbox(t, 'PORT=3000\nAPI_URL=http://localhost:3001', pair);
  assert.deepEqual(check(file).problems, [{ code: 'INVALID_PORT', service: 'api', key: 'API_PORT' }]);
});

test('no env values or credentials leak in error messages', t => {
  const { dir } = sandbox(t, 'PORT=3000\nAPI_PORT=3001\nAPI_URL=http://user:secret@localhost:8080/api?token=private\nKEY=hidden', pair);
  for (const args of [[], ['--json']]) {
    const r = run(dir, ...args);
    assert.equal(r.status, 1);
    assert.doesNotMatch(r.stdout + r.stderr, /secret|private|hidden|localhost/);
    assert.match(r.stdout, /8080/);
  }
});

test('invalid maps fail before env files are read', t => {
  for (const map of [{}, [], { api: { env: '.env', prot: 'PORT' } },
    { api: { env: '.env', links: { SERVICE: 'missing' } } }, { api: { env: '.env', links: null } }]) {
    assert.throws(() => check(sandbox(t, 'PORT=3000', map).file), { name: 'Error' });
  }
});

test('JSON and filesystem errors use code 2 and hide raw input', t => {
  for (const map of ['{ "credential": privateToken }', { api: { env: 'privateToken' } }]) {
    const r = run(sandbox(t, '', map).dir, '--json');
    assert.equal(r.status, 2);
    assert.equal(JSON.parse(r.stdout).ok, false);
    assert.doesNotMatch(r.stdout + r.stderr, /privateToken/);
  }
});

test('default file and help work, unknown flags fail', t => {
  const { dir } = sandbox(t, 'PORT=3000');
  assert.equal(run(dir).status, 0);
  assert.equal(run(dir, '--help').status, 0);
  assert.equal(run(dir, '--bad').status, 2);
});
