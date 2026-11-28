import { describe, expect, it, vi, afterEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { run, EXIT_OK, EXIT_FINDINGS } from '../src/cli.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const clean = path.join(fixtures, 'clean');
const sloppy = path.join(fixtures, 'sloppy');
const malicious = path.join(fixtures, 'malicious');

/** Capture everything written to stdout during `fn`, as a single string. */
async function captureStdout(fn: () => Promise<number>): Promise<{ code: number; out: string }> {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  });
  try {
    const code = await fn();
    return { code, out: chunks.join('') };
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('cli exit codes', () => {
  it('exits 0 for a clean bundle', async () => {
    const { code } = await captureStdout(() => run([clean], '0.1.0'));
    expect(code).toBe(EXIT_OK);
  });

  it('exits 1 for a malicious bundle', async () => {
    const { code } = await captureStdout(() => run([malicious], '0.1.0'));
    expect(code).toBe(EXIT_FINDINGS);
  });

  it('exits 0 by default for warn-only findings, but 1 with --max-warnings 0', async () => {
    // A bundle with a single weak (but present) description: a warning, no error.
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'skillproof-cli-'));
    try {
      await mkdir(path.join(tmpRoot, 'skills/helper'), { recursive: true });
      await writeFile(
        path.join(tmpRoot, 'skills/helper/SKILL.md'),
        ['---', 'name: helper', 'description: Formats things.', '---', '', '# Helper'].join('\n'),
        'utf8',
      );

      const defaultRun = await captureStdout(() => run([tmpRoot], '0.1.0'));
      expect(defaultRun.code).toBe(EXIT_OK);

      const strict = await captureStdout(() => run([tmpRoot, '--max-warnings', '0'], '0.1.0'));
      expect(strict.code).toBe(EXIT_FINDINGS);
    } finally {
      await rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('cli machine output modes emit only the payload on stdout', () => {
  it('--json emits parseable JSON and nothing else', async () => {
    const { out } = await captureStdout(() => run([sloppy, '--json'], '0.1.0'));
    expect(() => JSON.parse(out)).not.toThrow();
  });

  it('--markdown emits parseable payload with no decoration noise', async () => {
    const { out } = await captureStdout(() => run([sloppy, '--markdown'], '0.1.0'));
    expect(out).toContain('img.shields.io/badge/skillproof-');
  });

  it('--sarif emits a SARIF 2.1.0 log with no stray output', async () => {
    const { out } = await captureStdout(() => run([malicious, '--sarif'], '0.1.0'));
    expect(() => JSON.parse(out)).not.toThrow();
  });
});

describe('sarif shape', () => {
  it('validates against the SARIF 2.1.0 required-field shape', async () => {
    const { out } = await captureStdout(() => run([malicious, '--sarif'], '0.1.0'));
    const sarif = JSON.parse(out) as {
      version: string;
      runs: Array<{
        tool: { driver: { rules: Array<{ id: string }> } };
        results: Array<{
          ruleId: string;
          level: string;
          locations: Array<{
            physicalLocation: { artifactLocation: { uri: string }; region: { startLine: number; startColumn: number } };
          }>;
        }>;
      }>;
    };

    expect(sarif.version).toBe('2.1.0');
    const run0 = sarif.runs[0]!;
    expect(run0.tool.driver.rules.length).toBeGreaterThan(0);
    expect(run0.results.length).toBeGreaterThan(0);

    const declaredIds = new Set(run0.tool.driver.rules.map((rule) => rule.id));
    for (const result of run0.results) {
      // GitHub code scanning silently drops a run whose result.ruleId isn't declared.
      expect(declaredIds.has(result.ruleId)).toBe(true);

      const location = result.locations[0]!.physicalLocation;
      // GitHub rejects backslash URIs; regions are 1-based.
      expect(location.artifactLocation.uri).not.toContain('\\');
      expect(location.region.startLine).toBeGreaterThanOrEqual(1);
      expect(location.region.startColumn).toBeGreaterThanOrEqual(1);
    }
  });
});
