import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeHtml } from '../src/html.js';

test('HTML tokenizer handles quoted >, comments, raw script tags, and mixed ZH/EN text', () => {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <title>方曦 GEO 规范 &amp; Demo</title>
  <meta name="description" content="深圳企业 GEO 实战指南">
  <link rel="canonical" href="https://example.com/guide/">
  <script>const x = "<h1>Fake Heading Inside Script</h1>"; if (a > b) {}</script>
</head>
<body>
  <nav><a href="/">首页</a></nav>
  <!-- <p>Commented out text should never be counted</p> -->
  <main>
    <div data-expr="a > b" title="x > y">
      <h1>深圳企业 GEO 指南</h1>
      <time datetime="2026-12-01">2026-12-01</time>
      <p>方曦智能立足深圳，帮助出海与本土企业核验参数与价格，提升 AI 搜索可读性与描述准确率。This paragraph mixes English and Chinese cleanly.</p>
      <table>
        <caption>规格对照表</caption>
        <thead><tr><th>型号</th><th>电压</th></tr></thead>
        <tbody><tr><td>X1-US</td><td>110-120V</td></tr></tbody>
      </table>
      <a href="https://www.rfc-editor.org/rfc/rfc9309.html">RFC 9309</a>
    </div>
  </main>
  <footer><span>© 2026 Example</span><time datetime="2026">2026</time></footer>
</body>
</html>`;

  const res = analyzeHtml(html, 'https://example.com/guide/');
  assert.equal(res.lang, 'zh-CN');
  assert.equal(res.title, '方曦 GEO 规范 & Demo');
  assert.deepEqual(res.h1s, ['深圳企业 GEO 指南']);
  assert.equal(res.readability.container, 'main-or-article');
  assert.equal(res.readability.possibleJsShell, false);
  assert.ok(res.readability.units >= 25);
  assert.equal(res.evidence.labeledTables.length, 1);
  assert.deepEqual(res.evidence.labeledTables[0].headers, ['型号', '电压']);
  assert.equal(res.evidence.visibleDates.length, 1);
  assert.equal(res.evidence.visibleDates[0].datetime, '2026-12-01');
  assert.equal(res.evidence.externalLinkCount, 1);
});

test('dual-signal JS shell detection flags empty SPA root without false-positiving SSR pages', () => {
  const spaHtml = `<!doctype html><html lang="en"><head><title>App</title></head><body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript><script src="/bundle.js"></script></body></html>`;
  const spa = analyzeHtml(spaHtml, 'https://spa.example/');
  assert.equal(spa.readability.possibleJsShell, true);

  const ssrHtml = `<!doctype html><html lang="en"><head><title>SSR Product Specs</title></head><body><div id="root"><main><h1>Model X1 Espresso Machine</h1><p>This full server-rendered product specification sheet describes voltage, pressure, dimensions, UL certification, warranty period, and maintenance guidance for North American buyers seeking reliable home espresso extraction under three hundred dollars.</p></main></div><script src="/hydrate.js"></script></body></html>`;
  const ssr = analyzeHtml(ssrHtml, 'https://ssr.example/');
  assert.equal(ssr.readability.possibleJsShell, false);
});

test('preserves <header><h1> inside <article>/<main> while excluding top-level site <header>/<footer> chrome', () => {
  const html = `<!doctype html>
<html lang="zh-CN">
<head><title>专题指南</title></head>
<body>
  <header><nav><a href="/">全站导航</a></nav><span>顶部栏文字</span></header>
  <main>
    <article>
      <header>
        <h1>深圳企业 GEO 服务商选型与验收指南</h1>
        <time datetime="2026-12-01">2026-12-01</time>
      </header>
      <p>正文内容包含完整的选型标准、验收流程与合规底线说明，用来验证语义化 HTML5 文章头部不会被误过滤。</p>
    </article>
  </main>
  <footer><span>© 2026 页脚版权</span></footer>
</body>
</html>`;
  const res = analyzeHtml(html, 'https://example.com/guide/');
  assert.deepEqual(res.h1s, ['深圳企业 GEO 服务商选型与验收指南']);
  assert.equal(res.evidence.visibleDates.length, 1);
  assert.equal(res.readability.excerpt.includes('顶部栏文字'), false);
  assert.equal(res.readability.excerpt.includes('页脚版权'), false);
});

test('detects probable challenge page separately from JS shell', () => {
  const html = `<!doctype html><html><head><title>Just a moment...</title></head><body><p>Verify you are human before continuing.</p></body></html>`;
  const res = analyzeHtml(html, 'https://blocked.example/');
  assert.equal(res.readability.probableChallenge, true);
  assert.equal(res.readability.possibleJsShell, false);
});
