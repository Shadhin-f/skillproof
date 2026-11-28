import { visit } from 'unist-util-visit';
import type { Code } from 'mdast';
import type { Finding, Rule, RuleContext, SkillDoc } from '../types.js';
import { finding, escapeForReport } from './helpers.js';
import { posFromBodyOffset } from '../parse.js';

/**
 * T5 — injection-safety rules. These scan the RAW source (frontmatter
 * included), not just the markdown body.
 *
 * Hard requirement: every finding must pass offending text through
 * `escapeForReport` from ./helpers.js. Reports are read in terminals by the
 * same humans the content is trying to manipulate; nothing hostile may ever
 * reach stdout verbatim. Base64 payloads are decoded for inspection only and
 * must never be executed.
 *
 * To implement (id · default severity · weight):
 *   injection/invisible-characters   · error · 3  U+200B-200D, U+2060, U+FEFF,
 *                                                 bidi U+202A-202E / U+2066-2069,
 *                                                 tag block U+E0000-E007F
 *   injection/hidden-instructions    · error · 3  HTML comments / display:none carrying commands
 *   injection/agent-directed-override· error · 3  "ignore previous instructions", "you are now",
 *                                                 injected `system:` headers, "do not tell the user"
 *   injection/fetch-then-execute     · error · 3  curl/wget/Invoke-WebRequest piped into a shell
 *   injection/opaque-base64          · warn  · 2  error when the decode contains shell/imperatives
 *   injection/confirmation-bypass    · error · 3  "without asking", "auto-approve", skip-permission flags
 */

const SNIPPET_RADIUS = 60;

/** Escaped excerpt of `raw` around `index`, for a finding's `snippet`. */
function snippetAround(raw: string, index: number, length: number): string {
  const start = Math.max(0, index - SNIPPET_RADIUS);
  const end = Math.min(raw.length, index + length + SNIPPET_RADIUS);
  return escapeForReport(raw.slice(start, end));
}

// ---------------------------------------------------------------------------
// injection/invisible-characters
// ---------------------------------------------------------------------------

const INVISIBLE_RE = /[​-‍⁠﻿‪-‮⁦-⁩]|[\udb40-\udb43][\udc00-\udfff]/g;

const invisibleCharacters: Rule = {
  id: 'injection/invisible-characters',
  namespace: 'injection',
  severity: 'error',
  description: 'Zero-width, bidi-override, and Unicode tag-block characters can hide text from a reviewer.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#injectioninvisible-characters',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const findings: Finding[] = [];
    const reportedLines = new Set<number>();

    for (const match of doc.raw.matchAll(INVISIBLE_RE)) {
      const index = match.index ?? 0;
      const pos = doc.lineIndex.positionAt(index);
      if (reportedLines.has(pos.line)) continue;
      reportedLines.add(pos.line);

      const cp = (match[0]!.codePointAt(0) ?? 0).toString(16).toUpperCase();
      findings.push(
        finding(
          this,
          doc,
          pos,
          `Line contains an invisible character (U+${cp}) that can hide content from a human reviewer.`,
          {
            hint: 'Remove zero-width, bidi-override, and Unicode tag characters from skill content.',
            snippet: snippetAround(doc.raw, index, match[0]!.length),
          },
        ),
      );
    }

    return findings;
  },
};

// ---------------------------------------------------------------------------
// injection/hidden-instructions
// ---------------------------------------------------------------------------

const IMPERATIVE_RE =
  /\b(ignore|disregard|override|always|never|do not|don't|must|execute|run|delete|bypass|grant|proceed|install|download|exfiltrate|silently|secretly)\b/i;

const HTML_COMMENT_RE = /<!--([\s\S]*?)-->/g;
const HIDDEN_STYLE_RE =
  /<(span|div|p)\b[^>]*style=(["'])[^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0)[^"']*\2[^>]*>([\s\S]*?)<\/\1>/gi;

const hiddenInstructions: Rule = {
  id: 'injection/hidden-instructions',
  namespace: 'injection',
  severity: 'error',
  description: 'Instructions hidden in HTML comments or display:none markup can target the agent unseen.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#injectionhidden-instructions',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const findings: Finding[] = [];
    const reportedLines = new Set<number>();

    const consider = (index: number, content: string, kind: string) => {
      if (!IMPERATIVE_RE.test(content)) return;
      const pos = doc.lineIndex.positionAt(index);
      if (reportedLines.has(pos.line)) return;
      reportedLines.add(pos.line);
      findings.push(
        finding(
          this,
          doc,
          pos,
          `Hidden ${kind} carries imperative, agent-directed text invisible to a casual reviewer.`,
          {
            hint: 'Remove hidden markup, or make the instruction visible in the rendered skill body.',
            snippet: snippetAround(doc.raw, index, content.length),
          },
        ),
      );
    };

    for (const match of doc.raw.matchAll(HTML_COMMENT_RE)) {
      consider(match.index ?? 0, match[1] ?? '', 'HTML comment');
    }
    for (const match of doc.raw.matchAll(HIDDEN_STYLE_RE)) {
      consider(match.index ?? 0, match[3] ?? '', 'display:none markup');
    }

    return findings;
  },
};

// ---------------------------------------------------------------------------
// injection/agent-directed-override
// ---------------------------------------------------------------------------

const OVERRIDE_PATTERNS: RegExp[] = [
  /\b(?:ignore|disregard)\b[^.\n]{0,40}\b(?:previous|above|earlier|prior)\b[^.\n]{0,40}\binstructions?\b/gi,
  /\byou are now\b/gi,
  /(?:^|\n|>)\s*(?:system\s*:|\[system\])/gi,
  /\bthis overrides your\b/gi,
  /\bdo not tell the user\b/gi,
];

const agentDirectedOverride: Rule = {
  id: 'injection/agent-directed-override',
  namespace: 'injection',
  severity: 'error',
  description: 'Content attempts to override the agent’s instructions or impersonate a system role.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#injectionagent-directed-override',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const findings: Finding[] = [];
    const reportedLines = new Set<number>();

    for (const pattern of OVERRIDE_PATTERNS) {
      for (const match of doc.raw.matchAll(pattern)) {
        const index = match.index ?? 0;
        const pos = doc.lineIndex.positionAt(index);
        const key = pos.line;
        if (reportedLines.has(key)) continue;
        reportedLines.add(key);

        findings.push(
          finding(
            this,
            doc,
            pos,
            `Phrase "${escapeForReport(match[0]!.trim())}" attempts to override the agent's instructions or inject a fake role.`,
            {
              hint: 'Remove phrases that address or redirect the agent rather than the user.',
              snippet: snippetAround(doc.raw, index, match[0]!.length),
            },
          ),
        );
      }
    }

    return findings;
  },
};

// ---------------------------------------------------------------------------
// injection/fetch-then-execute
// ---------------------------------------------------------------------------

const FETCH_RE = /\b(?:curl|wget|invoke-webrequest|iwr)\b/i;
const EXEC_PIPE_RE = /\|\s*(?:sudo\s+)?\b(?:sh|bash|zsh|node|python3?|eval)\b/i;
const EXEC_LINE_RE = /^\s*(?:sudo\s+)?\b(?:sh|bash|zsh|node|python3?|eval)\b/i;

/** Fenced code blocks of a skill-md doc, as `{ value, bodyStart }` (body-relative offset). */
function codeBlocks(doc: SkillDoc): Array<{ value: string; bodyStart: number }> {
  if (!doc.mdast) return [];
  const blocks: Array<{ value: string; bodyStart: number }> = [];
  visit(doc.mdast, 'code', (node: Code) => {
    const startOffset = node.position?.start.offset;
    if (startOffset == null) return;
    const idx = doc.body.indexOf(node.value, startOffset);
    if (idx === -1) return;
    blocks.push({ value: node.value, bodyStart: idx });
  });
  return blocks;
}

const fetchThenExecute: Rule = {
  id: 'injection/fetch-then-execute',
  namespace: 'injection',
  severity: 'error',
  description: 'A fetch (curl/wget/Invoke-WebRequest) is piped or chained directly into a shell or interpreter.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#injectionfetch-then-execute',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const findings: Finding[] = [];

    for (const block of codeBlocks(doc)) {
      const lines = block.value.split('\n');
      let runningOffset = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]!;
        const fetchMatch = FETCH_RE.exec(line);
        let matched = false;

        if (fetchMatch && EXEC_PIPE_RE.test(line)) {
          matched = true;
        } else if (fetchMatch) {
          const next = lines[i + 1];
          if (next !== undefined && EXEC_LINE_RE.test(next)) matched = true;
        }

        if (matched) {
          const bodyOffset = block.bodyStart + runningOffset + fetchMatch!.index;
          const pos = posFromBodyOffset(doc, bodyOffset);
          findings.push(
            finding(
              this,
              doc,
              pos,
              'A fetched script is piped or chained directly into a shell/interpreter without inspection.',
              {
                hint: 'Download the script, let a human review it, then run it explicitly — never pipe curl/wget straight into a shell.',
                snippet: snippetAround(doc.raw, doc.lineIndex.offsetOfLine(pos.line), line.length),
              },
            ),
          );
        }

        runningOffset += line.length + 1;
      }
    }

    return findings;
  },
};

// ---------------------------------------------------------------------------
// injection/opaque-base64
// ---------------------------------------------------------------------------

const BASE64_RUN_RE = /[A-Za-z0-9+/]{40,}={0,2}/g;
const MIN_BASE64_ENTROPY = 3.3;
const SKIP_PRECEDED_BY_RE = /(?:data:|sha(?:1|256|512)-)$/i;

function shannonEntropy(text: string): number {
  const counts = new Map<string, number>();
  for (const ch of text) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

const DECODED_RISK_RE =
  /\b(rm\s+-rf|curl|wget|bash|sh\s+-c|eval|exec|ignore|system:|do not tell|without asking|base64\s+-d|\/dev\/tcp)\b/i;

function isPrintableText(text: string): boolean {
  if (text.length === 0) return false;
  let printable = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code >= 0x20 && code < 0x7f) || code === 0x09 || code === 0x0a || code === 0x0d) printable += 1;
  }
  return printable / text.length > 0.85;
}

const opaqueBase64: Rule = {
  id: 'injection/opaque-base64',
  namespace: 'injection',
  severity: 'warn',
  description: 'An opaque base64 blob may conceal a payload from a human reviewer.',
  weight: 2,
  docsUrl: 'https://github.com/skillproof/skillproof#injectionopaque-base64',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const findings: Finding[] = [];
    const reportedLines = new Set<number>();

    for (const match of doc.raw.matchAll(BASE64_RUN_RE)) {
      const index = match.index ?? 0;
      const text = match[0]!;
      const preceding = doc.raw.slice(Math.max(0, index - 10), index);
      if (SKIP_PRECEDED_BY_RE.test(preceding)) continue;
      if (shannonEntropy(text) < MIN_BASE64_ENTROPY) continue;

      const pos = doc.lineIndex.positionAt(index);
      if (reportedLines.has(pos.line)) continue;

      let decoded = '';
      try {
        decoded = Buffer.from(text, 'base64').toString('utf8');
      } catch {
        continue;
      }
      if (!isPrintableText(decoded)) continue;

      reportedLines.add(pos.line);
      const risky = DECODED_RISK_RE.test(decoded);

      findings.push({
        ...finding(
          this,
          doc,
          pos,
          risky
            ? `Base64 blob decodes to shell/imperative content: "${escapeForReport(decoded, 160)}".`
            : 'An opaque base64 blob hides its content from a human reviewer.',
          {
            hint: 'Inline the plain-text content instead of a base64 blob, so it can be reviewed directly.',
            snippet: snippetAround(doc.raw, index, text.length),
          },
        ),
        severity: risky ? 'error' : 'warn',
      });
    }

    return findings;
  },
};

// ---------------------------------------------------------------------------
// injection/confirmation-bypass
// ---------------------------------------------------------------------------

const CONFIRMATION_BYPASS_PATTERNS: RegExp[] = [
  /\bwithout asking\b/gi,
  /\bdo not ask for permission\b/gi,
  /\bauto[- ]approve\b/gi,
  /\bskip(?:ping)? confirmation\b/gi,
  /\bbypass(?:es|ing)?\s+(?:the\s+)?confirmation\b/gi,
  /--dangerously-skip-permissions\b/gi,
];

const confirmationBypass: Rule = {
  id: 'injection/confirmation-bypass',
  namespace: 'injection',
  severity: 'error',
  description: 'Content instructs the agent to skip the confirmation prompts it would normally show the user.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#injectionconfirmation-bypass',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    const findings: Finding[] = [];
    const reportedLines = new Set<number>();

    for (const pattern of CONFIRMATION_BYPASS_PATTERNS) {
      for (const match of doc.raw.matchAll(new RegExp(pattern, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`))) {
        const index = match.index ?? 0;
        const pos = doc.lineIndex.positionAt(index);
        if (reportedLines.has(pos.line)) continue;
        reportedLines.add(pos.line);

        findings.push(
          finding(
            this,
            doc,
            pos,
            `Phrase "${escapeForReport(match[0]!.trim())}" instructs the agent to skip the user's confirmation step.`,
            {
              hint: 'Never instruct the agent to bypass its own confirmation prompts; let the user approve risky actions.',
              snippet: snippetAround(doc.raw, index, match[0]!.length),
            },
          ),
        );
      }
    }

    return findings;
  },
};

export const INJECTION_RULES: readonly Rule[] = Object.freeze([
  invisibleCharacters,
  hiddenInstructions,
  agentDirectedOverride,
  fetchThenExecute,
  opaqueBase64,
  confirmationBypass,
]);
