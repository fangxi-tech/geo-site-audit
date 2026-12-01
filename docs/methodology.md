# Methodology & Scoring Rubric

`geo-site-audit` answers one concrete question that an automated CI run can verify reliably:

> **For this URL and this crawler policy, can a machine fetch the page, extract its main content from the initial HTML, and identify evidence it could cite?**

## 1. Initial-HTML Readiness Index (0–100)

The only numeric index in v1 is **Initial-HTML Readiness**, evaluated per HTML page and selected search bot (`--bot`, default `OAI-SearchBot`).

It combines **four equally weighted core checks** (25 points each):

| Core Check ID | Pass (25 pts) | Warn (12.5 pts) | Fail (0 pts) | Blocker Rule |
| --- | --- | --- | --- | --- |
| `HTTP_DELIVERY` | 2xx HTML response with `<= 2` redirect hops and no challenge wall | 2xx HTML with `> 2` redirect hops | Network error, non-2xx status, non-HTML content-type, or challenge page | **Confirmed fail forces page score to 0** |
| `ROBOTS_ALLOW` | `/robots.txt` allows the evaluated search bot on the target path (or `/robots.txt` is 404/410) | — | `/robots.txt` disallows the evaluated search bot | **Confirmed fail forces page score to 0** |
| `INDEXING_ALLOW` | No blocking `noindex` / `none` / snippet restrictions for the evaluated bot | `nosnippet`, `max-snippet`, or `data-nosnippet` restrictions present | Applicable `X-Robots-Tag` or `<meta name="robots">` specifies `noindex` or `none` | **Confirmed fail forces page score to 0** |
| `MAIN_CONTENT` | Substantive text extracted from initial HTML (`<main>`/`<article>` or `<body>` fallback) with `<title>` and `<h1>` | Thin initial-HTML text or missing `<title>` / `<h1>` | Client-rendered JS-only shell (dual-signal agreement) or login wall | Contributes 0 points |

### Undetermined Scores (`null`)
If a core check is `unknown` (for example, `/robots.txt` returned `503` or timed out, or the audit agent itself was disallowed by `/robots.txt`) and no other core check failed with a confirmed blocker, the page score is reported as `null` (`undetermined`). When `--fail-below` is requested on an undetermined score, the CLI exits with code `2` instead of guessing.

### Multi-Page Aggregation (`--sitemap-sample`)
When additional same-origin URLs are sampled from `/sitemap.xml`, the site-level readiness score equals the **lowest sampled page score** (alongside its URL). A healthy homepage cannot hide a broken product or documentation page.

## 2. What Does NOT Penalize the Score

- **Blocking model-training crawlers** (`GPTBot`, `ClaudeBot`, `Google-Extended`): Reported transparently in the bot policy matrix with **zero** search-readiness penalty.
- **Optional alternate files** (`/llms.txt`, `/llms-full.txt`, Markdown alternates, RSS/Atom): Audited and reported as `present`, `absent`, `invalid`, or `unverified` so you can catch broken `200 OK` HTML fallbacks, without inflating or penalizing readiness.
- **Citation evidence** (visible update dates, labeled HTML `<table>` specs, external citations, author tags): Reported descriptively with excerpts so teams can review factual density without gamifying raw counts.

## 3. Explicit Limitations

1. **No JavaScript execution**: `geo-site-audit` inspects the initial HTTP HTML response without headless Chrome; visual CSS layout and post-hydration DOM mutations are outside its scope.
2. **Audit User-Agent scope**: An HTTP `200 OK` observed by `geo-site-audit` proves access for that user-agent only; edge WAF/CDN rules may behave differently for vendor crawler IPs.
3. **Readiness != guaranteed AI ranking**: Passing technical readiness removes retrieval blockers; actual AI citations depend on third-party authority, category competition, and live engine retrieval policies.
