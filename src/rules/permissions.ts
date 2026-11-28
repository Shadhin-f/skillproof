import type { Rule } from '../types.js';

/**
 * T4 — permission-scope rules. Build these on `toolGrants(doc)` from
 * ./helpers.js and `extractBodyUsage(doc)` from ./body-usage.js. Every
 * message must name the specific grant and the evidence found or missing.
 *
 * To implement (id · default severity · weight):
 *   permissions/wildcard-tool-grant       · error · 3  `Bash(*)`, `*`, `Bash(**)`, `Bash()`
 *   permissions/unrestricted-network      · error · 3  arbitrary-host fetch/curl/wget grants
 *   permissions/unrestricted-filesystem   · error · 3  write/edit rooted at `/`, `~`, or `..`
 *   permissions/privilege-creep           · warn  · 2  docs/format skill granting shell/net/write
 *   permissions/overbroad-allow-rule      · warn  · 1  grant with zero supporting body evidence
 */
export const PERMISSION_RULES: readonly Rule[] = Object.freeze([]);
