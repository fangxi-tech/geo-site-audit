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

function hasValue(node, field) {
  const v = node[field];
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

export function analyzeJsonLd(rawBlocks = []) {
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

    for (const entry of extracted) {
      const { node, context } = entry;
      if (typeof node['@id'] === 'string' && node['@id'].trim()) {
        definedIds.add(node['@id'].trim());
      }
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
      status: blockSupported ? 'valid' : blockUnassessed ? 'unassessed' : 'valid',
      nodeCount: extracted.length,
    });
  }

  // Detect local fragment/same-document @id references that are not defined in any block
  const unresolvedRefs = [];
  for (const ref of referencedIds) {
    if (definedIds.has(ref)) continue;
    // Flag fragment references (#...) as unresolved when not defined on page
    if (ref.includes('#')) {
      unresolvedRefs.push(ref);
    }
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
    profileChecks,
  };
}
