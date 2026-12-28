'use strict';
const net = require('net');
// Credential resolution, in order:
// 1. Environment variable (normal local/dev use: GEMINI_API_KEY / GROQ_API_KEY)
// 2. Muse custom-connector surrogate via the local authd socket
//    (custom.gemini / custom.groq). The surrogate is swapped for the real
//    key only on approved egress to the registered host; the real key is
//    never seen, printed, or stored by this app.
const cache = {};
function surrogate(credentialName) {
  if (cache[credentialName]) return Promise.resolve(cache[credentialName]);
  const socketPath = process.env.JARVIS_AUTHD_SOCK || '/run/hatch/auth/authd.sock';
  const body = JSON.stringify({ name: credentialName });
  const req = `POST /v1/credentials/surrogate HTTP/1.1\r\nHost: authd.local\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`;
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(socketPath);
    let raw = '';
    sock.setTimeout(5000, () => { sock.destroy(); reject(new Error('authd timeout')); });
    sock.on('connect', () => sock.write(req));
    sock.on('data', (d) => { raw += d; });
    sock.on('error', reject);
    sock.on('end', () => {
      try {
        const json = JSON.parse(raw.split('\r\n\r\n')[1]);
        const entry = (json.credentials || []).find((c) => c.name === 'access_token');
        if (!entry || !String(entry.surrogate).startsWith('hsurr:')) throw new Error('no surrogate');
        cache[credentialName] = entry.surrogate;
        resolve(entry.surrogate);
      } catch (e) { reject(e); }
    });
  });
}
async function apiKey(provider) {
  const env = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.GROQ_API_KEY;
  if (env) return env;
  return surrogate(`custom.${provider}`);
}
module.exports = { apiKey };
