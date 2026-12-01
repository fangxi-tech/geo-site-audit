# Methodology & Scoring Rubric

`geo-site-audit` answers one concrete question that an automated CI run can verify reliably:

> **For this URL and this crawler policy, can a machine fetch the page, extract its main content from the initial HTML, and identify evidence it could cite?**

## 1. Initial-HTML Readiness Index (0–100)

The only numeric index in v1 is **Initial-HTML Readiness**, evaluated per HTML page and selected search bot (`--bot`, default `OAI-SearchBot`).

It combines **four equally weighted core checks** (25 points each):

| Core Check ID | Pass (25 pts) | Warn (12.5 pts) | Fail (0 pts) | Blocker Rule |
| --- | --- | --- | --- | --- |
| `HTTP_DELIVERY` | 2xx HTML response with `<= 2` redirect hops and no challenge wall | 2xx HTML with `> 2` redirect hops | Network error, non-2xx status other than `403` / `429`, or non-HTML content-type. A `403` / `429` or bot challenge served to the audit user-agent is **unknown**, not fail (see below) | **Confirmed fail forces page score to 0** |
| `ROBOTS_ALLOW` | `/robots.txt` allows the evaluated search bot on the target path (or `/robots.txt` is 404/410) | — | `/robots.txt` disallows the evaluated search bot | **Confirmed fail forces page score to 0** |
| `INDEXING_ALLOW` | No `noindex` / `none` and no page-level snippet block for the evaluated bot. `max-snippet:-1` (unlimited), positive `max-snippet` caps, and element-level `data-nosnippet` are reported descriptively and still pass | Page-level snippets disabled by `nosnippet` or `max-snippet:0` | Applicable `X-Robots-Tag` or `<meta name="robots">` specifies `noindex` or `none` | **Confirmed fail forces page score to 0** |
| `MAIN_CONTENT` | Substantive text extracted from initial HTML (`<main>`/`<article>` or `<body>` fallback) with `<title>` and `<h1>` | Thin initial-HTML text or missing `<title>` / `<h1>` | Client-rendered JS-only shell (dual-signal agreement) or login wall | **Fail caps page score at 25** |

### Undetermined Scores (`null`)
If a core check is `unknown` (for example, `/robots.txt` returned `503` or timed out, the audit agent itself was disallowed by `/robots.txt`, or the audit request was refused by bot mitigation) and no other core check failed with a confirmed blocker, the page score is reported as `null` (`undetermined`). When `--fail-below` is requested on an undetermined score, the CLI exits with code `2` instead of guessing.

### Bot Mitigation Aimed at the Audit Client
A response is treated as mitigation against the audit user-agent, not as a property of the page, when it carries Cloudflare's documented [`cf-mitigated: challenge`](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/) header on any status, challenge or interstitial markup on a `2xx` / `403` / `429` response (`PROBABLE_CHALLENGE_PAGE`), or a bare `403` / `429` (`AUDIT_FETCH_BLOCKED`). Challenge-like wording on a `404` or `5xx` error page does not count. `HTTP_DELIVERY`, `INDEXING_ALLOW`, and `MAIN_CONTENT` then stay `unknown`: the tool cannot see the real page, and an edge that challenges an unknown client may still admit verified search crawlers. A confirmed `ROBOTS_ALLOW` failure still scores `0`, including a `Disallow` in the `/robots.txt` of a redirect target that answered with a challenge. Other non-2xx responses (`404`, `5xx`, ...) remain confirmed failures.

### Content Cap
When `MAIN_CONTENT` fails (`POSSIBLE_JS_SHELL` or `PROBABLE_LOGIN_WALL`), the page score is capped at `25` and reported as `blocked` with `cappedBy: "MAIN_CONTENT"`. Most AI crawlers do not execute JavaScript, so a page that can be fetched but exposes no copy in its initial HTML is not three-quarters ready.

### Multi-Page Aggregation (`--sitemap-sample`)
When additional same-origin URLs are sampled from `/sitemap.xml`, the site-level readiness score equals the **lowest sampled page score** (alongside its URL). A healthy homepage cannot hide a broken product or documentation page.

"Same origin" means the origin that actually served the primary page (`siteOrigin` in the JSON report). If the supplied URL redirects across origins (`example.com` → `www.example.com`, `http` → `https`), `/robots.txt`, sitemap discovery, sampling, and `/llms.txt` checks follow the final origin. If `--sitemap-sample` is requested but no URL can be sampled, the report adds a `SITEMAP_SAMPLE_EMPTY` warning instead of silently grading one page.

## 2. What Does NOT Penalize the Score

- **Blocking model-training crawlers** (`GPTBot`, `ClaudeBot`, `Google-Extended`): Reported transparently in the bot policy matrix with **zero** search-readiness penalty.
- **Optional alternate files** (`/llms.txt`, `/llms-full.txt`, Markdown alternates, RSS/Atom): Audited and reported as `present`, `absent`, `invalid`, or `unverified` so you can catch broken `200 OK` HTML fallbacks, without inflating or penalizing readiness.
- **Citation evidence** (visible update dates, labeled HTML `<table>` specs, external citations, author tags): Reported descriptively with excerpts so teams can review factual density without gamifying raw counts.

## 3. Explicit Limitations

1. **No JavaScript execution**: `geo-site-audit` inspects the initial HTTP HTML response without headless Chrome; visual CSS layout and post-hydration DOM mutations are outside its scope.
2. **Audit User-Agent scope**: An HTTP `200 OK` observed by `geo-site-audit` proves access for that user-agent only; edge WAF/CDN rules may behave differently for vendor crawler IPs.
3. **Readiness != guaranteed AI ranking**: Passing technical readiness removes retrieval blockers; actual AI citations depend on third-party authority, category competition, and live engine retrieval policies.

## 4. Scoring Changes in 1.1.0

Scores from 1.1.0 are not directly comparable with 1.0.0 for the affected pages:

| Situation | 1.0.0 | 1.1.0 |
| --- | --- | --- |
| Audit user-agent receives `403` / `429` or a bot challenge | `0` (`blocked`), exit `1` with `--fail-below` | `null` (`undetermined`), exit `2` with `--fail-below` |
| JavaScript shell or login wall, other checks pass | `75` (`needs-attention`) | `25` (`blocked`) |
| `max-snippet:-1`, positive `max-snippet`, or `data-nosnippet` only | `87.5` | `100` |

## 5. Behavior Changes in 1.2.0

| Situation | 1.1.0 | 1.2.0 |
| --- | --- | --- |
| `User-agent: GPT` (or `Claude`, ...) with `--bot GPTBot` | Treated as the bot's group by prefix | Ignored; the exact product token is required, and the ignored group is named in the evidence |
| X-Robots-Tag / meta scoped to a bot whose name is a prefix of the evaluated bot | Applied | Not applied |
| Page in GBK, GB18030, Big5, or another declared non-UTF-8 encoding | Decoded as UTF-8 (garbled titles and headings) | Decoded with the declared encoding: byte-order mark first, then the `Content-Type` charset, then `<meta>` |
| `@id` reference to an entity nested in another node, or defined on another page | `JSONLD_UNRESOLVED_ID` | Resolved, or counted as an external reference |
| Sitemap listing only localhost URLs | `SITEMAP_MISSING_OR_EMPTY` | `SITEMAP_LOCALHOST_URL` |

New advisory findings, none of which change the score: `CANONICAL_POINTS_ELSEWHERE`, `HREFLANG_INCONSISTENT`, `EVALUATED_BOT_UNKNOWN`, `EVALUATED_BOT_NOT_SEARCH`.
