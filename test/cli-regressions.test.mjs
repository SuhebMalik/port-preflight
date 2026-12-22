import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = join(root, 'check.mjs');
function run(args, input = '', cwd = root) {
  const output = spawnSync(process.execPath, [cli, ...args], { cwd, input, encoding: 'utf8' });
  assert.ifError(output.error);
  return output;
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('piped Compose JSON accepts the same UTF-8 byte order mark as a file', t => {
  const dir = fixture(t);
  const input = '\uFEFF' + readFileSync(join(root, 'examples/compose/resolved.json'), 'utf8');
  writeFileSync(join(dir, 'compose.json'), input);
  const fromFile = run(['--compose', 'compose.json', '--json'], '', dir);
  const piped = run(['--compose', '-', '--json'], input, dir);
  assert.equal(fromFile.status, 0);
  assert.equal(piped.status, 0);
  assert.equal(piped.stdout, fromFile.stdout);
});

test('version comes from the installed package even outside the repository', t => {
  const dir = fixture(t);
  writeFileSync(join(dir, 'package.json'), '{"version":"9.9.9"}');
  const expected = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const plain = run(['--version'], '', dir);
  assert.equal(plain.status, 0);
  assert.equal(plain.stdout.trim(), expected);
  const json = run(['-v', '--json'], '', dir);
  assert.equal(json.status, 0);
  assert.deepEqual(JSON.parse(json.stdout), { version: expected });
  assert.equal(run(['--version', 'ports.json'], '', dir).status, 2);
});

function checkUrl(dir, value) {
  writeFileSync(join(dir, 'ports.json'), JSON.stringify({ api: { env: '.env', links: { SELF: 'api' } } }));
  writeFileSync(join(dir, '.env'), 'PORT=80\nSELF="' + value + '"\n');
  return run(['--json'], '', dir);
}

test('an empty explicit port, stray backslash or embedded tab must not silently become port 80', t => {
  const dir = fixture(t);
  for (const url of ['http://localhost:', 'http://localhost:/api', 'http://[::1]:?q=1',
    'http://localhost:80\\api', 'http://localhost:8\t0', 'http:///localhost:80']) {
    const output = checkUrl(dir, url);
    assert.equal(output.status, 1, url);
    assert.equal(JSON.parse(output.stdout).problems[0].code, 'INVALID_LOCAL_URL');
  }
});

test('omitted port and correctly formed IPv6 and credential URLs still work', t => {
  const dir = fixture(t);
  for (const url of ['http://localhost', 'http://[::1]/api', 'ws://127.0.0.1:80/chat',
    'http://user:example@localhost:80/path?q=a%20b']) {
    const output = checkUrl(dir, url);
    assert.equal(output.status, 0, url);
    assert.doesNotMatch(output.stdout, /example/);
  }
});
