// Transparent Initial-HTML Readiness Index (0–100) per URL and evaluated search bot.
// Design principle:
// - Grade ONLY observable technical readiness (4 equally weighted core checks: 25 pts each).
// - Blocking training bots, missing optional files (llms.txt), or citation style NEVER penalize this score.
// - Confirmed access or indexing blocker sets page score to 0.
// - An unknown core check (without a confirmed blocker) leaves page score undetermined (null).
// - MAIN_CONTENT = fail (JavaScript shell or login wall) caps the page at 25: the page can be
//   fetched, but there is nothing in the initial HTML to read or cite.

const POINTS = {
  pass: 25,
  warn: 12.5,
  fail: 0,
};

export const CORE_CHECK_IDS = [
  'HTTP_DELIVERY',
  'ROBOTS_ALLOW',
  'INDEXING_ALLOW',
  'MAIN_CONTENT',
];

const BLOCKER_IDS = new Set(['HTTP_DELIVERY', 'ROBOTS_ALLOW', 'INDEXING_ALLOW']);

/** Ceiling applied when the initial HTML carries no extractable main content. */
export const MAIN_CONTENT_FAIL_CAP = 25;

/**
 * Compute page-level Initial-HTML Readiness score from the 4 core check statuses.
 * @param {Record<string, 'pass'|'warn'|'fail'|'unknown'>} coreChecks
 */
export function scorePage(coreChecks) {
  const breakdown = CORE_CHECK_IDS.map(id => {
    const status = coreChecks[id] || 'unknown';
    return {
      id,
      status,
      points: status in POINTS ? POINTS[status] : null,
    };
  });

  // Confirmed access or indexing blocker forces score to 0
  const blockerFailed = breakdown.find(item => BLOCKER_IDS.has(item.id) && item.status === 'fail');
  if (blockerFailed) {
    return {
      score: 0,
      status: 'blocked',
      blocker: blockerFailed.id,
      breakdown,
    };
  }

  // If any core check is unknown (e.g. robots.txt returned 5xx/timeout), score is undetermined
  const unknownCheck = breakdown.find(item => item.status === 'unknown');
  if (unknownCheck) {
    return {
      score: null,
      status: 'undetermined',
      unknownCheck: unknownCheck.id,
      breakdown,
    };
  }

  const total = breakdown.reduce((sum, item) => sum + (item.points ?? 0), 0);
  const contentFailed = coreChecks.MAIN_CONTENT === 'fail';
  const capped = contentFailed ? Math.min(total, MAIN_CONTENT_FAIL_CAP) : total;
  const rounded = Math.round(capped * 10) / 10;
  return {
    score: rounded,
    status: rounded >= 85 ? 'ready' : rounded >= 50 ? 'needs-attention' : 'blocked',
    blocker: null,
    cappedBy: contentFailed ? 'MAIN_CONTENT' : null,
    breakdown,
  };
}

/**
 * Aggregate multi-page run: report lowest sampled page score and its URL
 * so a healthy homepage cannot mask a broken product or landing page.
 */
export function aggregateSiteScore(pageResults) {
  if (!pageResults.length) {
    return {
      score: null,
      status: 'undetermined',
      lowestPage: null,
      averageScore: null,
      evaluatedPages: 0,
    };
  }

  const blocked = pageResults.find(p => p.readiness.score === 0);
  const undetermined = pageResults.find(p => p.readiness.score === null);

  if (blocked) {
    return {
      score: 0,
      status: 'blocked',
      lowestPage: { url: blocked.url, score: 0, blocker: blocked.readiness.blocker },
      averageScore: computeAverage(pageResults),
      evaluatedPages: pageResults.length,
    };
  }

  if (undetermined) {
    return {
      score: null,
      status: 'undetermined',
      lowestPage: { url: undetermined.url, score: null, unknownCheck: undetermined.readiness.unknownCheck },
      averageScore: computeAverage(pageResults),
      evaluatedPages: pageResults.length,
    };
  }

  let lowest = pageResults[0];
  for (const p of pageResults) {
    if (p.readiness.score < lowest.readiness.score) lowest = p;
  }

  return {
    score: lowest.readiness.score,
    status: lowest.readiness.status,
    lowestPage: { url: lowest.url, score: lowest.readiness.score, ...(lowest.readiness.cappedBy ? { cappedBy: lowest.readiness.cappedBy } : {}) },
    averageScore: computeAverage(pageResults),
    evaluatedPages: pageResults.length,
  };
}

function computeAverage(pageResults) {
  const numeric = pageResults.map(p => p.readiness.score).filter(s => typeof s === 'number');
  if (!numeric.length) return null;
  const avg = numeric.reduce((a, b) => a + b, 0) / numeric.length;
  return Math.round(avg * 10) / 10;
}
