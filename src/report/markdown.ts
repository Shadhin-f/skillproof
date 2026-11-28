import type { AuditResult } from '../types.js';
import type { BundleScore, Grade } from '../score.js';
import { escapeForReport } from '../rules/helpers.js';

const BADGE_COLOR: Record<Grade, string> = {
  A: 'brightgreen',
  B: 'green',
  C: 'yellow',
  D: 'orange',
  F: 'red',
};

/** Shields.io badge line maintainers can paste into a README. */
export function gradeBadge(score: BundleScore): string {
  return `![Skillproof grade](https://img.shields.io/badge/skillproof-${score.grade}-${BADGE_COLOR[score.grade]})`;
}

/** Escape a cell for a markdown table, neutralizing pipes and hostile text. */
function cell(text: string): string {
  return escapeForReport(text, 200).replace(/\|/g, '\|').replace(/\n/g, ' ');
}

/** PR/README-pasteable scorecard. */
export function renderMarkdown(result: AuditResult, score: BundleScore): string {
  const lines: string[] = [
    gradeBadge(score),
    '',
    `**Skillproof:** grade **${score.grade}** (${score.score}/100) — ` +
      `${score.counts.error} error, ${score.counts.warn} warn, ${score.counts.info} info ` +
      `across ${result.docs.length} skill${result.docs.length === 1 ? '' : 's'}.`,
    '',
  ];

  if (result.findings.length === 0) {
    lines.push('No findings. 🎉', '');
    return `${lines.join('\n')}\n`;
  }

  lines.push('| Severity | Rule | Location | Finding |', '| --- | --- | --- | --- |');
  for (const found of result.findings) {
    lines.push(
      `| ${found.severity} | \`${found.ruleId}\` | \`${cell(found.file)}:${found.line}\` | ${cell(found.message)} |`,
    );
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}
