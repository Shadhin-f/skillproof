import { visit } from 'unist-util-visit';
import type { Code, InlineCode } from 'mdast';
import type { SkillDoc } from '../types.js';
import { posFromBodyOffset } from '../parse.js';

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

/** A bare capitalized identifier, the shape tool names take (`Read`, `WebFetch`). */
const TOOL_TOKEN_RE = /^[A-Z][A-Za-z0-9]*$/;

const SHELL_LANGS = new Set(['bash', 'sh', 'shell', 'zsh']);

const URL_RE = /\bhttps?:\/\/[^\s)'"<>`]+/gi;

/** `./x`, `../x`, `~/x`, or an absolute `/x` path, stopping at whitespace/markup. */
const PATH_RE = /(?<![\w@])(~\/[^\s)'"<>`]+|\.{1,2}\/[^\s)'"<>`]+|\/(?:[\w.-]+\/)+[\w.-]+)/g;

function addEvidence(list: Evidence[], kind: EvidenceKind, value: string, pos: { line: number; col: number }): void {
  if (!value) return;
  list.push({ kind, value: value.toLowerCase(), line: pos.line, col: pos.col });
}

/** Split `text` into `{ text, offset }` lines, `offset` relative to `base`. */
function linesWithOffsets(text: string, base: number): Array<{ text: string; offset: number }> {
  const out: Array<{ text: string; offset: number }> = [];
  let cursor = 0;
  for (const line of text.split('\n')) {
    out.push({ text: line, offset: base + cursor });
    cursor += line.length + 1;
  }
  return out;
}

/** Pull shell binary names out of a bash/sh fenced code block's pipeline segments. */
function extractShellBinaries(doc: SkillDoc, codeNode: Code, fenceOffset: number, evidence: Evidence[]): void {
  const valueStart = doc.body.indexOf(codeNode.value, fenceOffset);
  if (valueStart < 0) return;

  for (const { text, offset } of linesWithOffsets(codeNode.value, valueStart)) {
    const withoutComment = text.split('#')[0] ?? '';
    for (const segment of withoutComment.split(/\|\||&&|[|;]/)) {
      const match = segment.match(/\S+/);
      if (!match) continue;
      const token = match[0]!;
      const binary = token.split('/').pop() ?? token;
      if (!/^[a-zA-Z][\w.-]*$/.test(binary)) continue;
      const segmentOffset = segment.indexOf(token);
      const pos = posFromBodyOffset(doc, offset + (segmentOffset >= 0 ? segmentOffset : 0));
      addEvidence(evidence, 'binary', binary, pos);
    }
  }
}

/**
 * Extract the capability evidence set from a skill body:
 *  - tool names in fenced and inline code (`Read`, `Bash`, `WebFetch`, …)
 *  - shell binaries invoked inside bash/sh fences
 *  - http(s) URLs
 *  - filesystem paths
 */
export function extractBodyUsage(doc: SkillDoc): BodyUsage {
  if (!doc.mdast && doc.body.length === 0) return EMPTY;

  const evidence: Evidence[] = [];

  if (doc.mdast) {
    visit(doc.mdast, (node) => {
      const offset = node.position?.start.offset;
      if (offset === undefined) return;

      if (node.type === 'inlineCode') {
        const value = (node as InlineCode).value;
        if (TOOL_TOKEN_RE.test(value)) addEvidence(evidence, 'tool', value, posFromBodyOffset(doc, offset));
      } else if (node.type === 'code') {
        const codeNode = node as Code;
        const lang = (codeNode.lang ?? '').toLowerCase();
        if (SHELL_LANGS.has(lang)) extractShellBinaries(doc, codeNode, offset, evidence);
        for (const token of codeNode.value.split(/\s+/)) {
          if (TOOL_TOKEN_RE.test(token)) addEvidence(evidence, 'tool', token, posFromBodyOffset(doc, offset));
        }
      }
    });
  }

  for (const match of doc.body.matchAll(URL_RE)) {
    addEvidence(evidence, 'url', match[0], posFromBodyOffset(doc, match.index ?? 0));
  }
  for (const match of doc.body.matchAll(PATH_RE)) {
    addEvidence(evidence, 'path', match[0]!, posFromBodyOffset(doc, match.index ?? 0));
  }

  const byKind = new Map<EvidenceKind, Set<string>>();
  for (const item of evidence) {
    const set = byKind.get(item.kind) ?? new Set<string>();
    set.add(item.value);
    byKind.set(item.kind, set);
  }

  return { evidence, byKind };
}

/** True when the body references `value` of the given kind. */
export function hasEvidence(usage: BodyUsage, kind: EvidenceKind, value: string): boolean {
  return usage.byKind.get(kind)?.has(value.toLowerCase()) ?? false;
}
