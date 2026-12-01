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

    if (path === '/sitemap.xml' && mode === 'sitemap-foreign-origin') {
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://other-host.example/docs/a/</loc></url>
  <url><loc>https://other-host.example/docs/b/</loc></url>
</urlset>`);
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

    const challengeHtml = '<!doctype html><html lang="en"><head><title>Just a moment...</title><meta name="robots" content="noindex,nofollow"></head><body><p>Verify you are human before continuing.</p></body></html>';
    if (path === '/waf-challenge-403/' || path === '/docs/waf-challenge-403/') {
      res.writeHead(403, { 'content-type': 'text/html; charset=utf-8', 'cf-mitigated': 'challenge' });
      res.end(challengeHtml);
      return;
    }
    if (path === '/challenge-200/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(challengeHtml);
      return;
    }
    if (path === '/plain-403/' || path === '/rate-limited-429/') {
      res.writeHead(path === '/plain-403/' ? 403 : 429, { 'content-type': 'text/plain' });
      res.end('refused');
      return;
    }
    if (path === '/canonical-elsewhere/' || path === '/canonical-query/' || path === '/hreflang-ok/' || path === '/hreflang-broken/') {
      const origin = `http://127.0.0.1:${server.address().port}`;
      const head = {
        '/canonical-elsewhere/': `<link rel="canonical" href="${origin}/docs/public/specs/">`,
        '/canonical-query/': `<link rel="canonical" href="${origin}/canonical-query/">`,
        '/hreflang-ok/': `<link rel="canonical" href="${origin}/hreflang-ok/"><link rel="alternate" hreflang="en" href="${origin}/hreflang-ok/"><link rel="alternate" hreflang="zh-CN" href="${origin}/zh/hreflang-ok/"><link rel="alternate" hreflang="x-default" href="${origin}/hreflang-ok/">`,
        '/hreflang-broken/': `<link rel="canonical" href="${origin}/hreflang-broken/"><link rel="alternate" hreflang="english" href="${origin}/en/"><link rel="alternate" hreflang="zh-CN" href="${origin}/zh/a/"><link rel="alternate" hreflang="zh-cn" href="${origin}/zh/b/">`,
      }[path];
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>Identity Fixture</title>${head}</head><body><main><h1>Page Identity Fixture</h1><p>This server-rendered fixture carries complete specifications, verified voltage parameters, certification numbers, and warranty terms in its initial HTML so that only the canonical and hreflang annotations under test differ between the fixture variants.</p></main></body></html>`);
      return;
    }
    if (path === '/empty-html/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('');
      return;
    }
    if (path === '/not-found-access-denied/' || path === '/error-captcha-500/') {
      res.writeHead(path === '/not-found-access-denied/' ? 404 : 500, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Access denied</title></head><body><p>Please solve the captcha to continue.</p></body></html>');
      return;
    }
    if (path === '/server-error-500/') {
      res.writeHead(500, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Internal Server Error</title></head><body><p>Something broke.</p></body></html>');
      return;
    }

    if (path === '/yoast-default/' || path === '/snippet-capped/') {
      const robotsMeta = path === '/yoast-default/'
        ? 'index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1'
        : 'index, follow, max-snippet:160';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head><title>Plugin Defaults</title><meta name="robots" content="${robotsMeta}"></head><body><main><h1>Plugin Default Robots Meta</h1><p>This server-rendered page ships the robots meta that popular SEO plugins emit by default, where max-snippet:-1 explicitly means that snippets are not limited at all, alongside complete product parameters, certification numbers, and warranty terms inside the initial HTML payload.</p><p data-nosnippet>Internal cookie notice that should stay out of snippets.</p></main></body></html>`);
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
    assert.equal(report.readiness.score, 25);
    assert.equal(report.readiness.status, 'blocked');
    assert.equal(report.readiness.lowestPage.cappedBy, 'MAIN_CONTENT');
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

function startRedirectServer(targetOrigin, { ownRobots = null } = {}) {
  // Simulates example.com -> www.example.com: every path 301s to another origin.
  // With `ownRobots`, the redirecting origin serves its own /robots.txt instead.
  const server = http.createServer((req, res) => {
    if (ownRobots !== null && req.url === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(ownRobots);
      return;
    }
    res.writeHead(301, { location: `${targetOrigin}${req.url}` });
    res.end();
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

test('max-snippet:-1 (unlimited), positive caps, and data-nosnippet do not count as snippet restrictions', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    for (const path of ['/yoast-default/', '/snippet-capped/']) {
      const io = createMemoryIO();
      const code = await runCli([`${srv.origin}${path}`, '--allow-private', '--json', '--fail-below', '100'], io);
      assert.equal(code, 0, path);
      const report = JSON.parse(io.getOut());
      assert.equal(report.readiness.score, 100, path);
      const ids = report.pages[0].findings.map(f => f.id);
      assert.ok(!ids.includes('INDEXING_SNIPPET_RESTRICTED'), path);
      assert.ok(ids.includes('INDEXING_ALLOW'), path);
      assert.deepEqual(report.pages[0].indexing.snippetRestrictions, []);
      assert.equal(report.pages[0].indexing.dataNosnippetCount, 1);
    }

    const capped = createMemoryIO();
    await runCli([`${srv.origin}/snippet-capped/`, '--allow-private', '--json'], capped);
    const cappedReport = JSON.parse(capped.getOut());
    assert.equal(cappedReport.pages[0].indexing.snippetLimits.length, 1);
    assert.ok(cappedReport.pages[0].findings.find(f => f.id === 'INDEXING_ALLOW').evidence.includes('max-snippet:160'));
  } finally {
    await srv.close();
  }
});

test('cross-origin redirect scopes sitemap discovery and sampling to the final origin', async () => {
  const srv = await startFixtureServer('healthy');
  const apex = await startRedirectServer(srv.origin);
  try {
    const io = createMemoryIO();
    const code = await runCli([`${apex.origin}/docs/public/specs/`, '--allow-private', '--sitemap-sample', '1', '--json'], io);
    assert.equal(code, 0);
    const report = JSON.parse(io.getOut());
    assert.equal(report.origin, apex.origin);
    assert.equal(report.siteOrigin, srv.origin);
    assert.equal(report.pages[0].finalUrl, `${srv.origin}/docs/public/specs/`);
    assert.equal(report.robotsTxt.url, `${srv.origin}/robots.txt`);
    assert.equal(report.sitemap.listedUrlCount, 2);
    assert.equal(report.sitemap.outOfScopeCount, 0);
    assert.equal(report.limits.sitemapSampleExecuted, 1);
    assert.equal(report.pages.length, 2);
    assert.ok(report.pages[1].url.startsWith(srv.origin));
    assert.ok(!report.siteFindings.some(f => f.id === 'SITEMAP_MISSING_OR_EMPTY' || f.id === 'SITEMAP_SAMPLE_EMPTY'));
    assert.equal(report.alternates.llmsTxt.url, `${srv.origin}/llms.txt`);
    // Robots policy of the serving origin still applies to the redirected page.
    const oaiSearch = report.pages[0].robots.matrix.find(b => b.token === 'OAI-SearchBot');
    assert.equal(oaiSearch.decision, 'allow');

    const blocked = createMemoryIO();
    await runCli([`${apex.origin}/docs/private/`, '--allow-private', '--json'], blocked);
    const blockedReport = JSON.parse(blocked.getOut());
    assert.equal(blockedReport.readiness.score, 0);
    assert.ok(blockedReport.pages[0].findings.some(f => f.id === 'ROBOTS_DISALLOW_AFTER_REDIRECT' || (f.id === 'ROBOTS_ALLOW' && f.severity === 'fail')));
  } finally {
    await apex.close();
    await srv.close();
  }
});

test('reports SITEMAP_SAMPLE_EMPTY when --sitemap-sample is requested but nothing can be sampled', async () => {
  const srv = await startFixtureServer('sitemap-foreign-origin');
  try {
    const io = createMemoryIO();
    const code = await runCli([`${srv.origin}/docs/public/specs/`, '--allow-private', '--sitemap-sample', '2', '--json'], io);
    assert.equal(code, 0);
    const report = JSON.parse(io.getOut());
    assert.equal(report.limits.sitemapSampleRequested, 2);
    assert.equal(report.limits.sitemapSampleExecuted, 0);
    assert.equal(report.sitemap.outOfScopeCount, 2);
    const sampleEmpty = report.siteFindings.find(f => f.id === 'SITEMAP_SAMPLE_EMPTY');
    assert.ok(sampleEmpty);
    assert.equal(sampleEmpty.severity, 'warn');
    const missing = report.siteFindings.find(f => f.id === 'SITEMAP_MISSING_OR_EMPTY');
    assert.ok(missing.evidence.includes('different scheme or host'));

    // Without --sitemap-sample the extra finding stays silent.
    const quiet = createMemoryIO();
    await runCli([`${srv.origin}/docs/public/specs/`, '--allow-private', '--json'], quiet);
    assert.ok(!JSON.parse(quiet.getOut()).siteFindings.some(f => f.id === 'SITEMAP_SAMPLE_EMPTY'));
  } finally {
    await srv.close();
  }
});

test('bot mitigation served to the audit user-agent leaves the score undetermined instead of blocked', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const expectations = [
      ['/waf-challenge-403/', 'PROBABLE_CHALLENGE_PAGE'],
      ['/challenge-200/', 'PROBABLE_CHALLENGE_PAGE'],
      ['/plain-403/', 'AUDIT_FETCH_BLOCKED'],
      ['/rate-limited-429/', 'AUDIT_FETCH_BLOCKED'],
    ];
    for (const [path, findingId] of expectations) {
      const io = createMemoryIO();
      const code = await runCli([`${srv.origin}${path}`, '--allow-private', '--json', '--fail-below', '50'], io);
      assert.equal(code, 2, path); // inconclusive gate, not a confirmed failure
      const report = JSON.parse(io.getOut());
      assert.equal(report.readiness.score, null, path);
      assert.equal(report.readiness.status, 'undetermined', path);
      const page = report.pages[0];
      assert.equal(page.readiness.unknownCheck, 'HTTP_DELIVERY', path);
      const finding = page.findings.find(f => f.id === findingId);
      assert.ok(finding, path);
      assert.equal(finding.severity, 'warn', path);
      assert.ok(finding.evidence.includes('does not prove that OAI-SearchBot is blocked'), path);
      // The challenge page's own noindex meta must not be reported as the site's indexing policy.
      assert.ok(!page.findings.some(f => f.severity === 'fail'), path);
      assert.ok(!page.findings.some(f => f.id === 'INDEXING_NOINDEX' || f.id === 'HTTP_NON_2XX'), path);
      assert.ok(page.http.auditMitigation, path);
    }
  } finally {
    await srv.close();
  }
});

test('confirmed failures stay confirmed: 5xx responses and robots blocks still score 0', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const down = createMemoryIO();
    const downCode = await runCli([`${srv.origin}/server-error-500/`, '--allow-private', '--json', '--fail-below', '50'], down);
    assert.equal(downCode, 1);
    const downReport = JSON.parse(down.getOut());
    assert.equal(downReport.readiness.score, 0);
    assert.ok(downReport.pages[0].findings.some(f => f.id === 'HTTP_NON_2XX' && f.severity === 'fail'));

    // robots.txt disallows /docs/ for OAI-SearchBot: that block is confirmed even though the
    // audit request itself was challenged.
    const both = createMemoryIO();
    const bothCode = await runCli([`${srv.origin}/docs/waf-challenge-403/`, '--allow-private', '--json', '--fail-below', '50'], both);
    assert.equal(bothCode, 1);
    const bothReport = JSON.parse(both.getOut());
    assert.equal(bothReport.readiness.score, 0);
    assert.equal(bothReport.readiness.lowestPage.blocker, 'ROBOTS_ALLOW');
  } finally {
    await srv.close();
  }
});

test('an empty 200 HTML response is reported as thin content instead of crashing the audit', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const io = createMemoryIO();
    const code = await runCli([`${srv.origin}/empty-html/`, '--allow-private', '--json'], io);
    assert.equal(code, 0, io.getErr());
    const report = JSON.parse(io.getOut());
    const page = report.pages[0];
    assert.equal(page.readability.units, 0);
    assert.ok(page.findings.some(f => f.id === 'THIN_INITIAL_HTML' && f.severity === 'warn'));
    assert.equal(report.readiness.score, 87.5);
  } finally {
    await srv.close();
  }
});

test('challenge-like wording on a 404 or 5xx error page stays a confirmed delivery failure', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    for (const path of ['/not-found-access-denied/', '/error-captcha-500/']) {
      const io = createMemoryIO();
      const code = await runCli([`${srv.origin}${path}`, '--allow-private', '--json', '--fail-below', '50'], io);
      assert.equal(code, 1, path);
      const report = JSON.parse(io.getOut());
      assert.equal(report.readiness.score, 0, path);
      assert.ok(report.pages[0].findings.some(f => f.id === 'HTTP_NON_2XX' && f.severity === 'fail'), path);
      assert.ok(!report.pages[0].findings.some(f => f.id === 'PROBABLE_CHALLENGE_PAGE'), path);
    }
  } finally {
    await srv.close();
  }
});

test('a challenged redirect target still gets its robots.txt checked and still defines the site origin', async () => {
  const srv = await startFixtureServer('healthy');
  // The redirecting origin allows everything; only the serving origin disallows /docs/.
  const apex = await startRedirectServer(srv.origin, { ownRobots: 'User-agent: *\nAllow: /\n' });
  try {
    // Final origin disallows the path for OAI-SearchBot: confirmed blocker despite the 403 challenge.
    const blocked = createMemoryIO();
    const blockedCode = await runCli([`${apex.origin}/docs/waf-challenge-403/`, '--allow-private', '--json', '--fail-below', '50'], blocked);
    assert.equal(blockedCode, 1);
    const blockedReport = JSON.parse(blocked.getOut());
    assert.equal(blockedReport.readiness.score, 0);
    assert.equal(blockedReport.readiness.lowestPage.blocker, 'ROBOTS_ALLOW');
    assert.ok(blockedReport.pages[0].findings.some(f => f.id === 'ROBOTS_DISALLOW_AFTER_REDIRECT'));

    // Final origin allows the path: undetermined, and sitemap scope still follows the redirect.
    const challenged = createMemoryIO();
    const challengedCode = await runCli([`${apex.origin}/waf-challenge-403/`, '--allow-private', '--sitemap-sample', '1', '--json'], challenged);
    assert.equal(challengedCode, 0);
    const report = JSON.parse(challenged.getOut());
    assert.equal(report.pages[0].readiness.score, null);
    assert.equal(report.siteOrigin, srv.origin);
    assert.equal(report.sitemap.listedUrlCount, 2);
    assert.equal(report.sitemap.outOfScopeCount, 0);
    assert.equal(report.limits.sitemapSampleExecuted, 1);
    assert.ok(!report.siteFindings.some(f => f.id === 'SITEMAP_SAMPLE_EMPTY'));
  } finally {
    await apex.close();
    await srv.close();
  }
});

test('flags a canonical that points at another page, but not one that only drops the query string', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const elsewhere = createMemoryIO();
    await runCli([`${srv.origin}/canonical-elsewhere/`, '--allow-private', '--json'], elsewhere);
    const elsewhereReport = JSON.parse(elsewhere.getOut());
    const finding = elsewhereReport.pages[0].findings.find(f => f.id === 'CANONICAL_POINTS_ELSEWHERE');
    assert.ok(finding);
    assert.equal(finding.severity, 'warn');
    assert.equal(elsewhereReport.readiness.score, 100); // advisory: outside the four core checks

    const query = createMemoryIO();
    await runCli([`${srv.origin}/canonical-query/?utm_source=newsletter`, '--allow-private', '--json'], query);
    const ids = JSON.parse(query.getOut()).pages[0].findings.map(f => f.id);
    assert.ok(!ids.includes('CANONICAL_POINTS_ELSEWHERE'));
    assert.ok(!ids.includes('CANONICAL_MISSING'));
  } finally {
    await srv.close();
  }
});

test('validates hreflang syntax, one URL per code, and the self-reference', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const ok = createMemoryIO();
    await runCli([`${srv.origin}/hreflang-ok/`, '--allow-private', '--json'], ok);
    assert.ok(!JSON.parse(ok.getOut()).pages[0].findings.some(f => f.id === 'HREFLANG_INCONSISTENT'));

    const broken = createMemoryIO();
    await runCli([`${srv.origin}/hreflang-broken/`, '--allow-private', '--json'], broken);
    const finding = JSON.parse(broken.getOut()).pages[0].findings.find(f => f.id === 'HREFLANG_INCONSISTENT');
    assert.ok(finding);
    assert.ok(finding.evidence.includes('invalid language code(s): english'));
    assert.ok(finding.evidence.includes('more than one URL: zh-cn'));
    assert.ok(finding.evidence.includes('missing self-reference'));

    // Pages without hreflang annotations are not nagged about them.
    const none = createMemoryIO();
    await runCli([`${srv.origin}/docs/public/specs/`, '--allow-private', '--json'], none);
    assert.ok(!JSON.parse(none.getOut()).pages[0].findings.some(f => f.id === 'HREFLANG_INCONSISTENT'));
  } finally {
    await srv.close();
  }
});

test('--bot is resolved against the catalog: case-insensitive, typos and non-search bots are flagged', async () => {
  const srv = await startFixtureServer('healthy');
  try {
    const run = async bot => {
      const io = createMemoryIO();
      await runCli([`${srv.origin}/docs/public/specs/`, '--allow-private', '--bot', bot, '--json'], io);
      return JSON.parse(io.getOut());
    };

    const lower = await run('oai-searchbot');
    assert.equal(lower.evaluatedBot, 'OAI-SearchBot');
    assert.deepEqual(lower.evaluatedBotInfo, { known: true, vendor: 'OpenAI', purpose: 'search' });
    assert.ok(!lower.siteFindings.some(f => f.id.startsWith('EVALUATED_BOT_')));

    const typo = await run('OAI-SearchBott');
    assert.equal(typo.evaluatedBotInfo.known, false);
    assert.ok(typo.siteFindings.some(f => f.id === 'EVALUATED_BOT_UNKNOWN' && f.severity === 'warn'));

    const training = await run('gptbot');
    assert.equal(training.evaluatedBot, 'GPTBot');
    assert.equal(training.readiness.score, 0); // the fixture robots.txt disallows GPTBot
    assert.ok(training.siteFindings.some(f => f.id === 'EVALUATED_BOT_NOT_SEARCH'));
  } finally {
    await srv.close();
  }
});
