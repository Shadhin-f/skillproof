import type { Finding, Severity, SkillDoc } from './types.js';
import { RULES_BY_ID } from './rules/index.js';

export type Grade = 'A' | 'B' | 'C' | 'D' | 'F';

/** Severity multiplier applied on top of each rule's own weight. */
const SEVERITY_MULTIPLIER: Record<Severity, number> = {
  error: 4,
  warn: 2,
  info: 1,
};

/** Fallback weight for a finding whose rule is not in the registry. */
const DEFAULT_WEIGHT = 1;

export interface SkillScore {
  /** Bundle-relative POSIX path of the skill document. */
  file: string;
  skillName?: string;
  score: number;
  grade: Grade;
  counts: Record<Severity, number>;
}

export interface BundleScore {
  score: number;
  grade: Grade;
  skills: SkillScore[];
  counts: Record<Severity, number>;
}

export function gradeFor(score: number): Grade {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

function emptyCounts(): Record<Severity, number> {
  return { error: 0, warn: 0, info: 0 };
}

/** Deduction for a single finding: severity multiplier x rule weight. */
export function deductionFor(found: Finding): number {
  const weight = RULES_BY_ID.get(found.ruleId)?.weight ?? DEFAULT_WEIGHT;
  return SEVERITY_MULTIPLIER[found.severity] * weight;
}

/** Score one skill: 100 minus weighted deductions, clamped to [0, 100]. */
export function scoreSkill(doc: SkillDoc, findings: readonly Finding[]): SkillScore {
  const own = findings.filter((found) => found.file === doc.relPath);
  const counts = emptyCounts();
  let score = 100;
  for (const found of own) {
    counts[found.severity] += 1;
    score -= deductionFor(found);
  }
  score = Math.max(0, Math.min(100, Math.round(score)));
  const skillName = own.find((found) => found.skillName)?.skillName;
  return {
    file: doc.relPath,
    ...(skillName ? { skillName } : {}),
    score,
    grade: gradeFor(score),
    counts,
  };
}

/**
 * Bundle score is min-biased rather than averaged: installing a bundle means
 * installing its worst skill, so one dangerous skill must not be diluted by
 * a crowd of clean ones. We take the worst skill's score and pull it down
 * slightly toward the mean, so breadth of sloppiness still registers.
 */
export function scoreBundle(
  docs: readonly SkillDoc[],
  findings: readonly Finding[],
): BundleScore {
  const skills = docs.map((doc) => scoreSkill(doc, findings));
  const counts = emptyCounts();
  for (const found of findings) counts[found.severity] += 1;

  if (skills.length === 0) {
    return { score: 100, grade: 'A', skills, counts };
  }

  const worst = Math.min(...skills.map((skill) => skill.score));
  const mean = skills.reduce((sum, skill) => sum + skill.score, 0) / skills.length;
  const score = Math.max(0, Math.min(100, Math.round(worst * 0.75 + mean * 0.25)));
  return { score, grade: gradeFor(score), skills, counts };
}
