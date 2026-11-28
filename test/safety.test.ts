import { describe, expect, it } from 'vitest';
import path from 'node:path';
import fg from 'fast-glob';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const projectRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcRoot = path.join(projectRoot, 'src');

const FORBIDDEN_MODULES = [
  'child_process',
  'node:child_process',
  'http',
  'node:http',
  'https',
  'node:https',
];

// fs is allowed for read-only access (parsing skill bundles); only write APIs are forbidden.
const FORBIDDEN_FS_MEMBERS = [
  'writeFile',
  'writeFileSync',
  'appendFile',
  'appendFileSync',
  'unlink',
  'unlinkSync',
  'rm',
  'rmSync',
  'rmdir',
  'rmdirSync',
  'mkdir',
  'mkdirSync',
  'rename',
  'renameSync',
  'chmod',
  'chmodSync',
  'createWriteStream',
];

/** Resolve a relative import specifier to an absolute file path with extension. */
async function resolveImport(fromFile: string, specifier: string): Promise<string | null> {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [base, `${base}.ts`, `${base}.js`, path.join(base, 'index.ts')];
  for (const candidate of candidates) {
    try {
      await readFile(candidate, 'utf8');
      return candidate;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const importRe = /import\s+(?:[\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
  const sideEffectRe = /import\s+['"]([^'"]+)['"]/g;
  const requireRe = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const re of [importRe, sideEffectRe, requireRe]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(source))) {
      specifiers.push(match[1]!);
    }
  }
  return specifiers;
}

async function walkReachableFiles(entryFiles: string[]): Promise<Map<string, string>> {
  const visited = new Map<string, string>();
  const queue = [...entryFiles];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (visited.has(file)) continue;
    const source = await readFile(file, 'utf8');
    visited.set(file, source);
    for (const specifier of extractImportSpecifiers(source)) {
      const resolved = await resolveImport(file, specifier);
      if (resolved && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }
  return visited;
}

describe('no-exec / no-network guardrail', () => {
  it('src/engine.ts and everything it imports never touches process, network, or eval', async () => {
    const files = await walkReachableFiles([path.join(srcRoot, 'engine.ts')]);
    await assertSafe(files);
  });

  it('every module under src/rules/** never touches process, network, or eval', async () => {
    const ruleFiles = await fg('rules/**/*.ts', { cwd: srcRoot, absolute: true });
    const files = await walkReachableFiles(ruleFiles);
    await assertSafe(files);
  });
});

async function assertSafe(files: Map<string, string>): Promise<void> {
  for (const [file, source] of files) {
    const rel = path.relative(projectRoot, file);

    for (const specifier of extractImportSpecifiers(source)) {
      const bare = specifier.replace(/^node:/, '');
      expect(
        FORBIDDEN_MODULES.some((forbidden) => forbidden.replace(/^node:/, '') === bare),
        `${rel} must not import ${specifier}`,
      ).toBe(false);
    }

    expect(/[^A-Za-z0-9_.]fetch\(/.test(source), `${rel} must not call fetch()`).toBe(false);
    expect(/\beval\s*\(/.test(source), `${rel} must not call eval()`).toBe(false);
    expect(/new\s+Function\s*\(/.test(source), `${rel} must not use the Function constructor`).toBe(
      false,
    );

    for (const member of FORBIDDEN_FS_MEMBERS) {
      const re = new RegExp(`\\b${member}\\s*\\(`);
      expect(re.test(source), `${rel} must not call fs write API "${member}"`).toBe(false);
    }
  }
}
