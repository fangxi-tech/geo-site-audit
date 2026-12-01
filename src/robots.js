// RFC 9309 robots.txt parser: exact product-token group matching and longest-match rule
// precedence (zero dependencies).
// Reference: https://www.rfc-editor.org/rfc/rfc9309.html

const MAX_ROBOTS_BYTES = 500 * 1024; // RFC 9309 Section 2.5 recommends at least 500 KiB

const UNRESERVED_RE = /^[A-Za-z0-9\-._~]$/;

/**
 * Normalize percent-encoding per RFC 9309 Section 2.2.2:
 * - Uppercase hex digits in percent-encoded triplets
 * - Decode percent-encoded unreserved ASCII chars (ALPHA / DIGIT / - / . / _ / ~)
 * - Keep reserved chars such as %2F (/) encoded so `/a%2Fb` and `/a/b` stay distinct
 * - Percent-encode raw non-ASCII UTF-8 bytes
 */
export function normalizeRobotsPath(raw) {
  let out = '';
  const bytes = Buffer.from(String(raw ?? ''), 'utf8');
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b === 0x25 /* '%' */ && i + 2 < bytes.length) {
      const h1 = String.fromCharCode(bytes[i + 1]);
      const h2 = String.fromCharCode(bytes[i + 2]);
      if (/^[0-9a-fA-F]$/.test(h1) && /^[0-9a-fA-F]$/.test(h2)) {
        const val = parseInt(h1 + h2, 16);
        const ch = String.fromCharCode(val);
        if (val < 128 && UNRESERVED_RE.test(ch)) {
          out += ch;
        } else {
          out += `%${h1.toUpperCase()}${h2.toUpperCase()}`;
        }
        i += 3;
        continue;
      }
    }
    if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    } else {
      out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
    }
    i += 1;
  }
  return out;
}

/**
 * Extract target path + query (excluding fragment) from a URL or relative path string.
 */
export function extractMatchTarget(urlOrPath) {
  const s = String(urlOrPath ?? '');
  if (/^https?:\/\//i.test(s)) {
    const u = new URL(s);
    const rawPathAndQuery = `${u.pathname || '/'}${u.search || ''}`;
    return normalizeRobotsPath(rawPathAndQuery);
  }
  const noHash = s.split('#')[0];
  const withSlash = noHash.startsWith('/') ? noHash : `/${noHash}`;
  return normalizeRobotsPath(withSlash);
}

/**
 * Compile a normalized robots.txt rule pattern supporting `*` and terminal `$`
 * into a linear-time prefix RegExp (no catastrophic backtracking).
 */
function patternMatches(pattern, target) {
  const anchoredEnd = pattern.endsWith('$');
  const core = anchoredEnd ? pattern.slice(0, -1) : pattern;
  // Collapse consecutive wildcards to avoid exponential backtracking
  const segments = core.split(/\*+/);
  let pos = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (i === 0) {
      if (!target.startsWith(seg)) return false;
      pos = seg.length;
    } else if (seg.length > 0) {
      const idx = target.indexOf(seg, pos);
      if (idx === -1) return false;
      pos = idx + seg.length;
    }
  }
  if (anchoredEnd) {
    if (segments.length === 1) return target.length === segments[0].length;
    const last = segments[segments.length - 1];
    if (last.length === 0) return true; // ended with `*$`, matches anything after prior match
    return target.endsWith(last) && target.length >= pos;
  }
  return true;
}

/**
 * Parse robots.txt text into RFC 9309 groups + sitemaps.
 * Handles UTF-8 BOM, CRLF/CR/LF, comments, consecutive User-agent lines,
 * blank lines / Sitemap directives interleaved without accidentally losing group membership.
 */
export function parseRobotsTxt(input) {
  const rawBuf = Buffer.isBuffer(input) ? input : Buffer.from(String(input ?? ''), 'utf8');
  const truncated = rawBuf.length > MAX_ROBOTS_BYTES;
  const text = (truncated ? rawBuf.subarray(0, MAX_ROBOTS_BYTES) : rawBuf)
    .toString('utf8')
    .replace(/^\uFEFF/, '');

  const lines = text.split(/\r\n|\r|\n/);
  /** @type {Map<string, Array<{type: 'allow'|'disallow', pattern: string, rawPattern: string, length: number, line: number}>>} */
  const groups = new Map();
  const sitemaps = [];
  const warnings = [];

  let activeAgents = [];
  let sawRuleInCurrentGroup = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1;
    const stripped = lines[idx].replace(/#.*$/, '').trim();
    if (!stripped) continue;

    const colonIdx = stripped.indexOf(':');
    if (colonIdx === -1) {
      warnings.push({ line: lineNo, message: `Ignored malformed line without colon: ${stripped.slice(0, 60)}` });
      continue;
    }

    const field = stripped.slice(0, colonIdx).trim().toLowerCase();
    const value = stripped.slice(colonIdx + 1).trim();

    if (field === 'sitemap') {
      if (value) sitemaps.push({ url: value, line: lineNo });
      continue;
    }

    if (field === 'user-agent') {
      if (!value) {
        warnings.push({ line: lineNo, message: 'Ignored empty User-agent directive.' });
        continue;
      }
      const agent = value.toLowerCase();
      if (sawRuleInCurrentGroup) {
        activeAgents = [agent];
        sawRuleInCurrentGroup = false;
      } else {
        activeAgents.push(agent);
      }
      if (!groups.has(agent)) groups.set(agent, []);
      continue;
    }

    if (field === 'allow' || field === 'disallow') {
      if (activeAgents.length === 0) {
        warnings.push({ line: lineNo, message: `Ignored ${field} directive before any User-agent group.` });
        continue;
      }
      sawRuleInCurrentGroup = true;
      // RFC 9309: empty Disallow/Allow matches nothing (ignored).
      if (!value) continue;
      const normalized = normalizeRobotsPath(value);
      const octets = Buffer.byteLength(normalized, 'utf8');
      const rule = {
        type: field,
        pattern: normalized,
        rawPattern: value,
        length: octets,
        line: lineNo,
      };
      for (const agent of activeAgents) {
        groups.get(agent).push(rule);
      }
    }
  }

  return {
    groups,
    sitemaps,
    warnings,
    truncated,
    bytes: rawBuf.length,
  };
}

/** Product token of a `User-agent:` line value: its leading token characters, lowercased. */
function productToken(agentValue) {
  const m = /^[a-z0-9_-]+/.exec(String(agentValue).toLowerCase());
  return m ? m[0] : String(agentValue).toLowerCase();
}

/**
 * Evaluate a single product token against a parsed robots.txt for a URL/path.
 * Per RFC 9309:
 * - Match agent names case-insensitively on the exact product token. `User-agent: GPT` does
 *   not govern `GPTBot`, and `User-agent: Claude` does not govern `Claude-SearchBot`.
 * - Fall back to `*` ONLY when no group names the token.
 * - Within matching rules, highest octet length wins; `Allow` wins an exact tie.
 * Groups whose token merely shares a prefix are returned as `ignoredSimilarGroups` so a
 * report can show that a near-miss rule exists but does not apply.
 */
export function evaluateRobots(parsed, botToken, urlOrPath) {
  const token = String(botToken || '*').trim().toLowerCase();
  const target = extractMatchTarget(urlOrPath);

  let matchedAgent = null;
  let rules = null;

  const ignoredSimilarGroups = [];
  const matchingRules = [];
  for (const [key, groupRules] of parsed.groups) {
    if (key === '*') continue;
    const groupToken = productToken(key);
    if (groupToken === token) {
      matchedAgent = token;
      matchingRules.push(...groupRules);
    } else if (token !== '*' && (token.startsWith(groupToken) || groupToken.startsWith(token))) {
      ignoredSimilarGroups.push(key);
    }
  }
  if (matchedAgent) {
    rules = matchingRules;
  } else if (parsed.groups.has('*')) {
    matchedAgent = '*';
    rules = parsed.groups.get('*');
  }
  const similarNote = ignoredSimilarGroups.length
    ? ` (similar group${ignoredSimilarGroups.length > 1 ? 's' : ''} ${ignoredSimilarGroups.map(g => `"${g}"`).join(', ')} ignored: RFC 9309 matches the exact product token)`
    : '';

  if (!rules || rules.length === 0) {
    return {
      allowed: true,
      decision: 'allow',
      matchedGroup: matchedAgent,
      matchedRule: null,
      target,
      ignoredSimilarGroups,
      reason: matchedAgent
        ? `Matched User-agent: ${matchedAgent}, no disallow rule matched ${target}${similarNote}`
        : `No matching User-agent group in robots.txt; default allow${similarNote}`,
    };
  }

  let winner = null;
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, target)) continue;
    if (!winner) {
      winner = rule;
      continue;
    }
    if (rule.length > winner.length) {
      winner = rule;
    } else if (rule.length === winner.length && rule.type === 'allow' && winner.type === 'disallow') {
      winner = rule;
    }
  }

  if (!winner) {
    return {
      allowed: true,
      decision: 'allow',
      matchedGroup: matchedAgent,
      matchedRule: null,
      target,
      ignoredSimilarGroups,
      reason: `Matched User-agent: ${matchedAgent}, no rule matched ${target}; default allow${similarNote}`,
    };
  }

  const allowed = winner.type === 'allow';
  return {
    allowed,
    decision: allowed ? 'allow' : 'disallow',
    matchedGroup: matchedAgent,
    matchedRule: {
      directive: winner.type === 'allow' ? 'Allow' : 'Disallow',
      pattern: winner.rawPattern,
      normalizedPattern: winner.pattern,
      octets: winner.length,
      line: winner.line,
    },
    target,
    ignoredSimilarGroups,
    reason: `User-agent: ${matchedAgent} -> ${winner.type === 'allow' ? 'Allow' : 'Disallow'}: ${winner.rawPattern} (line ${winner.line})${similarNote}`,
  };
}

/**
 * Interpret HTTP status of `/robots.txt` fetch per RFC 9309 Section 2.3.1:
 * - 2xx: parse and apply
 * - 404 / 410 / 4xx (except 401/403/429): unavailable -> default allow
 * - 401 / 403: access-restricted -> flag conservatively as restricted/unknown
 * - 429 / 5xx / network error: temporary unreachable -> unknown (do not guess allow)
 */
export function interpretRobotsFetch(fetchResult) {
  if (!fetchResult || fetchResult.error) {
    return {
      fetchState: 'unreachable',
      status: fetchResult?.status ?? null,
      error: fetchResult?.error || 'Network error fetching robots.txt',
      parsed: null,
    };
  }
  const status = fetchResult.status;
  if (status >= 200 && status < 300) {
    const ct = (fetchResult.contentType || '').toLowerCase();
    // Guard against SPA HTML fallback served as 200 for /robots.txt
    if (ct.includes('text/html') || /^\s*<!doctype\s+html|^\s*<html\b/i.test(fetchResult.bodyText || '')) {
      return {
        fetchState: 'invalid-html-fallback',
        status,
        error: 'robots.txt returned HTML instead of plain text',
        parsed: null,
      };
    }
    return {
      fetchState: 'ok',
      status,
      parsed: parseRobotsTxt(fetchResult.bodyBuffer || fetchResult.bodyText || ''),
    };
  }
  if (status === 404 || status === 410) {
    return {
      fetchState: 'missing',
      status,
      parsed: parseRobotsTxt(''),
    };
  }
  if (status === 401 || status === 403) {
    return {
      fetchState: 'access-denied',
      status,
      error: `robots.txt returned HTTP ${status}`,
      parsed: null,
    };
  }
  if (status === 429) {
    return {
      fetchState: 'throttled',
      status,
      error: 'robots.txt returned HTTP 429 Too Many Requests',
      parsed: null,
    };
  }
  if (status >= 500) {
    return {
      fetchState: 'server-error',
      status,
      error: `robots.txt returned HTTP ${status}`,
      parsed: null,
    };
  }
  return {
    fetchState: 'unavailable',
    status,
    parsed: parseRobotsTxt(''),
  };
}
