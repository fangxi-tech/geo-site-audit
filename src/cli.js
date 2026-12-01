// CLI argument parser, exit-code contract, and runner for geo-site-audit.
// Exit codes:
//   0 = audit completed (and passed --fail-below if provided)
//   1 = audit completed, readiness score fell below --fail-below threshold
//   2 = invalid arguments, runtime error, or inconclusive threshold (score === null)

import { writeFile } from 'node:fs/promises';
import { runAudit, TOOL_VERSION } from './audit.js';
import { formatTextReport, formatJsonReport, formatMarkdownReport } from './report.js';

export const HELP_TEXT = `geo-site-audit v${TOOL_VERSION}
Audit whether web pages are fetchable, readable from initial HTML, and citation-ready for AI search engines.

Usage:
  geo-site-audit <url> [options]

Options:
  --bot <token>          Search bot token to grade against (default: OAI-SearchBot)
  --user-agent <ua>      Outbound HTTP User-Agent header (default: geo-site-audit/${TOOL_VERSION})
  --sitemap-sample <n>   Deterministically sample up to N extra same-origin URLs from sitemap (default: 0)
  --timeout <ms>         Per-request deadline covering response body in ms (default: 10000)
  --json                 Output versioned JSON report (schemaVersion 1.0.0)
  --md                   Output Markdown report (suitable for PR comments / issues)
  --output <file>        Write report to file instead of stdout
  --fail-below <0..100>  Exit with code 1 if readiness score is below threshold (code 2 if undetermined)
  --allow-private        Allow auditing localhost / private IP targets (blocked by default for SSRF safety)
  -h, --help             Show this help message
  -v, --version          Show version number

Exit codes:
  0  Completed report (and passed --fail-below threshold if set)
  1  Readiness score is below --fail-below threshold
  2  Invalid arguments, execution error, or undetermined score with --fail-below
`;

export function parseArgs(argv) {
  const opts = {
    url: null,
    bot: 'OAI-SearchBot',
    userAgent: null,
    sitemapSample: 0,
    timeoutMs: 10_000,
    format: 'text',
    output: null,
    failBelow: null,
    allowPrivate: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-v' || arg === '--version') {
      opts.version = true;
    } else if (arg === '--json') {
      if (opts.format === 'md') throw new Error('Cannot combine --json and --md');
      opts.format = 'json';
    } else if (arg === '--md') {
      if (opts.format === 'json') throw new Error('Cannot combine --json and --md');
      opts.format = 'md';
    } else if (arg === '--bot') {
      opts.bot = requireValue(argv, ++i, '--bot');
    } else if (arg === '--user-agent') {
      opts.userAgent = requireValue(argv, ++i, '--user-agent');
    } else if (arg === '--sitemap-sample') {
      const n = Number(requireValue(argv, ++i, '--sitemap-sample'));
      if (!Number.isInteger(n) || n < 0 || n > 25) throw new Error('--sitemap-sample must be an integer between 0 and 25');
      opts.sitemapSample = n;
    } else if (arg === '--timeout') {
      const ms = Number(requireValue(argv, ++i, '--timeout'));
      if (!Number.isFinite(ms) || ms < 500 || ms > 120_000) throw new Error('--timeout must be between 500 and 120000 ms');
      opts.timeoutMs = Math.round(ms);
    } else if (arg === '--output') {
      opts.output = requireValue(argv, ++i, '--output');
    } else if (arg === '--fail-below') {
      const t = Number(requireValue(argv, ++i, '--fail-below'));
      if (!Number.isFinite(t) || t < 0 || t > 100) throw new Error('--fail-below must be a number between 0 and 100');
      opts.failBelow = t;
    } else if (arg === '--allow-private') {
      opts.allowPrivate = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      if (opts.url) throw new Error(`Unexpected extra positional argument: ${arg}`);
      opts.url = arg;
    }
  }

  return opts;
}

function requireValue(argv, idx, flag) {
  if (idx >= argv.length || !argv[idx]) {
    throw new Error(`Missing value for ${flag}`);
  }
  return argv[idx];
}

export async function runCli(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    io.stderr.write(`Error: ${err.message}\nRun with --help for usage.\n`);
    return 2;
  }

  if (opts.help) {
    io.stdout.write(HELP_TEXT);
    return 0;
  }
  if (opts.version) {
    io.stdout.write(`${TOOL_VERSION}\n`);
    return 0;
  }
  if (!opts.url) {
    io.stderr.write('Error: Missing required <url> argument.\nRun with --help for usage.\n');
    return 2;
  }

  let targetUrl = opts.url;
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = `https://${targetUrl}`;
  }

  let report;
  try {
    report = await runAudit(targetUrl, {
      bot: opts.bot,
      userAgent: opts.userAgent || undefined,
      sitemapSample: opts.sitemapSample,
      timeoutMs: opts.timeoutMs,
      allowPrivate: opts.allowPrivate,
    });
  } catch (err) {
    io.stderr.write(`Audit execution failed: ${err?.message || String(err)}\n`);
    return 2;
  }

  const formatted = opts.format === 'json'
    ? formatJsonReport(report)
    : opts.format === 'md'
      ? formatMarkdownReport(report)
      : formatTextReport(report);

  if (opts.output) {
    try {
      await writeFile(opts.output, formatted, 'utf8');
      io.stderr.write(`Report written to ${opts.output}\n`);
    } catch (err) {
      io.stderr.write(`Failed to write output file: ${err.message}\n`);
      return 2;
    }
  } else {
    io.stdout.write(formatted);
  }

  if (opts.failBelow !== null) {
    if (report.readiness.score === null) {
      io.stderr.write(`Gate inconclusive: readiness score is undetermined (threshold: ${opts.failBelow}).\n`);
      return 2;
    }
    if (report.readiness.score < opts.failBelow) {
      io.stderr.write(`Gate failed: readiness score ${report.readiness.score} is below threshold ${opts.failBelow}.\n`);
      return 1;
    }
  }

  return 0;
}
