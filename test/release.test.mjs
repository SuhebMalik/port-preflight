import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectRuntime } from '../runtime.mjs';
import { check } from '../check.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
function cli(args, input = '') {
  const out = spawnSync(process.execPath, ['check.mjs', ...args, '--json'], { cwd: root, encoding: 'utf8', input });
  assert.ifError(out.error);
  assert.equal(out.stderr, '');
  return { status: out.status, ...JSON.parse(out.stdout) };
}
function fixture(t, properties, spec = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-api-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'application.properties'), properties);
  const file = join(dir, 'ports.json');
  writeFileSync(file, JSON.stringify({ api: { env: 'application.properties', ...spec } }));
  return file;
}
async function serverFor(t, handle) {
  const server = createServer(handle);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return server;
}
const item = server => ({ service: 'api', port: server.address().port, health: '/health' });

test('spring stack resolves links in both directions', () => {
  const report = cli(['examples/spring/ports.json']);
  assert.equal(report.status, 0);
  assert.equal(report.links, 2);
});
test('required keys reject blank values and do not disclose other settings', t => {
  const file = fixture(t, '! comment\r\nserver.port: 8080\napi.key=privateToken\nname=   ',
    { required: ['name', 'api.key', 'missing'] });
  const report = cli([file]);
  assert.equal(report.status, 1);
  assert.deepEqual(report.problems.map(p => p.key), ['name', 'missing']);
  assert.doesNotMatch(JSON.stringify(report), /privateToken/);
});
test('unsupported Spring expressions fail on port fields', t => {
  const file = fixture(t, 'server.port=${PORT:8080}');
  assert.equal(check(file).problems[0].code, 'INVALID_PORT');
});
test('invalid health paths cannot redirect checks to external hosts', t => {
  for (const health of ['//example.org', '/health?secret=x', 'http://example.org', '/../etc']) {
    assert.throws(() => check(fixture(t, 'server.port=8080', { health })), /health path/);
  }
});
test('Compose compares published ports and skips UDP and dynamic mappings', () => {
  const report = cli(['--compose', '-'], JSON.stringify({ services: {
    api: { ports: [{ published: '3001', target: 8080 }, { target: 90 }] },
    web: { ports: [{ published: 3001, target: 80 }, { protocol: 'udp', published: 3001 }] }
  } }));
  assert.equal(report.status, 1);
  assert.equal(report.bindings, 2);
  assert.equal(report.problems.length, 1);
  assert.equal(report.problems[0].other, 'api');
});
test('resolved Compose example passes from file', () => {
  assert.equal(cli(['--compose', 'examples/compose/resolved.json']).bindings, 3);
});
test('unsupported Compose input fails without echoing it', () => {
  for (const port of ['8000-8010', 'secret-value', 70000, 0]) {
    const r = cli(['--compose', '-'], JSON.stringify({ services: { api: { ports: [{ published: port }] } } }));
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.error, /secret-value/);
  }
});
test('runtime modes are mutually exclusive and require relevant input', () => {
  assert.equal(cli(['--available', '--health']).status, 2);
  assert.equal(cli(['--health', 'examples/hiring/ports.json']).status, 2);
  assert.equal(cli(['--compose', '--health', '-']).status, 2);
  assert.equal(cli(['--available', 'examples/chat/ports.json']).runtime, undefined);
});
test('occupied port fails, released port passes and remains available', async t => {
  const server = await serverFor(t, () => {});
  const file = fixture(t, 'server.port=' + server.address().port);
  assert.equal(cli([file, '--available']).problems[0].code, 'PORT_BUSY');
  server.close();
  await once(server, 'close');
  for (let i = 0; i < 2; i++) assert.equal(cli([file, '--available']).status, 0);
});
test('health checks use only declared paths and ignore unconfigured services', async t => {
  const server = await serverFor(t, (req, res) => {
    res.writeHead(req.url === '/health' ? 204 : 404).end();
  });
  const r = await inspectRuntime([item(server), { service: 'other', port: 1 }], 'health');
  assert.deepEqual(r, { checked: 1, problems: [] });
});
test('health checks reject redirects without following them', async t => {
  let hits = 0;
  const server = await serverFor(t, (_, res) => {
    hits++;
    res.writeHead(302, { location: '/other' }).end();
  });
  const r = await inspectRuntime([item(server)], 'health');
  assert.equal(r.problems[0].code, 'HEALTH_FAILED');
  assert.equal(hits, 1);
});
test('stalled health endpoint times out', { timeout: 5000 }, async t => {
  const server = await serverFor(t, () => {});
  const r = await inspectRuntime([item(server)], 'health');
  assert.equal(r.problems[0].code, 'HEALTH_FAILED');
});
