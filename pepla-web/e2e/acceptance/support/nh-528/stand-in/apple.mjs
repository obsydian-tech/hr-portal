/**
 * NH-528: the stand-in Apple. Two small HTTP/2 servers on this machine, one for each of Apple's two addresses. `http2.connect` is replaced before
 * the function is loaded: a connection to Apple goes to the matching server and any other address is refused and written down. Every other way
 * out (fetch, https, a plain socket) is refused too, so nothing here can reach Apple, however the function is written.
 */
import { syncBuiltinESMExports } from 'node:module';
import { note } from './aws.mjs';

const http2 = process.getBuiltinModule('node:http2');
const net = process.getBuiltinModule('node:net');
export const HOSTS = { live: 'https://api.push.apple.com', test: 'https://api.sandbox.push.apple.com' };

/** `answers`: device token -> how Apple answers it; `normal`: how it answers the rest; `land`: called with the rows an answer brings along just before it is given. */
export const apple = { answers: {}, normal: {}, land: () => {}, sessions: [] };
const ports = {};
const lines = new Set();

for (const side of Object.keys(HOSTS)) {
  const server = http2.createServer();
  let connection = 0;
  server.on('session', (s) => { s.nh528 = ++connection; lines.add(s); s.on('close', () => lines.delete(s)); s.on('error', () => {}); });
  server.on('stream', (stream, headers) => {
    const came = note({ what: 'request', side, headers: { ...headers }, token: String(headers[':path']).split('/').pop(), connection: stream.session.nh528 });
    const over = (what, status) => { if (came.done === undefined) came.done = note({ what, side, token: came.token, status }).n; };
    let body = '';
    stream.on('error', () => {});
    stream.setEncoding('utf8');
    stream.on('data', (d) => { body += d; });
    stream.on('close', () => over('dropped'));
    stream.on('end', () => {
      came.body = body;
      const plan = { status: 200, delay: 5, ...apple.normal, ...(apple.answers[came.token] ?? {}) };
      if (plan.hang) return;
      setTimeout(() => {
        if (plan.land) apple.land(plan.land);
        over('answer', plan.cut ?? plan.status);
        if (plan.cut === 'line') { stream.session?.destroy(); return; }
        if (plan.cut === 'stream') { stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR); return; }
        if (stream.destroyed) return;
        stream.respond({ ':status': plan.status, 'apns-id': String(headers['apns-id'] ?? '') });
        const { reason, timestamp } = plan;
        stream.end(plan.raw ?? (reason === undefined ? '' : JSON.stringify({ reason, ...(timestamp === undefined ? {} : { timestamp }) })));
      }, plan.delay);
    });
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  ports[side] = server.address().port;
}

const real = http2.connect;
http2.connect = function connect(authority, options, listener) {
  const opts = typeof options === 'function' ? {} : { ...options };
  const heard = typeof options === 'function' ? options : listener;
  let origin = String(authority?.href ?? authority);
  try { origin = new URL(origin).origin; } catch { /* kept as it is */ }
  const side = Object.keys(HOSTS).find((k) => HOSTS[k] === origin);
  const openNow = apple.sessions.filter((s) => s.side === side && !s.session.closed && !s.session.destroyed).length;
  note({ what: 'connect', side: side ?? null, origin, openNow, unsafe: ['rejectUnauthorized', 'checkServerIdentity', 'createConnection', 'ca', 'host'].filter((k) => k in opts && opts[k] !== true) });
  if (!side) throw Object.assign(new Error("stand-in: not one of Apple's two addresses"), { code: 'ENOTFOUND' });
  const keep = Object.fromEntries(['settings', 'maxSessionMemory', 'peerMaxConcurrentStreams'].filter((k) => k in opts).map((k) => [k, opts[k]]));
  const session = real.call(http2, `http://127.0.0.1:${ports[side]}`, keep, heard);
  apple.sessions.push({ side, session });
  return session;
};
/** Everything else that opens a line ends up here. */
const plug = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (Object.values(ports).includes(Number(o?.port)) && ['127.0.0.1', 'localhost'].includes(o?.host)) return plug.apply(this, args);
  note({ what: 'outside', to: `${o?.host ?? o?.path ?? o}:${o?.port ?? ''}` });
  process.nextTick(() => this.destroy(Object.assign(new Error('stand-in: no network'), { code: 'ENETUNREACH' })));
  return this;
};
globalThis.fetch = async (url) => { note({ what: 'outside', to: String(url?.url ?? url) }); throw new Error('stand-in: no network'); };
syncBuiltinESMExports();

/** The connections the function left open; then everything is closed for the next step. */
export function leftOpen() {
  const left = apple.sessions.filter((s) => !s.session.closed && !s.session.destroyed).map((s) => s.side);
  for (const s of apple.sessions) s.session.destroy();
  for (const s of lines) s.destroy();
  apple.sessions = [];
  return left;
}
