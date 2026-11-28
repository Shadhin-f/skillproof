#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Command, InvalidArgumentError } from 'commander';
import { audit, loadConfig, SkillproofError } from './engine.js';
import { scoreBundle } from './score.js';
import { renderTerminal } from './report/terminal.js';
import { renderJson } from './report/json.js';
import { renderSarif } from './report/sarif.js';
import { renderMarkdown } from './report/markdown.js';
import { HookExistsError, initHook } from './hook.js';

/**
 * Exit-code policy:
 *   0  clean (or warnings within budget)
 *   1  findings that fail the run: any error, or warnings over --max-warnings
 *   2  skillproof itself could not run (bad config, bad flags, I/O failure)
 */
export const EXIT_OK = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_FATAL = 2;

type OutputMode = 'terminal' | 'json' | 'sarif' | 'markdown';

interface CliOptions {
  json?: boolean;
  sarif?: boolean;
  markdown?: boolean;
  maxWarnings?: number;
  config?: string;
  ignore?: string[];
  initHook?: boolean;
  force?: boolean;
}

async function packageVersion(): Promise<string> {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const text = await readFile(path.join(here, '..', 'package.json'), 'utf8');
    return (JSON.parse(text) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function parseIntegerOption(value: string): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new InvalidArgumentError('expected a non-negative integer');
  }
  return parsed;
}

function outputMode(options: CliOptions): OutputMode {
  if (options.json) return 'json';
  if (options.sarif) return 'sarif';
  if (options.markdown) return 'markdown';
  return 'terminal';
}

/** Run the audit and return the process exit code. */
export async function run(argv: readonly string[], version: string): Promise<number> {
  const program = new Command();
  program
    .name('skillproof')
    .description('Lint, score, and safety-audit agent skill bundles.')
    .version(version)
    .argument('[path]', 'bundle root to audit', '.')
    .option('--json', 'emit the stable JSON payload')
    .option('--sarif', 'emit SARIF 2.1.0 for GitHub code scanning')
    .option('--markdown', 'emit a pasteable markdown scorecard')
    .option('--max-warnings <n>', 'fail when warnings exceed this count', parseIntegerOption)
    .option('--config <path>', 'path to skillproof.config.json')
    .option('--ignore <glob...>', 'additional globs to skip')
    .option('--init-hook', 'install a pre-push git hook and exit')
    .option('--force', 'with --init-hook, replace an existing hook')
    .showHelpAfterError()
    .exitOverride();

  program.parse(['node', 'skillproof', ...argv]);
  const options = program.opts<CliOptions>();
  const root = path.resolve(program.args[0] ?? '.');

  if (options.initHook) {
    const result = await initHook(root, { force: options.force });
    process.stdout.write(
      `Installed ${result.replaced ? '(replaced) ' : ''}${result.hookPath}\n` +
        `It runs: ${result.command}\n`,
    );
    return EXIT_OK;
  }

  const config = await loadConfig(root, options.config);
  const result = await audit(root, { config, ignore: options.ignore ?? [] });
  const score = scoreBundle(result.docs, result.findings);

  const mode = outputMode(options);
  const rendered =
    mode === 'json'
      ? renderJson(result, score)
      : mode === 'sarif'
        ? renderSarif(result, version)
        : mode === 'markdown'
          ? renderMarkdown(result, score)
          : renderTerminal(result, score);
  process.stdout.write(rendered);

  const maxWarnings = options.maxWarnings ?? config.maxWarnings;
  if (score.counts.error > 0) return EXIT_FINDINGS;
  if (maxWarnings !== undefined && score.counts.warn > maxWarnings) return EXIT_FINDINGS;
  return EXIT_OK;
}

async function main(): Promise<void> {
  const version = await packageVersion();
  try {
    process.exitCode = await run(process.argv.slice(2), version);
  } catch (error) {
    // commander's exitOverride throws for --help/--version; honor its code.
    if (error instanceof Error && 'exitCode' in error && 'code' in error) {
      const code = (error as { exitCode?: number }).exitCode ?? EXIT_OK;
      process.exitCode = code;
      return;
    }
    const known = error instanceof SkillproofError || error instanceof HookExistsError;
    process.stderr.write(`skillproof: ${known ? (error as Error).message : String(error)}\n`);
    process.exitCode = EXIT_FATAL;
  }
}

// Only self-execute as the binary; importing this module (e.g. from tests)
// must stay side-effect free.
const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  await main();
}
