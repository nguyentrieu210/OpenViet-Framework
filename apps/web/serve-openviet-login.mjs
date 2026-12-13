import {createServer} from 'node:http';
import {openVietLogin} from './openviet-login.mjs';

// Run behind the site's TLS reverse proxy. Do not log headers, bodies or codes.
const origin = new URL(process.env.OVF_LOGIN_ORIGIN);
if (origin.protocol !== 'https:' || origin.origin !== process.env.OVF_LOGIN_ORIGIN) {
  throw Error('OVF_LOGIN_ORIGIN must be an HTTPS origin');
}
const adapter = openVietLogin({
  origin: origin.origin, issuer: origin.origin + '/auth/v1',
  connectHost: '127.0.0.1', clientId: 'openviet-framework',
  scopes: ['openid', 'profile', 'email', 'ovf_tenant'],
});
const server = createServer({requestTimeout:15000, headersTimeout:10000, maxHeaderSize:16384}, (req,res) => {
  adapter(req, res, () => res.writeHead(404).end()).catch(() => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
});
server.maxConnections = 64;
server.listen(Number(process.env.OVF_LOGIN_PORT || '29443'), '127.0.0.1');
process.on('SIGTERM', () => server.close(() => process.exit(0)));
