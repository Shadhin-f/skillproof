import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../src/engine.js';
import { parseSource } from '../src/parse.js';
import { allRuleIds } from '../src/rules/index.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const clean = path.join(fixtures, 'clean');
const sloppy = path.join(fixtures, 'sloppy');

const STRUCTURE_RULE_IDS = allRuleIds().filter((id) => id.startsWith('structure/'));

describe('structure rules', () => {
  it('fires zero structure findings on the clean fixture', async () => {
    const result = await audit(clean);
    const structureFindings = result.findings.filter((f) => f.ruleId.startsWith('structure/'));
    expect(structureFindings).toEqual([]);
  });

  it('fires every registered structure rule somewhere in the sloppy fixture', async () => {
    const result = await audit(sloppy);
    const firedIds = new Set(result.findings.map((f) => f.ruleId));
    for (const id of STRUCTURE_RULE_IDS) {
      expect(firedIds, `expected ${id} to fire on sloppy fixture`).toContain(id);
    }
  });

  it('flags a schema violation other than description on misc/SKILL.md', async () => {
    const result = await audit(sloppy);
    const found = result.findings.find((f) => f.ruleId === 'structure/invalid-frontmatter');
    expect(found?.file).toBe('skills/misc/SKILL.md');
    expect(found?.message).toContain('license');
  });

  it('flags a short, filler description with no trigger signal on quick-tool', async () => {
    const result = await audit(sloppy);
    const found = result.findings.find(
      (f) => f.ruleId === 'structure/weak-description' && f.file === 'skills/quick-tool/SKILL.md',
    );
    expect(found).toBeDefined();
    expect(found?.line).toBe(1);
  });

  it('flags duplicate skill names on both participating docs', async () => {
    const result = await audit(sloppy);
    const dupes = result.findings.filter((f) => f.ruleId === 'structure/duplicate-skill-name');
    const files = dupes.map((f) => f.file).sort();
    expect(files).toEqual(['skills/helper-two/SKILL.md', 'skills/misc/SKILL.md']);
  });

  it('flags near-identical descriptions across differently named skills', async () => {
    const result = await audit(sloppy);
    const ambiguous = result.findings.filter((f) => f.ruleId === 'structure/ambiguous-skill-name');
    const files = ambiguous.map((f) => f.file).sort();
    expect(files).toEqual(['skills/report-exporter/SKILL.md', 'skills/report-sender/SKILL.md']);
  });

  it('flags a broken relative link at the line it appears on', async () => {
    const result = await audit(sloppy);
    const found = result.findings.find((f) => f.ruleId === 'structure/broken-file-reference');
    expect(found?.file).toBe('skills/misc/SKILL.md');
    expect(found?.message).toContain('./notes.md');
    expect(found?.line).toBe(11);
  });

  it('warns on an oversized document and escalates to error past 3x the budget', async () => {
    const result = await audit(sloppy);
    const warn = result.findings.find(
      (f) => f.ruleId === 'structure/context-budget' && f.file === 'skills/bulky/SKILL.md',
    );
    expect(warn?.severity).toBe('warn');

    const hugeDoc = parseSource(
      ['---', 'name: huge', 'description: Use when testing an oversized document body.', '---', '', 'x'.repeat(35_000)].join(
        '\n',
      ),
      { absPath: path.join(sloppy, 'huge/SKILL.md'), relPath: 'huge/SKILL.md', kind: 'skill-md' },
    );
    const rule = (await import('../src/rules/structure.js')).STRUCTURE_RULES.find(
      (r) => r.id === 'structure/context-budget',
    )!;
    const findings = rule.check(hugeDoc, { allDocs: [hugeDoc], config: {}, bundleRoot: sloppy });
    expect(findings[0]?.severity).toBe('error');
  });

  it('registers exactly seven structure rules', () => {
    expect(STRUCTURE_RULE_IDS.length).toBe(7);
  });
});
