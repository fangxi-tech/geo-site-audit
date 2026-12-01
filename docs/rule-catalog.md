# Rule Catalog

Every finding emitted by `geo-site-audit` carries a stable rule ID, observed evidence, and suggested remediation.

## Access & Robots (`access`)

### `ROBOTS_ALLOW`
- **Checks**: RFC 9309 longest-prefix match against `/robots.txt` for the evaluated search bot (`--bot`).
- **Source**: [RFC 9309 — Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html)
- **Fix**: Add an explicit `Allow` rule for the target search bot (e.g., `OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`) on public paths while keeping training bots (`GPTBot`, `ClaudeBot`) configured independently.

### `ROBOTS_UNAVAILABLE`
- **Checks**: `/robots.txt` returned `401`, `403`, `429`, `5xx`, network error, or a `200 OK` HTML SPA fallback.
- **Fix**: Serve `/robots.txt` with `HTTP 200` and `Content-Type: text/plain; charset=utf-8` (or a true `404` when absent).

### `AUDIT_AGENT_DISALLOWED`
- **Checks**: `/robots.txt` disallows `geo-site-audit`'s own outbound user-agent token.
- **Fix**: Permit the audit user-agent or pass `--user-agent` matching an allowed internal audit token.

### `HTTP_DELIVERY` / `HTTP_FETCH_ERROR` / `HTTP_NON_2XX` / `HTTP_NON_HTML` / `HTTP_LONG_REDIRECT_CHAIN`
- **Checks**: Observed HTTP status, redirect chain length, and HTML `Content-Type` for the requested URL.
- **Fix**: Ensure public pages resolve to `HTTP 200` HTML within `<= 2` redirect hops.

## Indexing & Page Identity (`indexing`)

### `INDEXING_ALLOW` / `INDEXING_NOINDEX` / `INDEXING_SNIPPET_RESTRICTED`
- **Checks**: Applicable HTTP `X-Robots-Tag` headers, `<meta name="robots">` / bot-scoped meta tags, and `data-nosnippet` attributes.
- **Fix**: Remove `noindex` / `none` from intended public landing pages; review `nosnippet` or `max-snippet` restrictions if factual passages should remain quotable.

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
- **Fix**: Enable SSR or static generation for public marketing, documentation, and product specification pages.

### `PROBABLE_CHALLENGE_PAGE` / `PROBABLE_LOGIN_WALL`
- **Checks**: Interstitial bot-verification titles/bodies or authentication gates on thin responses.
- **Fix**: Exempt verified public pages and documented search crawlers from interactive challenge walls.

## Structured Data (`structured-data`)

### `JSONLD_VALID` / `JSONLD_ABSENT` / `JSONLD_MALFORMED` / `JSONLD_UNRESOLVED_ID` / `JSONLD_MISSING_REQUIRED`
- **Checks**: Independent parsing of every `<script type="application/ld+json">` block, supporting `@graph`, top-level arrays, `@type` arrays, local `@id` resolution, and documented Schema.org profiles (`Organization`, `WebSite`, `Article`, `NewsArticle`, `Product`, `Service`, `FAQPage`, `BreadcrumbList`).
- **Fix**: Fix invalid JSON syntax, resolve dangling local `@id` references, and populate required fields consistent with visible page content.

## Sitemap & Alternate Representations (`sitemap`, `alternates`, `citation-evidence`)

### `SITEMAP_DISCOVERED` / `SITEMAP_MISSING_OR_EMPTY` / `SITEMAP_LOCALHOST_URL`
- **Checks**: `Sitemap:` declarations in `/robots.txt` with `/sitemap.xml` fallback; handles `<urlset>`, `<sitemapindex>`, namespaces, gzip, and cycle detection.
- **Fix**: Publish a clean `/sitemap.xml` with canonical public HTTPS URLs only.

### `ALTERNATE_HTML_FALLBACK`
- **Checks**: Optional `/llms.txt`, `/llms-full.txt`, declared Markdown alternates, and RSS/Atom feeds returning `HTTP 200` HTML instead of plain text or XML.
- **Fix**: Serve plain UTF-8 text/markdown/XML or return a real `404` when unused.

### `CITATION_EVIDENCE_SUMMARY`
- **Checks**: Descriptive summary of visible publication/update dates (excluding bare copyright years), labeled HTML tables (`<th>` + `<td>`), named authors, and external reference links.
