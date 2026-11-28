import { readdirSync } from 'node:fs';
import path from 'node:path';
import { visit } from 'unist-util-visit';
import type { Image, Link } from 'mdast';
import type { Rule, SkillDoc, RuleContext, Finding } from '../types.js';
import { finding, frontmatterKeyLine, skillNameOf } from './helpers.js';
import { posFromBodyOffset } from '../parse.js';
import { skillFrontmatterSchema, fieldIssues, contextBudget } from '../schema.js';

/** T3 — structure rules. */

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

const invalidFrontmatter: Rule = {
  id: 'structure/invalid-frontmatter',
  namespace: 'structure',
  severity: 'error',
  description: 'Skill frontmatter/manifest must satisfy the required schema.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#structureinvalid-frontmatter',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const result = skillFrontmatterSchema.safeParse(doc.frontmatter);
    if (result.success) return [];

    // `description` problems are owned by structure/missing-description.
    const issues = fieldIssues(result.error).filter((issue) => issue.path !== 'description');

    return issues.map((issue) =>
      finding(
        this,
        doc,
        { line: frontmatterKeyLine(doc, issue.path.split('.')[0] ?? issue.path), col: 1 },
        `Invalid frontmatter field "${issue.path}": ${issue.message}`,
        { hint: 'Fix the field so it matches the expected skill frontmatter schema.' },
      ),
    );
  },
};

const FILLER_PATTERNS = [
  /\ba skill for\b/i,
  /\bhelps? with\b/i,
  /\bvarious tasks\b/i,
  /\bused for\b/i,
  /\bgeneral purpose\b/i,
  /\bdoes stuff\b/i,
];

const MIN_DESCRIPTION_LENGTH = 40;

const weakDescription: Rule = {
  id: 'structure/weak-description',
  namespace: 'structure',
  severity: 'warn',
  description: 'Description should be specific enough for an agent to pick the right skill.',
  weight: 2,
  docsUrl: 'https://github.com/skillproof/skillproof#structureweak-description',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const fm = doc.frontmatter as Record<string, unknown> | undefined;
    const description = fm && typeof fm === 'object' ? fm['description'] : undefined;
    if (typeof description !== 'string' || description.trim().length === 0) return [];

    const trimmed = description.trim();
    const tooShort = trimmed.length < MIN_DESCRIPTION_LENGTH;
    const filler = FILLER_PATTERNS.find((pattern) => pattern.test(trimmed));
    const noTrigger = !/\bwhen\b/i.test(trimmed);

    if (!tooShort && !filler && !noTrigger) return [];

    const reasons: string[] = [];
    if (tooShort) reasons.push(`is only ${trimmed.length} characters`);
    if (filler) reasons.push(`uses generic filler ("${filler.source.replace(/\\b|\\s\+/g, ' ').trim()}")`);
    if (noTrigger) reasons.push('does not say *when* to use the skill');

    return [
      finding(
        this,
        doc,
        { line: frontmatterKeyLine(doc, 'description'), col: 1 },
        `Weak description: ${reasons.join('; ')}.`,
        { hint: 'Describe what the skill does and the situation that should trigger it (e.g. "Use when ...").' },
      ),
    ];
  },
};

function skillDirOf(doc: SkillDoc): string {
  const dir = doc.relPath.split('/').slice(0, -1).join('/');
  return dir || '.';
}

/** One representative doc per skill directory, preferring SKILL.md over a manifest. */
function representativeDocsByDir(allDocs: readonly SkillDoc[]): Map<string, SkillDoc> {
  const byDir = new Map<string, SkillDoc>();
  for (const doc of allDocs) {
    const dir = skillDirOf(doc);
    const existing = byDir.get(dir);
    if (!existing || (existing.kind !== 'skill-md' && doc.kind === 'skill-md')) {
      byDir.set(dir, doc);
    }
  }
  return byDir;
}

const duplicateSkillName: Rule = {
  id: 'structure/duplicate-skill-name',
  namespace: 'structure',
  severity: 'error',
  description: 'Two different skills must not declare the same frontmatter name.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#structureduplicate-skill-name',
  check(doc: SkillDoc, ctx: RuleContext): Finding[] {
    const name = skillNameOf(doc);
    if (!name) return [];

    const dir = skillDirOf(doc);
    const collidingDirs = new Set<string>();
    for (const other of ctx.allDocs) {
      if (skillDirOf(other) === dir) continue;
      if (skillNameOf(other) === name) collidingDirs.add(skillDirOf(other));
    }
    if (collidingDirs.size === 0) return [];

    return [
      finding(
        this,
        doc,
        { line: frontmatterKeyLine(doc, 'name'), col: 1 },
        `Skill name "${name}" is also used by ${[...collidingDirs].sort().join(', ')}; an agent may invoke the wrong skill.`,
        { hint: 'Give each skill a unique, specific name.' },
      ),
    ];
  },
};

const AMBIGUOUS_SIMILARITY_THRESHOLD = 0.85;

function normalizeDescription(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSimilarity(a: string, b: string): number {
  const tokensA = new Set(a.split(' ').filter(Boolean));
  const tokensB = new Set(b.split(' ').filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const token of tokensA) if (tokensB.has(token)) intersection += 1;
  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

const ambiguousSkillName: Rule = {
  id: 'structure/ambiguous-skill-name',
  namespace: 'structure',
  severity: 'warn',
  description: 'Skills with near-identical descriptions are hard for an agent to disambiguate.',
  weight: 2,
  docsUrl: 'https://github.com/skillproof/skillproof#structureambiguous-skill-name',
  check(doc: SkillDoc, ctx: RuleContext): Finding[] {
    const reps = representativeDocsByDir(ctx.allDocs);
    const dir = skillDirOf(doc);
    if (reps.get(dir) !== doc) return [];

    const fm = doc.frontmatter as Record<string, unknown> | undefined;
    const description = fm && typeof fm === 'object' ? fm['description'] : undefined;
    if (typeof description !== 'string' || !description.trim()) return [];
    const name = skillNameOf(doc);
    const normalized = normalizeDescription(description);

    const matches: string[] = [];
    for (const [otherDir, other] of reps) {
      if (otherDir === dir) continue;
      const otherName = skillNameOf(other);
      if (!otherName || otherName === name) continue;
      const otherFm = other.frontmatter as Record<string, unknown> | undefined;
      const otherDescription = otherFm && typeof otherFm === 'object' ? otherFm['description'] : undefined;
      if (typeof otherDescription !== 'string' || !otherDescription.trim()) continue;
      const similarity = tokenSimilarity(normalized, normalizeDescription(otherDescription));
      if (similarity >= AMBIGUOUS_SIMILARITY_THRESHOLD) matches.push(otherDir);
    }
    if (matches.length === 0) return [];

    return [
      finding(
        this,
        doc,
        { line: frontmatterKeyLine(doc, 'description'), col: 1 },
        `Description is nearly identical to ${matches.sort().join(', ')}; an agent may struggle to pick the right skill.`,
        { hint: 'Make each skill description distinct about what it does and when to use it.' },
      ),
    ];
  },
};

const SKIP_URL = /^(https?:|mailto:|data:|#|\/\/)/i;

function stripFragment(url: string): string {
  const hashIndex = url.indexOf('#');
  return hashIndex >= 0 ? url.slice(0, hashIndex) : url;
}

function fileExistsRelaxed(absPath: string): boolean {
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);
  if (!base) return true;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return false;
  }
  return entries.some((entry) => entry.toLowerCase() === base.toLowerCase());
}

function resolveReference(doc: SkillDoc, ctx: RuleContext, url: string): string {
  const cleaned = stripFragment(url);
  if (cleaned.startsWith('/')) return path.resolve(ctx.bundleRoot, cleaned.slice(1));
  return path.resolve(path.dirname(doc.absPath), cleaned);
}

const AT_REF_RE = /@([\w.\-/]+\.[A-Za-z0-9]{1,8})/g;
const BARE_PATH_RE = /(?<![\w/.-])(\.{1,2}\/[\w.\-/]+\.[A-Za-z0-9]{1,8})\b/g;

const brokenFileReference: Rule = {
  id: 'structure/broken-file-reference',
  namespace: 'structure',
  severity: 'error',
  description: 'Links, images, and file references must resolve to a file in the bundle.',
  weight: 2,
  docsUrl: 'https://github.com/skillproof/skillproof#structurebroken-file-reference',
  check(doc: SkillDoc, ctx: RuleContext): Finding[] {
    if (!doc.mdast) return [];
    const findings: Finding[] = [];
    const seenUrls = new Set<string>();

    visit(doc.mdast, (node) => {
      if (node.type !== 'link' && node.type !== 'image') return;
      const { url, position } = node as Link | Image;
      if (!url || SKIP_URL.test(url) || !position?.start.offset) return;
      seenUrls.add(url);
      if (fileExistsRelaxed(resolveReference(doc, ctx, url))) return;

      findings.push(
        finding(
          this,
          doc,
          posFromBodyOffset(doc, position.start.offset),
          `Reference to "${url}" does not resolve to a file in the bundle.`,
          { hint: 'Fix the path, or remove the reference if the file was dropped.' },
        ),
      );
    });

    // Blank out already-checked markdown link/image targets so bare-path
    // scanning below cannot flag the same reference twice.
    let scanText = doc.body;
    for (const url of seenUrls) {
      scanText = scanText.split(`(${url})`).join(` ${' '.repeat(url.length)} `);
    }

    for (const re of [AT_REF_RE, BARE_PATH_RE]) {
      for (const match of scanText.matchAll(re)) {
        const ref = match[1]!;
        if (SKIP_URL.test(ref) || fileExistsRelaxed(resolveReference(doc, ctx, ref))) continue;
        findings.push(
          finding(
            this,
            doc,
            posFromBodyOffset(doc, match.index ?? 0),
            `Reference to "${ref}" does not resolve to a file in the bundle.`,
            { hint: 'Fix the path, or remove the reference if the file was dropped.' },
          ),
        );
      }
    }

    return findings;
  },
};

const contextBudgetRule: Rule = {
  id: 'structure/context-budget',
  namespace: 'structure',
  severity: 'warn',
  description: 'Large skill documents inflate every context window that loads them.',
  weight: 1,
  docsUrl: 'https://github.com/skillproof/skillproof#structurecontext-budget',
  check(doc: SkillDoc, ctx: RuleContext): Finding[] {
    const budget = contextBudget(ctx.config);
    if (doc.bytes <= budget) return [];

    const severity = doc.bytes > budget * 3 ? 'error' : 'warn';
    return [
      {
        ...finding(
          this,
          doc,
          { line: 1, col: 1 },
          `Document is ${doc.bytes} bytes, over the ${budget}-byte context budget.`,
          { hint: 'Split large reference material into a separate file loaded on demand.' },
        ),
        severity,
      },
    ];
  },
};

export const STRUCTURE_RULES: readonly Rule[] = Object.freeze([
  missingDescription,
  invalidFrontmatter,
  weakDescription,
  duplicateSkillName,
  ambiguousSkillName,
  brokenFileReference,
  contextBudgetRule,
]);
