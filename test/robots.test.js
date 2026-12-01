import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRobotsTxt, evaluateRobots, interpretRobotsFetch } from '../src/robots.js';

test('RFC 9309 golden example: /docs/ blocked, /docs/public/ allowed, search vs training split', () => {
  const txt = `\uFEFF# Golden fixture (UTF-8 BOM + CRLF)\r\nUser-agent: OAI-SearchBot\r\nAllow: /docs/public/\r\nDisallow: /docs/\r\n\r\nUser-agent: GPTBot\r\nDisallow: /\r\n\r\nUser-agent: *\r\nDisallow: /admin/\r\nSitemap: https://example.com/sitemap.xml\r\n`;
  const parsed = parseRobotsTxt(txt);

  const searchPublic = evaluateRobots(parsed, 'OAI-SearchBot', 'https://example.com/docs/public/specs/');
  assert.equal(searchPublic.allowed, true);
  assert.equal(searchPublic.matchedRule.directive, 'Allow');
  assert.equal(searchPublic.matchedRule.line, 3);

  const searchPrivate = evaluateRobots(parsed, 'oai-searchbot', 'https://example.com/docs/internal/');
  assert.equal(searchPrivate.allowed, false);
  assert.equal(searchPrivate.matchedRule.directive, 'Disallow');
  assert.equal(searchPrivate.matchedRule.line, 4);

  const trainingPublic = evaluateRobots(parsed, 'GPTBot', 'https://example.com/docs/public/specs/');
  assert.equal(trainingPublic.allowed, false);
  assert.equal(trainingPublic.matchedRule.line, 7);

  // Specific group overrides wildcard `*` even if `*` disallows `/admin/`
  const searchAdmin = evaluateRobots(parsed, 'OAI-SearchBot', 'https://example.com/admin/');
  assert.equal(searchAdmin.allowed, true);
  assert.equal(searchAdmin.matchedGroup, 'oai-searchbot');

  const otherAdmin = evaluateRobots(parsed, 'PerplexityBot', 'https://example.com/admin/');
  assert.equal(otherAdmin.allowed, false);
  assert.equal(otherAdmin.matchedGroup, '*');
  assert.equal(parsed.sitemaps.length, 1);
});

test('consecutive User-agent lines, repeated groups merged, blank lines and Sitemap preserved', () => {
  const txt = `
User-agent: OAI-SearchBot
Sitemap: https://example.com/s1.xml

User-agent: PerplexityBot
Disallow: /private/

User-agent: oai-searchbot
Allow: /private/open/
`;
  const parsed = parseRobotsTxt(txt);
  assert.equal(evaluateRobots(parsed, 'PerplexityBot', '/private/a').allowed, false);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/private/a').allowed, false);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/private/open/doc').allowed, true);
  assert.equal(evaluateRobots(parsed, 'PerplexityBot', '/private/open/doc').allowed, false);
});

test('wildcards *, terminal $, query strings, fragments, empty rules, and Allow tie-break', () => {
  const txt = `
User-agent: *
Disallow: /search?
Allow: /search?page=1$
Disallow: /tie
Allow: /tie
Disallow:
Disallow: /case/
`;
  const parsed = parseRobotsTxt(txt);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/search?page=1#top').allowed, true);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/search?page=10').allowed, false);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/tie').allowed, true);
  // Case-sensitive path matching per RFC 9309
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/CASE/page').allowed, true);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/case/page').allowed, false);
});

test('end-anchor /*.pdf$ blocks /a.pdf and /a.pdf#section while allowing /a.pdf?download=1', () => {
  const txt = `User-agent: *\nDisallow: /*.pdf$\n`;
  const parsed = parseRobotsTxt(txt);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/a.pdf').allowed, false);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/a.pdf#section').allowed, false);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/a.pdf?download=1').allowed, true);
});

test('percent-encoding keeps /a%2Fb distinct from /a/b and normalizes unreserved chars + UTF-8', () => {
  const txt = `
User-agent: *
Disallow: /a%2fb
Disallow: /%7euser/
Disallow: /中文/
`;
  const parsed = parseRobotsTxt(txt);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/a%2Fb').allowed, false);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/a/b').allowed, true);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/~user/profile').allowed, false);
  assert.equal(evaluateRobots(parsed, 'OAI-SearchBot', '/%E4%B8%AD%E6%96%87/test').allowed, false);
});

test('interpretRobotsFetch distinguishes 404, 403, 429, 503, and HTML fallback', () => {
  assert.equal(interpretRobotsFetch({ status: 404, contentType: 'text/plain', bodyText: '' }).fetchState, 'missing');
  assert.equal(interpretRobotsFetch({ status: 403, contentType: 'text/plain', bodyText: '' }).fetchState, 'access-denied');
  assert.equal(interpretRobotsFetch({ status: 429, contentType: 'text/plain', bodyText: '' }).fetchState, 'throttled');
  assert.equal(interpretRobotsFetch({ status: 503, contentType: 'text/plain', bodyText: '' }).fetchState, 'server-error');
  assert.equal(
    interpretRobotsFetch({ status: 200, contentType: 'text/html', bodyText: '<!doctype html><html><body>SPA</body></html>' }).fetchState,
    'invalid-html-fallback',
  );
});

test('groups match the exact product token; prefix look-alikes are ignored but reported', () => {
  const parsed = parseRobotsTxt([
    'User-agent: GPT',
    'Disallow: /',
    '',
    'User-agent: Claude',
    'Disallow: /',
    '',
    'User-agent: Googlebot/2.1',
    'Disallow: /private/',
    '',
    'User-agent: Googlebot',
    'Disallow: /drafts/',
    '',
    'User-agent: *',
    'Allow: /',
  ].join('\n'));

  const gptbot = evaluateRobots(parsed, 'GPTBot', '/page');
  assert.equal(gptbot.allowed, true);
  assert.equal(gptbot.matchedGroup, '*');
  assert.deepEqual(gptbot.ignoredSimilarGroups, ['gpt']);
  assert.ok(gptbot.reason.includes('similar group "gpt" ignored'));

  const claudeSearch = evaluateRobots(parsed, 'Claude-SearchBot', '/page');
  assert.equal(claudeSearch.allowed, true);
  assert.deepEqual(claudeSearch.ignoredSimilarGroups, ['claude']);

  // A version suffix is not part of the product token, and both Googlebot groups are merged.
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/private/x').allowed, false);
  assert.equal(evaluateRobots(parsed, 'googlebot', '/drafts/x').allowed, false);
  assert.equal(evaluateRobots(parsed, 'Googlebot', '/public/x').allowed, true);
  assert.deepEqual(evaluateRobots(parsed, 'Googlebot', '/public/x').ignoredSimilarGroups, []);

  // The exact group still wins over `*` when it exists.
  const exact = evaluateRobots(parseRobotsTxt('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n'), 'gptbot', '/page');
  assert.equal(exact.allowed, false);
  assert.equal(exact.matchedGroup, 'gptbot');
});
