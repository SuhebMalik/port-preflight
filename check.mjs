#!/usr/bin/env node
import { readFileSync, statSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

import { composePorts } from './compose.mjs';
import { inspectRuntime } from './runtime.mjs';

const help = `Usage: port-preflight [ports.json] [--available | --health] [--json]
       port-preflight --compose <resolved.json or -> [--available] [--json]
--version    Print the installed version. Also accepts -v.
--available  Try binding each configured TCP port on 127.0.0.1 and release it.
--health     GET declared local health paths with a 1.5 second timeout.
Checks local TCP ports and links defined in a JSON service map.
Exit codes: 0 clean, 1 service problems, 2 input error.`;

class InputError extends Error {}
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const namePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const keyPattern = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const validKey = k => typeof k === 'string' && keyPattern.test(k);

function readProperties(raw) {
  const values = Object.create(null);
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*(?:[#!]|$)/.test(line)) continue;
    const match = line.match(/^\s*([\w.-]+)\s*[=:]\s*(.*)$/);
    if (!match || line.endsWith('\\')) throw new Error('Unsupported property syntax.');
    values[match[1]] = match[2].trim();
  }
  return values;
}

function requireInput(ok, message) {
  if (!ok) throw new InputError(message);
}

function readText(path, label) {
  try {
    if (!statSync(path).isFile()) throw new Error();
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    throw new InputError(`Cannot read ${label}. Check the file and permissions.`);
  }
}

function loadMap(file) {
  const raw = readText(file, 'the service map');
  let map;
  try {
    map = JSON.parse(raw);
  } catch {
    // Parser exceptions may contain portions of the input.
    throw new InputError('Invalid JSON in the service map.');
  }
  requireInput(object(map) && Object.keys(map).length > 0, 'Provide at least one service.');
  for (const [name, spec] of Object.entries(map)) {
    requireInput(namePattern.test(name), 'Invalid service name.');
    requireInput(object(spec) && Object.keys(spec).every(k => ['env', 'port', 'links', 'required', 'health'].includes(k)),
      `${name}: invalid service map fields.`);
    requireInput(typeof spec.env === 'string' && spec.env.trim(), `${name}: expected an env file path.`);
    if (spec.port === undefined) spec.port = spec.env.endsWith('.properties') ? 'server.port' : 'PORT';
    if (spec.required === undefined) spec.required = [];
    requireInput(Array.isArray(spec.required) && spec.required.every(validKey), `${name}: invalid required keys.`);
    if (spec.health !== undefined) {
      requireInput(typeof spec.health === 'string' && /^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(spec.health),
        `${name}: expected a simple health path such as /actuator/health.`);
    }
    requireInput(typeof spec.port === 'string' && keyPattern.test(spec.port), `${name}: invalid port key.`);
    if (spec.links === undefined) spec.links = {};
    requireInput(object(spec.links), `${name}: links must be a map of URL keys to services.`);
    for (const [key, target] of Object.entries(spec.links)) {
      requireInput(keyPattern.test(key), `${name}: invalid URL key.`);
      requireInput(typeof target === 'string' && Object.hasOwn(map, target), `${name}.${key}: unknown target service.`);
    }
  }
  return Object.entries(map);
}

function localPort(value) {
  // WHATWG URL parsing silently repairs some typos. A configuration checker
  // should report those instead of accepting an unintended default port.
  if (!value || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
  const authority = value.match(/^(?:https?|wss?):\/\/([^/?#]+)/i)?.[1];
  if (!authority || authority.endsWith(':')) return null;
  try {
    const url = new URL(value);
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
    if (url.port) return Number(url.port) || null;
    return ['https:', 'wss:'].includes(url.protocol) ? 443 : 80;
  } catch {
    return null;
  }
}

function duplicates(entries) {
  const owners = new Map();
  const issues = [];
  for (const { port, service, key } of entries) {
    if (owners.has(port)) issues.push({ code: 'DUPLICATE_PORT', service, key, port, other: owners.get(port) });
    else owners.set(port, service);
  }
  return issues;
}

function inspectMap(file) {
  const specs = loadMap(file);
  const envs = new Map();
  const ports = new Map();
  const entries = [];
  const problems = [];
  let links = 0;

  for (const [service, spec] of specs) {
    const path = resolve(dirname(file), spec.env);
    if (!envs.has(path)) {
      const raw = readText(path, `the env file for ${service}`);
      try {
        envs.set(path, path.endsWith('.properties') ? readProperties(raw) : Object.assign(Object.create(null), parseEnv(raw)));
      } catch {
        throw new InputError(`Cannot parse the env file for ${service}.`);
      }
    }
    for (const key of new Set(spec.required)) {
      if (!envs.get(path)[key]?.trim()) problems.push({ code: 'MISSING_VALUE', service, key });
    }
    const key = spec.port;
    const value = envs.get(path)[key];
    if (!value || !/^[0-9]{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
      problems.push({ code: 'INVALID_PORT', service, key });
      continue;
    }
    const port = Number(value);
    ports.set(service, port);
    entries.push({ service, key, port, health: spec.health });
  }
  problems.push(...duplicates(entries));

  // Resolve links after reading every port so forward references work.
  for (const [service, spec] of specs) {
    const env = envs.get(resolve(dirname(file), spec.env));
    for (const [key, target] of Object.entries(spec.links)) {
      links++;
      const actual = localPort(env[key]);
      if (actual === null) {
        problems.push({ code: 'INVALID_LOCAL_URL', service, key, target });
      } else if (ports.has(target) && actual !== ports.get(target)) {
        problems.push({ code: 'WRONG_PORT', service, key, target, actual, expected: ports.get(target) });
      }
    }
  }
  return { entries, report: { ok: problems.length === 0, services: specs.length, links, problems } };
}

export function check(file) {
  return inspectMap(file).report;
}

function inspectCompose(file) {
  const raw = file === '-' ? readFileSync(0, 'utf8').replace(/^\uFEFF/, '') : readText(file, 'the Compose JSON file');
  try {
    const entries = composePorts(JSON.parse(raw));
    const problems = duplicates(entries);
    const services = new Set(entries.map(item => item.service)).size;
    return { entries, report: { ok: !problems.length, services, links: 0, problems, bindings: entries.length } };
  } catch {
    throw new InputError('Expected resolved Compose JSON with fixed local TCP ports. See --help.');
  }
}

function describe(p) {
  const field = `${p.service}.${p.key}`;
  switch (p.code) {
    case 'MISSING_VALUE': return `${field} needs a non-empty value.`;
    case 'PORT_BUSY': return `${p.service} cannot start on occupied port ${p.port}.`;
    case 'BIND_FAILED': return `${p.service} cannot bind port ${p.port}. Check local permissions.`;
    case 'HEALTH_FAILED': return `${p.service} did not return HTTP 2xx on port ${p.port}.`;
    case 'INVALID_PORT': return `${field} needs an integer from 1 to 65535.`;
    case 'DUPLICATE_PORT': return `${field} uses ${p.port}, already assigned to ${p.other}. Pick a different port.`;
    case 'INVALID_LOCAL_URL': return `${field} needs a local HTTP(S) or WS(S) URL for ${p.target}.`;
    case 'WRONG_PORT': return `${field} points to ${p.actual}. Use ${p.expected} for ${p.target}.`;
  }
}

async function main(args) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log(help);
    return 0;
  }
  const json = args.includes('--json');
  const compose = args.includes('--compose');
  const available = args.includes('--available');
  const health = args.includes('--health');
  const paths = args.filter(a => !['--compose', '--json', '--available', '--health'].includes(a));
  try {
    if (args.includes('--version') || args.includes('-v')) {
      requireInput(args.every(arg => ['--json', '-v', '--version'].includes(arg)),
        'Use --version alone or with --json.');
      const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
      console.log(json ? JSON.stringify({ version }) : version);
      return 0;
    }
    requireInput(!(health && (available || compose)), 'Use --health only with a service map and without --available.');
    requireInput(paths.length <= 1 && (!paths[0]?.startsWith('-') || (compose && paths[0] === '-')) &&
      (!compose || paths.length === 1), 'Invalid arguments. Run node check.mjs --help.');
    const { entries, report: result } = compose ? inspectCompose(paths[0]) : inspectMap(resolve(paths[0] ?? 'ports.json'));
    if (result.ok && (available || health)) {
      const mode = available ? 'available' : 'health';
      const runtime = await inspectRuntime(entries, mode);
      requireInput(runtime.checked > 0, 'Declare at least one health path in the map.');
      result.runtime = { mode, checked: runtime.checked };
      result.problems.push(...runtime.problems);
      result.ok = result.problems.length === 0;
    }
    if (json) console.log(JSON.stringify(result));
    else {
      console.log(`${result.ok ? 'PASS' : 'FAIL'} | services: ${result.services} | links: ${result.links} | problems: ${result.problems.length}`);
      if (result.bindings) console.log(`Published TCP ports checked: ${result.bindings}`);
      if (result.runtime) console.log(`Runtime checks (${result.runtime.mode}): ${result.runtime.checked}`);
      for (const p of result.problems) console.log(`[${p.code}] ${describe(p)}`);
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    const message = error instanceof InputError ? error.message : 'Unexpected input error.';
    if (json) console.log(JSON.stringify({ ok: false, error: message }));
    else console.error(message);
    return 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
