import path from 'node:path';
import fg from 'fast-glob';
import type { SkillDocKind } from './types.js';

/** Patterns matched during a bundle walk. */
export const SKILL_PATTERNS = ['**/SKILL.md', '**/skill.{json,yaml,yml}'] as const;

/** Always skipped, regardless of config. */
export const ALWAYS_IGNORED = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/coverage/**',
] as const;

export interface DiscoveredFile {
  absPath: string;
  /** Bundle-relative POSIX path. */
  relPath: string;
  kind: SkillDocKind;
}

export interface DiscoverOptions {
  /** Extra .gitignore-style globs to skip. */
  ignore?: readonly string[];
}

/** Normalize any path to POSIX separators, as used in every Finding. */
export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

function kindFor(relPath: string): SkillDocKind {
  return /SKILL\.md$/i.test(relPath) ? 'skill-md' : 'manifest';
}

/**
 * Walk `root` for skill documents. Case-insensitive so `skill.md` on a
 * case-sensitive filesystem is still found. Results are sorted by relative
 * path for deterministic reporting.
 */
export async function discover(
  root: string,
  options: DiscoverOptions = {},
): Promise<DiscoveredFile[]> {
  const absRoot = path.resolve(root);
  const matches = await fg(SKILL_PATTERNS as unknown as string[], {
    cwd: absRoot,
    absolute: true,
    caseSensitiveMatch: false,
    dot: false,
    followSymbolicLinks: false,
    onlyFiles: true,
    suppressErrors: true,
    ignore: [...ALWAYS_IGNORED, ...(options.ignore ?? [])],
  });

  const files = matches.map((absPath) => {
    const relPath = toPosix(path.relative(absRoot, absPath));
    return { absPath: path.resolve(absPath), relPath, kind: kindFor(relPath) };
  });

  files.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return files;
}
