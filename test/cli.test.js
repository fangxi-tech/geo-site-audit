import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { runCli } from '../src/cli.js';

function createMemoryIO() {
  let out = '';
  let err = '';
  return {
    stdout: { write(chunk) { out += chunk; } },
    stderr: { write(chunk) { err += chunk; } },
    getOut: () => out,
    getErr: () => err,
  };
}

function startFixtureServer(mode = 'healthy') {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const path = url.pathname;

    if (path === '/robots.txt') {
      if (mode === 'robots-503') {
        res.writeHead(503, { 'content-type': 'text/plain' });
        res.end('Service Unavailable');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end([
        'User-agent: OAI-SearchBot',
        'Allow: /docs/public/',
        'Disallow: /docs/',
        '',
        'User-agent: GPTBot',
        'Disallow: /',
        '',
        'User-agent: *',
        'Allow: /',
        `Sitemap: http://127.0.0.1:${server.address().port}/sitemap.xml`,
      ].join('\n'));
      return;
    }

    if (path === '/sitemap.xml') {
      const origin = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${origin}/docs/public/specs/</loc><lastmod>2026-12-01</lastmod></url>
  <url><loc>${origin}/spa-only/</loc></url>
</urlset>`);
      return;
    }

    if (path === '/llms.txt') {
      if (mode === 'llms-html-fallback') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><html><body><div id="root"></div></body></html>');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('# Example Docs\n- [Specs](https://example.com/docs/public/specs/)\n');
      return;
    }

    if (path === '/llms-full.txt') {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }

    if (path === '/spa-only/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="en"><head><title>SPA</title></head><body><div id="root"></div><noscript>Please enable JavaScript</noscript></body></html>');
      return;
    }

    if (path === '/docs/private/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="en"><head><title>Private</title></head><body><main><h1>Internal Spec</h1><p>Internal notes.</p></main></body></html>');
      return;
    }

    if (path === '/x-robots-bing-only/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'x-robots-tag': 'googlebot: noindex, oai-searchbot: index',
      });
      res.end('<!doctype html><html lang="en"><head><title>Scoped X-Robots</title></head><body><main><h1>Scoped Robots Policy</h1><p>This public engineering guide ships complete server-rendered specifications, verified voltage parameters, certification numbers, and warranty documentation directly in the initial HTML payload. It explicitly sets a googlebot-only noindex directive via X-Robots-Tag while remaining fully indexable for OAI-SearchBot and other search engines.</p></main></body></html>');
      return;
    }

    if (path === '/x-robots-max-snippet/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'x-robots-tag': 'max-snippet: 0',
      });
      res.end('<!doctype html><html lang="en"><head><title>Max Snippet</title></head><body><main><h1>Snippet Limited</h1><p>This full server-rendered engineering specification document contains verified product parameters, pricing scope, and compliance details directly inside initial HTML, while declaring max-snippet: 0 in X-Robots-Tag so the parser must recognize max-snippet as a directive rather than a bot token name.</p></main></body></html>');
      return;
    }

    // Default golden public page (/docs/public/specs/)
    const origin = `http://127.0.0.1:${server.address().port}`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Model X1 Specifications — Example</title>
  <meta name="description" content="Verified hardware specifications for Model X1.">
  <link rel="canonical" href="${origin}/docs/public/specs/">
  <script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'Model X1 Espresso Machine',
    description: '110-120V compact home espresso machine with UL certification.',
  })}</script>
</head>
<body>
  <main>
    <h1>Model X1 Specifications</h1>
    <time datetime="2026-12-01">Updated 2026-12-01</time>
    <p>Model X1 is a compact 15-bar home espresso machine engineered for North American 110-120V outlets, featuring PID temperature control, UL listing, and a two-year parts warranty. Every parameter in the table below matches the current shipping revision and supersedes earlier prototypes.</p>
    <table>
      <caption>Hardware Specifications</caption>
      <thead><tr><th>Parameter</th><th>Value</th></tr></thead>
      <tbody>
        <tr><td>Voltage</td><td>110-120V / 60Hz</td></tr>
        <tr><td>Certification</td><td>UL / FCC</td></tr>
      </tbody>
    </table>
    <a href="https://www.rfc-editor.org/rfc/rfc9309.html">RFC 9309 Reference</a>
  </main>
</body>
</html>`);
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        origin: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise(r => server.close(r)),
      });
    });
  });
}

test('CLI blocks loopback/private IP by default for SSRF protection', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const io = createMemoryIO();
    const code = await runCli([`${srv.origin}/docs/public/specs/`, '--json', '--fail-below', '50'], io);
    assert.equal(code, 1);
    const report = JSON.parse(io.getOut());
    assert.equal(report.readiness.score, 0);
    assert.ok(report.pages[0].findings.some(f => f.id === 'HTTP_FETCH_ERROR' && f.evidence.includes('--allow-private')));
  } finally {
    await srv.close();
  }
});

test('CLI audits golden public page: 100/100 score even with GPTBot blocked', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const io = createMemoryIO();
    const code = await runCli([`${srv.origin}/docs/public/specs/`, '--allow-private', '--json', '--fail-below', '90'], io);
    assert.equal(code, 0);
    const report = JSON.parse(io.getOut());
    assert.equal(report.schemaVersion, '1.0.0');
    assert.equal(report.readiness.score, 100);
    const gptBot = report.pages[0].robots.matrix.find(b => b.token === 'GPTBot');
    const oaiSearch = report.pages[0].robots.matrix.find(b => b.token === 'OAI-SearchBot');
    assert.equal(gptBot.decision, 'disallow');
    assert.equal(oaiSearch.decision, 'allow');
    assert.equal(report.alternates.llmsTxt.state, 'present');
  } finally {
    await srv.close();
  }
});

test('CLI isolates X-Robots-Tag bot scopes and parses max-snippet: 0 as directive', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const io1 = createMemoryIO();
    const code1 = await runCli([`${srv.origin}/x-robots-bing-only/`, '--allow-private', '--bot', 'OAI-SearchBot', '--json'], io1);
    assert.equal(code1, 0);
    const r1 = JSON.parse(io1.getOut());
    assert.equal(r1.readiness.score, 100);

    const io2 = createMemoryIO();
    const code2 = await runCli([`${srv.origin}/x-robots-bing-only/`, '--allow-private', '--bot', 'Googlebot', '--json'], io2);
    assert.equal(code2, 0);
    const r2 = JSON.parse(io2.getOut());
    assert.equal(r2.readiness.score, 0);

    const io3 = createMemoryIO();
    const code3 = await runCli([`${srv.origin}/x-robots-max-snippet/`, '--allow-private', '--bot', 'OAI-SearchBot', '--json'], io3);
    assert.equal(code3, 0);
    const r3 = JSON.parse(io3.getOut());
    assert.equal(r3.readiness.score, 87.5);
    assert.ok(r3.pages[0].findings.some(f => f.id === 'INDEXING_SNIPPET_RESTRICTED'));
  } finally {
    await srv.close();
  }
});

test('CLI fails threshold (exit 1) when target path is disallowed by robots.txt', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const io = createMemoryIO();
    const code = await runCli([`${srv.origin}/docs/private/`, '--allow-private', '--json', '--fail-below', '50'], io);
    assert.equal(code, 1);
    const report = JSON.parse(io.getOut());
    assert.equal(report.readiness.score, 0);
    assert.equal(report.readiness.lowestPage.blocker, 'ROBOTS_ALLOW');
  } finally {
    await srv.close();
  }
});

test('CLI exits 2 when robots.txt returns 503 and --fail-below is requested (undetermined score)', async () => {
  const srv = await startFixtureServer('robots-503');
  try {
    const io = createMemoryIO();
    const code = await runCli([`${srv.origin}/docs/public/specs/`, '--allow-private', '--json', '--fail-below', '80'], io);
    assert.equal(code, 2);
    const report = JSON.parse(io.getOut());
    assert.equal(report.readiness.score, null);
    assert.equal(report.readiness.status, 'undetermined');
  } finally {
    await srv.close();
  }
});

test('CLI detects HTML fallback masquerading as /llms.txt and flags SPA page in sitemap sample', async () => {
  const srv = await startFixtureServer('llms-html-fallback');
  try {
    const io = createMemoryIO();
    const code = await runCli([`${srv.origin}/docs/public/specs/`, '--allow-private', '--sitemap-sample', '1', '--json', '--fail-below', '85'], io);
    assert.equal(code, 1);
    const report = JSON.parse(io.getOut());
    assert.equal(report.alternates.llmsTxt.state, 'invalid');
    assert.equal(report.pages.length, 2);
    assert.equal(report.readiness.score, 75);
    assert.ok(report.readiness.lowestPage.url.endsWith('/spa-only/'));
  } finally {
    await srv.close();
  }
});

test('CLI rejects invalid flags with exit code 2', async () => {
  const io = createMemoryIO();
  const code = await runCli(['https://example.com', '--json', '--md'], io);
  assert.equal(code, 2);
  assert.ok(io.getErr().includes('Cannot combine'));
});
