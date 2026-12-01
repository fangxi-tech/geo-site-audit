// Zero-dependency HTML tokenizer & initial-HTML readability / citation-evidence analyzer.
// Handles quoted `>` inside attributes, HTML comments, entities, raw script/style text,
// and uses Intl.Segmenter for mixed English + Chinese text measurements.

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);
const ALWAYS_EXCLUDED_CONTAINERS = new Set(['nav', 'aside', 'script', 'style', 'template', 'noscript', 'svg', 'iframe']);
const LANDMARK_CHROME_OUTSIDE_MAIN = new Set(['header', 'footer']);
const SPA_ROOT_IDS = new Set(['root', 'app', '__next', '__nuxt', 'svelte', '___gatsby']);

// Elements that may appear before <body> without implying it. Any other start tag (or
// non-whitespace text) opens an implicit <body>, because the <html>, <head>, and <body>
// tags are all optional in HTML.
const HEAD_LEVEL_ELEMENTS = new Set([
  'html', 'head', 'body', 'title', 'meta', 'link', 'base', 'script', 'style', 'noscript', 'template',
]);

// When <main>/<article> holds less than this share of the visible body text (e.g. one small
// <article> teaser card on a page whose copy lives in plain <div>s), measure the body instead.
const MIN_MAIN_CONTAINER_SHARE = 0.25;

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  copy: '©',
  middot: '·',
  laquo: '«',
  raquo: '»',
  hellip: '…',
};

export function decodeEntities(str) {
  return String(str ?? '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    const lower = code.toLowerCase();
    if (lower.startsWith('#x')) {
      const cp = parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (lower.startsWith('#')) {
      const cp = parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    return lower in NAMED_ENTITIES ? NAMED_ENTITIES[lower] : match;
  });
}

function normalizeWhitespace(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Character-by-character HTML tokenizer that correctly handles:
 * - HTML comments (`<!-- ... -->`)
 * - Quoted attribute values containing `>` or `<`
 * - Raw text inside `<script>`, `<style>`, `<textarea>`, `<title>`
 */
export function tokenizeHtml(html) {
  const src = String(html ?? '');
  const len = src.length;
  const tokens = [];
  let i = 0;

  while (i < len) {
    if (src[i] !== '<') {
      const nextLt = src.indexOf('<', i);
      const end = nextLt === -1 ? len : nextLt;
      tokens.push({ type: 'text', value: src.slice(i, end) });
      i = end;
      continue;
    }

    // Comment
    if (src.startsWith('<!--', i)) {
      const close = src.indexOf('-->', i + 4);
      i = close === -1 ? len : close + 3;
      continue;
    }

    // Doctype / Processing instruction / CDATA
    if (src[i + 1] === '!' || src[i + 1] === '?') {
      const close = src.indexOf('>', i + 2);
      i = close === -1 ? len : close + 1;
      continue;
    }

    // Closing tag
    if (src[i + 1] === '/') {
      const close = src.indexOf('>', i + 2);
      const end = close === -1 ? len : close + 1;
      const tag = src.slice(i + 2, close === -1 ? len : close).trim().toLowerCase().split(/\s+/)[0];
      if (tag) tokens.push({ type: 'end', tag });
      i = end;
      continue;
    }

    // Opening tag name
    const nameMatch = /^<([a-zA-Z][a-zA-Z0-9:-]*)/.exec(src.slice(i));
    if (!nameMatch) {
      tokens.push({ type: 'text', value: '<' });
      i += 1;
      continue;
    }

    const tag = nameMatch[1].toLowerCase();
    let p = i + nameMatch[0].length;
    const attrs = {};
    let selfClosing = false;

    while (p < len) {
      while (p < len && /\s/.test(src[p])) p++;
      if (p >= len) break;
      if (src[p] === '>') {
        p += 1;
        break;
      }
      if (src[p] === '/' && src[p + 1] === '>') {
        selfClosing = true;
        p += 2;
        break;
      }
      // A stray "/" that is not part of "/>" (e.g. `<br/ >`, `<a href="x"/class="y">`) is ignored
      // by the HTML parser. Skip it explicitly so the attribute loop always makes progress.
      if (src[p] === '/') {
        p += 1;
        continue;
      }

      const attrStart = p;
      while (p < len && !/[\s=/>]/.test(src[p])) p++;
      const attrName = src.slice(attrStart, p).toLowerCase();
      while (p < len && /\s/.test(src[p])) p++;

      let attrVal = '';
      if (src[p] === '=') {
        p += 1;
        while (p < len && /\s/.test(src[p])) p++;
        if (src[p] === '"' || src[p] === "'") {
          const quote = src[p++];
          const valStart = p;
          while (p < len && src[p] !== quote) p++;
          attrVal = decodeEntities(src.slice(valStart, p));
          if (src[p] === quote) p++;
        } else {
          const valStart = p;
          while (p < len && !/[\s>]/.test(src[p])) p++;
          attrVal = decodeEntities(src.slice(valStart, p));
        }
      }
      if (attrName) attrs[attrName] = attrVal;
      // Defensive guard: never spin on a character the attribute grammar cannot consume.
      if (p === attrStart) p += 1;
    }

    tokens.push({ type: 'start', tag, attrs, selfClosing: selfClosing || VOID_ELEMENTS.has(tag) });
    i = p;

    // Consume raw text until matching closing tag for script/style/textarea/title
    if (!selfClosing && RAW_TEXT_ELEMENTS.has(tag)) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = src.slice(i);
      const m = closeRe.exec(rest);
      if (m) {
        tokens.push({ type: 'raw', tag, value: rest.slice(0, m.index) });
        tokens.push({ type: 'end', tag });
        i += m.index + m[0].length;
      } else {
        tokens.push({ type: 'raw', tag, value: rest });
        i = len;
      }
    }
  }

  return tokens;
}

/**
 * Count meaningful word units across English and Chinese via Intl.Segmenter.
 */
export function measureTextUnits(text, lang = 'en') {
  const clean = normalizeWhitespace(text);
  if (!clean) return { chars: 0, units: 0 };
  const locale = /^zh\b/i.test(lang) || /[\u4e00-\u9fff]/.test(clean) ? 'zh' : 'en';
  let units = 0;
  try {
    const seg = new Intl.Segmenter(locale, { granularity: 'word' });
    for (const part of seg.segment(clean)) {
      if (part.isWordLike) units += 1;
    }
  } catch {
    units = clean.split(/\s+/).filter(Boolean).length;
  }
  return { chars: clean.length, units };
}

function isHiddenByAttrs(attrs) {
  if ('hidden' in attrs) return true;
  if ((attrs['aria-hidden'] || '').toLowerCase() === 'true') return true;
  const style = (attrs.style || '').replace(/\s+/g, '').toLowerCase();
  if (style.includes('display:none') || style.includes('visibility:hidden')) return true;
  return false;
}

function resolveMaybeUrl(href, baseUrl) {
  if (!href) return null;
  try {
    return new URL(href, baseUrl).href;
  } catch {
    return href;
  }
}

function parseMetaRobots(content) {
  return String(content || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Full structural & readability extraction from initial HTML.
 */
export function analyzeHtml(html, pageUrl) {
  const tokens = tokenizeHtml(html);
  const baseOrigin = (() => {
    try { return new URL(pageUrl).origin; } catch { return ''; }
  })();

  let htmlLang = '';
  let title = '';
  let metaDescription = '';
  let metaAuthor = '';
  const metaRobots = []; // { name, directives }
  const canonicals = [];
  const hreflangs = [];
  const markdownAlternates = [];
  const feedAlternates = [];
  const jsonLdBlocks = [];
  const articleMetaDates = [];

  const h1s = [];
  const h2s = [];
  const tables = []; // { headers: [], rowCount, cellCount, caption }
  const visibleDates = []; // { datetime, text }
  const externalLinks = [];
  const spaRoots = []; // { id, hasContent }
  let noscriptText = '';
  let dataNosnippetCount = 0;

  // Stacks to track main/article/body context, hidden subtrees, and active elements
  const stack = [];
  let inMainOrArticle = 0;
  let inBody = 0;
  let implicitBody = false; // set once body content starts without an explicit <body> tag
  let inHead = false;
  const bodyActive = () => inBody > 0 || implicitBody;
  let excludedDepth = 0;
  let hiddenDepth = 0;
  let noscriptDepth = 0;

  let mainTextParts = [];
  let bodyTextParts = [];
  let mainParagraphs = 0;
  let bodyParagraphs = 0;
  let mainListItems = 0;
  let bodyListItems = 0;

  let activeHeading = null; // { tag, text }
  let activeTime = null; // { datetime, text }
  let activeAnchor = null; // { href, text }
  let activeTable = null; // { headers, cellCount, rowCount, caption, inTh, inCaption, buf }
  let activeSpaRoot = null;
  let activeJsonLd = false;
  let inTitle = false;

  for (const tok of tokens) {
    if (tok.type === 'start') {
      const { tag, attrs, selfClosing } = tok;

      if (tag === 'html' && attrs.lang && !htmlLang) {
        htmlLang = attrs.lang.trim();
      }
      if ('data-nosnippet' in attrs) dataNosnippetCount += 1;

      if (tag === 'head') {
        inHead = true;
      } else if (!HEAD_LEVEL_ELEMENTS.has(tag)) {
        inHead = false;
        implicitBody = true;
      }

      if (tag === 'meta') {
        const name = (attrs.name || '').toLowerCase();
        const prop = (attrs.property || '').toLowerCase();
        const content = (attrs.content || '').trim();
        if (name === 'description' && content && !metaDescription) metaDescription = content;
        if (name === 'author' && content && !metaAuthor) metaAuthor = content;
        if (name && content && (name === 'robots' || name === 'googlebot' || name === 'bingbot' || name === 'oai-searchbot' || name === 'perplexitybot' || name === 'baiduspider')) {
          metaRobots.push({ bot: name === 'robots' ? '*' : name, directives: parseMetaRobots(content) });
        }
        if ((prop === 'article:published_time' || prop === 'article:modified_time' || name === 'pubdate') && content) {
          articleMetaDates.push({ source: prop || name, value: content });
        }
      }

      if (tag === 'link') {
        const rels = (attrs.rel || '').toLowerCase().split(/\s+/).filter(Boolean);
        const href = (attrs.href || '').trim();
        const type = (attrs.type || '').toLowerCase();
        if (rels.includes('canonical') && href) {
          canonicals.push(resolveMaybeUrl(href, pageUrl));
        }
        if (rels.includes('alternate') && href) {
          if (attrs.hreflang) {
            hreflangs.push({ hreflang: attrs.hreflang.trim(), href: resolveMaybeUrl(href, pageUrl) });
          }
          if (type.includes('text/markdown') || type.includes('text/x-markdown')) {
            markdownAlternates.push({ href: resolveMaybeUrl(href, pageUrl), title: attrs.title || '' });
          }
          if (type.includes('application/rss+xml') || type.includes('application/atom+xml')) {
            feedAlternates.push({ href: resolveMaybeUrl(href, pageUrl), type, title: attrs.title || '' });
          }
        }
      }

      if (tag === 'script' && (attrs.type || '').toLowerCase().split(';')[0].trim() === 'application/ld+json') {
        activeJsonLd = true;
      }

      if (selfClosing) continue;

      const hiddenHere = isHiddenByAttrs(attrs);
      const excludedHere = ALWAYS_EXCLUDED_CONTAINERS.has(tag)
        || (inMainOrArticle === 0 && LANDMARK_CHROME_OUTSIDE_MAIN.has(tag));
      const isMainHere = tag === 'main' || tag === 'article';
      const isBodyHere = tag === 'body';

      stack.push({ tag, hiddenHere, excludedHere, isMainHere, isBodyHere, spaRootId: null });
      if (isBodyHere) inBody += 1;
      if (isMainHere) inMainOrArticle += 1;
      if (hiddenHere) hiddenDepth += 1;
      if (excludedHere) excludedDepth += 1;
      if (tag === 'noscript') noscriptDepth += 1;
      if (tag === 'title') inTitle = true;

      if (attrs.id && SPA_ROOT_IDS.has(attrs.id) && !activeSpaRoot) {
        activeSpaRoot = { id: attrs.id, textLen: 0, depth: stack.length };
        stack[stack.length - 1].spaRootId = attrs.id;
      }

      const visible = hiddenDepth === 0 && excludedDepth === 0;
      if (visible && bodyActive()) {
        if (tag === 'p') {
          if (inMainOrArticle > 0) mainParagraphs += 1;
          bodyParagraphs += 1;
        }
        if (tag === 'li') {
          if (inMainOrArticle > 0) mainListItems += 1;
          bodyListItems += 1;
        }
        if ((tag === 'h1' || tag === 'h2') && !activeHeading) {
          activeHeading = { tag, text: '' };
        }
        if (tag === 'time' && !activeTime) {
          activeTime = { datetime: attrs.datetime || '', text: '' };
        }
        if (tag === 'a' && attrs.href && !activeAnchor) {
          activeAnchor = { href: attrs.href, text: '' };
        }
        if (tag === 'table' && !activeTable) {
          activeTable = { headers: [], rowCount: 0, cellCount: 0, caption: '', inTh: false, inCaption: false, buf: '' };
        } else if (activeTable) {
          if (tag === 'tr') activeTable.rowCount += 1;
          if (tag === 'th') { activeTable.inTh = true; activeTable.buf = ''; activeTable.cellCount += 1; }
          if (tag === 'td') { activeTable.cellCount += 1; }
          if (tag === 'caption') { activeTable.inCaption = true; activeTable.buf = ''; }
        }
      }
      continue;
    }

    if (tok.type === 'raw') {
      if (tok.tag === 'title' && inTitle && !title) {
        title = normalizeWhitespace(decodeEntities(tok.value));
      }
      if (tok.tag === 'script' && activeJsonLd) {
        jsonLdBlocks.push(tok.value);
      }
      continue;
    }

    if (tok.type === 'text') {
      const decoded = decodeEntities(tok.value);
      if (noscriptDepth > 0) {
        noscriptText += ` ${decoded}`;
        continue;
      }
      if (hiddenDepth > 0 || excludedDepth > 0) continue;

      const clean = normalizeWhitespace(decoded);
      if (!clean) continue;

      // Non-whitespace text outside <head> belongs to the (possibly implicit) body.
      if (!inHead) implicitBody = true;

      if (activeSpaRoot) activeSpaRoot.textLen += clean.length;
      if (inMainOrArticle > 0) mainTextParts.push(clean);
      if (bodyActive()) bodyTextParts.push(clean);
      if (activeHeading) activeHeading.text += ` ${clean}`;
      if (activeTime) activeTime.text += ` ${clean}`;
      if (activeAnchor) activeAnchor.text += ` ${clean}`;
      if (activeTable && (activeTable.inTh || activeTable.inCaption)) {
        activeTable.buf += ` ${clean}`;
      }
      continue;
    }

    if (tok.type === 'end') {
      const { tag } = tok;
      if (tag === 'title') inTitle = false;
      if (tag === 'script') activeJsonLd = false;
      if (tag === 'head') {
        inHead = false;
        implicitBody = true; // everything after </head> is body content, with or without <body>
      }

      if (activeHeading && activeHeading.tag === tag) {
        const text = normalizeWhitespace(activeHeading.text);
        if (text) (tag === 'h1' ? h1s : h2s).push(text);
        activeHeading = null;
      }
      if (activeTime && tag === 'time') {
        const text = normalizeWhitespace(activeTime.text);
        if (activeTime.datetime || text) {
          visibleDates.push({ datetime: activeTime.datetime.trim(), text });
        }
        activeTime = null;
      }
      if (activeAnchor && tag === 'a') {
        const resolved = resolveMaybeUrl(activeAnchor.href, pageUrl);
        if (resolved && /^https?:\/\//i.test(resolved)) {
          try {
            const u = new URL(resolved);
            if (baseOrigin && u.origin !== baseOrigin) {
              externalLinks.push({ href: u.href, text: normalizeWhitespace(activeAnchor.text).slice(0, 80) });
            }
          } catch {}
        }
        activeAnchor = null;
      }
      if (activeTable) {
        if (tag === 'th' && activeTable.inTh) {
          const h = normalizeWhitespace(activeTable.buf);
          if (h) activeTable.headers.push(h);
          activeTable.inTh = false;
        }
        if (tag === 'caption' && activeTable.inCaption) {
          activeTable.caption = normalizeWhitespace(activeTable.buf);
          activeTable.inCaption = false;
        }
        if (tag === 'table') {
          tables.push({
            caption: activeTable.caption,
            headers: activeTable.headers.slice(0, 12),
            rowCount: activeTable.rowCount,
            cellCount: activeTable.cellCount,
          });
          activeTable = null;
        }
      }

      // Pop matching frame (tolerant of slightly unclosed tags)
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].tag === tag) {
          const popped = stack.splice(k);
          for (const frame of popped) {
            if (frame.isBodyHere) inBody = Math.max(0, inBody - 1);
            if (frame.isMainHere) inMainOrArticle = Math.max(0, inMainOrArticle - 1);
            if (frame.hiddenHere) hiddenDepth = Math.max(0, hiddenDepth - 1);
            if (frame.excludedHere) excludedDepth = Math.max(0, excludedDepth - 1);
            if (frame.tag === 'noscript') noscriptDepth = Math.max(0, noscriptDepth - 1);
            if (frame.spaRootId && activeSpaRoot && activeSpaRoot.id === frame.spaRootId) {
              spaRoots.push({ id: activeSpaRoot.id, textLen: activeSpaRoot.textLen });
              activeSpaRoot = null;
            }
          }
          break;
        }
      }
    }
  }

  const fullBodyText = normalizeWhitespace(bodyTextParts.join(' '));
  const fullBodyMetrics = measureTextUnits(fullBodyText, htmlLang);
  const mainText = normalizeWhitespace(mainTextParts.join(' '));
  const mainMetrics = measureTextUnits(mainText, htmlLang);
  // Prefer <main>/<article> only when it actually carries the page's copy.
  const mainContainerShare = mainTextParts.length > 0 && fullBodyMetrics.units > 0
    ? Math.round((mainMetrics.units / fullBodyMetrics.units) * 1000) / 1000
    : null;
  const usedMainContainer = mainTextParts.length > 0
    && (mainContainerShare === null || mainContainerShare >= MIN_MAIN_CONTAINER_SHARE);
  const extractedText = usedMainContainer ? mainText : fullBodyText;
  const metrics = usedMainContainer ? mainMetrics : fullBodyMetrics;
  const noscriptClean = normalizeWhitespace(noscriptText);

  // Detect probable challenge/login pages separately from JS-only shells
  const lowerTitleAndBody = `${title} ${fullBodyText.slice(0, 400)}`.toLowerCase();
  const probableChallenge = /(just a moment|attention required|verify you are human|cf-browser-verification|enable cookies|access denied|ddos-guard|captcha)/i.test(lowerTitleAndBody) && metrics.units < 60;
  const probableLoginWall = /(sign in to continue|log in to your account|please log in|登录后查看|请先登录)/i.test(lowerTitleAndBody) && metrics.units < 60;

  // Dual-signal JS-only shell check: empty SPA root + very little substantive text outside it
  const hasEmptySpaRoot = spaRoots.some(r => r.textLen < 30);
  const hasEnableJsNoscript = /(enable javascript|need to enable javascript|requires javascript|开启\s*javascript)/i.test(noscriptClean);
  const lowSubstantiveText = metrics.units < 35 && metrics.chars < 140;
  const possibleJsShell = !probableChallenge && !probableLoginWall && lowSubstantiveText && (hasEmptySpaRoot || hasEnableJsNoscript);

  // Filter visible dates to ignore bare copyright years (e.g. "© 2026")
  const filteredDates = visibleDates.filter(d => {
    const val = d.datetime || d.text;
    if (/^\d{4}$/.test(val.trim())) return false;
    return /\d{4}[-./年]\d{1,2}/.test(val);
  });

  // Labeled tables = tables with at least 2 <th> headers and at least 2 rows
  const labeledTables = tables.filter(t => t.headers.length >= 2 && t.rowCount >= 2);

  return {
    lang: htmlLang,
    title,
    metaDescription,
    metaAuthor,
    metaRobots,
    canonicals,
    hreflangs,
    markdownAlternates,
    feedAlternates,
    jsonLdBlocks,
    articleMetaDates,
    h1s,
    h2s,
    dataNosnippetCount,
    readability: {
      container: usedMainContainer ? 'main-or-article' : 'body-fallback',
      mainContainerShare,
      chars: metrics.chars,
      units: metrics.units,
      bodyChars: fullBodyMetrics.chars,
      bodyUnits: fullBodyMetrics.units,
      paragraphs: usedMainContainer ? mainParagraphs : bodyParagraphs,
      listItems: usedMainContainer ? mainListItems : bodyListItems,
      tableCount: tables.length,
      labeledTableCount: labeledTables.length,
      noscriptExcerpt: noscriptClean.slice(0, 160),
      spaRoots,
      possibleJsShell,
      probableChallenge,
      probableLoginWall,
      excerpt: extractedText.slice(0, 220),
    },
    evidence: {
      visibleDates: filteredDates.slice(0, 5),
      articleMetaDates: articleMetaDates.slice(0, 5),
      metaAuthor,
      labeledTables: labeledTables.slice(0, 5),
      externalLinkCount: externalLinks.length,
      sampleExternalLinks: externalLinks.slice(0, 5),
    },
  };
}
