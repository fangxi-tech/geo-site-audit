// Main GEO site audit orchestrator across all 7 diagnostic categories.
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchResource, getHeaderValues } from './fetch.js';
import { interpretRobotsFetch, evaluateRobots } from './robots.js';
import { analyzeHtml } from './html.js';
import { analyzeJsonLd } from './jsonld.js';
import { discoverSitemaps, deterministicSampleUrls } from './sitemap.js';
import { scorePage, aggregateSiteScore } from './score.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(await readFile(join(__dirname, '..', 'package.json'), 'utf8'));
const botsCatalog = JSON.parse(await readFile(join(__dirname, '..', 'data', 'bots.json'), 'utf8'));

export const SCHEMA_VERSION = '1.0.0';
export const TOOL_VERSION = pkg.version;
export const BOTS_CATALOG = botsCatalog;

/**
 * Parse HTTP X-Robots-Tag headers (supports repeated headers, comma-joined bot scopes,
 * and parameterized directives such as `max-snippet: 0` without mistaking them for bot names).
 */
const ROBOT_PARAM_DIRECTIVES = new Set([
  'max-snippet',
  'max-image-preview',
  'max-video-preview',
  'unavailable_after',
]);

const MAX_SNIPPET_RE = /^max-snippet\s*:\s*(-?\d+)$/;

export function parseXRobotsHeaders(headerValues = []) {
  const out = [];
  for (const raw of headerValues) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) continue;

    // Undici folds repeated headers with `, `; split token-by-token and track active bot scope.
    const parts = trimmed.split(',').map(s => s.trim()).filter(Boolean);
    let current = null;

    for (const part of parts) {
      const colonIdx = part.indexOf(':');
      if (colonIdx !== -1) {
        const left = part.slice(0, colonIdx).trim();
        const right = part.slice(colonIdx + 1).trim();
        const leftLower = left.toLowerCase();
        if (/^[a-z0-9_-]+$/i.test(left) && !ROBOT_PARAM_DIRECTIVES.has(leftLower)) {
          current = { bot: leftLower, directives: [] };
          out.push(current);
          if (right) current.directives.push(right.toLowerCase());
          continue;
        }
      }
      if (!current) {
        current = { bot: '*', directives: [] };
        out.push(current);
      }
      current.directives.push(part.toLowerCase());
    }
  }
  return out.filter(entry => entry.directives.length > 0);
}

/**
 * Parse HTTP Link headers for rel="canonical".
 */
export function parseLinkCanonicals(headerValues = [], pageUrl) {
  const out = [];
  for (const raw of headerValues) {
    for (const part of String(raw ?? '').split(',')) {
      const m = /<([^>]+)>/.exec(part);
      if (!m) continue;
      if (/;\s*rel\s*=\s*"?canonical"?/i.test(part)) {
        try {
          out.push(new URL(m[1].trim(), pageUrl).href);
        } catch {
          out.push(m[1].trim());
        }
      }
    }
  }
  return out;
}

function evaluateIndexingDirectives(xRobots, metaRobots, botToken) {
  const target = String(botToken || '*').toLowerCase();
  const applicable = [];
  for (const entry of [...xRobots.map(e => ({ ...e, source: 'X-Robots-Tag' })), ...metaRobots.map(e => ({ ...e, source: 'meta-robots' }))]) {
    if (entry.bot === '*' || entry.bot === target) {
      applicable.push(entry);
    }
  }

  const noindexHits = [];
  const snippetRestrictions = []; // snippets fully disabled: `nosnippet` or `max-snippet:0`
  const snippetLimits = []; // positive length caps (descriptive only)
  for (const entry of applicable) {
    for (const d of entry.directives) {
      if (d === 'noindex' || d === 'none') {
        noindexHits.push(`${entry.source} (${entry.bot}): ${d}`);
      }
      // `max-snippet:-1` means "no limit" (the default emitted by Yoast SEO / Rank Math) and a
      // positive value only caps snippet length, so neither one disables quoting.
      const maxSnippet = MAX_SNIPPET_RE.exec(d);
      const maxSnippetValue = maxSnippet ? Number(maxSnippet[1]) : null;
      if (d === 'nosnippet' || maxSnippetValue === 0) {
        snippetRestrictions.push(`${entry.source} (${entry.bot}): ${d}`);
      } else if (maxSnippetValue !== null && maxSnippetValue > 0) {
        snippetLimits.push(`${entry.source} (${entry.bot}): ${d}`);
      }
    }
  }
  return { applicable, noindexHits, snippetRestrictions, snippetLimits };
}

/**
 * Decide whether a response looks like bot mitigation aimed at this audit client rather than
 * a property of the page. Such a response says nothing reliable about what a vendor search
 * crawler receives from the same edge, so it must not be scored as a confirmed blocker.
 * Signals: Cloudflare's documented `cf-mitigated: challenge` header (any status), a 403 / 429,
 * or challenge/interstitial markup on a 2xx response. Markup alone never reclassifies other
 * statuses: a 404 or 5xx error page that happens to say "access denied" or "captcha" stays a
 * confirmed delivery failure.
 */
function detectAuditMitigation(res, parsedHtml) {
  const mitigated = getHeaderValues(res.headers, 'cf-mitigated').join(',').toLowerCase();
  if (mitigated.includes('challenge')) return 'cf-mitigated: challenge response header';
  const refused = res.status === 403 || res.status === 429;
  if ((res.ok || refused) && parsedHtml?.readability.probableChallenge) return 'challenge or interstitial page markup';
  if (refused) return `HTTP ${res.status} without challenge markup`;
  return null;
}

/**
 * Path with a trailing slash ignored. Deliberate tolerance for the advisory canonical and
 * hreflang checks only: `/guide` and `/guide/` are almost always one page under two spellings,
 * and reporting that as "canonical points to a different page" would be noise. Checks that
 * decide document identity (JSON-LD @id scope) compare the exact path instead.
 */
function normalizedPath(u) {
  return u.pathname.replace(/\/+$/, '') || '/';
}

const HREFLANG_CODE_RE = /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i;

/**
 * Basic, self-contained hreflang checks (no fetching of alternates): code syntax, one URL per
 * code, and a self-referencing entry. Return-tag reciprocity needs the other pages and is out
 * of scope.
 */
export function checkHreflang(hreflangs = [], pageUrl, canonicals = []) {
  if (!hreflangs.length) return [];
  const issues = [];
  const key = url => {
    try {
      const u = new URL(url);
      return `${u.origin}${normalizedPath(u)}${u.search}`;
    } catch {
      return String(url);
    }
  };

  const invalid = [...new Set(hreflangs.map(h => h.hreflang).filter(code => !HREFLANG_CODE_RE.test(code)))];
  if (invalid.length) issues.push(`invalid language code(s): ${invalid.join(', ')}`);

  const byCode = new Map();
  for (const h of hreflangs) {
    const code = h.hreflang.toLowerCase();
    if (!byCode.has(code)) byCode.set(code, new Set());
    byCode.get(code).add(key(h.href));
  }
  const conflicting = [...byCode].filter(([, urls]) => urls.size > 1).map(([code]) => code);
  if (conflicting.length) issues.push(`code(s) mapped to more than one URL: ${conflicting.join(', ')}`);

  const selfKeys = new Set([pageUrl, ...canonicals].filter(Boolean).map(key));
  if (!hreflangs.some(h => selfKeys.has(key(h.href)))) {
    issues.push('no entry points back to this page (missing self-reference)');
  }
  return issues;
}

/**
 * Site-level sitemap findings. Leaked localhost URLs are reported first: a sitemap generated
 * with a development base URL lists nothing but localhost, which would otherwise be reported
 * only as "empty".
 */
export function buildSitemapFindings({ sitemap, siteOrigin, sitemapSample = 0, sampledCount = 0 }) {
  const findings = [];
  const sitemapUrl = `${siteOrigin}/sitemap.xml`;
  if (sitemap.localhostUrls.length > 0) {
    findings.push(makeFinding(
      'SITEMAP_LOCALHOST_URL', 'sitemap', 'fail', sitemapUrl,
      'Sitemap contains local development URLs',
      `${sitemap.localhostUrls.length} localhost URL(s), e.g. ${sitemap.localhostUrls.slice(0, 3).join(', ')}; ${sitemap.urls.length} valid same-origin URL(s) listed`,
      'Ensure production sitemap.xml only emits canonical public HTTPS URLs.'
    ));
  } else if (sitemap.urls.length === 0) {
    findings.push(makeFinding(
      'SITEMAP_MISSING_OR_EMPTY', 'sitemap', 'warn', sitemapUrl,
      'No valid XML sitemap URLs discovered (advisory)',
      `Discovered ${sitemap.discoveredCount} candidate(s), read ${sitemap.readCount}, listed 0 valid same-origin URLs for ${siteOrigin}${sitemap.outOfScopeCount ? ` (${sitemap.outOfScopeCount} entr${sitemap.outOfScopeCount === 1 ? 'y' : 'ies'} on a different scheme or host skipped)` : ''}`,
      'Publish a valid /sitemap.xml and declare it via Sitemap: in /robots.txt to accelerate URL discovery.'
    ));
  } else {
    findings.push(makeFinding(
      'SITEMAP_DISCOVERED', 'sitemap', 'pass', sitemapUrl,
      `Discovered ${sitemap.urls.length} same-origin URL(s) across ${sitemap.readCount} sitemap document(s)`,
      `Sampled additional pages: ${sampledCount} (requested --sitemap-sample ${sitemapSample})${sitemap.truncatedBranches ? `; truncated branches: ${sitemap.truncatedBranches}` : ''}`,
      'No action required.'
    ));
  }

  // Never let a requested multi-page gate silently degrade to a single-page audit.
  if (sitemapSample > 0 && sampledCount === 0) {
    findings.push(makeFinding(
      'SITEMAP_SAMPLE_EMPTY', 'sitemap', 'warn', sitemapUrl,
      `Requested ${sitemapSample} sampled page(s) but none could be sampled; the readiness score covers the primary URL only`,
      `Sitemap lists ${sitemap.urls.length} same-origin URL(s) for ${siteOrigin} (the audited URL itself is never re-sampled); ${sitemap.outOfScopeCount} on a different scheme or host; ${sitemap.localhostUrls.length} localhost`,
      'List canonical URLs that share the scheme and host of the final page URL in the sitemap, or lower --sitemap-sample.'
    ));
  }
  return findings;
}

function buildBotMatrix(parsedRobots, url) {
  return botsCatalog.bots.map(bot => {
    const ev = evaluateRobots(parsedRobots, bot.token, url);
    return {
      token: bot.token,
      vendor: bot.vendor,
      purpose: bot.purpose,
      verified: bot.verified,
      decision: ev.decision,
      matchedGroup: ev.matchedGroup,
      matchedRule: ev.matchedRule,
      reason: ev.reason,
      aiSurfaceNote: bot.aiSurfaceNote || null,
    };
  });
}

function makeFinding(id, category, severity, url, summary, evidence, remediation, docsAnchor) {
  return { id, category, severity, url, summary, evidence, remediation, docsAnchor: docsAnchor || `docs/rule-catalog.md#${id.toLowerCase()}` };
}

async function auditAlternateFile(url, expectedKind, fetcher) {
  const res = await fetcher(url, {
    accept: expectedKind === 'feed'
      ? 'application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.5'
      : 'text/markdown,text/plain;q=0.9,*/*;q=0.5',
    maxBytes: 512 * 1024,
  });
  if (res.error) return { url, state: 'unverified', status: res.status, error: res.error };
  if (res.status === 404 || res.status === 410) return { url, state: 'absent', status: res.status };
  if (!res.ok) return { url, state: 'unverified', status: res.status, error: `HTTP ${res.status}` };

  const ct = (res.contentType || '').toLowerCase();
  const head = (res.bodyText || '').slice(0, 400).trim();
  const looksHtml = ct.includes('text/html') || /^<!doctype\s+html|^<html\b/i.test(head);
  if (looksHtml) {
    return { url, state: 'invalid', status: res.status, contentType: res.contentType, reason: 'HTTP 200 returned HTML fallback instead of plain text/markdown or XML' };
  }

  if (expectedKind === 'feed') {
    const looksFeed = /<(?:rss|feed|rdf:rdf)\b/i.test(head);
    if (!looksFeed) {
      return { url, state: 'invalid', status: res.status, contentType: res.contentType, reason: 'HTTP 200 does not appear to be an RSS or Atom feed' };
    }
    return { url, state: 'present', status: res.status, contentType: res.contentType, bytes: res.bodyBuffer.length };
  }

  if (!head) {
    return { url, state: 'invalid', status: res.status, contentType: res.contentType, reason: 'Returned empty response body' };
  }
  const mdLinks = (res.bodyText.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/g) || []).length;
  return {
    url,
    state: 'present',
    status: res.status,
    contentType: res.contentType,
    bytes: res.bodyBuffer.length,
    markdownLinkCount: mdLinks,
  };
}

async function auditSinglePage({ url, selectedBot, robotsState, getRobotsState, fetcher, ownAgentToken }) {
  const findings = [];
  const coreChecks = {
    HTTP_DELIVERY: 'unknown',
    ROBOTS_ALLOW: 'unknown',
    INDEXING_ALLOW: 'unknown',
    MAIN_CONTENT: 'unknown',
  };

  // 1) Evaluate robots policy for selected bot, own audit agent, and full bot matrix
  let selectedBotDecision = null;
  let ownAgentAllowed = true;
  const botMatrix = [];

  if (robotsState.fetchState === 'ok' || robotsState.fetchState === 'missing' || robotsState.fetchState === 'unavailable') {
    const ownEval = evaluateRobots(robotsState.parsed, ownAgentToken, url);
    ownAgentAllowed = ownEval.allowed;

    selectedBotDecision = evaluateRobots(robotsState.parsed, selectedBot, url);
    if (selectedBotDecision.allowed) {
      coreChecks.ROBOTS_ALLOW = 'pass';
      findings.push(makeFinding(
        'ROBOTS_ALLOW', 'access', 'pass', url,
        `Robots policy allows ${selectedBot}`,
        selectedBotDecision.reason,
        'No change required for search crawling access.'
      ));
    } else {
      coreChecks.ROBOTS_ALLOW = 'fail';
      findings.push(makeFinding(
        'ROBOTS_ALLOW', 'access', 'fail', url,
        `Robots policy blocks ${selectedBot}`,
        selectedBotDecision.reason,
        `Add an explicit Allow rule for ${selectedBot} covering this path in /robots.txt if you want this URL indexed by AI search.`
      ));
    }

    botMatrix.push(...buildBotMatrix(robotsState.parsed, url));
  } else {
    coreChecks.ROBOTS_ALLOW = 'unknown';
    findings.push(makeFinding(
      'ROBOTS_UNAVAILABLE', 'access', 'warn', url,
      `Could not reliably parse /robots.txt (${robotsState.fetchState})`,
      robotsState.error || `HTTP ${robotsState.status}`,
      'Serve /robots.txt with HTTP 200 and Content-Type: text/plain (or 404 if intentionally absent); avoid 5xx, 403, or HTML SPA fallbacks.'
    ));
  }

  // Respect audit agent's own robots.txt rule before fetching
  if (!ownAgentAllowed) {
    coreChecks.HTTP_DELIVERY = 'unknown';
    coreChecks.INDEXING_ALLOW = 'unknown';
    coreChecks.MAIN_CONTENT = 'unknown';
    findings.push(makeFinding(
      'AUDIT_AGENT_DISALLOWED', 'access', 'warn', url,
      `Audit user-agent (${ownAgentToken}) is disallowed by /robots.txt; skipped HTTP page fetch`,
      `Evaluated path against User-agent: ${ownAgentToken}`,
      'Allow geo-site-audit in robots.txt or pass a permitted --user-agent when auditing your own site.'
    ));
    return {
      url,
      finalUrl: url,
      http: { skippedByRobots: true },
      robots: { selectedBot, decision: selectedBotDecision, matrix: botMatrix },
      indexing: null,
      readability: null,
      structuredData: null,
      evidence: null,
      alternatesDeclared: { markdown: [], feeds: [] },
      findings,
      readiness: scorePage(coreChecks),
    };
  }

  // 2) Fetch the target URL (observed HTTP access kept separate from simulated bot policy)
  const res = await fetchResource(url, fetcher.options);
  const finalUrl = res.finalUrl || url;
  const ctLower = (res.contentType || '').toLowerCase();
  const isHtml = ctLower.includes('text/html') || ctLower.includes('application/xhtml+xml');

  // 3) Analyze initial HTML (also for non-2xx bodies, so challenge pages can be recognized)
  // An empty body is analyzed too, so a blank 200 page is reported as thin content.
  const parsedHtml = !res.error && isHtml ? analyzeHtml(res.bodyText || '', finalUrl) : null;
  const auditMitigation = res.error ? null : detectAuditMitigation(res, parsedHtml);

  if (res.error) {
    coreChecks.HTTP_DELIVERY = 'fail';
    findings.push(makeFinding(
      'HTTP_FETCH_ERROR', 'access', 'fail', url,
      'Failed to fetch URL over HTTP',
      res.error,
      'Verify DNS, TLS certificate, server availability, and response latency within the configured timeout.'
    ));
  } else if (auditMitigation) {
    // Leave HTTP_DELIVERY (and the checks that depend on the real page) unknown: the page score
    // becomes undetermined instead of a false "blocked".
    const challenged = auditMitigation.startsWith('cf-mitigated') || auditMitigation.startsWith('challenge');
    findings.push(makeFinding(
      challenged ? 'PROBABLE_CHALLENGE_PAGE' : 'AUDIT_FETCH_BLOCKED', 'access', 'warn', finalUrl,
      challenged
        ? `Audit request received a bot challenge or interstitial (HTTP ${res.status}); page readiness is undetermined`
        : `Audit request was refused with HTTP ${res.status}; page readiness is undetermined`,
      `Signal: ${auditMitigation}${parsedHtml ? ` | Title: "${parsedHtml.title}" | Excerpt: "${parsedHtml.readability.excerpt.slice(0, 120)}"` : ''}. This applies to the audit user-agent only and does not prove that ${selectedBot} is blocked.`,
      `Check WAF/CDN bot rules and server logs for ${selectedBot} requests, and allow verified search crawlers on public paths. To audit the page content itself, allowlist the audit user-agent or run from an allowed network.`
    ));
  } else if (!res.ok) {
    coreChecks.HTTP_DELIVERY = 'fail';
    findings.push(makeFinding(
      'HTTP_NON_2XX', 'access', 'fail', finalUrl,
      `Page returned HTTP ${res.status}`,
      `Status ${res.status} after ${res.redirectChain.length} redirect(s)`,
      'Ensure public landing pages return HTTP 200 OK without auth/WAF blocks.'
    ));
  } else if (!isHtml) {
    coreChecks.HTTP_DELIVERY = 'fail';
    findings.push(makeFinding(
      'HTTP_NON_HTML', 'access', 'fail', finalUrl,
      `Expected HTML document, received ${res.contentType || 'unknown content-type'}`,
      `Content-Type: ${res.contentType || '(missing)'}`,
      'Point the audit at a public HTML page or serve HTML with Content-Type: text/html; charset=utf-8.'
    ));
  } else if (res.redirectChain.length > 2) {
    coreChecks.HTTP_DELIVERY = 'warn';
    findings.push(makeFinding(
      'HTTP_LONG_REDIRECT_CHAIN', 'access', 'warn', finalUrl,
      `Long redirect chain (${res.redirectChain.length} hops)`,
      res.redirectChain.map(r => `${r.status} ${r.from} -> ${r.to}`).join(' | '),
      'Collapse multi-hop redirects to a single 301/308 hop to the canonical HTTPS URL.'
    ));
  } else {
    coreChecks.HTTP_DELIVERY = 'pass';
    findings.push(makeFinding(
      'HTTP_DELIVERY', 'access', 'pass', finalUrl,
      `Observed audit HTTP fetch succeeded (${res.status} HTML)`,
      `${res.status} ${res.contentType} (${res.bodyBuffer.length} bytes, ${res.durationMs} ms, ${res.redirectChain.length} redirects). Note: establishes access for this audit user-agent only.`,
      'No action required.'
    ));
  }

  // If the URL redirected, the final URL must be allowed too. A cross-origin redirect
  // (apex -> www, http -> https, ...) is governed by the final origin's own /robots.txt.
  // This runs for any obtained response: a Disallow on the final URL is a confirmed blocker
  // even when that response is a 403/429 or a challenge.
  if (!res.error && finalUrl !== url) {
    try {
      const finalOrigin = new URL(finalUrl).origin;
      const crossOrigin = finalOrigin !== new URL(url).origin;
      const finalRobotsState = crossOrigin && getRobotsState ? await getRobotsState(finalOrigin) : robotsState;
      if (finalRobotsState.parsed) {
        const finalEval = evaluateRobots(finalRobotsState.parsed, selectedBot, finalUrl);
        if (crossOrigin) {
          // Report the policy matrix of the origin that actually serves the page.
          botMatrix.length = 0;
          botMatrix.push(...buildBotMatrix(finalRobotsState.parsed, finalUrl));
        }
        if (!finalEval.allowed && coreChecks.ROBOTS_ALLOW !== 'fail') {
          coreChecks.ROBOTS_ALLOW = 'fail';
          selectedBotDecision = finalEval;
          findings.push(makeFinding(
            'ROBOTS_DISALLOW_AFTER_REDIRECT', 'access', 'fail', finalUrl,
            `Final redirected URL is blocked for ${selectedBot}`,
            finalEval.reason,
            `Allow ${selectedBot} on the final canonical path ${finalEval.target}.`
          ));
        } else if (crossOrigin && finalEval.allowed && coreChecks.ROBOTS_ALLOW === 'pass') {
          selectedBotDecision = finalEval;
        }
      } else if (crossOrigin && coreChecks.ROBOTS_ALLOW === 'pass') {
        coreChecks.ROBOTS_ALLOW = 'unknown';
        findings.push(makeFinding(
          'ROBOTS_UNAVAILABLE', 'access', 'warn', finalUrl,
          `Could not reliably parse /robots.txt of the redirect target ${finalOrigin} (${finalRobotsState.fetchState})`,
          finalRobotsState.error || `HTTP ${finalRobotsState.status}`,
          'Serve /robots.txt with HTTP 200 and Content-Type: text/plain (or 404 if intentionally absent); avoid 5xx, 403, or HTML SPA fallbacks.'
        ));
      }
    } catch {}
  }

  if (coreChecks.HTTP_DELIVERY === 'fail' || auditMitigation) {
    return {
      url,
      finalUrl,
      http: { status: res.status, contentType: res.contentType, redirectChain: res.redirectChain, durationMs: res.durationMs, error: res.error, auditMitigation },
      robots: { selectedBot, decision: selectedBotDecision, matrix: botMatrix },
      indexing: null,
      readability: null,
      structuredData: null,
      evidence: null,
      alternatesDeclared: { markdown: [], feeds: [] },
      findings,
      readiness: scorePage(coreChecks),
    };
  }

  // 4) Indexing & page identity
  const xRobots = parseXRobotsHeaders(getHeaderValues(res.headers, 'x-robots-tag'));
  const httpCanonicals = parseLinkCanonicals(getHeaderValues(res.headers, 'link'), finalUrl);
  const allCanonicals = [...new Set([...parsedHtml.canonicals, ...httpCanonicals])];
  const indexingEval = evaluateIndexingDirectives(xRobots, parsedHtml.metaRobots, selectedBot);

  if (indexingEval.noindexHits.length > 0) {
    coreChecks.INDEXING_ALLOW = 'fail';
    findings.push(makeFinding(
      'INDEXING_NOINDEX', 'indexing', 'fail', finalUrl,
      `Indexing blocked by noindex directive for ${selectedBot}`,
      indexingEval.noindexHits.join('; '),
      'Remove noindex/none from X-Robots-Tag and <meta name="robots"> on public pages intended for AI search citation.'
    ));
  } else if (indexingEval.snippetRestrictions.length > 0) {
    coreChecks.INDEXING_ALLOW = 'warn';
    findings.push(makeFinding(
      'INDEXING_SNIPPET_RESTRICTED', 'indexing', 'warn', finalUrl,
      'Page-level snippets are disabled by a nosnippet or max-snippet:0 directive',
      indexingEval.snippetRestrictions.join('; '),
      'Remove nosnippet / max-snippet:0 if you want search engines to quote factual passages from this page.'
    ));
  } else {
    coreChecks.INDEXING_ALLOW = 'pass';
    // Descriptive only: a positive max-snippet cap or element-level data-nosnippet narrows what
    // can be quoted without disabling snippets for the page, so neither lowers the score.
    const descriptiveParts = [];
    if (indexingEval.snippetLimits.length > 0) {
      descriptiveParts.push(`snippet length cap: ${indexingEval.snippetLimits.join(', ')}`);
    }
    if (parsedHtml.dataNosnippetCount > 0) {
      descriptiveParts.push(`data-nosnippet elements: ${parsedHtml.dataNosnippetCount} (those elements are excluded from snippets)`);
    }
    findings.push(makeFinding(
      'INDEXING_ALLOW', 'indexing', 'pass', finalUrl,
      'No blocking noindex or nosnippet directive detected',
      `X-Robots-Tag: ${xRobots.length ? JSON.stringify(xRobots) : 'none'}; meta robots: ${parsedHtml.metaRobots.length ? JSON.stringify(parsedHtml.metaRobots) : 'none'}${descriptiveParts.length ? `; ${descriptiveParts.join('; ')}` : ''}`,
      'No action required.'
    ));
  }

  if (allCanonicals.length > 1) {
    findings.push(makeFinding(
      'CANONICAL_CONFLICT', 'indexing', 'warn', finalUrl,
      'Multiple conflicting canonical URLs declared',
      allCanonicals.join(' vs '),
      'Emit a single canonical URL consistently across HTML <link rel="canonical"> and HTTP Link headers.'
    ));
  } else if (allCanonicals.length === 1) {
    try {
      const canUrl = new URL(allCanonicals[0]);
      const finUrl = new URL(finalUrl);
      if (canUrl.origin !== finUrl.origin) {
        findings.push(makeFinding(
          'CANONICAL_CROSS_DOMAIN', 'indexing', 'warn', finalUrl,
          'Canonical points to a different origin',
          `${finalUrl} -> canonical ${allCanonicals[0]}`,
          'Confirm this cross-domain canonical is intentional; otherwise point canonical to this page’s own origin.'
        ));
      } else if (normalizedPath(canUrl) !== normalizedPath(finUrl)) {
        // A different query string alone is the normal use of canonical (tracking parameters);
        // a different path means this URL asks to be indexed as another page.
        findings.push(makeFinding(
          'CANONICAL_POINTS_ELSEWHERE', 'indexing', 'warn', finalUrl,
          'Canonical points to a different page on this site',
          `${finalUrl} -> canonical ${allCanonicals[0]}`,
          'If this page should be indexed and cited in its own right, point its canonical at itself; otherwise audit the canonical target instead.'
        ));
      }
    } catch {}
  } else {
    findings.push(makeFinding(
      'CANONICAL_MISSING', 'indexing', 'warn', finalUrl,
      'No canonical URL declared',
      'Missing <link rel="canonical"> and HTTP Link canonical',
      'Add <link rel="canonical" href="..."> pointing to the preferred HTTPS URL.'
    ));
  }

  if (!parsedHtml.lang) {
    findings.push(makeFinding(
      'HTML_LANG_MISSING', 'indexing', 'warn', finalUrl,
      'Missing lang attribute on <html> element',
      '<html> tag has no lang attribute',
      'Declare primary page language (e.g. <html lang="en"> or <html lang="zh-CN">).'
    ));
  }

  const hreflangIssues = checkHreflang(parsedHtml.hreflangs, finalUrl, allCanonicals);
  if (hreflangIssues.length > 0) {
    findings.push(makeFinding(
      'HREFLANG_INCONSISTENT', 'indexing', 'warn', finalUrl,
      `hreflang annotations have ${hreflangIssues.length} issue(s)`,
      hreflangIssues.join('; '),
      'Use valid language(-region) codes, one URL per code, and include an entry that points back to this page.'
    ));
  }

  // 5) Initial-HTML readability assessment
  const r = parsedHtml.readability;
  if (r.probableLoginWall) {
    coreChecks.MAIN_CONTENT = 'fail';
    findings.push(makeFinding(
      'PROBABLE_LOGIN_WALL', 'readability', 'fail', finalUrl,
      'Response appears gated behind a login wall',
      `Title: "${parsedHtml.title}" | Excerpt: "${r.excerpt.slice(0, 120)}"`,
      'Expose public documentation or product specifications without authentication if intended for AI citation.'
    ));
  } else if (r.possibleJsShell) {
    coreChecks.MAIN_CONTENT = 'fail';
    findings.push(makeFinding(
      'POSSIBLE_JS_SHELL', 'readability', 'fail', finalUrl,
      'Initial HTML looks like a client-rendered JavaScript shell with almost no extractable content',
      `Container: ${r.container}, units: ${r.units}, chars: ${r.chars}, SPA roots: ${JSON.stringify(r.spaRoots)}${r.noscriptExcerpt ? `, noscript: "${r.noscriptExcerpt.slice(0, 80)}"` : ''}`,
      'Enable SSR or static pre-rendering so primary copy, specifications, and headings ship inside the initial HTML response.'
    ));
  } else if (r.units < 60 && r.chars < 220) {
    coreChecks.MAIN_CONTENT = 'warn';
    findings.push(makeFinding(
      'THIN_INITIAL_HTML', 'readability', 'warn', finalUrl,
      'Initial HTML contains very little main text content',
      `Container: ${r.container}, units: ${r.units}, chars: ${r.chars}, H1s: ${parsedHtml.h1s.length}`,
      'Verify key facts, specifications, and copy are rendered in initial HTML rather than images or deferred scripts.'
    ));
  } else if (parsedHtml.h1s.length === 0 || !parsedHtml.title) {
    coreChecks.MAIN_CONTENT = 'warn';
    findings.push(makeFinding(
      'MISSING_TITLE_OR_H1', 'readability', 'warn', finalUrl,
      'Initial HTML has body text but is missing <title> or <h1>',
      `title: ${parsedHtml.title ? `"${parsedHtml.title}"` : 'missing'}, H1 count: ${parsedHtml.h1s.length}`,
      'Add a descriptive <title> and a single clear <h1> summarizing the page topic.'
    ));
  } else {
    coreChecks.MAIN_CONTENT = 'pass';
    findings.push(makeFinding(
      'MAIN_CONTENT', 'readability', 'pass', finalUrl,
      'Substantive main content extracted from initial HTML',
      `Container: ${r.container}, ${r.units} word-units (${r.chars} chars), H1: "${parsedHtml.h1s[0].slice(0, 80)}", paragraphs: ${r.paragraphs}, tables: ${r.tableCount}`,
      'No action required.'
    ));
  }

  // 6) Structured data (JSON-LD)
  const jsonld = analyzeJsonLd(parsedHtml.jsonLdBlocks, finalUrl);
  if (jsonld.blockCount === 0) {
    findings.push(makeFinding(
      'JSONLD_ABSENT', 'structured-data', 'warn', finalUrl,
      'No Schema.org JSON-LD blocks detected',
      '0 <script type="application/ld+json"> blocks',
      'Add accurate Schema.org JSON-LD (e.g. Organization, Product, Article, FAQPage) matching visible page facts.'
    ));
  } else {
    for (const bad of jsonld.invalidBlocks) {
      findings.push(makeFinding(
        'JSONLD_MALFORMED', 'structured-data', 'fail', finalUrl,
        `Malformed JSON-LD block #${bad.index + 1}`,
        bad.error,
        'Fix JSON syntax in the <script type="application/ld+json"> block and validate with a JSON parser in CI.'
      ));
    }
    if (jsonld.unresolvedRefs.length > 0) {
      findings.push(makeFinding(
        'JSONLD_UNRESOLVED_ID', 'structured-data', 'warn', finalUrl,
        'JSON-LD contains unresolved local @id references',
        jsonld.unresolvedRefs.join(', '),
        'Ensure every local fragment @id reference corresponds to an entity defined in the page graph.'
      ));
    }
    const missingReq = jsonld.profileChecks.filter(c => c.missingRequired.length > 0);
    if (missingReq.length > 0) {
      findings.push(makeFinding(
        'JSONLD_MISSING_REQUIRED', 'structured-data', 'warn', finalUrl,
        'JSON-LD entity is missing core profile fields',
        missingReq.map(c => `${c.type} missing [${c.missingRequired.join(', ')}]`).join('; '),
        'Populate required Schema.org properties matching visible page facts.'
      ));
    }
    if (jsonld.validBlockCount > 0 && jsonld.invalidBlocks.length === 0 && missingReq.length === 0) {
      findings.push(makeFinding(
        'JSONLD_VALID', 'structured-data', 'pass', finalUrl,
        `Parsed ${jsonld.validBlockCount} valid Schema.org JSON-LD block(s)`,
        `Types: ${jsonld.types.join(', ') || 'none'}${jsonld.unassessedBlocks.length ? ` (${jsonld.unassessedBlocks.length} non-schema.org block(s) unassessed)` : ''}`,
        'No action required.'
      ));
    }
  }

  // 7) Citation evidence (descriptive only — never affects numeric readiness score)
  const ev = parsedHtml.evidence;
  const evidenceSummaryParts = [];
  if (ev.visibleDates.length > 0 || ev.articleMetaDates.length > 0) {
    const sampleDate = ev.visibleDates[0]?.datetime || ev.visibleDates[0]?.text || ev.articleMetaDates[0]?.value;
    evidenceSummaryParts.push(`date=${sampleDate}`);
  }
  if (ev.labeledTables.length > 0) {
    evidenceSummaryParts.push(`labeledTables=${ev.labeledTables.length} (headers: ${ev.labeledTables[0].headers.slice(0, 4).join(' / ')})`);
  }
  if (ev.externalLinkCount > 0) {
    evidenceSummaryParts.push(`externalLinks=${ev.externalLinkCount}`);
  }
  if (ev.metaAuthor) {
    evidenceSummaryParts.push(`author=${ev.metaAuthor}`);
  }
  findings.push(makeFinding(
    'CITATION_EVIDENCE_SUMMARY', 'citation-evidence', 'pass', finalUrl,
    evidenceSummaryParts.length
      ? 'Observable citation evidence extracted from initial HTML (descriptive)'
      : 'No dated metadata, labeled tables, or external source links detected in initial HTML (descriptive)',
    evidenceSummaryParts.length ? evidenceSummaryParts.join(' | ') : 'Consider adding visible update dates, structured specification tables (<th>/<td>), and primary source citations where relevant.',
    'Citation evidence is descriptive and excluded from the technical readiness score.'
  ));

  return {
    url,
    finalUrl,
    http: {
      status: res.status,
      contentType: res.contentType,
      bytes: res.bodyBuffer.length,
      truncated: res.truncated,
      durationMs: res.durationMs,
      redirectChain: res.redirectChain,
    },
    robots: {
      selectedBot,
      decision: selectedBotDecision,
      matrix: botMatrix,
    },
    indexing: {
      lang: parsedHtml.lang,
      title: parsedHtml.title,
      metaDescription: parsedHtml.metaDescription,
      canonicals: allCanonicals,
      hreflangs: parsedHtml.hreflangs,
      xRobots,
      metaRobots: parsedHtml.metaRobots,
      noindexHits: indexingEval.noindexHits,
      snippetRestrictions: indexingEval.snippetRestrictions,
      snippetLimits: indexingEval.snippetLimits,
      dataNosnippetCount: parsedHtml.dataNosnippetCount,
    },
    readability: parsedHtml.readability,
    structuredData: jsonld,
    evidence: ev,
    alternatesDeclared: {
      markdown: parsedHtml.markdownAlternates,
      feeds: parsedHtml.feedAlternates,
    },
    findings,
    readiness: scorePage(coreChecks),
  };
}

/**
 * Run a full GEO site audit for a target URL (plus optional deterministic sitemap sample).
 */
export async function runAudit(inputUrl, options = {}) {
  const normalizedTarget = new URL(inputUrl);
  if (!['http:', 'https:'].includes(normalizedTarget.protocol)) {
    throw new Error(`Unsupported URL protocol: ${normalizedTarget.protocol}`);
  }
  const origin = normalizedTarget.origin;
  // Resolve --bot against the bundled catalog case-insensitively, so `gptbot` and `GPTBot` agree.
  const requestedBot = String(options.bot || 'OAI-SearchBot').trim();
  const catalogBot = botsCatalog.bots.find(b => b.token.toLowerCase() === requestedBot.toLowerCase()) || null;
  const selectedBot = catalogBot ? catalogBot.token : requestedBot;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const sitemapSample = Math.max(0, Number(options.sitemapSample ?? 0));
  const allowPrivate = Boolean(options.allowPrivate);
  const userAgent = options.userAgent || `geo-site-audit/${TOOL_VERSION} (+https://fangxi.tech/)`;
  const ownAgentToken = userAgent.split(/[\/\s(]/)[0] || 'geo-site-audit';

  const fetchOpts = { timeoutMs, userAgent, allowPrivate };
  const fetcher = (u, extra = {}) => fetchResource(u, { ...fetchOpts, ...extra });
  fetcher.options = fetchOpts;

  // 1) Fetch and interpret /robots.txt (cached per origin so redirect targets reuse it)
  const robotsCache = new Map();
  const getRobotsState = async (targetOrigin) => {
    if (!robotsCache.has(targetOrigin)) {
      const robotsFetch = await fetcher(`${targetOrigin}/robots.txt`, { accept: 'text/plain,*/*;q=0.5', maxBytes: 512 * 1024 });
      robotsCache.set(targetOrigin, interpretRobotsFetch(robotsFetch));
    }
    return robotsCache.get(targetOrigin);
  };
  const requestedRobotsState = await getRobotsState(origin);

  // 2) Audit the primary supplied URL
  const primaryPage = await auditSinglePage({
    url: normalizedTarget.href,
    selectedBot,
    robotsState: requestedRobotsState,
    getRobotsState,
    fetcher,
    ownAgentToken,
  });

  // The site is scoped to the origin that actually served the primary page. When the supplied
  // URL redirects across origins (example.com -> www.example.com, http -> https), sitemap
  // discovery, sampling, and alternate files must follow the final origin; otherwise every
  // sitemap URL looks out-of-scope and --sitemap-sample silently samples nothing.
  // Any obtained response counts, including a 403/429 or challenge at the redirect target.
  let siteOrigin = origin;
  const primaryStatus = primaryPage.http?.status;
  if (typeof primaryStatus === 'number') {
    try {
      siteOrigin = new URL(primaryPage.finalUrl).origin;
    } catch {}
  }
  const robotsState = siteOrigin === origin ? requestedRobotsState : await getRobotsState(siteOrigin);
  const robotsUrl = `${siteOrigin}/robots.txt`;

  // 3) Discover sitemaps (from robots.txt Sitemap: directives or /sitemap.xml fallback)
  const declaredSitemaps = robotsState.parsed?.sitemaps || [];
  const sitemap = await discoverSitemaps({
    origin: siteOrigin,
    declaredSitemaps,
    fetcher,
    sameOriginOnly: true,
  });

  // 4) Optional deterministic same-origin sitemap sampling
  const sampledUrls = sitemapSample > 0
    ? deterministicSampleUrls(sitemap.urls, sitemapSample, new Set([normalizedTarget.href, primaryPage.finalUrl]))
    : [];
  const sampledPages = [];
  for (const sampleUrl of sampledUrls) {
    sampledPages.push(await auditSinglePage({
      url: sampleUrl,
      selectedBot,
      robotsState,
      getRobotsState,
      fetcher,
      ownAgentToken,
    }));
  }

  // 5) Optional alternate representations (/llms.txt, /llms-full.txt, declared markdown & feeds)
  const llmsTxt = await auditAlternateFile(`${siteOrigin}/llms.txt`, 'markdown', fetcher);
  const llmsFullTxt = await auditAlternateFile(`${siteOrigin}/llms-full.txt`, 'markdown', fetcher);

  const declaredMd = [];
  for (const alt of (primaryPage.alternatesDeclared?.markdown || []).slice(0, 2)) {
    if (alt.href === `${siteOrigin}/llms.txt` || alt.href === `${siteOrigin}/llms-full.txt`) {
      declaredMd.push({ ...alt, reusedFromRoot: true, state: alt.href.endsWith('/llms.txt') ? llmsTxt.state : llmsFullTxt.state });
    } else {
      declaredMd.push({ ...alt, ...(await auditAlternateFile(alt.href, 'markdown', fetcher)) });
    }
  }
  const declaredFeeds = [];
  for (const feed of (primaryPage.alternatesDeclared?.feeds || []).slice(0, 2)) {
    declaredFeeds.push({ ...feed, ...(await auditAlternateFile(feed.href, 'feed', fetcher)) });
  }

  const siteFindings = buildSitemapFindings({ sitemap, siteOrigin, sitemapSample, sampledCount: sampledPages.length });

  // A typo in --bot would otherwise grade against a token no crawler uses and quietly pass.
  if (!catalogBot) {
    siteFindings.push(makeFinding(
      'EVALUATED_BOT_UNKNOWN', 'access', 'warn', robotsUrl,
      `"${selectedBot}" is not in the bundled crawler catalog`,
      `robots.txt and indexing directives were evaluated for the token exactly as given. Known tokens: ${botsCatalog.bots.map(b => b.token).join(', ')}`,
      'Check the spelling of --bot, or ignore this if you are deliberately grading a crawler that is not in the catalog.'
    ));
  } else if (catalogBot.purpose !== 'search') {
    siteFindings.push(makeFinding(
      'EVALUATED_BOT_NOT_SEARCH', 'access', 'warn', robotsUrl,
      `${selectedBot} is cataloged as "${catalogBot.purpose}", not as a search crawler`,
      `The readiness score reflects access for ${selectedBot}. Blocking a training or product-control token is a legitimate choice and does not affect search visibility.`,
      'Grade search readiness against a search crawler such as OAI-SearchBot, PerplexityBot, Claude-SearchBot, Googlebot, or Bingbot.'
    ));
  }

  for (const [label, check] of [['llms.txt', llmsTxt], ['llms-full.txt', llmsFullTxt]]) {
    if (check.state === 'invalid') {
      siteFindings.push(makeFinding(
        'ALTERNATE_HTML_FALLBACK', 'alternates', 'warn', check.url,
        `/${label} returned HTTP 200 but appears invalid (${check.reason})`,
        `Status ${check.status}, Content-Type: ${check.contentType || 'unknown'}`,
        `Serve /${label} as UTF-8 text/plain or return a true HTTP 404 when not published.`
      ));
    }
  }

  const pages = [primaryPage, ...sampledPages];
  const readiness = aggregateSiteScore(pages);

  return {
    schemaVersion: SCHEMA_VERSION,
    tool: { name: 'geo-site-audit', version: TOOL_VERSION, userAgent },
    auditedAt: new Date().toISOString(),
    targetUrl: normalizedTarget.href,
    origin,
    siteOrigin,
    evaluatedBot: selectedBot,
    evaluatedBotInfo: catalogBot
      ? { known: true, vendor: catalogBot.vendor, purpose: catalogBot.purpose }
      : { known: false, vendor: null, purpose: null },
    limits: {
      timeoutMs,
      sitemapSampleRequested: sitemapSample,
      sitemapSampleExecuted: sampledPages.length,
      sameOriginOnly: true,
    },
    robotsTxt: {
      url: robotsUrl,
      fetchState: robotsState.fetchState,
      status: robotsState.status,
      truncated: robotsState.parsed?.truncated ?? false,
      sitemapsDeclared: declaredSitemaps,
      parseWarnings: robotsState.parsed?.warnings || [],
    },
    sitemap: {
      discoveredCount: sitemap.discoveredCount,
      readCount: sitemap.readCount,
      listedUrlCount: sitemap.urls.length,
      sampledUrlCount: sampledPages.length,
      localhostUrlCount: sitemap.localhostUrls.length,
      invalidUrlCount: sitemap.invalidUrls.length,
      outOfScopeCount: sitemap.outOfScopeCount,
      cyclesDetected: sitemap.cyclesDetected,
      truncatedBranches: sitemap.truncatedBranches,
      documents: sitemap.documents,
    },
    alternates: {
      llmsTxt,
      llmsFullTxt,
      markdownAlternates: declaredMd,
      feedAlternates: declaredFeeds,
    },
    readiness,
    siteFindings,
    pages,
    caveats: [
      'Initial-HTML readiness grades observable HTTP delivery, robots policy, indexing directives, and initial-HTML text extraction for the evaluated search bot.',
      'Technical readiness does not guarantee citations or rankings in any AI answer engine.',
      'Observed HTTP status applies only to the configured audit user-agent; third-party bots may encounter different edge/WAF policies.',
      'Blocking model-training bots (e.g. GPTBot, ClaudeBot) does not reduce the search-readiness score.',
    'A 403/429 or bot challenge served to the audit user-agent leaves the score undetermined; it is not evidence that a search crawler is blocked.',
    'A page whose initial HTML is a JavaScript shell or login wall is capped at 25/100, however clean its access configuration is.',
    ],
  };
}
