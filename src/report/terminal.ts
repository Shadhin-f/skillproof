import pc from 'picocolors';
import type { AuditResult, Finding, Severity } from '../types.js';
import type { BundleScore } from '../score.js';
import { escapeForReport } from '../rules/helpers.js';

const GLYPH: Record<Severity, string> = { error: 'x', warn: '!', info: 'i' };

function paint(severity: Severity, text: string): string {
  if (severity === 'error') return pc.red(text);
  if (severity === 'warn') return pc.yellow(text);
  return pc.cyan(text);
}

function groupByFile(findings: readonly Finding[]): Map<string, Finding[]> {
  const groups = new Map<string, Finding[]>();
  for (const found of findings) {
    const bucket = groups.get(found.file) ?? [];
    bucket.push(found);
    groups.set(found.file, bucket);
  }
  return groups;
}

/**
 * Human report, grouped by file. All finding text is escaped on the way out:
 * the content being audited is untrusted, so the report must not become a
 * delivery vehicle for it.
 */
export function renderTerminal(result: AuditResult, score: BundleScore): string {
  const lines: string[] = [];

  for (const [file, findings] of groupByFile(result.findings)) {
    lines.push(pc.underline(file));
    for (const found of findings) {
      const where = pc.dim(`${found.line}:${found.col}`);
      const glyph = paint(found.severity, GLYPH[found.severity]);
      lines.push(`  ${glyph} ${where}  ${escapeForReport(found.message, 300)}  ${pc.dim(found.ruleId)}`);
      if (found.snippet) lines.push(`      ${pc.dim(found.snippet)}`);
      if (found.hint) lines.push(`      ${pc.dim(`hint: ${escapeForReport(found.hint, 300)}`)}`);
    }
    lines.push('');
  }

  const { error, warn, info } = score.counts;
  if (result.findings.length === 0) {
    lines.push(pc.green('No findings.'));
  }
  lines.push(
    `${result.docs.length} skill${result.docs.length === 1 ? '' : 's'} audited  ` +
      `${error} error, ${warn} warn, ${info} info` +
      (result.suppressed.length > 0 ? `, ${result.suppressed.length} suppressed` : ''),
  );
  lines.push(`Bundle grade: ${pc.bold(score.grade)} (${score.score}/100)`);

  return `${lines.join('\n')}\n`;
}
