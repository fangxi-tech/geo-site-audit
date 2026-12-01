import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { parseSitemapXml, discoverSitemaps, deterministicSampleUrls } from '../src/sitemap.js';

test('parses namespaced urlset and XML-escaped URLs', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sm:urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sm:url><sm:loc>https://example.com/a?x=1&amp;y=2</sm:loc><sm:lastmod>2026-12-01</sm:lastmod></sm:url>
</sm:urlset>`;
  const parsed = parseSitemapXml(xml);
  assert.equal(parsed.kind, 'urlset');
  assert.equal(parsed.urls[0].loc, 'https://example.com/a?x=1&y=2');
});

test('discoverSitemaps handles sitemapindex, gzipped child, cycles, and deterministic prefix sampling', async () => {
  const indexXml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-pages.xml.gz</loc></sitemap>
  <sitemap><loc>https://example.com/sitemap.xml</loc></sitemap>
</sitemapindex>`;
  const childXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/blog/post-1</loc></url>
  <url><loc>https://example.com/blog/post-2</loc></url>
  <url><loc>https://example.com/products/p1</loc></url>
  <url><loc>https://example.com/docs/d1</loc></url>
</urlset>`;

  const gzChild = gzipSync(Buffer.from(childXml, 'utf8'));
  const fetcher = async url => {
    if (url === 'https://example.com/sitemap.xml') {
      return { ok: true, status: 200, bodyBuffer: Buffer.from(indexXml, 'utf8'), bodyText: indexXml };
    }
    if (url === 'https://example.com/sitemap-pages.xml.gz') {
      return { ok: true, status: 200, bodyBuffer: gzChild, bodyText: '' };
    }
    return { ok: false, status: 404, bodyBuffer: Buffer.alloc(0), bodyText: '' };
  };

  const res = await discoverSitemaps({ origin: 'https://example.com', declaredSitemaps: ['https://example.com/sitemap.xml'], fetcher });
  assert.equal(res.readCount, 2);
  assert.equal(res.urls.length, 4);
  assert.equal(res.cyclesDetected, 1);

  const sampled = deterministicSampleUrls(res.urls, 3);
  assert.deepEqual(sampled, [
    'https://example.com/blog/post-1',
    'https://example.com/docs/d1',
    'https://example.com/products/p1',
  ]);
});

test('discoverSitemaps flags leaked localhost URLs on production origins', async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>http://localhost:3000/secret-draft</loc></url>
  <url><loc>https://example.com/public</loc></url>
</urlset>`;
  const fetcher = async () => ({ ok: true, status: 200, bodyBuffer: Buffer.from(xml, 'utf8'), bodyText: xml });
  const res = await discoverSitemaps({ origin: 'https://example.com', declaredSitemaps: ['https://example.com/sitemap.xml'], fetcher });
  assert.deepEqual(res.localhostUrls, ['http://localhost:3000/secret-draft']);
  assert.equal(res.urls.length, 1);
});
