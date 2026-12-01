import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeJsonLd } from '../src/jsonld.js';

test('parses @graph, @type arrays, and isolates malformed JSON-LD blocks', () => {
  const blocks = [
    JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Organization', '@id': 'https://example.com/#org', name: 'Example Corp', url: 'https://example.com/' },
        { '@type': ['Article', 'TechArticle'], headline: 'GEO Audit Spec', author: { '@id': 'https://example.com/#org' }, publisher: { '@id': 'https://example.com/#missing' } },
      ],
    }),
    '{ broken json here',
    JSON.stringify({ '@context': 'https://custom.invalid/ns', '@type': 'CustomThing', label: 'x' }),
  ];

  const res = analyzeJsonLd(blocks, 'https://example.com/');
  assert.equal(res.blockCount, 3);
  assert.equal(res.validBlockCount, 1);
  assert.equal(res.invalidBlocks.length, 1);
  assert.equal(res.unassessedBlocks.length, 1);
  assert.ok(res.types.includes('Organization'));
  assert.ok(res.types.includes('Article'));
  assert.deepEqual(res.unresolvedRefs, ['https://example.com/#missing']);
});

test('flags missing required fields per documented Schema.org profile', () => {
  const blocks = [JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', description: 'Missing name' })];
  const res = analyzeJsonLd(blocks);
  assert.equal(res.profileChecks.length, 1);
  assert.deepEqual(res.profileChecks[0].missingRequired, ['name']);
});

test('only same-document @id references can dangle; nested definitions and cross-page ids resolve', () => {
  // Defined inside another node (not at the top level) and referenced elsewhere in the graph.
  const nested = analyzeJsonLd([JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Article', headline: 'h', publisher: { '@type': 'Organization', '@id': 'https://example.com/#org', name: 'Example' } },
      { '@type': 'WebPage', '@id': 'https://example.com/guide/', publisher: { '@id': 'https://example.com/#org' } },
    ],
  })], 'https://example.com/guide/');
  assert.deepEqual(nested.unresolvedRefs, []);
  assert.ok(nested.definedIds.includes('https://example.com/#org'));

  // A site-wide entity defined on the homepage and referenced from an inner page is cross-page.
  const crossPage = analyzeJsonLd([JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Article', headline: 'h', publisher: { '@id': 'https://example.com/#organization' },
  })], 'https://example.com/guide/');
  assert.deepEqual(crossPage.unresolvedRefs, []);
  assert.equal(crossPage.externalRefCount, 1);

  // The same reference on the homepage itself is a same-document reference and must be defined.
  const homepage = analyzeJsonLd([JSON.stringify({
    '@context': 'https://schema.org', '@type': 'WebSite', name: 'Example', url: 'https://example.com/', publisher: { '@id': 'https://example.com/#organization' },
  })], 'https://example.com/');
  assert.deepEqual(homepage.unresolvedRefs, ['https://example.com/#organization']);

  // Bare fragments are always same-document, and resolve against the page URL.
  const fragments = analyzeJsonLd([JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': '#org', name: 'Example' },
      { '@type': 'Article', headline: 'h', publisher: { '@id': 'https://example.com/guide/#org' }, author: { '@id': '#nobody' } },
    ],
  })], 'https://example.com/guide/');
  assert.deepEqual(fragments.unresolvedRefs, ['#nobody']);

  // Document identity is the exact URL minus the fragment: `/guide` and `/guide/` (or two
  // different query strings) are different documents, so such a reference is external.
  const otherSpelling = analyzeJsonLd([JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Article', headline: 'h',
    publisher: { '@id': 'https://example.com/guide/#org' },
    author: { '@id': 'https://example.com/guide?v=2#person' },
  })], 'https://example.com/guide');
  assert.deepEqual(otherSpelling.unresolvedRefs, []);
  assert.equal(otherSpelling.externalRefCount, 2);
});

test('blocks without any object node are unassessed rather than counted as valid', () => {
  const res = analyzeJsonLd(['[]', '"just a string"', '42']);
  assert.equal(res.validBlockCount, 0);
  assert.equal(res.unassessedBlocks.length, 3);
  assert.equal(res.invalidBlocks.length, 0);
});
