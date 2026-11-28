import type { SkillDoc } from '../types.js';

/**
 * T4 — evidence extraction. Permission rules compare what a skill *grants*
 * against what its body actually *references*, so `overbroad-allow-rule` can
 * say "granted Bash but the body never invokes a shell".
 */

export type EvidenceKind = 'tool' | 'binary' | 'url' | 'path';

export interface Evidence {
  kind: EvidenceKind;
  /** Lowercased, normalized value (tool name, binary, host, or path). */
  value: string;
  /** 1-based raw-source position of the reference. */
  line: number;
  col: number;
}

export interface BodyUsage {
  evidence: readonly Evidence[];
  /** Fast membership checks, grouped by kind. */
  byKind: ReadonlyMap<EvidenceKind, ReadonlySet<string>>;
}

const EMPTY: BodyUsage = { evidence: [], byKind: new Map() };

/**
 * Extract the capability evidence set from a skill body:
 *  - tool names in fenced and inline code (`Read`, `Bash`, `WebFetch`, …)
 *  - shell binaries invoked inside bash/sh fences
 *  - http(s) URLs
 *  - filesystem paths
 *
 * TODO(T4): walk `doc.mdast` (code, inlineCode, link nodes) and translate
 * node positions through `posFromBodyOffset`.
 */
export function extractBodyUsage(_doc: SkillDoc): BodyUsage {
  return EMPTY;
}

/** True when the body references `value` of the given kind. */
export function hasEvidence(usage: BodyUsage, kind: EvidenceKind, value: string): boolean {
  return usage.byKind.get(kind)?.has(value.toLowerCase()) ?? false;
}
