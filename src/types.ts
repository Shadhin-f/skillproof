import type { Root } from 'mdast';
import type { SkillproofConfig } from './schema.js';

/** Finding severity, ordered least to most serious. */
export type Severity = 'info' | 'warn' | 'error';

/** A severity, or 'off' to disable a rule entirely (config-level only). */
export type SeverityOverride = Severity | 'off';

/** Rule namespaces. Rule ids are `${namespace}/${slug}`. */
export type RuleNamespace = 'structure' | 'permissions' | 'injection';

/**
 * A single audit result. Positions are 1-based and always refer to the RAW
 * source file (see `posFromBodyOffset` for translating body offsets).
 */
export interface Finding {
  ruleId: string;
  severity: Severity;
  /** Human-readable, must never interpolate hostile content unescaped. */
  message: string;
  /** Bundle-relative POSIX path. */
  file: string;
  line: number;
  col: number;
  endLine?: number;
  endCol?: number;
  /** Frontmatter `name` of the owning skill, when known. */
  skillName?: string;
  /** Actionable remediation advice shown under the message. */
  hint?: string;
  /** Escaped excerpt of the offending source. Never raw hostile text. */
  snippet?: string;
}

/** 1-based source position. */
export interface Position {
  line: number;
  col: number;
}

/**
 * Bidirectional map between byte-ish offsets and line/col positions over a
 * raw source string. Built once per document in `parse.ts`.
 */
export interface LineIndex {
  /** Number of lines in the source. */
  readonly lineCount: number;
  /** Offset (0-based, UTF-16 code units) -> 1-based {line, col}. */
  positionAt(offset: number): Position;
  /** 1-based line -> 0-based offset of its first character. */
  offsetOfLine(line: number): number;
  /** 1-based line -> that line's text, without the line terminator. */
  lineText(line: number): string;
}

/** Which kind of file a document was parsed from. */
export type SkillDocKind = 'skill-md' | 'manifest';

/**
 * The single model every rule operates on. Carries both the parsed view and
 * the untouched raw source so position-sensitive rules stay accurate.
 */
export interface SkillDoc {
  kind: SkillDocKind;
  absPath: string;
  /** Bundle-relative POSIX path. */
  relPath: string;
  /** Untouched file contents. */
  raw: string;
  /** Parsed frontmatter (or manifest body). Unvalidated — use `schema.ts`. */
  frontmatter: unknown;
  /** Raw frontmatter text, excluding the `---` fences. Empty when absent. */
  frontmatterRaw: string;
  /** 1-based raw line of the first frontmatter key, or 0 when absent. */
  frontmatterStartLine: number;
  /** Markdown body with frontmatter stripped. Empty for manifests. */
  body: string;
  /** 1-based raw line that `body` offset 0 corresponds to. */
  bodyStartLine: number;
  /** Parsed markdown AST of `body`. `null` for manifests. */
  mdast: Root | null;
  lineIndex: LineIndex;
  /** Byte length of `raw` (utf-8). */
  bytes: number;
}

/** Everything a rule may read beyond the document under inspection. */
export interface RuleContext {
  /** Every discovered document, including `doc` itself. */
  allDocs: readonly SkillDoc[];
  config: SkillproofConfig;
  /** Absolute path to the audited bundle root. */
  bundleRoot: string;
}

/** A single check. Rules must be pure, synchronous, and side-effect free. */
export interface Rule {
  /** Stable, slash-namespaced, e.g. `structure/missing-description`. */
  id: string;
  namespace: RuleNamespace;
  /** Default severity; overridable via config. */
  severity: Severity;
  /** One-line summary, reused in SARIF rule metadata and the README table. */
  description: string;
  /** Scorecard deduction multiplier (see `score.ts`). */
  weight: number;
  /** Documentation anchor for this rule. */
  docsUrl?: string;
  check(doc: SkillDoc, ctx: RuleContext): Finding[];
}

/** A finding that matched a suppression comment; reported as a count only. */
export interface SuppressedFinding {
  finding: Finding;
  /** Where the suppressing comment lives (1-based raw line). */
  suppressedAtLine: number;
}

/** Result of a full engine run. */
export interface AuditResult {
  docs: readonly SkillDoc[];
  /** Deterministically sorted: file, then line, then ruleId. */
  findings: Finding[];
  suppressed: SuppressedFinding[];
}

export const SEVERITY_ORDER: Record<Severity, number> = {
  info: 0,
  warn: 1,
  error: 2,
};

export function isSeverity(value: unknown): value is Severity {
  return value === 'info' || value === 'warn' || value === 'error';
}
