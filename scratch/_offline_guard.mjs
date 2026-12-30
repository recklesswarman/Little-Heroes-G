// Loaded into every test process by run_all_tests.js (through NODE_OPTIONS, so their child
// processes get it too): a test may only reach this computer. A connection anywhere else fails
// at once, before any name is looked up, the way it would with no internet.
import net from 'node:net';

const LOCAL = /^(localhost|127(\.\d+){3}|::1|0\.0\.0\.0|::)?$/i;
const connect = net.Socket.prototype.connect;

// connect(options) | connect(path) | connect(port, host); Node itself passes [options, cb].
function hostOf(args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (first && typeof first === 'object') return first.path ? '' : String(first.host || '');
  if (typeof first === 'string' && Number.isNaN(Number(first))) return ''; // a socket file
  return typeof args[1] === 'string' ? args[1] : '';
}

net.Socket.prototype.connect = function guardedConnect(...args) {
  const host = hostOf(args);
  if (LOCAL.test(host)) return connect.apply(this, args);
  const error = new Error(`Tests stay on this computer: refused a connection to ${host}`);
  error.code = 'TESTS_OFFLINE';
  process.nextTick(() => this.destroy(error));
  return this;
};

// A browser a test starts has its own network, which this guard cannot see: launch it with these.
export const OFFLINE_BROWSER_ARGS = ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];
