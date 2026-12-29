/**
 * Local redaction for trace sharing.
 *
 * Two operations:
 *  - redactText: one pass over a transcript with pattern rules, replacing
 *    emails, keys, tokens, public IPs, phone numbers, and the local username
 *    with numbered placeholders like [EMAIL_1]. Matches already claimed by an
 *    earlier rule or an earlier match are never replaced twice.
 *  - redactExactText: replace one exact string everywhere with the next
 *    placeholder for a kind, continuing the numbering already present.
 */

export interface RedactionRule {
  kind: string;
  pattern: RegExp;
  /** 1-based capture group to replace; the whole match when unset. */
  valueGroup?: number;
}

export interface RedactionReplacement {
  kind: string;
  placeholder: string;
  original: string;
}

export interface RedactionResult {
  text: string;
  replacements: RedactionReplacement[];
  counts: Record<string, number>;
}

export interface RedactTextOptions {
  /** Local username; occurrences are replaced when at least 4 characters. */
  username?: string;
}

const GENERIC_SECRET_RULE: RedactionRule = {
  kind: 'SECRET',
  pattern:
    /\b(api[_-]?key|secret|token|password|passwd|authorization)\b\s*[:=]\s*["']?([A-Za-z0-9._~+/=-]{8,})["']?/gi,
  valueGroup: 2,
};

/**
 * Order matters: more specific shapes (AWS key ids, provider keys) run before
 * the generic `key=value` rule so they keep their own placeholder kind.
 */
export const REDACTION_RULES: RedactionRule[] = [
  { kind: 'EMAIL', pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { kind: 'API_KEY', pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: 'API_KEY', pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/g },
  { kind: 'API_KEY', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { kind: 'API_KEY', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  {
    kind: 'TOKEN',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  },
  { kind: 'BEARER', pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi },
  GENERIC_SECRET_RULE,
  { kind: 'PUBLIC_IP', pattern: /\b\d{1,3}(?:\.\d{1,3}){3}\b/g },
  { kind: 'PHONE', pattern: /\+\d{8,15}\b/g },
];

const PRIVATE_IPV4_PREFIXES = [
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^127\./,
  /^169\.254\./,
  /^0\./,
];

function isPublicIPv4(value: string): boolean {
  const octets = value.split('.').map((part) => parseInt(part, 10));
  if (octets.some((octet) => Number.isNaN(octet) || octet > 255)) return false;
  return !PRIVATE_IPV4_PREFIXES.some((prefix) => prefix.test(value));
}

interface PlannedMatch {
  start: number;
  end: number;
  kind: string;
  original: string;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redactText(text: string, options: RedactTextOptions = {}): RedactionResult {
  const matches: PlannedMatch[] = [];

  const collect = (rule: RedactionRule) => {
    rule.pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = rule.pattern.exec(text)) !== null) {
      const value = rule.valueGroup ? match[rule.valueGroup] : match[0];
      if (!value) continue;
      const start = rule.valueGroup ? match.index + match[0].indexOf(value) : match.index;
      if (rule.kind === 'PUBLIC_IP' && !isPublicIPv4(value)) continue;
      matches.push({ start, end: start + value.length, kind: rule.kind, original: value });
      if (match[0].length === 0) rule.pattern.lastIndex += 1;
    }
  };

  for (const rule of REDACTION_RULES) collect(rule);

  const username = options.username?.trim() ?? '';
  if (username.length >= 4) {
    const usernameRule: RedactionRule = {
      kind: 'USERNAME',
      pattern: new RegExp(`\\b${escapeRegExp(username)}\\b`, 'g'),
    };
    collect(usernameRule);
  }

  matches.sort((a, b) => a.start - b.start);

  const counts: Record<string, number> = {};
  const replacements: RedactionReplacement[] = [];
  const out: string[] = [];
  let cursor = 0;

  for (const planned of matches) {
    if (planned.start < cursor) continue; // overlapped an earlier match
    out.push(text.slice(cursor, planned.start));
    const next = (counts[planned.kind] ?? 0) + 1;
    counts[planned.kind] = next;
    const placeholder = `[${planned.kind}_${next}]`;
    out.push(placeholder);
    replacements.push({ kind: planned.kind, placeholder, original: planned.original });
    cursor = planned.end;
  }
  out.push(text.slice(cursor));

  return { text: out.join(''), replacements, counts };
}

/**
 * Highest placeholder number already present for a kind (0 when none).
 */
export function maxPlaceholderIndex(text: string, kind: string): number {
  const pattern = new RegExp(`\\[${escapeRegExp(kind)}_(\\d+)\\]`, 'g');
  let highest = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    highest = Math.max(highest, parseInt(match[1], 10));
  }
  return highest;
}

export interface ExactRedactionResult {
  text: string;
  placeholder: string;
  count: number;
}

/**
 * Replace one exact string everywhere with the next placeholder for the kind.
 * Used for manual redactions during review.
 */
export function redactExactText(
  text: string,
  exact: string,
  kind: string,
  nextIndex?: number,
): ExactRedactionResult {
  if (!exact) return { text, placeholder: `[${kind}_1]`, count: 0 };
  const next = nextIndex ?? maxPlaceholderIndex(text, kind) + 1;
  const placeholder = `[${kind}_${next}]`;
  const parts = text.split(exact);
  return { text: parts.join(placeholder), placeholder, count: parts.length - 1 };
}

/** Restore every occurrence of one placeholder using its local review mapping. */
export function restoreRedactedText(
  text: string,
  placeholder: string,
  original: string,
): ExactRedactionResult {
  const parts = text.split(placeholder);
  return { text: parts.join(original), placeholder, count: parts.length - 1 };
}
