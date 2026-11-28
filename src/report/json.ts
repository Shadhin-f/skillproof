import type { AuditResult } from '../types.js';
import type { BundleScore } from '../score.js';

/** Bumped when the payload shape changes in a breaking way. */
export const JSON_SCHEMA_VERSION = 1;

/**
 * Stable machine-readable payload. Key order and contents are part of the
 * contract — two runs over the same bundle must produce identical bytes.
 */
export function renderJson(result: AuditResult, score: BundleScore): string {
  const payload = {
    version: JSON_SCHEMA_VERSION,
    bundle: { grade: score.grade, score: score.score },
    skills: score.skills,
    findings: result.findings,
    summary: {
      skills: result.docs.length,
      findings: result.findings.length,
      suppressed: result.suppressed.length,
      counts: score.counts,
    },
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}
