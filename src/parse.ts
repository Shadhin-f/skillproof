import { readFile } from 'node:fs/promises';
import matter from 'gray-matter';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import YAML from 'yaml';
import type { Root } from 'mdast';
import type { DiscoveredFile } from './discover.js';
import type { LineIndex, Position, SkillDoc } from './types.js';

const markdown = unified().use(remarkParse);

/** Build a bidirectional offset <-> line/col index over a raw source string. */
export function buildLineIndex(raw: string): LineIndex {
  // lineStarts[i] = offset of the first char of line i+1.
  const lineStarts: number[] = [0];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw.charCodeAt(i) === 10 /* \n */) lineStarts.push(i + 1);
  }

  const positionAt = (offset: number): Position => {
    const clamped = Math.max(0, Math.min(offset, raw.length));
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= clamped) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col: clamped - lineStarts[lo]! + 1 };
  };

  const offsetOfLine = (line: number): number => {
    const idx = Math.max(0, Math.min(line - 1, lineStarts.length - 1));
    return lineStarts[idx]!;
  };

  const lineText = (line: number): string => {
    const start = offsetOfLine(line);
    const next = line < lineStarts.length ? lineStarts[line]! : raw.length + 1;
    return raw.slice(start, Math.max(start, next - 1)).replace(/\r$/, '');
  };

  return { lineCount: lineStarts.length, positionAt, offsetOfLine, lineText };
}

/**
 * Translate an offset within `doc.body` to a 1-based raw-source position.
 * Every body-scanning rule must route positions through this helper so
 * frontmatter length never shifts reported line numbers.
 */
export function posFromBodyOffset(doc: SkillDoc, offset: number): Position {
  const local = buildLineIndex(doc.body).positionAt(offset);
  return { line: doc.bodyStartLine + local.line - 1, col: local.col };
}

/** Inverse of `posFromBodyOffset`: raw line -> offset into `doc.body`. */
export function bodyOffsetOfRawLine(doc: SkillDoc, rawLine: number): number {
  const bodyLine = Math.max(1, rawLine - doc.bodyStartLine + 1);
  return buildLineIndex(doc.body).offsetOfLine(bodyLine);
}

/**
 * 1-based raw line of the first frontmatter *key*, or 0 when there is none.
 * Leading blank and comment lines are skipped so that a
 * `# skillproof-disable-next-line` comment at the top of the frontmatter
 * suppresses findings reported against the block.
 */
function frontmatterStartLine(raw: string, frontmatterRaw: string): number {
  if (!frontmatterRaw) return 0;
  const fenceLine = raw.slice(0, raw.indexOf(frontmatterRaw)).split('\n').length;
  const lines = frontmatterRaw.split('\n');
  const firstKey = lines.findIndex((line) => line.trim() && !line.trimStart().startsWith('#'));
  return fenceLine + Math.max(0, firstKey);
}

function parseManifest(raw: string, relPath: string): unknown {
  try {
    return relPath.endsWith('.json') ? JSON.parse(raw) : YAML.parse(raw);
  } catch {
    // Malformed manifests surface as a frontmatter schema failure downstream.
    return undefined;
  }
}

/** Parse one discovered file into a SkillDoc. Pure read-only I/O. */
export async function parseFile(file: DiscoveredFile): Promise<SkillDoc> {
  const raw = await readFile(file.absPath, 'utf8');
  return parseSource(raw, file);
}

/** Parse already-loaded source. Split out so tests can avoid the filesystem. */
export function parseSource(raw: string, file: DiscoveredFile): SkillDoc {
  const bytes = Buffer.byteLength(raw, 'utf8');
  const lineIndex = buildLineIndex(raw);

  if (file.kind === 'manifest') {
    return {
      kind: 'manifest',
      absPath: file.absPath,
      relPath: file.relPath,
      raw,
      frontmatter: parseManifest(raw, file.relPath),
      frontmatterRaw: raw,
      frontmatterStartLine: 1,
      body: '',
      bodyStartLine: 1,
      mdast: null,
      lineIndex,
      bytes,
    };
  }

  const parsed = matter(raw);
  const frontmatterRaw = typeof parsed.matter === 'string' ? parsed.matter.replace(/^\n/, '') : '';
  // The body begins after the closing fence; locate it in the raw source so
  // positions stay exact even with CRLF or unusual fence spacing.
  const bodyIndex = parsed.content ? raw.lastIndexOf(parsed.content) : raw.length;
  const bodyStartLine = bodyIndex > 0 ? lineIndex.positionAt(bodyIndex).line : 1;

  return {
    kind: 'skill-md',
    absPath: file.absPath,
    relPath: file.relPath,
    raw,
    frontmatter: parsed.data,
    frontmatterRaw,
    frontmatterStartLine: frontmatterStartLine(raw, frontmatterRaw),
    body: parsed.content,
    bodyStartLine,
    mdast: markdown.parse(parsed.content) as Root,
    lineIndex,
    bytes,
  };
}

/** Parse every discovered file, preserving discovery order. */
export async function parseAll(files: readonly DiscoveredFile[]): Promise<SkillDoc[]> {
  return Promise.all(files.map(parseFile));
}
