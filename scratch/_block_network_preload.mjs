// Preload (node --import) used by scratch/verify_no_live_firebase_in_tests.mjs.
//
// Refuses every outbound connection to a non-local host (fetch, http/https, http2 for gRPC,
// raw sockets) and appends what was attempted to the file named by NETBLOCK_LOG. A test run
// under it cannot sign in, write a household, or call any Google/Firebase endpoint, and the
// log shows whether it tried to.
import fs from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';

const LOG = process.env.NETBLOCK_LOG;
const isLocal = (host) => !host || /^(localhost|127\.|::1$|\[::1\]|0\.0\.0\.0)/i.test(String(host));
const record = (kind, target) => {
  if (LOG) fs.appendFileSync(LOG, `${kind} ${String(target).slice(0, 200)}\n`);
};
const hostOf = (value) => {
  try {
    return new URL(String(value)).hostname;
  } catch {
    return '';
  }
};

const originalFetch = globalThis.fetch;
if (typeof originalFetch === 'function') {
  globalThis.fetch = function blockedFetch(input, init) {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : String(input?.url || '');
    const host = hostOf(url);
    if (host && !isLocal(host)) {
      record('fetch', url);
      return Promise.reject(new TypeError(`network blocked in tests: ${host}`));
    }
    return originalFetch.call(this, input, init);
  };
}

for (const mod of [http, https]) {
  for (const method of ['request', 'get']) {
    const original = mod[method];
    mod[method] = function blockedRequest(...args) {
      const first = args[0];
      const host = typeof first === 'string' || first instanceof URL ? hostOf(first) : (first?.hostname || first?.host);
      if (!isLocal(host)) {
        record('http', host);
        throw new Error(`network blocked in tests: ${host}`);
      }
      return original.apply(this, args);
    };
  }
}

const originalHttp2Connect = http2.connect;
http2.connect = function blockedHttp2(authority, ...rest) {
  const host = typeof authority === 'string' ? hostOf(authority) || authority : (authority?.hostname || authority?.host);
  if (!isLocal(host)) {
    record('http2', host);
    throw new Error(`network blocked in tests: ${host}`);
  }
  return originalHttp2Connect.call(this, authority, ...rest);
};

const originalSocketConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function blockedConnect(...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === 'object' && first.path) return originalSocketConnect.apply(this, args);
  const host = first && typeof first === 'object' ? first.host : (typeof args[1] === 'string' ? args[1] : 'localhost');
  if (!isLocal(host)) {
    record('socket', host);
    const socket = this;
    process.nextTick(() => socket.destroy(new Error(`network blocked in tests: ${host}`)));
    return this;
  }
  return originalSocketConnect.apply(this, args);
};
