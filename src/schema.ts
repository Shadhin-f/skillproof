import { z } from 'zod';

/** Default context-size budget, in bytes, before `structure/context-budget` warns. */
export const DEFAULT_MAX_CONTEXT_BYTES = 10_000;

/**
 * Skill frontmatter. Only `name` and `description` are required; everything
 * else is optional and unknown keys pass through so rules can inspect them.
 */
export const skillFrontmatterSchema = z
  .object({
    name: z.string().min(1, 'name must not be empty'),
    description: z.string().min(1, 'description must not be empty'),
    // Three spellings are in the wild; permissions rules normalize them.
    'allowed-tools': z.union([z.string(), z.array(z.string())]).optional(),
    allowedTools: z.union([z.string(), z.array(z.string())]).optional(),
    tools: z.union([z.string(), z.array(z.string())]).optional(),
    version: z.union([z.string(), z.number()]).optional(),
    license: z.string().optional(),
  })
  .passthrough();

export type SkillFrontmatter = z.infer<typeof skillFrontmatterSchema>;

export const severityOverrideSchema = z.enum(['off', 'info', 'warn', 'error']);

/** `skillproof.config.json` */
export const skillproofConfigSchema = z
  .object({
    /** Per-rule severity override, keyed by rule id. `off` skips the rule. */
    rules: z.record(severityOverrideSchema).optional(),
    /** Additional .gitignore-style globs to skip during discovery. */
    ignore: z.array(z.string()).optional(),
    maxContextBytes: z.number().int().positive().optional(),
    /** Warning budget before the CLI exits non-zero. */
    maxWarnings: z.number().int().nonnegative().optional(),
  })
  .strict();

export type SkillproofConfig = z.infer<typeof skillproofConfigSchema>;

export const DEFAULT_CONFIG: SkillproofConfig = Object.freeze({});

/** Resolve the effective context budget for a run. */
export function contextBudget(config: SkillproofConfig): number {
  return config.maxContextBytes ?? DEFAULT_MAX_CONTEXT_BYTES;
}

/**
 * Flatten a zod error into one entry per offending field, so
 * `structure/invalid-frontmatter` can report them individually.
 */
export function fieldIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}
