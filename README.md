# Port Preflight

Catch mismatched URLs and duplicate ports in a local development stack before starting any servers. Runs on Node.js 22+ with no packages to install.

**[Try the five-minute test and share your results on GitHub](https://github.com/SuhebMalik/port-preflight/issues/1)** · [Download the source](https://github.com/SuhebMalik/port-preflight/archive/refs/heads/main.zip) · [Watch the 20-second demo](https://github.com/SuhebMalik/port-preflight/releases/download/v0.2.0/Port-Preflight-Demo.mp4)

Imagine your API moved to port 3001. Your frontend still calls port 3000 and your API expects the browser on yesterday’s port. Both processes can start successfully while every request fails.

## Try it in a minute

Extract the ZIP and open the directory containing `check.mjs`. To try the challenge without seeing the answer, [open the test instructions](https://github.com/SuhebMalik/port-preflight/issues/1) first.

For a guided example, run the intentionally broken chat configuration.

```sh
node check.mjs examples/chat/ports.json
```

```text
FAIL | services: 2 | links: 3 | problems: 2
[WRONG_PORT] web.VITE_API_URL points to 3000. Use 3001 for api.
[WRONG_PORT] api.CLIENT_ORIGIN points to 5173. Use 5174 for web.
```

In a scratch copy of the [chat example](examples/chat), change the port in `VITE_API_URL` to `3001` and the port in `CLIENT_ORIGIN` to `5174`. Run the command again. The socket URL was already correct.

```text
PASS | services: 2 | links: 3 | problems: 0
```

To try a passing example without editing files, run `node check.mjs examples/hiring/ports.json`. It checks six services sharing [one file](examples/hiring/stack.env.example).

## Use it in your project

Install directly from a local checkout. In the directory containing your app’s package.json, run the following with the correct path to the checkout.

```sh
npm install --save-dev ../port-preflight
```

Alternatively, run `npm pack` in the tool’s directory and install the resulting local `.tgz` file as a development dependency. Neither method requires a public npm release.

Create a `ports.json` in your project root.

```json
{
  "web": {
    "env": "web/.env",
    "links": { "VITE_API_URL": "api" }
  },
  "api": {
    "env": "api/.env",
    "port": "SERVER_PORT",
    "links": { "CLIENT_ORIGIN": "web" }
  }
}
```

Set `PORT=5174` and `VITE_API_URL=http://localhost:3001/api` in `web/.env`. Set `SERVER_PORT=3001` and `CLIENT_ORIGIN=http://localhost:5174` in `api/.env`.

Run `npm exec --offline -- port-preflight ports.json`. To check automatically before `npm run dev`, add `"predev": "port-preflight ports.json"` to the existing scripts in your package.json.

| Field | Meaning |
| --- | --- |
| `env` | File path relative to the JSON file. Services can share a file. |
| `port` | Name of the variable declaring the listening port. Defaults to `PORT`. |
| `links` | Optional mapping from each URL variable to the service it should reach. |
| `required` | Optional array of keys that must contain a non-blank value. |
| `health` | Optional HTTP path such as `/actuator/health`, used only with `--health`. |

Service names begin with a letter or digit and can contain dots, hyphens and underscores. Use literal decimal ports from 1 to 65535. Links support HTTP, HTTPS, WS and WSS with localhost, 127.0.0.1 or [::1]. Omitted URL ports default to 80 or 443.

## Three ways to use it

### Before startup

Run `node check.mjs examples/spring/ports.json --available` to test whether each declared port can bind on IPv4 loopback. Every successful bind is released immediately. This is a snapshot. Another process could still claim a port before your app starts.

The [Spring Boot example](examples/spring) reads plain `key=value` or `key: value` lines from an application.properties file. Its default key is `server.port`. Use literal values. Escapes, multiline properties, profiles, placeholder expansion and Spring’s environment precedence are outside this parser’s scope.

### After startup

Run `node check.mjs examples/spring/ports.json --health` with a local API serving `/actuator/health` on port 8081. An absent server should fail this example. Only declared health paths are requested. Each GET goes to 127.0.0.1, waits up to 1.5 seconds for HTTP response headers and accepts 2xx. Redirects are never followed. The check does not interpret response bodies. Use safe read-only endpoints. Runtime modes cannot be combined and only run after static validation passes.

### With Docker Compose

```sh
node check.mjs --compose examples/compose/resolved.json
docker compose config --format json | node check.mjs --compose -
```

The first command uses a fixture. The second asks your local Docker Compose CLI to resolve your project. Pipe its output directly, because it can contain sensitive values. The checker compares fixed published TCP ports across services, including multiple bindings per service. It skips UDP and dynamically allocated ports. A model without fixed TCP ports, a port range or an unsupported host binding produces an input error. Supported bindings are unspecified host, 0.0.0.0 and 127.0.0.1. No container is started. Add `--available` before starting the stack to check for other local listeners.

### Automation

Use `--json` for a machine-readable report, for example `node check.mjs examples/hiring/ports.json --json`. The default input is `ports.json` in the working directory.

| Exit | Meaning |
| --- | --- |
| 0 | All configured checks passed. |
| 1 | A service port or URL is missing, invalid, duplicated or mismatched. |
| 2 | Check arguments, file access, JSON syntax or the service map. |

## What it checks

The tool reads .env files using Node’s built-in `parseEnv`. It compares declared port numbers, assuming one local TCP port per service. Default checks are offline. Only the explicit runtime flags use local sockets. Use only trusted service maps because they specify files to read.

- Static checks do not inspect running processes, container networks, DNS, TLS, CORS headers or server reachability. Map published host ports for Docker.
- It reads literal file values without variable expansion, shell overrides or framework-specific precedence. Node’s parser can ignore malformed lines. Only the configured fields are checked.
- Reports include service names, variable names and port numbers. Keep secrets out of those fields. Use synthetic examples for bug reports and CI. Never commit real environment files.

## Development

Use `node check.mjs --version` to identify the build when reporting a problem. If installed locally, use `npm exec --offline -- port-preflight --version`.

Run `npm run check` for the three passing examples or `node --test` for the full suite from a clean source checkout. Tests rely on the checked-in broken chat fixture, so make any practice edits in a separate copy. See [CONTRIBUTING.md](CONTRIBUTING.md) for the regression-test workflow.

[MIT licence](LICENSE)
