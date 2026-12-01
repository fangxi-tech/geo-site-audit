# Crawler & Control Token Sources

All bot definitions live in [`data/bots.json`](../data/bots.json) with vendor documentation links and last-reviewed dates.

| Product Token | Vendor | Purpose | Search Score Impact | Primary Source |
| --- | --- | --- | --- | --- |
| `OAI-SearchBot` | OpenAI | Search crawling | Yes (when selected) | https://developers.openai.com/api/docs/bots |
| `ChatGPT-User` | OpenAI | User-triggered retrieval | No | https://developers.openai.com/api/docs/bots |
| `GPTBot` | OpenAI | Model training | **None** | https://developers.openai.com/api/docs/bots |
| `PerplexityBot` | Perplexity | Search crawling | Yes (when selected) | https://docs.perplexity.ai/docs/resources/perplexity-crawlers |
| `Perplexity-User` | Perplexity | User-triggered retrieval | No | https://docs.perplexity.ai/docs/resources/perplexity-crawlers |
| `Claude-SearchBot` | Anthropic | Search crawling | Yes (when selected) | https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| `Claude-User` | Anthropic | User-triggered retrieval | No | https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| `ClaudeBot` | Anthropic | Model training | **None** | https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| `Googlebot` | Google | Search & AI Overviews | Yes (when selected) | https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers |
| `Google-Extended` | Google | Gemini training / grounding product control | **None** | https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers#google-extended |
| `Bingbot` | Microsoft | Bing / Copilot search | Yes (when selected) | https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0 |
| `Baiduspider` | Baidu | Baidu web search *(AI answer surface unverified)* | Informational | https://ziyuan.baidu.com/college/articleinfo?id=3170 |
| `Bytespider` | ByteDance | General crawler, purpose not publicly specified *(Doubao surface mapping unverified)* | Informational | https://zhanzhang.toutiao.com/ |

We only publish mappings backed by primary vendor documentation. Where a platform does not publicly document an exact robots-to-AI-answer mapping, `geo-site-audit` marks that relationship `unverified` instead of guessing.
