import test from 'node:test';
import assert from 'node:assert/strict';
import { scorePage, aggregateSiteScore } from '../src/score.js';

test('four equally weighted checks compute 0..100 score accurately', () => {
  assert.equal(scorePage({ HTTP_DELIVERY: 'pass', ROBOTS_ALLOW: 'pass', INDEXING_ALLOW: 'pass', MAIN_CONTENT: 'pass' }).score, 100);
  assert.equal(scorePage({ HTTP_DELIVERY: 'pass', ROBOTS_ALLOW: 'pass', INDEXING_ALLOW: 'warn', MAIN_CONTENT: 'pass' }).score, 87.5);
  assert.equal(scorePage({ HTTP_DELIVERY: 'pass', ROBOTS_ALLOW: 'pass', INDEXING_ALLOW: 'pass', MAIN_CONTENT: 'fail' }).score, 75);
});

test('confirmed access or indexing blocker sets score to 0', () => {
  const blockedRobots = scorePage({ HTTP_DELIVERY: 'pass', ROBOTS_ALLOW: 'fail', INDEXING_ALLOW: 'pass', MAIN_CONTENT: 'pass' });
  assert.equal(blockedRobots.score, 0);
  assert.equal(blockedRobots.blocker, 'ROBOTS_ALLOW');

  const blockedNoindex = scorePage({ HTTP_DELIVERY: 'pass', ROBOTS_ALLOW: 'pass', INDEXING_ALLOW: 'fail', MAIN_CONTENT: 'pass' });
  assert.equal(blockedNoindex.score, 0);
  assert.equal(blockedNoindex.blocker, 'INDEXING_ALLOW');
});

test('unknown core check leaves score undetermined (null) unless a blocker failed', () => {
  const res = scorePage({ HTTP_DELIVERY: 'pass', ROBOTS_ALLOW: 'unknown', INDEXING_ALLOW: 'pass', MAIN_CONTENT: 'pass' });
  assert.equal(res.score, null);
  assert.equal(res.status, 'undetermined');
});

test('aggregateSiteScore reports lowest sampled page score and URL', () => {
  const agg = aggregateSiteScore([
    { url: 'https://example.com/', readiness: { score: 100, status: 'ready' } },
    { url: 'https://example.com/product/x', readiness: { score: 75, status: 'needs-attention' } },
  ]);
  assert.equal(agg.score, 75);
  assert.equal(agg.lowestPage.url, 'https://example.com/product/x');
});
