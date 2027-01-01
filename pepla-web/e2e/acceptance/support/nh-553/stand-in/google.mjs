/**
 * NH-553: the stand-in Google, one small server on this machine for Google's three addresses. `fetch` is replaced before the function is loaded: a
 * request to one of the three goes to the server here with everything the function asked (its time limit included), and any other address stays
 * closed (support/nh-528/stand-in/apple.mjs). So nothing here can reach Google. Every request is written down on the timeline of AWS and Apple.
 * An answer: { status, json, raw, delay, hang: true (says nothing) or 'body' (starts and then says nothing), cut: true, land: rows that arrive with it }.
 */
import * as real from './real.mjs';
import '../../nh-528/stand-in/apple.mjs';
import { note } from '../../nh-528/stand-in/aws.mjs';

const http = process.getBuiltinModule('node:http');
const net = process.getBuiltinModule('node:net');
const WHERE = { 'sts.googleapis.com': 'first', 'iamcredentials.googleapis.com': 'second', 'fcm.googleapis.com': 'send' };
/** `first` and `second`: the two calls for the pass; `send`: how an alert is answered; `phones`: installation ID -> its own answer. */
export const google = { plan: {}, land: () => {} };
const open = new Map();
let asked = 0; let passes = 0;

const server = http.createServer((req, res) => {
  const entry = open.get(req.headers['x-nh553']);
  const over = (how) => { if (entry.done === undefined) { const e = note({ what: 'google-answer', call: entry.call, status: how }); entry.done = e.n; entry.ended = e.at; entry.status = how; } };
  res.on('close', () => over('dropped'));
  res.on('error', () => {});
  req.on('error', () => {});
  req.resume();
  req.on('end', () => {
    const pass = `${entry.call}-pass-${++passes}.nobody-may-log-this`;
    const good = { first: { access_token: pass, issued_token_type: 'urn:ietf:params:oauth:token-type:access_token', token_type: 'Bearer', expires_in: 3599 }, second: { accessToken: pass, expireTime: '2027-02-10T10:30:00Z' }, send: { name: `projects/x/messages/${passes}` } }[entry.call];
    const plan = { status: 200, delay: 5, ...google.plan[entry.call], ...(entry.call === 'send' ? google.plan.phones?.[entry.fid] : {}) };
    if (plan.hang === true) return;
    setTimeout(() => {
      if (plan.land) google.land(plan.land);
      if (plan.cut) { over('cut'); req.socket.destroy(); return; }
      if (res.destroyed) return;
      const text = plan.raw ?? JSON.stringify(plan.json ?? (plan.status === 200 ? good : { error: { code: plan.status, message: 'google-message-nobody-may-log' } }));
      if (plan.status === 200 && plan.raw === undefined && plan.json === undefined) entry.gave = pass;
      res.writeHead(plan.status, { 'content-type': 'application/json' });
      if (plan.hang === 'body') { res.write(text.slice(0, 5)); return; }
      over(plan.status);
      res.end(text);
    }, plan.delay);
  });
});
server.keepAliveTimeout = 60_000;
await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
const { port } = server.address();

const closed = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...args) {
  const o = Array.isArray(args[0]) ? args[0][0] : args[0];
  return (Number(o?.port) === port && o?.host === '127.0.0.1' ? real.connect : closed).apply(this, args);
};
const shut = globalThis.fetch;
globalThis.fetch = async function fetch(input, init = {}) {
  const from = input instanceof Request ? input : null;
  const url = new URL(from?.url ?? String(input));
  const call = url.protocol === 'https:' && url.port === '' ? WHERE[url.host] : undefined;
  if (!call) return shut(input, init);
  const headers = new Headers(init.headers ?? from?.headers);
  const body = init.body ?? (from?.body ? await from.text() : undefined);
  const entry = note({ what: 'google', call, method: init.method ?? from?.method ?? 'GET', url: url.href, headers: Object.fromEntries(headers), body: body === undefined ? undefined : String(body), clock: Date.now() });
  try { entry.fid = JSON.parse(entry.body).message?.fid; } catch { /* judged by world.ts */ }
  const id = String(++asked);
  open.set(id, entry);
  headers.set('x-nh553', id);
  return real.fetch(`http://127.0.0.1:${port}/`, { method: 'POST', headers, body: entry.body ?? '', signal: init.signal ?? from?.signal, redirect: 'error' });
};
