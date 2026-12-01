# Release CI Checklist for AI Search Readiness

Use this checklist before deploying marketing sites, documentation portals, or cross-border product pages.

- [ ] **HTTP delivery (`HTTP_DELIVERY`)**: Public URLs return `200 OK` with `Content-Type: text/html; charset=utf-8` and `<= 2` redirect hops.
- [ ] **Search bot access (`ROBOTS_ALLOW`)**: `/robots.txt` explicitly permits intended search crawlers (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`, `Googlebot`, `Bingbot`) on public paths, independent of training bot opt-outs (`GPTBot`, `ClaudeBot`).
- [ ] **No accidental `noindex` (`INDEXING_ALLOW`)**: Neither `X-Robots-Tag` nor `<meta name="robots">` blocks indexing on production landing pages.
- [ ] **Canonical alignment (`CANONICAL_CONFLICT`, `CANONICAL_CROSS_DOMAIN`)**: Single self-consistent `<link rel="canonical">` per page pointing to the production HTTPS origin.
- [ ] **Initial-HTML readability (`MAIN_CONTENT`, `POSSIBLE_JS_SHELL`)**: Core headings, copy, pricing, and specification tables exist in the initial HTML response without requiring client-side JavaScript execution.
- [ ] **Valid JSON-LD (`JSONLD_MALFORMED`, `JSONLD_MISSING_REQUIRED`)**: Every `<script type="application/ld+json">` parses cleanly and reflects visible page facts.
- [ ] **Clean Sitemap (`SITEMAP_LOCALHOST_URL`)**: `/sitemap.xml` is declared in `/robots.txt` and contains zero `localhost` or staging URLs.
- [ ] **Optional `/llms.txt` (`ALTERNATE_HTML_FALLBACK`)**: If published, `/llms.txt` returns `text/plain` or `text/markdown` — never an SPA `200 OK` HTML shell.
- [ ] **Manual check — WAF / CDN logs**: Verify edge bot-fight rules do not challenge verified search crawlers even when your audit runner receives `200 OK`.
