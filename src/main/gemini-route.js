'use strict';

const http = require('node:http');
const { isIPv4 } = require('node:net');

const HOST = 'gemini.google.com';
const ORIGIN = 'https://' + HOST;
const DNS_URL = 'https://dns.google/resolve?name=' + HOST + '&type=A';

// Only accept public IPv4 answers for this exact name. Chromium still verifies
// gemini.google.com and owns all HTTPS traffic, including the session cookies.
function addresses(response) {
  if (response?.Status !== 0 || !Array.isArray(response.Answer)) return [];
  return response.Answer.filter(row => {
    if (row?.type !== 1 || row.name !== HOST + '.' || !isIPv4(row.data)) return false;
    const [a,b] = row.data.split('.').map(Number);
    return a > 0 && a < 224 && a !== 10 && a !== 127 &&
      !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
      !(a === 192 && [0,168].includes(b)) && !(a === 198 && [18,19,51].includes(b)) &&
      !(a === 100 && b >= 64 && b <= 127) && !(a === 203 && b === 0);
  });
}

function createGeminiRoute(system, partition) {
  let server, upstream, retryAt = 0, cache, pending;
  const sockets = new Set();

  async function resolve() {
    if (cache && cache.expires > Date.now()) return cache;
    if (!pending) pending = (async () => {
      const res = await system.fetch(DNS_URL, {
        credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      });
      const rows = res.ok ? addresses(await res.json()) : [];
      if (!rows.length) throw new Error('Gemini DNS unavailable');
      const ttl = Math.min(300, Number(rows[0].TTL) || 30);
      return cache = { rows, index: 0, expires: Date.now() + ttl * 1000 };
    })().finally(() => { pending = null; });
    return pending;
  }

  // Forward only the CONNECT handshake, through the existing loopback HTTP proxy.
  // The relay cannot choose any other host/port or read encrypted payloads.
  async function connect(req, client, head) {
    client.on('error', () => client.destroy());
    if (req.url !== HOST + ':443') return client.destroy();
    try {
      const set = await resolve();
      if (client.destroyed || !upstream) return client.destroy();
      const target = set.rows[set.index++ % set.rows.length].data + ':443';
      const tunnel = http.request({
        host: '127.0.0.1', port: upstream, method: 'CONNECT', path: target,
        headers: { Host: target }, agent: false,
      });
      tunnel.setTimeout(6000, () => tunnel.destroy());
      tunnel.on('error', () => client.destroy());
      client.once('close', () => tunnel.destroy());
      tunnel.on('connect', (res, remote, extra) => {
        remote.on('error', () => client.destroy());
        remote.once('close', () => client.destroy());
        client.once('close', () => remote.destroy());
        if (client.destroyed || res.statusCode !== 200) {
          remote.destroy();
          return client.destroy();
        }
        remote.setTimeout(0);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) remote.write(head);
        if (extra.length) client.write(extra);
        remote.pipe(client).pipe(remote);
      });
      tunnel.end();
    } catch { client.destroy(); }
  }

  function close() {
    server?.close();
    for (const socket of sockets) socket.destroy();
    server = upstream = cache = null;
  }

  async function reset() {
    await partition.setProxy({ mode: 'system' });
    await partition.closeAllConnections();
    close();
  }

  async function prepare() {
    if (server && (Date.now() >= retryAt || await system.resolveProxy(ORIGIN) !== 'PROXY 127.0.0.1:' + upstream)) {
      await reset();
    }
  }

  async function recover() {
    if (server) { await reset(); return false; }
    const rule = await system.resolveProxy(ORIGIN);
    const match = /^PROXY 127\.0\.0\.1:(\d{1,5})$/.exec(rule);
    if (!match || await system.resolveProxy('https://accounts.google.com') !== rule) return false;
    upstream = Number(match[1]);
    try {
      await resolve();
      server = http.createServer((_req, res) => res.writeHead(403).end());
      server.maxConnections = 12;
      server.on('connection', socket => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
      server.on('connect', connect);
      await new Promise((ok, fail) => {
        server.once('error', fail);
        server.listen(0, '127.0.0.1', ok);
      });
      const local = 'PROXY 127.0.0.1:' + server.address().port;
      const pac = 'function FindProxyForURL(url,host){return host==="' + HOST +
        '" ? "' + local + '" : "' + rule + '";}';
      await partition.setProxy({ mode: 'pac_script', pacScript:
        'data:application/x-ns-proxy-autoconfig;base64,' + Buffer.from(pac).toString('base64') });
      await partition.closeAllConnections();
      if (await partition.resolveProxy(ORIGIN) !== local) throw new Error('Gemini route unavailable');
      retryAt = Date.now() + 15 * 60000;
      return true;
    } catch (err) { await reset(); throw err; }
  }

  return { prepare, recover, close, get active() { return Boolean(server); } };
}

module.exports = { createGeminiRoute, addresses };
