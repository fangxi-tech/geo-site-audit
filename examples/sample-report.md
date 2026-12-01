# GEO Site Audit Report

- **Target URL**: https://fangxi.tech/news/guides/shenzhen-geo-selection/
- **Evaluated Search Bot**: `OAI-SearchBot`
- **Initial-HTML Readiness**: **100 / 100** (ready)
- **Pages Evaluated**: 1 (primary + 0 sampled from sitemap)
- **Audited At**: 2026-12-01T10:57:43.025Z
- **Tool**: `geo-site-audit/1.0.0` (schema `1.0.0`)

## Core Findings

| Severity | Rule ID | URL | Finding & Evidence | Remediation |
| --- | --- | --- | --- | --- |
| PASS | `ROBOTS_ALLOW` | https://fangxi.tech/news/guides/shenzhen-geo-selection/ | Robots policy allows OAI-SearchBot — User-agent: oai-searchbot -> Allow: / (line 5) | No change required for search crawling access. |
| PASS | `HTTP_DELIVERY` | https://fangxi.tech/news/guides/shenzhen-geo-selection/ | Observed audit HTTP fetch succeeded (200 HTML) — 200 text/html; charset=utf-8 (34402 bytes, 765 ms, 0 redirects). Note: establishes access for this audit user-agent only. | No action required. |
| PASS | `INDEXING_ALLOW` | https://fangxi.tech/news/guides/shenzhen-geo-selection/ | No blocking noindex or nosnippet directive detected — X-Robots-Tag: none; meta robots: none | No action required. |
| PASS | `MAIN_CONTENT` | https://fangxi.tech/news/guides/shenzhen-geo-selection/ | Substantive main content extracted from initial HTML — Container: main-or-article, 1912 word-units (3632 chars), H1: "深圳企业 GEO 服务商选型与验收指南", paragraphs: 13, tables: 1 | No action required. |
| PASS | `JSONLD_VALID` | https://fangxi.tech/news/guides/shenzhen-geo-selection/ | Parsed 1 valid Schema.org JSON-LD block(s) — Types: Article, BreadcrumbList, FAQPage | No action required. |
| PASS | `CITATION_EVIDENCE_SUMMARY` | https://fangxi.tech/news/guides/shenzhen-geo-selection/ | Observable citation evidence extracted from initial HTML (descriptive) — date=2026-12-01T10:00:00+08:00 \| labeledTables=1 (headers: 评估维度 / 工程化白帽 GEO 团队（推荐） / 外包发稿 / 刷量代运营（高风险）) | Citation evidence is descriptive and excluded from the technical readiness score. |
| PASS | `SITEMAP_DISCOVERED` | https://fangxi.tech/sitemap.xml | Discovered 28 same-origin URL(s) across 1 sitemap document(s) — Sampled additional pages: 0 (requested --sitemap-sample 0) | No action required. |

## AI Bot Policy Matrix (Simulated from `/robots.txt`)

> `/robots.txt` status: `ok` (HTTP 200). Blocking training bots carries **zero** search-readiness penalty.

| Bot Token | Vendor | Purpose | Decision | Winning Rule / Group |
| --- | --- | --- | --- | --- |
| `OAI-SearchBot` | OpenAI | search | **ALLOW** | `Allow: /` (line 5) |
| `ChatGPT-User` | OpenAI | user-retrieval | **ALLOW** | `Allow: /` (line 8) |
| `GPTBot` | OpenAI | training | **ALLOW** | `Allow: /` (line 11) |
| `PerplexityBot` | Perplexity | search | **ALLOW** | `Allow: /` (line 14) |
| `Perplexity-User` | Perplexity | user-retrieval | **ALLOW** | `Allow: /` (line 44) |
| `Claude-SearchBot` | Anthropic | search | **ALLOW** | `Allow: /` (line 17) |
| `Claude-User` | Anthropic | user-retrieval | **ALLOW** | `Allow: /` (line 20) |
| `ClaudeBot` | Anthropic | training | **ALLOW** | `Allow: /` (line 23) |
| `Googlebot` | Google | search | **ALLOW** | `Allow: /` (line 26) |
| `Google-Extended` | Google | product-control | **ALLOW** | `Allow: /` (line 29) |
| `Bingbot` | Microsoft | search | **ALLOW** | `Allow: /` (line 44) |
| `Baiduspider` | Baidu | search *(AI surface mapping unverified)* | **ALLOW** | `Allow: /` (line 32) |
| `Bytespider` | ByteDance | product-control *(AI surface mapping unverified)* | **ALLOW** | `Allow: /` (line 35) |

## Sitemap & Alternate Representations (Optional)

- **Sitemap**: discovered 1 doc(s), read 1, listed 28 same-origin URL(s).
- `/llms.txt`: **present** (7897 bytes, 39 links)
- `/llms-full.txt`: **present** (26534 bytes)
- **Declared Markdown alternates**: https://fangxi.tech/news/guides/shenzhen-geo-selection/guide.md (present)
- **RSS/Atom feeds**: https://fangxi.tech/news/feed.xml (present)

## Methodology Notes & Limits

- Initial-HTML readiness grades observable HTTP delivery, robots policy, indexing directives, and initial-HTML text extraction for the evaluated search bot.
- Technical readiness does not guarantee citations or rankings in any AI answer engine.
- Observed HTTP status applies only to the configured audit user-agent; third-party bots may encounter different edge/WAF policies.
- Blocking model-training bots (e.g. GPTBot, ClaudeBot) does not reduce the search-readiness score.
