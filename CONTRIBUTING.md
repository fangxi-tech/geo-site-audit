# Contributing to `geo-site-audit`

Thank you for helping improve `geo-site-audit`!

## Guiding Principles

1. **Zero runtime dependencies**: Keep `src/` and `bin/` built exclusively on Node.js 20+ built-in APIs.
2. **Primary-source accuracy**: Every crawler entry in `data/bots.json` must link to official vendor documentation with a `lastReviewed` date. Unverified mappings must remain labeled `unverified`.
3. **Offline reproducible fixtures**: Every bug fix or rule change must include an offline `node:test` fixture under `test/`.
4. **No hype scores**: Keep numeric grading limited to verifiable initial-HTML technical readiness; leave optional files and descriptive evidence outside the numeric score.

## Running Tests

```bash
npm test
```

## Updating Bot Definitions

Edit `data/bots.json` and `docs/bot-sources.md` together, citing the vendor documentation URL and review date.
