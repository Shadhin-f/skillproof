import type { Finding, Rule, SkillDoc } from '../types.js';

/** Max characters of source echoed into a Finding snippet. */
export const SNIPPET_LIMIT = 120;

/**
 * Render untrusted source for display. Fixture content is hostile by design:
 * control characters, zero-width codepoints and bidi overrides are escaped to
 * visible `\uXXXX` so a report can never attack its own reader's terminal.
 */
export function escapeForReport(text: string, limit = SNIPPET_LIMIT): string {
  const truncated = text.length > limit ? `${text.slice(0, limit)}…` : text;
  return truncated.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]|[\udb40-\udb43][\udc00-\udfff]/g, (ch) => {
    const cp = ch.codePointAt(0) ?? 0;
    return `\\u{${cp.toString(16).toUpperCase()}}`;
  });
}

/** Build a Finding with the rule's id and default severity pre-filled. */
export function finding(
  rule: Pick<Rule, 'id' | 'severity'>,
  doc: SkillDoc,
  position: { line: number; col: number; endLine?: number; endCol?: number },
  message: string,
  extra: Partial<Pick<Finding, 'hint' | 'snippet' | 'skillName'>> = {},
): Finding {
  return {
    ruleId: rule.id,
    severity: rule.severity,
    message,
    file: doc.relPath,
    line: position.line,
    col: position.col,
    ...(position.endLine !== undefined ? { endLine: position.endLine } : {}),
    ...(position.endCol !== undefined ? { endCol: position.endCol } : {}),
    ...(extra.skillName !== undefined ? { skillName: extra.skillName } : { skillName: skillNameOf(doc) }),
    ...(extra.hint !== undefined ? { hint: extra.hint } : {}),
    ...(extra.snippet !== undefined ? { snippet: extra.snippet } : {}),
  };
}

/** Best-effort frontmatter `name`, or undefined when absent/unparsed. */
export function skillNameOf(doc: SkillDoc): string | undefined {
  const fm = doc.frontmatter;
  if (fm && typeof fm === 'object' && 'name' in fm) {
    const name = (fm as { name?: unknown }).name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return undefined;
}

/**
 * 1-based raw line of a frontmatter key, falling back to the frontmatter
 * start. Used so schema failures point at the offending field.
 */
export function frontmatterKeyLine(doc: SkillDoc, key: string): number {
  if (!doc.frontmatterRaw) return 1;
  const lines = doc.frontmatterRaw.split('\n');
  const idx = lines.findIndex((line) =>
    new RegExp(`^\\s*['"]?${escapeRegExp(key)}['"]?\\s*:`).test(line),
  );
  const base = doc.frontmatterStartLine || 1;
  return idx >= 0 ? base + idx : base;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Normalize the three frontmatter spellings of a tool grant list
 * (`allowed-tools`, `allowedTools`, `tools`) into one array of trimmed
 * grant strings, remembering which key each came from.
 */
export function toolGrants(doc: SkillDoc): Array<{ key: string; grant: string }> {
  const fm = doc.frontmatter;
  if (!fm || typeof fm !== 'object') return [];
  const record = fm as Record<string, unknown>;
  const grants: Array<{ key: string; grant: string }> = [];

  for (const key of ['allowed-tools', 'allowedTools', 'tools'] as const) {
    const value = record[key];
    const items =
      typeof value === 'string'
        ? value.split(',')
        : Array.isArray(value)
          ? value.map((item) => (typeof item === 'string' ? item : ''))
          : [];
    for (const item of items) {
      const grant = item.trim();
      if (grant) grants.push({ key, grant });
    }
  }

  return grants;
}
