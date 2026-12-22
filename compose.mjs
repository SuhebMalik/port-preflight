// Accept the resolved model from Docker instead of implementing a YAML parser.
export function composePorts(model) {
  const services = model?.services;
  if (!services || typeof services !== 'object' || Array.isArray(services)) {
    throw new Error('Expected Compose services.');
  }
  const entries = [];
  for (const [service, spec] of Object.entries(services)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(service) || !spec ||
        typeof spec !== 'object' || Array.isArray(spec) || !Array.isArray(spec.ports ?? [])) {
      throw new Error('Invalid Compose service.');
    }
    for (const item of spec.ports ?? []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Expected resolved port object.');
      if (item.protocol === 'udp') continue;
      if ((item.protocol ?? 'tcp') !== 'tcp') throw new Error('Unsupported protocol.');
      if (item.published == null || item.published === '0' || item.published === 0) continue;
      if (!['0.0.0.0', '127.0.0.1', '', undefined].includes(item.host_ip)) {
        throw new Error('Use a supported host IP.');
      }
      const port = Number(item.published);
      if (!['string', 'number'].includes(typeof item.published) ||
          !/^\d{1,5}$/.test(item.published) || port < 1 || port > 65535) {
        throw new Error('Expected one fixed TCP port.');
      }
      entries.push({ service, port, key: 'published' });
    }
  }
  if (!entries.length) throw new Error('No fixed TCP ports.');
  return entries;
}
