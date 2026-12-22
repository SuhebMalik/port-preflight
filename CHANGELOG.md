# Release notes

## 0.2.1

- Treat UTF-8 byte order marks consistently for piped Compose JSON and files.
- Report malformed local URLs before URL parsing can silently repair them. An omitted port still uses the protocol default.
- Show the installed version with `--version` or `-v`, including JSON output.
- Make `npm run check` work on a clean checkout with the bundled examples.

## 0.2.0

- Check local Spring Boot properties and required values alongside .env files.
- Detect collisions in fixed TCP mappings from resolved Docker Compose JSON.
- Add optional loopback port availability and HTTP health checks.
- Install the command from a local npm package. The default mode stays offline.

For an existing checkout, keep your ports.json and copy all three .mjs files together. Use the examples for a quick compatibility check.
