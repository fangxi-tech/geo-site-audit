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

  const res = analyzeJsonLd(blocks);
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
