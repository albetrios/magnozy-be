// F25 (5 Dec): a tiny local stand-in for S3, for the magnozy-be TEST COPY only (port 3100 / magnozy_ti).
// Why: the test copy read S3 settings from magnozy-be's .env.local (placeholder bucket "your-bucket" with real keys),
// so every inbound-file-copy task called real AWS and failed (circuit breaker open). magnozy-be's upkeep re-adds a lost
// copy, so thousands of failing tasks filled the worker (25,800 re-adds in 5 min) and starved webhook intake.
// magnozy-be supports S3_ENDPOINT + S3_FORCE_PATH_STYLE (env-schema.ts:1140, :1146; s3-client-config.util.ts), so the
// test copy points at this stub (lib/env.js magnozyTestEnv). Nothing leaves this machine; files stay under
// mockgram/.s3-local/. No signature check (local test only, listens on 127.0.0.1).
//
// Path style: /<bucket>/<key>. PUT (incl. aws-chunked bodies and x-amz-copy-source copies), HEAD, GET, DELETE,
// and POST of a presigned form (field "key" + "file").
//   node mockgram/tools/s3-local.mjs [--port 4011]
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '.s3-local');
const argv = process.argv.slice(2);
const PORT = Number(argv.includes('--port') ? argv[argv.indexOf('--port') + 1] : 4011);
mkdirSync(ROOT, { recursive: true });

const stats = { put: 0, get: 0, head: 0, del: 0, copy: 0, post: 0, bad: 0 };

function pathOf(bucket, key) {
  const p = normalize(join(ROOT, bucket, key));
  if (!p.startsWith(ROOT)) throw new Error('bad key');
  return p;
}
const metaPath = (p) => `${p}.__meta.json`;

/** aws-chunked body: "<hex>[;chunk-signature=…]\r\n<data>\r\n … 0\r\n<trailers>\r\n\r\n". */
function decodeChunked(buf) {
  const out = [];
  let i = 0;
  for (;;) {
    const eol = buf.indexOf('\r\n', i);
    if (eol < 0) break;
    const size = parseInt(buf.subarray(i, eol).toString('latin1').split(';')[0], 16);
    if (!Number.isFinite(size) || size === 0) break;
    out.push(buf.subarray(eol + 2, eol + 2 + size));
    i = eol + 2 + size + 2;
  }
  return Buffer.concat(out);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    req.on('data', (d) => parts.push(d));
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

function save(p, body, contentType) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, body);
  const etag = `"${createHash('md5').update(body).digest('hex')}"`;
  const meta = { etag, contentType: contentType || 'application/octet-stream', size: body.length, at: new Date().toUTCString() };
  writeFileSync(metaPath(p), JSON.stringify(meta));
  return meta;
}
function readMeta(p) {
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(metaPath(p), 'utf8'));
  } catch {
    return { etag: '"0"', contentType: 'application/octet-stream', size: statSync(p).size, at: new Date().toUTCString() };
  }
}

const notFound = (res) => {
  res.writeHead(404, { 'content-type': 'application/xml' });
  res.end('<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>');
};

/** multipart/form-data (presigned POST): returns { fields, file }. */
function parseForm(buf, type) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/.exec(type || '');
  if (!m) return null;
  const boundary = Buffer.from(`--${m[1] || m[2]}`);
  const fields = {};
  let file = null;
  let i = buf.indexOf(boundary);
  while (i >= 0) {
    const start = i + boundary.length + 2;
    const next = buf.indexOf(boundary, start);
    if (next < 0) break;
    const part = buf.subarray(start, next - 2);
    const headEnd = part.indexOf('\r\n\r\n');
    const head = part.subarray(0, headEnd).toString('utf8');
    const data = part.subarray(headEnd + 4);
    const name = (/name="([^"]+)"/.exec(head) || [])[1];
    if (/filename=/.test(head)) file = { data, type: (/content-type:\s*([^\r\n]+)/i.exec(head) || [])[1] };
    else if (name) fields[name] = data.toString('utf8');
    i = next;
  }
  return { fields, file };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (url.pathname === '/__stats') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(stats));
    }
    const [, bucket, ...rest] = url.pathname.split('/').map((x) => decodeURIComponent(x));
    const key = rest.join('/');
    if (!bucket) {
      res.writeHead(200);
      return res.end();
    }
    if (req.method === 'POST' && !key) {
      const form = parseForm(await readBody(req), req.headers['content-type']);
      if (!form || !form.fields.key || !form.file) {
        stats.bad++;
        res.writeHead(400);
        return res.end();
      }
      stats.post++;
      const meta = save(pathOf(bucket, form.fields.key), form.file.data, form.fields['Content-Type'] || form.file.type);
      res.writeHead(204, { etag: meta.etag });
      return res.end();
    }
    const p = pathOf(bucket, key);
    if (req.method === 'PUT') {
      const src = req.headers['x-amz-copy-source'];
      if (src) {
        const s = decodeURIComponent(String(src).replace(/^\//, '').split('?')[0]);
        const [sb, ...sk] = s.split('/');
        const sp = pathOf(sb, sk.join('/'));
        const sm = readMeta(sp);
        await readBody(req);
        if (!sm) return notFound(res);
        stats.copy++;
        const meta = save(p, readFileSync(sp), req.headers['content-type'] || sm.contentType);
        res.writeHead(200, { 'content-type': 'application/xml' });
        return res.end(`<?xml version="1.0" encoding="UTF-8"?><CopyObjectResult><ETag>${meta.etag}</ETag><LastModified>${new Date().toISOString()}</LastModified></CopyObjectResult>`);
      }
      let body = await readBody(req);
      const enc = String(req.headers['content-encoding'] || '');
      const sha = String(req.headers['x-amz-content-sha256'] || '');
      if (/aws-chunked/.test(enc) || /^STREAMING-/.test(sha)) body = decodeChunked(body);
      stats.put++;
      const meta = save(p, body, req.headers['content-type']);
      res.writeHead(200, { etag: meta.etag });
      return res.end();
    }
    if (req.method === 'HEAD' || req.method === 'GET') {
      const meta = readMeta(p);
      if (!meta) return req.method === 'HEAD' ? (res.writeHead(404), res.end()) : notFound(res);
      req.method === 'HEAD' ? stats.head++ : stats.get++;
      res.writeHead(200, { 'content-type': meta.contentType, 'content-length': meta.size, etag: meta.etag, 'last-modified': meta.at });
      return res.end(req.method === 'GET' ? readFileSync(p) : undefined);
    }
    if (req.method === 'DELETE') {
      stats.del++;
      rmSync(p, { force: true });
      rmSync(metaPath(p), { force: true });
      res.writeHead(204);
      return res.end();
    }
    stats.bad++;
    res.writeHead(405);
    res.end();
  } catch (error) {
    stats.bad++;
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end(String(error?.message || error));
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`s3-local (test copy only) on http://127.0.0.1:${PORT}, files in ${ROOT}`));
