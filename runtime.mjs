import { createServer } from 'node:net';
import { get } from 'node:http';

// Check only declared services, on this machine, never URLs from an env file.
function canBind(port) {
  return new Promise(resolve => {
    const server = createServer(socket => socket.destroy());
    server.once('error', err => resolve(err.code === 'EADDRINUSE' ? 'PORT_BUSY' : 'BIND_FAILED'));
    server.listen({ host: '127.0.0.1', port, exclusive: true }, () => {
      server.close(() => resolve(null));
    });
  });
}

function healthy(port, path) {
  return new Promise(resolve => {
    const req = get({ hostname: '127.0.0.1', port, path, agent: false }, res => {
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      res.destroy();
      resolve(ok);
    });
    const timer = setTimeout(() => req.destroy(new Error('Timeout')), 1500);
    req.on('error', () => resolve(false));
    req.on('close', () => clearTimeout(timer));
  });
}

export async function inspectRuntime(services, mode) {
  const problems = [];
  let checked = 0;
  for (const { service, port, health } of services) {
    if (mode === 'health' && !health) continue;
    checked++;
    const code = mode === 'available' ? await canBind(port)
      : await healthy(port, health) ? null : 'HEALTH_FAILED';
    if (code) problems.push({ service, port, code });
  }
  return { checked, problems };
}
