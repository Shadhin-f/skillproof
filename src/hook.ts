import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const HOOK_NAME = 'pre-push';

export interface InitHookResult {
  hookPath: string;
  command: string;
  /** True when an existing hook was overwritten via `--force`. */
  replaced: boolean;
}

/** Thrown when a hook already exists and `--force` was not passed. */
export class HookExistsError extends Error {}

function hookScript(command: string): string {
  return `#!/bin/sh
# Installed by \`skillproof --init-hook\`. Blocks a push when the bundle
# fails its own audit. Remove this file to uninstall.
${command} || {
  echo "skillproof: audit failed; push blocked. Re-run '${command}' for details." >&2
  exit 1
}
`;
}

/**
 * Write an executable `.git/hooks/pre-push` that audits the repo root.
 * Refuses to clobber an existing hook unless `force` is set.
 */
export async function initHook(
  repoRoot: string,
  options: { force?: boolean; command?: string } = {},
): Promise<InitHookResult> {
  const command = options.command ?? 'npx skillproof .';
  const hooksDir = path.join(path.resolve(repoRoot), '.git', 'hooks');
  const hookPath = path.join(hooksDir, HOOK_NAME);

  let existing: string | undefined;
  try {
    existing = await readFile(hookPath, 'utf8');
  } catch {
    existing = undefined;
  }

  if (existing !== undefined && !options.force) {
    throw new HookExistsError(
      `${hookPath} already exists. Re-run with --force to replace it.`,
    );
  }

  await mkdir(hooksDir, { recursive: true });
  await writeFile(hookPath, hookScript(command), 'utf8');
  // No-op on Windows; harmless and required everywhere else.
  await chmod(hookPath, 0o755).catch(() => undefined);

  return { hookPath, command, replaced: existing !== undefined };
}
