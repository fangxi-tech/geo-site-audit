// Report formatters: human-readable terminal text, Markdown (--md), and versioned JSON (--json).

const BADGE = {
  pass: '[PASS]',
  warn: '[WARN]',
  fail: '[FAIL]',
  unknown: '[UNKNOWN]',
  'n/a': '[N/A]',
};

function fmtScore(score) {
  return typeof score === 'number' ? `${score} / 100` : 'Undetermined (core check unknown)';
}

export function formatJsonReport(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function formatMarkdownReport(report) {
  const lines = [];
  const primary = report.pages[0];

  lines.push(`# GEO Site Audit Report`);
  lines.push('');
  lines.push(`- **Target URL**: ${report.targetUrl}`);
  lines.push(`- **Evaluated Search Bot**: \`${report.evaluatedBot}\``);
  lines.push(`- **Initial-HTML Readiness**: **${fmtScore(report.readiness.score)}** (${report.readiness.status})`);
  if (report.readiness.lowestPage && report.pages.length > 1) {
    lines.push(`- **Lowest Sampled Page**: ${report.readiness.lowestPage.url} (${fmtScore(report.readiness.lowestPage.score)})`);
  }
  lines.push(`- **Pages Evaluated**: ${report.pages.length} (primary + ${report.limits.sitemapSampleExecuted} sampled from sitemap)`);
  lines.push(`- **Audited At**: ${report.auditedAt}`);
  lines.push(`- **Tool**: \`geo-site-audit/${report.tool.version}\` (schema \`${report.schemaVersion}\`)`);
  lines.push('');

  lines.push('## Core Findings');
  lines.push('');
  lines.push('| Severity | Rule ID | URL | Finding & Evidence | Remediation |');
  lines.push('| --- | --- | --- | --- | --- |');
  const allFindings = [
    ...report.pages.flatMap(p => p.findings),
    ...report.siteFindings,
  ];
  for (const f of allFindings) {
    const sev = f.severity.toUpperCase();
    const ev = `${f.summary} — ${f.evidence}`.replaceAll('|', '\\|').replaceAll('\n', ' ');
    const rem = f.remediation.replaceAll('|', '\\|').replaceAll('\n', ' ');
    lines.push(`| ${sev} | \`${f.id}\` | ${f.url} | ${ev} | ${rem} |`);
  }
  lines.push('');

  if (primary?.robots?.matrix?.length) {
    lines.push('## AI Bot Policy Matrix (Simulated from `/robots.txt`)');
    lines.push('');
    lines.push(`> \`/robots.txt\` status: \`${report.robotsTxt.fetchState}\` (HTTP ${report.robotsTxt.status ?? 'n/a'}). Blocking training bots carries **zero** search-readiness penalty.`);
    lines.push('');
    lines.push('| Bot Token | Vendor | Purpose | Decision | Winning Rule / Group |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const row of primary.robots.matrix) {
      const ruleText = row.matchedRule
        ? `\`${row.matchedRule.directive}: ${row.matchedRule.pattern}\` (line ${row.matchedRule.line})`
        : (row.matchedGroup ? `\`User-agent: ${row.matchedGroup}\` (default allow)` : 'default allow');
      const note = row.aiSurfaceNote ? ' *(AI surface mapping unverified)*' : '';
      lines.push(`| \`${row.token}\` | ${row.vendor} | ${row.purpose}${note} | **${row.decision.toUpperCase()}** | ${ruleText} |`);
    }
    lines.push('');
  }

  lines.push('## Sitemap & Alternate Representations (Optional)');
  lines.push('');
  lines.push(`- **Sitemap**: discovered ${report.sitemap.discoveredCount} doc(s), read ${report.sitemap.readCount}, listed ${report.sitemap.listedUrlCount} same-origin URL(s).`);
  lines.push(`- \`/llms.txt\`: **${report.alternates.llmsTxt.state}**${report.alternates.llmsTxt.bytes ? ` (${report.alternates.llmsTxt.bytes} bytes, ${report.alternates.llmsTxt.markdownLinkCount} links)` : ''}`);
  lines.push(`- \`/llms-full.txt\`: **${report.alternates.llmsFullTxt.state}**${report.alternates.llmsFullTxt.bytes ? ` (${report.alternates.llmsFullTxt.bytes} bytes)` : ''}`);
  if (report.alternates.markdownAlternates.length) {
    lines.push(`- **Declared Markdown alternates**: ${report.alternates.markdownAlternates.map(a => `${a.href} (${a.state})`).join(', ')}`);
  }
  if (report.alternates.feedAlternates.length) {
    lines.push(`- **RSS/Atom feeds**: ${report.alternates.feedAlternates.map(f => `${f.href} (${f.state})`).join(', ')}`);
  }
  lines.push('');

  lines.push('## Methodology Notes & Limits');
  lines.push('');
  for (const c of report.caveats) {
    lines.push(`- ${c}`);
  }
  lines.push('');
  return `${lines.join('\n')}`;
}

export function formatTextReport(report) {
  const lines = [];
  const primary = report.pages[0];

  lines.push(`geo-site-audit v${report.tool.version}  (schema ${report.schemaVersion})`);
  lines.push('================================================================');
  lines.push(`Target URL        : ${report.targetUrl}`);
  lines.push(`Evaluated Bot     : ${report.evaluatedBot}`);
  lines.push(`Readiness Index   : ${fmtScore(report.readiness.score)} [${report.readiness.status}]`);
  if (report.pages.length > 1 && report.readiness.lowestPage) {
    lines.push(`Lowest Page       : ${report.readiness.lowestPage.url} (${fmtScore(report.readiness.lowestPage.score)})`);
  }
  lines.push(`Pages Evaluated   : ${report.pages.length} (sitemap sample: ${report.limits.sitemapSampleExecuted}/${report.limits.sitemapSampleRequested})`);
  lines.push(`robots.txt        : ${report.robotsTxt.fetchState} (HTTP ${report.robotsTxt.status ?? 'n/a'})`);
  lines.push('');

  for (const page of report.pages) {
    lines.push(`--- Page: ${page.url} (Score: ${fmtScore(page.readiness.score)}) ---`);
    for (const f of page.findings) {
      lines.push(`  ${(BADGE[f.severity] || '[INFO]').padEnd(9)} ${f.id}`);
      lines.push(`            ${f.summary}`);
      lines.push(`            Evidence : ${f.evidence}`);
      if (f.severity !== 'pass') {
        lines.push(`            Fix      : ${f.remediation}`);
      }
    }
    lines.push('');
  }

  if (report.siteFindings.length) {
    lines.push('--- Site-Level Checks ---');
    for (const f of report.siteFindings) {
      lines.push(`  ${(BADGE[f.severity] || '[INFO]').padEnd(9)} ${f.id}: ${f.summary}`);
      lines.push(`            Evidence : ${f.evidence}`);
      if (f.severity !== 'pass') lines.push(`            Fix      : ${f.remediation}`);
    }
    lines.push('');
  }

  if (primary?.robots?.matrix?.length) {
    lines.push('--- AI Crawler Policy Matrix (from /robots.txt) ---');
    for (const row of primary.robots.matrix) {
      const rule = row.matchedRule
        ? `${row.matchedRule.directive}: ${row.matchedRule.pattern} (line ${row.matchedRule.line})`
        : (row.matchedGroup ? `User-agent: ${row.matchedGroup} (default allow)` : 'default allow');
      lines.push(`  ${row.token.padEnd(18)} ${row.purpose.padEnd(16)} ${row.decision.toUpperCase().padEnd(9)} ${rule}`);
    }
    lines.push('');
  }

  lines.push('--- Optional Alternate Representations ---');
  lines.push(`  /llms.txt         : ${report.alternates.llmsTxt.state}${report.alternates.llmsTxt.bytes ? ` (${report.alternates.llmsTxt.bytes} bytes)` : ''}`);
  lines.push(`  /llms-full.txt    : ${report.alternates.llmsFullTxt.state}${report.alternates.llmsFullTxt.bytes ? ` (${report.alternates.llmsFullTxt.bytes} bytes)` : ''}`);
  lines.push(`  Sitemap URLs      : ${report.sitemap.listedUrlCount} listed across ${report.sitemap.readCount} document(s)`);
  lines.push('');
  lines.push('Note: Technical readiness measures initial-HTML fetchability and readability; it does not guarantee AI citations or rankings.');
  return `${lines.join('\n')}\n`;
}
