# Rule Catalog

Every finding emitted by `geo-site-audit` carries a stable rule ID, observed evidence, and suggested remediation.

## Access & Robots (`access`)

### `ROBOTS_ALLOW`
- **Checks**: RFC 9309 longest-prefix match against `/robots.txt` for the evaluated search bot (`--bot`).
- **Source**: [RFC 9309 — Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html)
- **Fix**: Add an explicit `Allow` rule for the target search bot (e.g., `OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`) on public paths while keeping training bots (`GPTBot`, `ClaudeBot`) configured independently.

### `ROBOTS_UNAVAILABLE`
- **Checks**: `/robots.txt` returned `401`, `403`, `429`, `5xx`, network error, or a `200 OK` HTML SPA fallback. Also raised for the `/robots.txt` of a cross-origin redirect target.
- **Fix**: Serve `/robots.txt` with `HTTP 200` and `Content-Type: text/plain; charset=utf-8` (or a true `404` when absent).

### `AUDIT_AGENT_DISALLOWED`
- **Checks**: `/robots.txt` disallows `geo-site-audit`'s own outbound user-agent token.
- **Fix**: Permit the audit user-agent or pass `--user-agent` matching an allowed internal audit token.

### `HTTP_DELIVERY` / `HTTP_FETCH_ERROR` / `HTTP_NON_2XX` / `HTTP_NON_HTML` / `HTTP_LONG_REDIRECT_CHAIN`
- **Checks**: Observed HTTP status, redirect chain length, and HTML `Content-Type` for the requested URL. `403` / `429` and challenge responses are reported by the two rules below instead of `HTTP_NON_2XX`.
- **Fix**: Ensure public pages resolve to `HTTP 200` HTML within `<= 2` redirect hops.

### `AUDIT_FETCH_BLOCKED` / `PROBABLE_CHALLENGE_PAGE`
- **Checks**: The audit request was refused with a bare `403` / `429` (`AUDIT_FETCH_BLOCKED`), or answered with a bot challenge or interstitial identified by the `cf-mitigated: challenge` header or by challenge markup on a `2xx` / `403` / `429` response (`PROBABLE_CHALLENGE_PAGE`).
- **Severity**: `warn`. The page score becomes undetermined (`null`), because the response describes how the edge treats this audit client, not what a search crawler receives.
- **Source**: [Cloudflare — Detect a Challenge Page response](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/)
- **Fix**: Check WAF/CDN bot rules and server logs for the evaluated search bot and allow verified search crawlers on public paths. To audit page content, allowlist the audit user-agent or run from an allowed network.

## Indexing & Page Identity (`indexing`)

### `INDEXING_ALLOW` / `INDEXING_NOINDEX` / `INDEXING_SNIPPET_RESTRICTED`
- **Checks**: Applicable HTTP `X-Robots-Tag` headers and `<meta name="robots">` / bot-scoped meta tags.
- **`INDEXING_SNIPPET_RESTRICTED`** fires only when snippets are disabled for the whole page: `nosnippet` or `max-snippet:0`. `max-snippet:-1` means "no limit" (the default emitted by common SEO plugins), a positive `max-snippet` only caps length, and `data-nosnippet` hides individual elements; all three are listed in the `INDEXING_ALLOW` evidence without lowering the score.
- **Source**: [Google robots meta tag, `data-nosnippet`, and `X-Robots-Tag` specifications](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag)
- **Fix**: Remove `noindex` / `none` from intended public landing pages; remove `nosnippet` / `max-snippet:0` if factual passages should remain quotable.

### `CANONICAL_MISSING` / `CANONICAL_CONFLICT` / `CANONICAL_CROSS_DOMAIN`
- **Checks**: `<link rel="canonical">` and HTTP `Link: <...>; rel="canonical"` headers.
- **Fix**: Emit one consistent canonical URL pointing to the preferred production HTTPS URL.

### `HTML_LANG_MISSING`
- **Checks**: Presence of `lang` on the root `<html>` tag.
- **Fix**: Declare the primary document language (e.g., `<html lang="en">` or `<html lang="zh-CN">`).

## Initial-HTML Readability (`readability`)

### `MAIN_CONTENT` / `POSSIBLE_JS_SHELL` / `THIN_INITIAL_HTML` / `MISSING_TITLE_OR_H1`
- **Checks**: Substantive initial-HTML text extracted from `<main>`/`<article>` (or `<body>` minus nav/footer/scripts/hidden nodes) measured via `Intl.Segmenter` across English and Chinese.
- **Dual-signal rule for `POSSIBLE_JS_SHELL`**: Triggered only when low substantive text agrees with an empty SPA mount root (`#root`, `#app`, `#__next`, `#__nuxt`) or a JavaScript-required `<noscript>` notice.
- **Scoring**: `POSSIBLE_JS_SHELL` is a `MAIN_CONTENT` failure and caps the page score at `25`.
- **Fix**: Enable SSR or static generation for public marketing, documentation, and product specification pages.

### `PROBABLE_LOGIN_WALL`
- **Checks**: Authentication gates on thin responses. Counts as a `MAIN_CONTENT` failure (page capped at `25`).
- **Fix**: Expose public documentation or product specifications without authentication if they are meant to be cited.

## Structured Data (`structured-data`)

### `JSONLD_VALID` / `JSONLD_ABSENT` / `JSONLD_MALFORMED` / `JSONLD_UNRESOLVED_ID` / `JSONLD_MISSING_REQUIRED`
- **Checks**: Independent parsing of every `<script type="application/ld+json">` block, supporting `@graph`, top-level arrays, `@type` arrays, local `@id` resolution, and documented Schema.org profiles (`Organization`, `WebSite`, `Article`, `NewsArticle`, `Product`, `Service`, `FAQPage`, `BreadcrumbList`).
- **Fix**: Fix invalid JSON syntax, resolve dangling local `@id` references, and populate required fields consistent with visible page content.

## Sitemap & Alternate Representations (`sitemap`, `alternates`, `citation-evidence`)

### `SITEMAP_DISCOVERED` / `SITEMAP_MISSING_OR_EMPTY` / `SITEMAP_LOCALHOST_URL` / `SITEMAP_SAMPLE_EMPTY`
- **Checks**: `Sitemap:` declarations in `/robots.txt` with `/sitemap.xml` fallback; handles `<urlset>`, `<sitemapindex>`, namespaces, gzip, and cycle detection. Only URLs on the origin that served the primary page (after redirects) are in scope.
- **`SITEMAP_SAMPLE_EMPTY`**: `--sitemap-sample N` was requested but no URL could be sampled (for example, the sitemap lists `http://` URLs on an `https://` site, or a different host), so the score covers the primary URL only.
- **Fix**: Publish a clean `/sitemap.xml` with canonical public HTTPS URLs only.

### `ALTERNATE_HTML_FALLBACK`
- **Checks**: Optional `/llms.txt`, `/llms-full.txt`, declared Markdown alternates, and RSS/Atom feeds returning `HTTP 200` HTML instead of plain text or XML.
- **Fix**: Serve plain UTF-8 text/markdown/XML or return a real `404` when unused.

### `CITATION_EVIDENCE_SUMMARY`
- **Checks**: Descriptive summary of visible publication/update dates (excluding bare copyright years), labeled HTML tables (`<th>` + `<td>`), named authors, and external reference links.
