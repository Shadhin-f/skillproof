import type { Finding, SkillDoc, SuppressedFinding } from './types.js';

/**
 * Recognized suppression forms (rule ids are comma-separated; a bare form
 * with no ids suppresses every rule at that location):
 *
 *   <!-- skillproof-disable-next-line structure/weak-description -->
 *   <!-- skillproof-disable-file injection/opaque-base64 -->
 *   # skillproof-disable-next-line permissions/wildcard-tool-grant   (in frontmatter)
 */
const NEXT_LINE_RE = /(?:<!--|#)\s*skillproof-disable-next-line[ \t]*([^\n>]*?)\s*(?:-->|$)/gim;
const FILE_RE = /(?:<!--|#)\s*skillproof-disable-file[ \t]*([^\n>]*?)\s*(?:-->|$)/gim;

/** Suppressions found in one document, keyed for O(1) lookup per finding. */
export interface SuppressionMap {
  /** Rule ids disabled for the whole file. `*` means all rules. */
  fileLevel: Set<string>;
  /** 1-based raw line -> rule ids disabled on that line. `*` means all. */
  byLine: Map<number, Set<string>>;
  /** Raw lines carrying a suppression comment, for reporting. */
  commentLines: Map<number, number>;
}

function parseRuleIds(captured: string | undefined): string[] {
  const ids = (captured ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^[a-z0-9]+\/[a-z0-9-]+$/i.test(part));
  return ids.length > 0 ? ids : ['*'];
}

/** Collect every suppression comment in a document's raw source. */
export function collectSuppressions(doc: SkillDoc): SuppressionMap {
  const map: SuppressionMap = {
    fileLevel: new Set(),
    byLine: new Map(),
    commentLines: new Map(),
  };

  for (const match of doc.raw.matchAll(FILE_RE)) {
    for (const id of parseRuleIds(match[1])) map.fileLevel.add(id);
  }

  for (const match of doc.raw.matchAll(NEXT_LINE_RE)) {
    const commentLine = doc.lineIndex.positionAt(match.index ?? 0).line;
    const target = nextEffectiveLine(doc, commentLine + 1);
    const ids = map.byLine.get(target) ?? new Set<string>();
    for (const id of parseRuleIds(match[1])) ids.add(id);
    map.byLine.set(target, ids);
    map.commentLines.set(target, commentLine);
  }

  return map;
}

/**
 * Starting at `line`, skip blank lines and comment lines so
 * `skillproof-disable-next-line` still reaches the intended code when it is
 * followed by whitespace or another comment.
 */
function nextEffectiveLine(doc: SkillDoc, line: number): number {
  let current = line;
  while (current <= doc.lineIndex.lineCount) {
    const text = doc.lineIndex.lineText(current).trim();
    if (text === '' || text.startsWith('#') || text.startsWith('<!--')) {
      current += 1;
      continue;
    }
    return current;
  }
  return current;
}

/** True when `finding` is silenced by a suppression in `map`. */
export function isSuppressed(finding: Finding, map: SuppressionMap): boolean {
  if (map.fileLevel.has('*') || map.fileLevel.has(finding.ruleId)) return true;
  const ids = map.byLine.get(finding.line);
  return ids ? ids.has('*') || ids.has(finding.ruleId) : false;
}

/**
 * Partition findings into reported and suppressed sets. Suppressed findings
 * are dropped from the report but still counted, so maintainers can see how
 * much they have silenced.
 */
export function applySuppressions(
  findings: readonly Finding[],
  docs: readonly SkillDoc[],
): { kept: Finding[]; suppressed: SuppressedFinding[] } {
  const maps = new Map<string, SuppressionMap>();
  for (const doc of docs) maps.set(doc.relPath, collectSuppressions(doc));

  const kept: Finding[] = [];
  const suppressed: SuppressedFinding[] = [];

  for (const finding of findings) {
    const map = maps.get(finding.file);
    if (map && isSuppressed(finding, map)) {
      suppressed.push({
        finding,
        suppressedAtLine: map.commentLines.get(finding.line) ?? finding.line,
      });
    } else {
      kept.push(finding);
    }
  }

  return { kept, suppressed };
}
