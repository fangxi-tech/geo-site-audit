# Crawler & Control Token Sources

All bot definitions live in [`data/bots.json`](../data/bots.json) with vendor documentation links and last-reviewed dates.

| Product Token | Vendor | Purpose | Search Score Impact | Primary Source |
| --- | --- | --- | --- | --- |
| `OAI-SearchBot` | OpenAI | Search crawling | Yes (when selected) | https://platform.openai.com/docs/bots |
| `ChatGPT-User` | OpenAI | User-triggered retrieval | No | https://platform.openai.com/docs/bots |
| `GPTBot` | OpenAI | Model training | **None** | https://platform.openai.com/docs/bots |
| `PerplexityBot` | Perplexity | Search crawling | Yes (when selected) | https://docs.perplexity.ai/guides/bots |
| `Perplexity-User` | Perplexity | User-triggered retrieval | No | https://docs.perplexity.ai/guides/bots |
| `Claude-SearchBot` | Anthropic | Search crawling | Yes (when selected) | https://support.anthropic.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| `Claude-User` | Anthropic | User-triggered retrieval | No | https://support.anthropic.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| `ClaudeBot` | Anthropic | Model training | **None** | https://support.anthropic.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler |
| `Googlebot` | Google | Search & AI Overviews | Yes (when selected) | https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers |
| `Google-Extended` | Google | Gemini training / grounding product control | **None** | https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers#google-extended |
| `Bingbot` | Microsoft | Bing / Copilot search | Yes (when selected) | https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0 |
| `Baiduspider` | Baidu | Baidu web search *(AI answer surface unverified)* | Informational | https://ziyuan.baidu.com/college/articleinfo?id=3170 |
| `Bytespider` | ByteDance | ByteDance crawler *(Doubao surface mapping unverified)* | Informational | https://zhanzhang.toutiao.com/ |

We only publish mappings backed by primary vendor documentation. Where a platform does not publicly document an exact robots-to-AI-answer mapping, `geo-site-audit` marks that relationship `unverified` instead of guessing.
