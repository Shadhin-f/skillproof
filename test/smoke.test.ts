import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../src/engine.js';
import { applySuppressions } from '../src/suppress.js';
import { discover } from '../src/discover.js';
import { parseFile, parseSource, posFromBodyOffset } from '../src/parse.js';
import { ALL_RULES, allRuleIds } from '../src/rules/index.js';
import { scoreBundle } from '../src/score.js';
import { renderJson } from '../src/report/json.js';
import { renderSarif } from '../src/report/sarif.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { renderTerminal } from '../src/report/terminal.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const clean = path.join(fixtures, 'clean');
const sloppy = path.join(fixtures, 'sloppy');

describe('discovery', () => {
  it('finds SKILL.md files and manifests, sorted deterministically', async () => {
    const files = await discover(clean);
    expect(files.map((file) => file.relPath)).toEqual([
      'skills/changelog/SKILL.md',
      'skills/review/SKILL.md',
      'skills/review/skill.json',
    ]);
    expect(files.map((file) => file.kind)).toEqual(['skill-md', 'skill-md', 'manifest']);
  });
});

describe('parsing', () => {
  it('splits frontmatter from body and keeps raw-source positions', async () => {
    const [file] = await discover(clean);
    const doc = await parseFile(file!);

    expect((doc.frontmatter as { name: string }).name).toBe('changelog-writer');
    expect(doc.bodyStartLine).toBeGreaterThan(1);
    expect(doc.bytes).toBe(Buffer.byteLength(doc.raw, 'utf8'));

    // A body offset must map back to the matching raw line.
    const needle = doc.body.indexOf('# Changelog writer');
    const pos = posFromBodyOffset(doc, needle);
    expect(doc.lineIndex.lineText(pos.line)).toBe('# Changelog writer');
  });
});

describe('engine', () => {
  it('reports nothing for the clean fixture', async () => {
    const result = await audit(clean);
    expect(result.docs).toHaveLength(3);
    expect(result.findings).toEqual([]);
  });

  it('flags the sloppy fixture for a missing description', async () => {
    const result = await audit(sloppy);
    const ids = result.findings.map((found) => found.ruleId);
    expect(ids).toContain('structure/missing-description');

    const found = result.findings.find((f) => f.ruleId === 'structure/missing-description')!;
    expect(found.severity).toBe('error');
    expect(found.file).toBe('skills/misc/SKILL.md');
    expect(found.line).toBeGreaterThan(0);
  });

  it('honors config severity overrides and `off`', async () => {
    const downgraded = await audit(sloppy, {
      config: { rules: { 'structure/missing-description': 'warn' } },
    });
    const downgradedFinding = downgraded.findings.find(
      (f) => f.ruleId === 'structure/missing-description',
    );
    expect(downgradedFinding?.severity).toBe('warn');

    const disabled = await audit(sloppy, {
      config: { rules: { 'structure/missing-description': 'off' } },
    });
    expect(disabled.findings.some((f) => f.ruleId === 'structure/missing-description')).toBe(
      false,
    );
  });

  it('produces identical findings across two runs', async () => {
    const [a, b] = await Promise.all([audit(sloppy), audit(sloppy)]);
    expect(a.findings).toEqual(b.findings);
  });
});

describe('rule registry', () => {
  it('exposes unique, namespaced rule ids with positive weights', () => {
    const ids = allRuleIds();
    expect(ids.length).toBe(new Set(ids).size);
    for (const rule of ALL_RULES) {
      expect(rule.id).toMatch(/^(structure|permissions|injection)\/[a-z0-9-]+$/);
      expect(rule.id.startsWith(`${rule.namespace}/`)).toBe(true);
      expect(rule.weight).toBeGreaterThan(0);
      expect(rule.description.length).toBeGreaterThan(10);
    }
  });
});

describe('reporters', () => {
  it('render every output mode over a bundle with findings', async () => {
    const result = await audit(sloppy);
    const score = scoreBundle(result.docs, result.findings);

    expect(score.grade).toMatch(/^[ABCDF]$/);
    expect(score.score).toBeLessThan(100);

    const json = JSON.parse(renderJson(result, score)) as { version: number; bundle: unknown };
    expect(json.version).toBe(1);
    expect(json.bundle).toEqual({ grade: score.grade, score: score.score });

    const sarif = JSON.parse(renderSarif(result, '0.1.0')) as {
      version: string;
      runs: Array<{ results: unknown[]; tool: { driver: { rules: unknown[] } } }>;
    };
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]!.results).toHaveLength(result.findings.length);
    expect(sarif.runs[0]!.tool.driver.rules).toHaveLength(ALL_RULES.length);

    expect(renderMarkdown(result, score)).toContain('img.shields.io/badge/skillproof-');
    expect(renderTerminal(result, score)).toContain('Bundle grade:');
  });
});

describe('scoring', () => {
  it('maps scores to grades at the documented boundaries', async () => {
    const result = await audit(clean);
    expect(scoreBundle(result.docs, result.findings)).toMatchObject({ score: 100, grade: 'A' });
  });
});

describe('engine suppression behavior', () => {
  it('suppresses a finding via a disable-next-line comment in a temp copy and counts it', async () => {
    const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
    const os = await import('node:os');
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'skillproof-'));
    try {
      await mkdir(path.join(tmpRoot, 'skills/misc'), { recursive: true });
      const raw = [
        '---',
        '# skillproof-disable-next-line structure/missing-description',
        'name: helper',
        'allowed-tools: Bash(*), Read',
        '---',
        '',
        '# Helper',
        '',
        'A skill for various tasks. Helps with things.',
      ].join('\n');
      await writeFile(path.join(tmpRoot, 'skills/misc/SKILL.md'), raw, 'utf8');

      const result = await audit(tmpRoot);
      expect(result.findings.some((f) => f.ruleId === 'structure/missing-description')).toBe(
        false,
      );
      expect(
        result.suppressed.filter((s) => s.finding.ruleId === 'structure/missing-description'),
      ).toHaveLength(1);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('config `off` silences the same finding with zero suppressed count', async () => {
    const disabled = await audit(sloppy, {
      config: { rules: { 'structure/missing-description': 'off' } },
    });
    expect(
      disabled.findings.some((f) => f.ruleId === 'structure/missing-description'),
    ).toBe(false);
    expect(
      disabled.suppressed.filter((s) => s.finding.ruleId === 'structure/missing-description'),
    ).toHaveLength(0);
  });

  it('isolates a throwing rule as an internal rule-error finding', async () => {
    const throwing = {
      id: 'structure/throws-for-test',
      namespace: 'structure' as const,
      severity: 'error' as const,
      description: 'Test rule that always throws.',
      weight: 1,
      check() {
        throw new Error('boom');
      },
    };
    const result = await audit(sloppy, { rules: [throwing] });
    expect(result.findings.every((f) => f.ruleId === 'skillproof/rule-error')).toBe(true);
    expect(result.findings.length).toBe(result.docs.length);
    expect(result.findings[0]?.message).toContain('boom');
  });

  it('produces byte-identical JSON across two runs', async () => {
    const [a, b] = await Promise.all([audit(sloppy), audit(sloppy)]);
    const scoreA = scoreBundle(a.docs, a.findings);
    const scoreB = scoreBundle(b.docs, b.findings);
    expect(renderJson(a, scoreA)).toBe(renderJson(b, scoreB));
  });
});

describe('suppressions', () => {
  it('silences a finding via a frontmatter YAML comment and counts it', async () => {
    const raw = [
      '---',
      '# skillproof-disable-next-line structure/missing-description',
      'name: helper',
      '---',
      '',
      '# Helper',
    ].join('\n');
    const doc = parseSource(raw, {
      absPath: path.join(sloppy, 'inline/SKILL.md'),
      relPath: 'inline/SKILL.md',
      kind: 'skill-md',
    });

    const rule = ALL_RULES.find((r) => r.id === 'structure/missing-description')!;
    const findings = rule.check(doc, { allDocs: [doc], config: {}, bundleRoot: sloppy });
    expect(findings).toHaveLength(1);

    const { kept, suppressed } = applySuppressions(findings, [doc]);
    expect(kept).toEqual([]);
    expect(suppressed).toHaveLength(1);
  });
});
