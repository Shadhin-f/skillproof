import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { discover } from './discover.js';
import { parseAll } from './parse.js';
import { ALL_RULES } from './rules/index.js';
import { applySuppressions } from './suppress.js';
import { DEFAULT_CONFIG, skillproofConfigSchema, type SkillproofConfig } from './schema.js';
import {
  isSeverity,
  type AuditResult,
  type Finding,
  type Rule,
  type RuleContext,
  type SkillDoc,
} from './types.js';

export const CONFIG_FILENAME = 'skillproof.config.json';

/** Thrown for user-facing failures (bad config, unreadable root). */
export class SkillproofError extends Error {}

/**
 * Load `skillproof.config.json` from `bundleRoot`, or an explicit path.
 * A missing implicit config is fine (zero-config is the headline feature);
 * a malformed one is a hard error with a readable explanation.
 */
export async function loadConfig(
  bundleRoot: string,
  explicitPath?: string,
): Promise<SkillproofConfig> {
  const configPath = explicitPath
    ? path.resolve(explicitPath)
    : path.join(bundleRoot, CONFIG_FILENAME);

  let text: string;
  try {
    text = await readFile(configPath, 'utf8');
  } catch {
    if (explicitPath) throw new SkillproofError(`Config file not found: ${configPath}`);
    return DEFAULT_CONFIG;
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (cause) {
    throw new SkillproofError(
      `${configPath} is not valid JSON: ${(cause as Error).message}`,
    );
  }

  const parsed = skillproofConfigSchema.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new SkillproofError(`${configPath} is invalid:\n${details}`);
  }

  const unknownRules = Object.keys(parsed.data.rules ?? {}).filter(
    (id) => !ALL_RULES.some((rule) => rule.id === id),
  );
  if (unknownRules.length > 0) {
    throw new SkillproofError(
      `${configPath} references unknown rule ids: ${unknownRules.join(', ')}`,
    );
  }

  return parsed.data;
}

/** Rules not switched `off` in config, in registry order. */
export function enabledRules(config: SkillproofConfig, rules: readonly Rule[] = ALL_RULES): Rule[] {
  return rules.filter((rule) => config.rules?.[rule.id] !== 'off');
}

/** Stable ordering: file, then line, then column, then rule id. */
export function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.line - b.line ||
      a.col - b.col ||
      a.ruleId.localeCompare(b.ruleId),
  );
}

export interface AuditOptions {
  config?: SkillproofConfig;
  /** Extra ignore globs from `--ignore`, merged with config.ignore. */
  ignore?: readonly string[];
  /** Restrict the run to a rule subset; defaults to the full registry. */
  rules?: readonly Rule[];
}

/**
 * The full pipeline: discover -> parse -> rules -> suppress -> sort.
 * Pure static analysis: reads files, executes nothing, sends nothing.
 */
export async function audit(root: string, options: AuditOptions = {}): Promise<AuditResult> {
  const bundleRoot = path.resolve(root);
  const config = options.config ?? (await loadConfig(bundleRoot));
  const ignore = [...(config.ignore ?? []), ...(options.ignore ?? [])];

  const files = await discover(bundleRoot, { ignore });
  const docs = await parseAll(files);
  const ctx: RuleContext = { allDocs: docs, config, bundleRoot };

  const raw: Finding[] = [];
  for (const rule of enabledRules(config, options.rules)) {
    for (const doc of docs) {
      let results: Finding[];
      try {
        results = rule.check(doc, ctx);
      } catch (cause) {
        raw.push(ruleErrorFinding(rule, doc, cause));
        continue;
      }
      for (const result of results) {
        raw.push(applySeverityOverride(result, config));
      }
    }
  }

  const { kept, suppressed } = applySuppressions(raw, docs);
  return { docs, findings: sortFindings(kept), suppressed };
}

function applySeverityOverride(found: Finding, config: SkillproofConfig): Finding {
  const override = config.rules?.[found.ruleId];
  return isSeverity(override) ? { ...found, severity: override } : found;
}

/**
 * A rule that throws must not take down the whole run. Surfaced as an
 * internal finding so the failure is visible in every report mode instead of
 * silently dropping that rule's coverage.
 */
function ruleErrorFinding(rule: Rule, doc: SkillDoc, cause: unknown): Finding {
  const message = cause instanceof Error ? cause.message : String(cause);
  return {
    ruleId: 'skillproof/rule-error',
    severity: 'error',
    message: `Rule "${rule.id}" threw while checking ${doc.relPath}: ${message}`,
    file: doc.relPath,
    line: 1,
    col: 1,
  };
}
