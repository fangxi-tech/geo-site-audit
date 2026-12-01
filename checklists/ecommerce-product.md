# Cross-Border & E-Commerce Product Page GEO Checklist

Designed for Shopify, WooCommerce, and custom B2C/B2B export sites targeting ChatGPT Search, Perplexity, and Google AI Overviews.

- [ ] **Crawler & WAF allowlist (`ROBOTS_ALLOW`, `PROBABLE_CHALLENGE_PAGE`)**: Confirm CDN/WAF does not block or challenge `OAI-SearchBot`, `ChatGPT-User`, or `PerplexityBot`.
- [ ] **Specs in semantic HTML tables (`MAIN_CONTENT`, `CITATION_EVIDENCE_SUMMARY`)**: Put model numbers, regional voltage/plug specs (e.g. `110-120V US` vs `220-240V EU/UK`), dimensions, certifications (`UL`, `CE`, `FCC`, `IATF 16949`), and warranty terms inside `<table>` with `<th>` headers — never exclusively inside images or PDFs.
- [ ] **Discontinued SKU hygiene (Manual check)**: Do not delete discontinued model pages to `404` if external reviews still cite them; retain the URL with an explicit discontinuation notice, updated date, and successor link to prevent AI fact drift.
- [ ] **Valid `Product` JSON-LD (`JSONLD_VALID`)**: Match `name`, `sku`, `brand`, `price`, `priceCurrency`, and `availability` verbatim to visible page text.
- [ ] **Multi-market hreflang & language (`HTML_LANG_MISSING`)**: Declare accurate `<html lang="...">` and regional alternates for localized storefronts.
- [ ] **Bing & Google index coverage (Manual check)**: Confirm key product and comparison URLs are indexed in Bing Webmaster Tools and Google Search Console (and push updates via IndexNow).
- [ ] **Third-party consensus check (Manual check)**: Audit the top domains cited by ChatGPT and Perplexity for your category queries; ensure brand specs match consistently across your site, Amazon/retail listings, and industry reviews.

Related reading (Chinese): [《外贸独立站为什么进不了 ChatGPT 推荐？海外 GEO 排查》](https://fangxi.tech/news/guides/overseas-chatgpt-geo/) · [《AI 把你的产品参数/价格说错了？事实纠偏指南》](https://fangxi.tech/news/guides/ai-fact-correction/)
