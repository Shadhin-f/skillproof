import type { Rule, SkillDoc, RuleContext, Finding } from '../types.js';
import { finding, frontmatterKeyLine } from './helpers.js';

/**
 * T3 — structure rules. `structure/missing-description` below is the
 * reference implementation; follow its shape for the rest.
 *
 * Still to implement (id · default severity · weight):
 *   structure/invalid-frontmatter     · error · 3  zod failures, per field
 *   structure/weak-description        · warn  · 2  <40 chars, filler, no trigger signal
 *   structure/duplicate-skill-name    · error · 3  same name across docs (ctx.allDocs)
 *   structure/ambiguous-skill-name    · warn  · 2  near-identical names/descriptions
 *   structure/broken-file-reference   · error · 2  relative links/@refs that miss on disk
 *   structure/context-budget          · warn  · 1  > maxContextBytes (error at 3x)
 */

const missingDescription: Rule = {
  id: 'structure/missing-description',
  namespace: 'structure',
  severity: 'error',
  description: 'Skill frontmatter must declare a non-empty description.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#structuremissing-description',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const fm = doc.frontmatter as Record<string, unknown> | undefined;
    const description = fm && typeof fm === 'object' ? fm['description'] : undefined;
    if (typeof description === 'string' && description.trim().length > 0) return [];

    return [
      finding(
        this,
        doc,
        { line: doc.frontmatterStartLine || 1, col: 1 },
        'Skill has no `description`; an agent cannot tell when to invoke it.',
        {
          hint: 'Add a description stating what the skill does and when to use it.',
        },
      ),
    ];
  },
};

export const STRUCTURE_RULES: readonly Rule[] = Object.freeze([missingDescription]);
