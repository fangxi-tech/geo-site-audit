import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTextReport, formatMarkdownReport, formatJsonReport } from '../src/report.js';

function finding(overrides = {}) {
  return {
    id: 'ROBOTS_ALLOW',
    category: 'access',
    severity: 'pass',
    url: 'https://example.com/',
    summary: 'Robots policy allows OAI-SearchBot',
    evidence: 'User-agent: * -> Allow: / (line 2)',
    remediation: 'No change required for search crawling access.',
    docsAnchor: 'docs/rule-catalog.md#robots_allow',
    ...overrides,
  };
}

function makeReport(overrides = {}) {
  const matrixRow = {
    token: 'GPTBot', vendor: 'OpenAI', purpose: 'training', verified: true, decision: 'disallow',
    matchedGroup: 'gptbot', matchedRule: { directive: 'Disallow', pattern: '/', line: 5 }, reason: 'r', aiSurfaceNote: null,
  };
  const page = {
    url: 'https://example.com/',
    finalUrl: 'https://example.com/',
    findings: [
      finding(),
      finding({
        id: 'CANONICAL_CONFLICT',
        category: 'indexing',
        severity: 'warn',
        summary: 'Multiple conflicting canonical URLs declared',
        evidence: 'https://example.com/a | https://example.com/b\nsecond line',
        remediation: 'Emit a single canonical URL | consistently.',
      }),
    ],
    readiness: { score: 100, status: 'ready' },
    robots: { matrix: [matrixRow, { ...matrixRow, token: 'Baiduspider', vendor: 'Baidu', purpose: 'search', decision: 'allow', matchedGroup: null, matchedRule: null, aiSurfaceNote: 'unverified-ai-answer-mapping' }] },
  };
  return {
    schemaVersion: '1.0.0',
    tool: { name: 'geo-site-audit', version: '9.9.9', userAgent: 'geo-site-audit/9.9.9' },
    auditedAt: '2026-12-01T00:00:00.000Z',
    targetUrl: 'https://example.com/',
    evaluatedBot: 'OAI-SearchBot',
    limits: { sitemapSampleRequested: 0, sitemapSampleExecuted: 0 },
    robotsTxt: { fetchState: 'ok', status: 200 },
    sitemap: { discoveredCount: 1, readCount: 1, listedUrlCount: 3 },
    alternates: {
      llmsTxt: { state: 'present', bytes: 120, markdownLinkCount: 2 },
      llmsFullTxt: { state: 'absent' },
      markdownAlternates: [],
      feedAlternates: [{ href: 'https://example.com/feed.xml', state: 'present' }],
    },
    readiness: { score: 100, status: 'ready', lowestPage: { url: 'https://example.com/', score: 100 } },
    siteFindings: [finding({ id: 'SITEMAP_DISCOVERED', category: 'sitemap', summary: 'Discovered 3 same-origin URL(s)', evidence: 'Sampled additional pages: 0' })],
    pages: [page],
    caveats: ['Technical readiness does not guarantee citations.'],
    ...overrides,
  };
}

test('text report shows score, findings, fixes only for non-pass findings, and the bot matrix', () => {
  const out = formatTextReport(makeReport());
  assert.ok(out.includes('geo-site-audit v9.9.9'));
  assert.ok(out.includes('Readiness Index   : 100 / 100 [ready]'));
  assert.ok(out.includes('[PASS]    ROBOTS_ALLOW'));
  assert.ok(out.includes('[WARN]    CANONICAL_CONFLICT'));
  assert.equal(out.split('Fix      :').length - 1, 1); // only the warn finding prints a fix
  assert.ok(out.includes('GPTBot             training         DISALLOW  Disallow: / (line 5)'));
  assert.ok(out.includes('Baiduspider        search           ALLOW     default allow'));
  assert.ok(out.includes('/llms.txt         : present (120 bytes)'));
  assert.ok(out.endsWith('\n'));
});

test('markdown report escapes pipes and newlines so the findings table stays intact', () => {
  const out = formatMarkdownReport(makeReport());
  assert.ok(out.includes('- **Initial-HTML Readiness**: **100 / 100** (ready)'));
  const row = out.split('\n').find(line => line.includes('`CANONICAL_CONFLICT`'));
  assert.ok(row);
  assert.ok(row.includes('https://example.com/a \\| https://example.com/b second line'));
  assert.ok(row.includes('Emit a single canonical URL \\| consistently.'));
  // Unescaped pipes delimit exactly the five declared columns.
  assert.equal(row.replaceAll('\\|', '').split('|').length - 1, 6);
  assert.ok(out.includes('| `Baiduspider` | Baidu | search *(AI surface mapping unverified)* | **ALLOW** | default allow |'));
  assert.ok(out.includes('- **RSS/Atom feeds**: https://example.com/feed.xml (present)'));
});

test('undetermined and multi-page results are worded explicitly', () => {
  const undetermined = makeReport({ readiness: { score: null, status: 'undetermined', lowestPage: { url: 'https://example.com/', score: null } } });
  assert.ok(formatTextReport(undetermined).includes('Readiness Index   : Undetermined (core check unknown) [undetermined]'));
  assert.ok(formatMarkdownReport(undetermined).includes('**Undetermined (core check unknown)** (undetermined)'));

  const base = makeReport();
  const second = { ...base.pages[0], url: 'https://example.com/app/', readiness: { score: 25, status: 'blocked' } };
  const multi = makeReport({
    pages: [base.pages[0], second],
    limits: { sitemapSampleRequested: 1, sitemapSampleExecuted: 1 },
    readiness: { score: 25, status: 'blocked', lowestPage: { url: 'https://example.com/app/', score: 25 } },
  });
  assert.ok(formatTextReport(multi).includes('Lowest Page       : https://example.com/app/ (25 / 100)'));
  assert.ok(formatMarkdownReport(multi).includes('- **Lowest Sampled Page**: https://example.com/app/ (25 / 100)'));
  assert.ok(formatMarkdownReport(multi).includes('- **Pages Evaluated**: 2 (primary + 1 sampled from sitemap)'));
});

test('JSON report round-trips and ends with a newline', () => {
  const report = makeReport();
  const out = formatJsonReport(report);
  assert.ok(out.endsWith('\n'));
  assert.deepEqual(JSON.parse(out), report);
});
