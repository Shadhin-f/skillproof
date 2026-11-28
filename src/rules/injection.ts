import type { Rule } from '../types.js';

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
export const INJECTION_RULES: readonly Rule[] = Object.freeze([]);
