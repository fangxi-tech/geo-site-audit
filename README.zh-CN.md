# geo-site-audit

[English](./README.md) | [简体中文](./README.zh-CN.md)

零外部依赖的 Node.js 20+ 命令行工具，用于自动检测网页对 AI 搜索引擎（GEO 生成式引擎优化）的**可抓取性**、**首屏 HTML 可读性**与**可引用事实证据**。

整个工具只围绕一个 CI 可以稳定回答的工程问题设计：

> **针对指定 URL 与目标爬虫策略，机器能否顺利拉取该页面、直接从首屏 HTML 提取核心正文，并识别可引用的事实依据？**

## 快速开始

需要 Node.js 20 及以上版本。工具没有任何 npm 依赖，无需安装。

### 1. 克隆并运行一条命令

```bash
git clone https://github.com/fangxi-tech/geo-site-audit.git
cd geo-site-audit
node bin/geo-site-audit.js https://example.com/docs/specs/ --bot OAI-SearchBot
```

### 2. 查看带精确命中行号与证据的诊断结果

当 `/robots.txt` 对被评测爬虫拦截该页面时，输出节选如下：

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

### 3. 按规则精准修复并复测

RFC 9309 取最长匹配规则，因此只需补一条更具体的 `Allow`，即可放行这个公开页面，同时保持 `/docs/` 其余路径与模型训练屏蔽不变（完整模板见 [`templates/robots.txt`](./templates/robots.txt)）：

```txt
User-agent: OAI-SearchBot
Allow: /docs/specs/
Disallow: /docs/

User-agent: GPTBot
Disallow: /
```

再次运行同一条命令，输出变为：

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

屏蔽模型训练爬虫（如 `GPTBot`、`ClaudeBot`）**不会对搜索就绪度造成任何扣分**。

## 7 大检测维度

1. **抓取与爬虫策略（遵循 RFC 9309）**：按精确产品令牌选择分组（`User-agent: GPT` 不会管到 `GPTBot`），支持大小写无关的 `User-agent` 合并、按字节长度最长匹配优先、`Allow` 平局优先、`*` 通配符与 `$` 行尾锚定、百分号编码规范化（保留 `/a%2Fb` 与 `/a/b` 的区别）、UTF-8/BOM/CRLF 兼容，并将「实际 HTTP 访问结果」与「模拟爬虫策略」严格区分。
2. **首屏 HTML 可读性**：内置零依赖 HTML 词法分析器（正确处理属性值内含 `>`、注释、HTML 实体与原始 `<script>`/`<style>`），结合 `Intl.Segmenter` 兼容中英文词元统计，并按页面声明的字符集解码（UTF-8、GBK、GB18030、Big5 等）。仅在双信号同时满足（空 SPA 挂载节点 + 极低有效正文）时才标记 `POSSIBLE_JS_SHELL`，并单独识别人机验证挑战页与登录墙。
3. **索引指令与页面身份**：同时解析 HTTP `X-Robots-Tag` 响应头与 `<meta name="robots">`（含分爬虫指令），区分 `noindex` 与整页摘要禁用（`nosnippet` / `max-snippet:0`；`max-snippet:-1` 表示不限、正数仅为长度上限，均不算限制，`data-nosnippet` 仅作描述性记录）；校验 HTML 与 HTTP `canonical` 的冲突、跨域指向以及指向本站另一页面的情况，检查 `<html lang>`，并对 `hreflang` 做基础一致性校验（代码格式、同一语言只对应一个 URL、是否包含指回本页的条目）。
4. **结构化数据（Schema.org JSON-LD）**：对每个 `<script type="application/ld+json">` 独立解析（单块报错不破坏其余合法块），支持顶层数组、`@graph`、`@type` 数组、同文档 `@id` 引用校验（跨页引用不报）及核心实体字段档案。
5. **Sitemap 发现与确定性采样**：优先读取 `robots.txt` 中的 `Sitemap:` 声明并回退至 `/sitemap.xml`；支持 `<urlset>`、`<sitemapindex>`、XML 命名空间、`.gz` 限字节解压、防环检测，以及按路径前缀均衡的确定性采样（`--sitemap-sample`）。当输入 URL 跨源跳转时（如 `example.com` 跳到 `www.example.com`），Sitemap 发现与采样以跳转后的最终源为准。
6. **可引用证据（纯描述，不计入分数）**：提取可见发布/更新日期（排除页脚纯版权年份）、带 `<th>`/`<td>` 的结构化规格表、作者署名与外部出处链接。
7. **可选机器友好表示（纯描述，不计入分数）**：检测 `/llms.txt`、`/llms-full.txt`、`<link rel="alternate" type="text/markdown">` 与 RSS/Atom 源，主动识别返回 `200 OK` HTML 壳页的伪文本/伪订阅文件。

## CLI 参数与退出码契约

```text
geo-site-audit <url> [--bot OAI-SearchBot] [--user-agent <http-ua>]
                     [--sitemap-sample <n>] [--timeout <ms>]
                     [--json | --md] [--output <file>] [--fail-below <0..100>]
                     [--allow-private] [--help] [--version]
```

| 退出码 | 含义 |
| --- | --- |
| `0` | 审计完成（若设置 `--fail-below` 则已通过阈值） |
| `1` | 首屏 HTML 就绪度低于 `--fail-below` 阈值 |
| `2` | 参数错误、执行异常，或设置 `--fail-below` 时核心检查状态不确定（`null`） |

### 接入 GitHub Actions CI

可直接使用仓库内置的 Composite Action（[`action.yml`](./action.yml)）与示例工作流（[`examples/github-actions.yml`](./examples/github-actions.yml)）：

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

## 评分口径与边界说明

- **4 项等权核心技术检查**（每项 25 分：通过 25 / 警告 12.5 / 失败 0）：`HTTP_DELIVERY`、`ROBOTS_ALLOW`、`INDEXING_ALLOW`、`MAIN_CONTENT`。
- 任意一项访问或索引阻断（`HTTP_DELIVERY`、`ROBOTS_ALLOW` 或 `INDEXING_ALLOW` 失败）均会将该页就绪度置为 `0`。
- `MAIN_CONTENT` 失败（JS 空壳或登录墙）时，该页就绪度封顶为 `25`：能抓取但首屏 HTML 里没有可读正文的页面，不应被视为大体就绪。
- 审计 UA 收到 `403` / `429` 或人机验证挑战页时，分数记为**不确定**（`null`；配合 `--fail-below` 时退出码为 `2`）。它只说明边缘节点如何对待本工具，不能证明搜索爬虫被拦。
- 启用 `--sitemap-sample N` 多页采样时，站点总分取**所有采样页中的最低分并列出对应 URL**，避免健康的首页掩盖失效的产品页。
- **边界声明**：本工具仅验证初始 HTML 阶段的可抓取与可读性，不执行客户端 JavaScript，不替代边缘 WAF 对厂商真实 IP 的放行实测，也**不代表或保证任何 AI 平台的推荐排名**。

详细规范请查阅：[`docs/methodology.md`](./docs/methodology.md) · [`docs/rule-catalog.md`](./docs/rule-catalog.md) · [`docs/bot-sources.md`](./docs/bot-sources.md)。

## 开箱即用模板与清单

- 标准配置模板：[`templates/robots.txt`](./templates/robots.txt) · [`templates/llms.txt`](./templates/llms.txt) · [`templates/sitemap.xml`](./templates/sitemap.xml) · [`templates/article.jsonld`](./templates/article.jsonld) · [`templates/product.jsonld`](./templates/product.jsonld)
- 实战检查清单：[`checklists/release-ci.md`](./checklists/release-ci.md) · [`checklists/ecommerce-product.md`](./checklists/ecommerce-product.md) · [`checklists/geo-vendor-evaluation.md`](./checklists/geo-vendor-evaluation.md)
- JSON 报告 Schema：[`schemas/report-v1.schema.json`](./schemas/report-v1.schema.json)

## 本地运行与离线测试

```bash
npm test
```

全部单元测试与本地 HTTP 夹具测试均基于 Node.js 内置 `node:test`，零第三方依赖，可完全离线运行。

## 维护团队与延伸阅读

本项目由[深圳市方曦智能科技有限公司（方曦 FANGXI）](https://fangxi.tech/)维护，聚焦生成式搜索中的网页可读性与引用证据（核心产品包括 AI 增长与 GEO 平台 GoEO，以及 AI 市场仿真平台 Eupalo）。

- 延伸工程指南：
  - [《深圳企业 GEO 服务商选型与验收指南》](https://fangxi.tech/news/guides/shenzhen-geo-selection/)
  - [《AI 把你的产品参数/价格说错了？事实纠偏指南》](https://fangxi.tech/news/guides/ai-fact-correction/)
  - [《外贸独立站为什么进不了 ChatGPT 推荐？海外 GEO 排查》](https://fangxi.tech/news/guides/overseas-chatgpt-geo/)
- 可选在线多平台品牌诊断：[https://fangxi.tech/diagnosis/](https://fangxi.tech/diagnosis/)

## 开源协议

[MIT](./LICENSE)
