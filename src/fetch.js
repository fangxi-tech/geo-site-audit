// Safe HTTP fetcher with SSRF private-IP protection, bounded redirects, per-request deadline
// (covering response body), and size limits (zero dependencies, Node.js 20+).
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB
const DEFAULT_MAX_REDIRECTS = 6;

export function isPrivateOrReservedIp(ip) {
  const addr = String(ip || '').trim().toLowerCase();
  if (!addr) return true;
  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
  if (addr.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(addr.slice(7));
  }
  const family = isIP(addr);
  if (family === 4) {
    const parts = addr.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local / cloud metadata 169.254.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (family === 6) {
    if (addr === '::' || addr === '::1') return true;
    if (addr.startsWith('fc') || addr.startsWith('fd')) return true; // unique local fc00::/7
    if (/^fe[89ab]/.test(addr)) return true; // link-local fe80::/10
    if (addr.startsWith('ff')) return true; // multicast
    return false;
  }
  return true;
}

/**
 * Pick the text encoding of a response, in the order browsers use: a byte-order mark, then
 * `charset` in Content-Type, then a `<meta charset>` / `http-equiv` declaration near the top
 * of the document (ignoring HTML comments), else UTF-8.
 */
export function detectCharset(buffer, contentType = '') {
  // A BOM is authoritative: it wins even over a stale or wrong Content-Type charset.
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return 'utf-8';
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf-16le';
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf-16be';
  const fromHeader = /charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  // Prescan the head with comments removed, so `<!-- <meta charset="gbk"> -->` is not a declaration.
  const head = buffer.subarray(0, 2048).toString('latin1').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const fromMeta = /<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9_-]+)/i.exec(head)?.[1];
  return fromMeta ? fromMeta.toLowerCase() : 'utf-8';
}

/** Decode a body with its declared encoding (GBK, GB18030, Big5, Shift_JIS, ...); unknown labels fall back to UTF-8. */
export function decodeBody(buffer, contentType = '') {
  const charset = detectCharset(buffer, contentType);
  if (charset === 'utf-8' || charset === 'utf8') return { text: buffer.toString('utf8'), charset: 'utf-8' };
  try {
    return { text: new TextDecoder(charset).decode(buffer), charset };
  } catch {
    return { text: buffer.toString('utf8'), charset: 'utf-8' };
  }
}

export async function validateDestinationUrl(rawUrl, { allowPrivate = false } = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`Blocked non-HTTP(S) protocol: ${parsed.protocol}`);
  }
  if (allowPrivate) return parsed;

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error(`Blocked non-public host "${host}" (pass --allow-private to audit local hosts)`);
  }
  if (isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error(`Blocked non-public IP "${host}" (pass --allow-private to audit private networks)`);
    }
    return parsed;
  }

  let records;
  try {
    records = await lookup(host, { all: true });
  } catch (err) {
    throw new Error(`DNS lookup failed for "${host}": ${err.message}`);
  }
  if (!records.length) {
    throw new Error(`DNS lookup returned no addresses for "${host}"`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Blocked host "${host}" resolving to non-public IP ${rec.address} (pass --allow-private to allow)`);
    }
  }
  return parsed;
}

export async function fetchResource(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const allowPrivate = Boolean(options.allowPrivate);
  const userAgent = options.userAgent || 'geo-site-audit (+https://fangxi.tech/)';
  const accept = options.accept || 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5';

  const startedAt = Date.now();
  const redirectChain = [];
  let currentUrl = String(url);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs} ms`)), timeoutMs);

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      await validateDestinationUrl(currentUrl, { allowPrivate });

      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': userAgent,
          accept,
          'accept-encoding': 'gzip, deflate',
        },
      });

      const status = res.status;
      if (status >= 300 && status < 400) {
        const location = res.headers.get('location');
        if (!location) {
          return {
            ok: false,
            url: currentUrl,
            finalUrl: currentUrl,
            status,
            redirectChain,
            headers: headersToObject(res.headers),
            contentType: res.headers.get('content-type') || '',
            bodyBuffer: Buffer.alloc(0),
            bodyText: '',
            truncated: false,
            durationMs: Date.now() - startedAt,
            error: `Redirect ${status} without Location header`,
          };
        }
        const nextUrl = new URL(location, currentUrl).href;
        redirectChain.push({ from: currentUrl, to: nextUrl, status });
        // Drain body to release socket cleanly
        await res.arrayBuffer().catch(() => {});
        if (hop === maxRedirects) {
          return {
            ok: false,
            url: String(url),
            finalUrl: nextUrl,
            status,
            redirectChain,
            headers: headersToObject(res.headers),
            contentType: res.headers.get('content-type') || '',
            bodyBuffer: Buffer.alloc(0),
            bodyText: '',
            truncated: false,
            durationMs: Date.now() - startedAt,
            error: `Exceeded maximum redirect hops (${maxRedirects})`,
          };
        }
        currentUrl = nextUrl;
        continue;
      }

      const { buffer, truncated } = await readBoundedBody(res, maxBytes);
      const headers = headersToObject(res.headers);
      const contentType = res.headers.get('content-type') || '';
      const decoded = decodeBody(buffer, contentType);
      return {
        ok: status >= 200 && status < 300,
        url: String(url),
        finalUrl: currentUrl,
        status,
        redirectChain,
        headers,
        contentType,
        charset: decoded.charset,
        bodyBuffer: buffer,
        bodyText: decoded.text,
        truncated,
        durationMs: Date.now() - startedAt,
        error: null,
      };
    }
  } catch (err) {
    return {
      ok: false,
      url: String(url),
      finalUrl: currentUrl,
      status: null,
      redirectChain,
      headers: {},
      contentType: '',
      bodyBuffer: Buffer.alloc(0),
      bodyText: '',
      truncated: false,
      durationMs: Date.now() - startedAt,
      error: err?.message || String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function readBoundedBody(res, maxBytes) {
  if (!res.body) {
    return { buffer: Buffer.alloc(0), truncated: false };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      if (total + chunk.length > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) chunks.push(chunk.subarray(0, remaining));
        total = maxBytes;
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } finally {
    reader.releaseLock();
  }

  return { buffer: Buffer.concat(chunks, total), truncated };
}

function headersToObject(headers) {
  const out = {};
  for (const [k, v] of headers.entries()) {
    const key = k.toLowerCase();
    if (key in out) {
      out[key] = Array.isArray(out[key]) ? [...out[key], v] : [out[key], v];
    } else {
      out[key] = v;
    }
  }
  return out;
}

export function getHeaderValues(headers, name) {
  const raw = headers?.[name.toLowerCase()];
  if (!raw) return [];
  return Array.isArray(raw) ? raw : [raw];
}
