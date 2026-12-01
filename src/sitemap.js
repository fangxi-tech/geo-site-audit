// Bounded XML sitemap discovery & deterministic prefix-balanced sampler (zero dependencies).
// Handles <urlset>, <sitemapindex>, XML namespaces, escaped URLs, gzip (.gz), and cycle detection.

import { gunzipSync } from 'node:zlib';
import { decodeEntities } from './html.js';

const MAX_SITEMAP_DOCS = 8;
const MAX_RECURSION_DEPTH = 2;
const MAX_DECOMPRESSED_BYTES = 4 * 1024 * 1024; // 4 MiB
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '[::1]']);

function extractTagBlocks(xml, localTag) {
  const re = new RegExp(`<(?:[a-z0-9_-]+:)?${localTag}\\b[^>]*>([\\s\\S]*?)</(?:[a-z0-9_-]+:)?${localTag}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function extractFirstTagText(fragment, localTag) {
  const re = new RegExp(`<(?:[a-z0-9_-]+:)?${localTag}\\b[^>]*>([\\s\\S]*?)</(?:[a-z0-9_-]+:)?${localTag}>`, 'i');
  const m = re.exec(fragment);
  return m ? decodeEntities(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim() : '';
}

export function parseSitemapXml(xmlText) {
  const trimmed = String(xmlText ?? '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { kind: 'invalid', error: 'Empty sitemap document', urls: [], childSitemaps: [] };

  if (/^\s*<!doctype\s+html|^\s*<html\b/i.test(trimmed)) {
    return { kind: 'invalid', error: 'Returned HTML instead of XML sitemap', urls: [], childSitemaps: [] };
  }

  const isIndex = /<(?:[a-z0-9_-]+:)?sitemapindex\b/i.test(trimmed);
  const isUrlset = /<(?:[a-z0-9_-]+:)?urlset\b/i.test(trimmed);
  if (!isIndex && !isUrlset) {
    return { kind: 'invalid', error: 'XML root is neither <urlset> nor <sitemapindex>', urls: [], childSitemaps: [] };
  }

  if (isIndex) {
    const childSitemaps = extractTagBlocks(trimmed, 'sitemap')
      .map(block => ({
        loc: extractFirstTagText(block, 'loc'),
        lastmod: extractFirstTagText(block, 'lastmod'),
      }))
      .filter(item => item.loc);
    return { kind: 'sitemapindex', urls: [], childSitemaps };
  }

  const urls = extractTagBlocks(trimmed, 'url')
    .map(block => ({
      loc: extractFirstTagText(block, 'loc'),
      lastmod: extractFirstTagText(block, 'lastmod'),
    }))
    .filter(item => item.loc);
  return { kind: 'urlset', urls, childSitemaps: [] };
}

function decodeSitemapPayload(res) {
  const buf = res.bodyBuffer || Buffer.from(res.bodyText || '', 'utf8');
  // Detect gzip magic bytes (0x1f 0x8b)
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      const inflated = gunzipSync(buf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
      return { ok: true, xml: inflated.toString('utf8') };
    } catch (err) {
      return { ok: false, error: `Gzip decompression failed or exceeded byte limit: ${err.message}` };
    }
  }
  return { ok: true, xml: buf.toString('utf8') };
}

/**
 * Deterministically sample up to `limit` URLs balanced across first-level path prefixes.
 */
export function deterministicSampleUrls(urls, limit, excludeSet = new Set()) {
  if (!limit || limit <= 0) return [];
  const buckets = new Map();
  const seen = new Set();

  for (const item of urls) {
    const loc = typeof item === 'string' ? item : item.loc;
    if (!loc || seen.has(loc) || excludeSet.has(loc)) continue;
    seen.add(loc);
    let prefix = '/';
    try {
      const u = new URL(loc);
      const seg = u.pathname.split('/').filter(Boolean)[0];
      prefix = seg ? `/${seg}/` : '/';
    } catch {
      continue;
    }
    if (!buckets.has(prefix)) buckets.set(prefix, []);
    buckets.get(prefix).push(loc);
  }

  const prefixes = [...buckets.keys()].sort();
  for (const p of prefixes) buckets.get(p).sort();

  const sampled = [];
  let round = 0;
  while (sampled.length < limit) {
    let progressed = false;
    for (const p of prefixes) {
      const list = buckets.get(p);
      if (round < list.length) {
        sampled.push(list[round]);
        progressed = true;
        if (sampled.length >= limit) break;
      }
    }
    if (!progressed) break;
    round += 1;
  }
  return sampled;
}

export async function discoverSitemaps({
  origin,
  declaredSitemaps = [],
  fetcher,
  sameOriginOnly = true,
  maxDocs = MAX_SITEMAP_DOCS,
  maxDepth = MAX_RECURSION_DEPTH,
}) {
  const queue = [];
  const discovered = new Set();

  for (const item of declaredSitemaps) {
    const u = typeof item === 'string' ? item : item.url;
    if (u && !discovered.has(u)) {
      discovered.add(u);
      queue.push({ url: u, depth: 0, source: 'robots.txt' });
    }
  }
  if (queue.length === 0) {
    const fallback = `${origin}/sitemap.xml`;
    discovered.add(fallback);
    queue.push({ url: fallback, depth: 0, source: 'default-fallback' });
  }

  const originIsLoopback = LOOPBACK_HOSTS.has(new URL(origin).hostname);
  const visited = new Set();
  const documents = [];
  const allUrls = [];
  const invalidUrls = [];
  const localhostUrls = [];
  const outOfScopeBranches = [];
  let cyclesDetected = 0;
  let truncatedBranches = 0;

  while (queue.length > 0 && documents.length < maxDocs) {
    const current = queue.shift();
    if (visited.has(current.url)) {
      cyclesDetected += 1;
      continue;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(current.url);
    } catch {
      documents.push({ url: current.url, status: 'invalid-url', error: 'Malformed sitemap URL' });
      continue;
    }
    if (sameOriginOnly && parsedUrl.origin !== origin) {
      outOfScopeBranches.push(current.url);
      continue;
    }

    visited.add(current.url);
    const res = await fetcher(current.url, { accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5' });
    if (!res.ok) {
      documents.push({
        url: current.url,
        source: current.source,
        status: res.status ?? 'network-error',
        kind: 'unavailable',
        error: res.error || `HTTP ${res.status}`,
      });
      continue;
    }

    const decoded = decodeSitemapPayload(res);
    if (!decoded.ok) {
      documents.push({ url: current.url, source: current.source, status: res.status, kind: 'invalid', error: decoded.error });
      continue;
    }

    const parsed = parseSitemapXml(decoded.xml);
    if (parsed.kind === 'invalid') {
      documents.push({ url: current.url, source: current.source, status: res.status, kind: 'invalid', error: parsed.error });
      continue;
    }

    documents.push({
      url: current.url,
      source: current.source,
      status: res.status,
      kind: parsed.kind,
      urlCount: parsed.urls.length,
      childCount: parsed.childSitemaps.length,
    });

    if (parsed.kind === 'sitemapindex') {
      if (current.depth >= maxDepth) {
        truncatedBranches += parsed.childSitemaps.length;
      } else {
        for (const child of parsed.childSitemaps) {
          if (visited.has(child.loc)) {
            cyclesDetected += 1;
            continue;
          }
          if (!discovered.has(child.loc)) {
            discovered.add(child.loc);
            queue.push({ url: child.loc, depth: current.depth + 1, source: current.url });
          }
        }
      }
    } else {
      for (const entry of parsed.urls) {
        try {
          const u = new URL(entry.loc);
          if (!originIsLoopback && LOOPBACK_HOSTS.has(u.hostname)) {
            localhostUrls.push(entry.loc);
            continue;
          }
          if (sameOriginOnly && u.origin !== origin) {
            outOfScopeBranches.push(entry.loc);
            continue;
          }
          allUrls.push(entry);
        } catch {
          invalidUrls.push(entry.loc);
        }
      }
    }
  }

  if (queue.length > 0) {
    truncatedBranches += queue.length;
  }

  return {
    discoveredCount: discovered.size,
    readCount: documents.length,
    documents,
    urls: allUrls,
    invalidUrls,
    localhostUrls,
    outOfScopeCount: outOfScopeBranches.length,
    cyclesDetected,
    truncatedBranches,
  };
}
