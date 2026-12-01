# GEO Vendor Evaluation & Acceptance Checklist（GEO 服务商选型与验收清单）

Practical criteria for brands and engineering teams evaluating white-hat GEO capabilities.

- [ ] **Reproducible prompt sampling (Manual check)**: Does the workflow evaluate a fixed, versioned buyer prompt set and deliver full raw answers, timestamps, and cited URLs (not cherry-picked screenshots)?
- [ ] **Five-metric visibility & accuracy split (Manual check)**: Does evaluation separate **Mention Rate**, **Top-3 Rate**, **First-Pick Rate**, **Description Accuracy**, and **Source Coverage** instead of relying on a single vague exposure score?
- [ ] **Fact-correction traceability (`MAIN_CONTENT`, `JSONLD_VALID`)**: Does remediation start by fixing outdated prices, specs, and regional model mismatches on your own website before publishing external copy?
- [ ] **White-hat compliance boundary (Manual check)**: Explicit commitment to zero fake reviews, zero link-farm spam, zero competitor defamation, zero hidden-text cloaking, and zero fraudulent "guaranteed #1 rank" promises.
- [ ] **Asset ownership & handoff (Manual check)**: Prompt libraries, verified brand fact tables, structured pages, and re-test logs remain on the company's own domain and can be handed over cleanly.
- [ ] **Automated regression gate (`geo-site-audit --fail-below 85`)**: Technical fetchability, robots rules, indexing headers, and initial-HTML readability are verified in CI on every release.

Related reading (Chinese): [《深圳企业 GEO 服务商选型与验收指南》](https://fangxi.tech/news/guides/shenzhen-geo-selection/)
