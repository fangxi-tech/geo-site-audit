// Independent Schema.org JSON-LD block parser and documented field-profile evaluator.
// Supports top-level arrays, @graph, @type arrays, and local @id resolution.

export const SCHEMA_PROFILES = {
  Organization: { required: ['name'], recommended: ['url', 'description'] },
  WebSite: { required: ['name', 'url'], recommended: ['inLanguage'] },
  Article: { required: ['headline'], recommended: ['datePublished', 'author', 'description'] },
  NewsArticle: { required: ['headline'], recommended: ['datePublished', 'author', 'description'] },
  BlogPosting: { required: ['headline'], recommended: ['datePublished', 'author', 'description'] },
  Product: { required: ['name'], recommended: ['description', 'brand', 'offers'] },
  Service: { required: ['name'], recommended: ['provider', 'description', 'areaServed'] },
  SoftwareApplication: { required: ['name'], recommended: ['applicationCategory', 'description'] },
  FAQPage: { required: ['mainEntity'], recommended: [] },
  BreadcrumbList: { required: ['itemListElement'], recommended: [] },
};

function isSchemaOrgContext(ctx) {
  if (!ctx) return false;
  if (typeof ctx === 'string') return /^https?:\/\/schema\.org\/?$/i.test(ctx.trim());
  if (Array.isArray(ctx)) return ctx.some(isSchemaOrgContext);
  if (typeof ctx === 'object') {
    return Object.values(ctx).some(v => typeof v === 'string' && /^https?:\/\/schema\.org\/?$/i.test(v.trim()));
  }
  return false;
}

function normalizeTypes(typeVal) {
  if (!typeVal) return [];
  const arr = Array.isArray(typeVal) ? typeVal : [typeVal];
  return arr.map(t => String(t).replace(/^schema:/i, '').trim()).filter(Boolean);
}

function collectNodes(obj, out, inheritedContext) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const item of obj) collectNodes(item, out, inheritedContext);
    return;
  }
  const ctx = obj['@context'] ?? inheritedContext;
  if (Array.isArray(obj['@graph'])) {
    for (const node of obj['@graph']) collectNodes(node, out, ctx);
    return;
  }
  out.push({ node: obj, context: ctx });
}

function findLocalIdRefs(val, refs) {
  if (!val || typeof val !== 'object') return;
  if (Array.isArray(val)) {
    for (const item of val) findLocalIdRefs(item, refs);
    return;
  }
  const keys = Object.keys(val);
  if (keys.length === 1 && keys[0] === '@id' && typeof val['@id'] === 'string') {
    refs.add(val['@id']);
    return;
  }
  for (const [k, v] of Object.entries(val)) {
    if (k === '@id' || k === '@context') continue;
    findLocalIdRefs(v, refs);
  }
}

/**
 * Collect every @id that is *defined* in the document: an object carrying @id plus at least
 * one other property, at any nesting depth. `{ "@id": "..." }` alone is only a reference.
 */
function collectDefinedIds(val, ids) {
  if (!val || typeof val !== 'object') return;
  if (Array.isArray(val)) {
    for (const item of val) collectDefinedIds(item, ids);
    return;
  }
  const keys = Object.keys(val).filter(k => k !== '@context');
  if (typeof val['@id'] === 'string' && val['@id'].trim() && keys.length > 1) {
    ids.add(val['@id'].trim());
  }
  for (const [k, v] of Object.entries(val)) {
    if (k === '@id' || k === '@context') continue;
    collectDefinedIds(v, ids);
  }
}

/** Document identity of a URL: everything but the fragment. Path and query are kept exactly. */
function stripHash(url) {
  return String(url).split('#')[0];
}

function hasValue(node, field) {
  const v = node[field];
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

export function analyzeJsonLd(rawBlocks = [], pageUrl = '') {
  const blocks = [];
  const allNodes = [];
  const definedIds = new Set();
  const referencedIds = new Set();
  const typesFound = new Set();

  for (let i = 0; i < rawBlocks.length; i++) {
    const raw = String(rawBlocks[i] ?? '').trim();
    if (!raw) {
      blocks.push({ index: i, status: 'invalid', error: 'Empty application/ld+json script block' });
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      blocks.push({ index: i, status: 'invalid', error: `Malformed JSON: ${err.message}` });
      continue;
    }

    const extracted = [];
    collectNodes(parsed, extracted, null);
    let blockSupported = false;
    let blockUnassessed = false;

    collectDefinedIds(parsed, definedIds);

    for (const entry of extracted) {
      const { node, context } = entry;
      findLocalIdRefs(node, referencedIds);
      const types = normalizeTypes(node['@type']);
      for (const t of types) typesFound.add(t);

      if (!isSchemaOrgContext(context)) {
        blockUnassessed = true;
      } else {
        blockSupported = true;
        allNodes.push({ blockIndex: i, node, types });
      }
    }

    blocks.push({
      index: i,
      // A block with no object nodes at all (`[]`, a bare string or number) has nothing to assess.
      status: blockSupported ? 'valid' : 'unassessed',
      nodeCount: extracted.length,
    });
  }

  // Only same-document references can dangle: a bare `#fragment`, or an absolute @id whose URL
  // (minus fragment) is this page. An @id pointing at another document, such as a site-wide
  // `https://example.com/#organization` defined on the homepage, is a legitimate cross-page link.
  const resolveId = id => {
    try {
      return new URL(id, pageUrl || undefined).href;
    } catch {
      return id;
    }
  };
  const definedResolved = new Set([...definedIds].map(resolveId));
  const pageKey = pageUrl ? stripHash(resolveId(pageUrl)) : null;
  const unresolvedRefs = [];
  let externalRefCount = 0;
  for (const ref of referencedIds) {
    const resolved = resolveId(ref);
    if (definedIds.has(ref) || definedResolved.has(resolved)) continue;
    const sameDocument = ref.startsWith('#') || (pageKey !== null && stripHash(resolved) === pageKey);
    if (sameDocument) unresolvedRefs.push(ref);
    else externalRefCount += 1;
  }

  const profileChecks = [];
  for (const { blockIndex, node, types } of allNodes) {
    for (const t of types) {
      const profile = SCHEMA_PROFILES[t];
      if (!profile) continue;
      const missingRequired = profile.required.filter(f => !hasValue(node, f));
      const missingRecommended = profile.recommended.filter(f => !hasValue(node, f));
      profileChecks.push({
        blockIndex,
        type: t,
        missingRequired,
        missingRecommended,
      });
    }
  }

  const invalidBlocks = blocks.filter(b => b.status === 'invalid');
  const unassessedBlocks = blocks.filter(b => b.status === 'unassessed');
  const validBlocks = blocks.filter(b => b.status === 'valid');

  return {
    blockCount: rawBlocks.length,
    validBlockCount: validBlocks.length,
    invalidBlocks,
    unassessedBlocks,
    types: [...typesFound].sort(),
    definedIds: [...definedIds],
    unresolvedRefs,
    externalRefCount,
    profileChecks,
  };
}
