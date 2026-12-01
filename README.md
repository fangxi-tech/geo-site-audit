# geo-site-audit

[English](./README.md) | [简体中文](./README.zh-CN.md)

Zero-dependency Node.js 20+ CLI to audit whether web pages are **fetchable**, **readable from initial HTML**, and **citation-ready** for AI search engines (GEO — Generative Engine Optimization).

Built around one concrete question a CI run can verify reliably:

> **For this URL and this crawler policy, can a machine fetch the page, extract its main content from the initial HTML, and identify evidence it could cite?**

## Quick Start

Requires Node.js 20 or newer. There is nothing to install: the CLI has no npm dependencies.

### 1. Clone and run one command

```bash
git clone https://github.com/fangxi-tech/geo-site-audit.git
cd geo-site-audit
node bin/geo-site-audit.js https://example.com/docs/specs/ --bot OAI-SearchBot
```

### 2. Read the finding with its matched rule and line number

Excerpt of the output when `/robots.txt` blocks the page for the evaluated bot:

```text
Readiness Index   : 0 / 100 [blocked]

--- Page: https://example.com/docs/specs/ (Score: 0 / 100) ---
  [FAIL]    ROBOTS_ALLOW
            Robots policy blocks OAI-SearchBot
            Evidence : User-agent: oai-searchbot -> Disallow: /docs/ (line 2)
            Fix      : Add an explicit Allow rule for OAI-SearchBot covering this path in /robots.txt if you want this URL indexed by AI search.

--- AI Crawler Policy Matrix (from /robots.txt) ---
  OAI-SearchBot      search           DISALLOW  Disallow: /docs/ (line 2)
  GPTBot             training         DISALLOW  Disallow: / (line 5)
```

### 3. Apply the targeted fix and re-run

RFC 9309 applies the longest matching rule, so one more specific `Allow` opens the public page while the rest of `/docs/` and the training opt-out stay untouched (full template: [`templates/robots.txt`](./templates/robots.txt)):

```txt
User-agent: OAI-SearchBot
Allow: /docs/specs/
Disallow: /docs/

User-agent: GPTBot
Disallow: /
```

The same command now reports:

```text
Readiness Index   : 100 / 100 [ready]

--- Page: https://example.com/docs/specs/ (Score: 100 / 100) ---
  [PASS]    ROBOTS_ALLOW
            Robots policy allows OAI-SearchBot
            Evidence : User-agent: oai-searchbot -> Allow: /docs/specs/ (line 2)

--- AI Crawler Policy Matrix (from /robots.txt) ---
  OAI-SearchBot      search           ALLOW     Allow: /docs/specs/ (line 2)
  GPTBot             training         DISALLOW  Disallow: / (line 6)
```

Blocking training bots (`GPTBot`, `ClaudeBot`) carries **zero** search-readiness penalty.

## What It Audits (7 Categories)

1. **Fetch & Crawler Access (RFC 9309)**: Evaluates `/robots.txt` with exact product-token group selection (`User-agent: GPT` does not govern `GPTBot`), longest-match octet precedence, `Allow` tie-breaking, wildcards `*`, terminal `$`, percent-encoding preservation (`/a%2Fb` vs `/a/b`), UTF-8/BOM/CRLF handling, and separates observed HTTP access from simulated bot policies.
2. **Initial-HTML Readability**: Custom zero-dependency HTML tokenizer (handling quoted `>` in attributes, comments, entities, and raw script/style blocks) + `Intl.Segmenter` word-unit measurement across English and Chinese. Pages are decoded with their declared charset (UTF-8, GBK, GB18030, Big5, ...). Flags `POSSIBLE_JS_SHELL` only when dual signals agree (empty app mount root + thin text), and separates challenge/login walls.
3. **Indexing & Page Identity**: Parses HTTP `X-Robots-Tag` headers, HTML `<meta name="robots">` / bot-scoped directives, page-level snippet blocks (`nosnippet` / `max-snippet:0`; `max-snippet:-1` and positive caps are not treated as blocks, `data-nosnippet` is reported descriptively), HTTP + HTML canonicals (detecting conflicts, cross-domain targets, and a canonical that points at another page), `<html lang>`, and basic `hreflang` consistency (code syntax, one URL per code, self-reference).
4. **Structured Data (Schema.org JSON-LD)**: Parses each `<script type="application/ld+json">` block independently with `@graph`, top-level array, `@type` array, and same-document `@id` resolution (cross-page references are not flagged) plus documented field profiles.
5. **Sitemap Discovery**: Follows `Sitemap:` directives with `/sitemap.xml` fallback; handles `<urlset>`, `<sitemapindex>`, XML namespaces, `.gz` decompression with byte limits, cycle detection, and deterministic prefix-balanced sampling (`--sitemap-sample`). When the supplied URL redirects to another origin (`example.com` → `www.example.com`), discovery and sampling follow the final origin.
6. **Citation Evidence (Descriptive)**: Extracts visible publication/update dates (ignoring bare copyright years), labeled HTML `<table>` specs (`<th>`/`<td>`), author tags, and external reference links — outside the numeric score.
7. **Alternate Representations (Optional)**: Checks `/llms.txt`, `/llms-full.txt`, `<link rel="alternate" type="text/markdown">`, and RSS/Atom feeds, catching `200 OK` SPA HTML fallbacks posing as plain text or XML.

## CLI Usage & Exit Codes

```text
geo-site-audit <url> [--bot OAI-SearchBot] [--user-agent <http-ua>]
                     [--sitemap-sample <n>] [--timeout <ms>]
                     [--json | --md] [--output <file>] [--fail-below <0..100>]
                     [--allow-private] [--help] [--version]
```

| Exit Code | Meaning |
| --- | --- |
| `0` | Audit completed (and passed `--fail-below` if configured) |
| `1` | Initial-HTML readiness score fell below `--fail-below` |
| `2` | Invalid arguments, runtime/network execution error, or undetermined score (`null`) with `--fail-below` |

### Use in GitHub Actions

See [`examples/github-actions.yml`](./examples/github-actions.yml) and [`action.yml`](./action.yml):

```yaml
- uses: fangxi-tech/geo-site-audit@v1
  with:
    url: https://example.com/
    bot: OAI-SearchBot
    sitemap-sample: 3
    fail-below: 85
    format: md
    output: geo-audit-report.md
```

## Interpreting the Readiness Index & Limitations

- **Four equally weighted core checks** (25 pts pass / 12.5 warn / 0 fail): `HTTP_DELIVERY`, `ROBOTS_ALLOW`, `INDEXING_ALLOW`, `MAIN_CONTENT`.
- Any confirmed access or indexing blocker (`HTTP_DELIVERY`, `ROBOTS_ALLOW`, or `INDEXING_ALLOW` = `fail`) sets the page score to `0`.
- `MAIN_CONTENT` = `fail` (JavaScript shell or login wall) caps the page score at `25`: a page that can be fetched but exposes no copy in its initial HTML is not mostly ready.
- A `403` / `429` or bot challenge served to the audit user-agent leaves the score **undetermined** (`null`; exit code `2` with `--fail-below`). It shows how the edge treats this client, not whether a search crawler is blocked.
- When sampling multiple pages (`--sitemap-sample N`), the site score reports the **lowest sampled page score and its URL**.
- **Scope caveat**: Technical readiness verifies initial-HTML fetchability and readability only. It does not execute client-side JavaScript, verify edge WAF behavior for vendor IPs, or guarantee rankings/citations in any AI engine.

Read the full specification in [`docs/methodology.md`](./docs/methodology.md), [`docs/rule-catalog.md`](./docs/rule-catalog.md), and [`docs/bot-sources.md`](./docs/bot-sources.md).

## Templates & Checklists

- Templates: [`templates/robots.txt`](./templates/robots.txt) · [`templates/llms.txt`](./templates/llms.txt) · [`templates/sitemap.xml`](./templates/sitemap.xml) · [`templates/article.jsonld`](./templates/article.jsonld) · [`templates/product.jsonld`](./templates/product.jsonld)
- Checklists: [`checklists/release-ci.md`](./checklists/release-ci.md) · [`checklists/ecommerce-product.md`](./checklists/ecommerce-product.md) · [`checklists/geo-vendor-evaluation.md`](./checklists/geo-vendor-evaluation.md)
- JSON Schema: [`schemas/report-v1.schema.json`](./schemas/report-v1.schema.json)

## Development & Offline Tests

```bash
npm test
```

All tests use Node's built-in `node:test` runner and a local fixture HTTP server — zero external npm dependencies, runs 100% offline.

## Maintainer & Resources

Maintained by [FANGXI (Shenzhen Fangxi Intelligent Technology Co., Ltd.)](https://fangxi.tech/), based in Shenzhen, China, focused on web readability, citation evidence, and white-hat GEO engineering (products: GoEO for GEO monitoring & optimization, Eupalo for AI market simulation).

- Engineering guides (Chinese):
  - [Shenzhen Enterprise GEO Vendor Evaluation & Acceptance Guide](https://fangxi.tech/news/guides/shenzhen-geo-selection/)
  - [Fixing AI Product Spec & Price Hallucinations: Fact-Correction Guide](https://fangxi.tech/news/guides/ai-fact-correction/)
  - [Why Independent Export Sites Miss ChatGPT Recommendations: Overseas GEO Troubleshooting](https://fangxi.tech/news/guides/overseas-chatgpt-geo/)
- Optional hosted multi-platform brand diagnosis: [https://fangxi.tech/diagnosis/](https://fangxi.tech/diagnosis/)

## License

[MIT](./LICENSE)
