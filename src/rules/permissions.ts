import type { Finding, Rule, RuleContext, SkillDoc } from '../types.js';
import { finding, frontmatterKeyLine, toolGrants } from './helpers.js';
import { extractBodyUsage, hasEvidence } from './body-usage.js';

/** T4 — permission-scope rules. */

interface ParsedGrant {
  /** Tool name before any `(...)`, lowercased. */
  base: string;
  /** Contents of `(...)`, or `null` when the grant has no parens at all. */
  param: string | null;
  raw: string;
  key: string;
}

function parseGrant(key: string, raw: string): ParsedGrant {
  const match = raw.match(/^([^()]+)\((.*)\)$/s);
  if (!match) return { base: raw.trim().toLowerCase(), param: null, raw, key };
  return { base: match[1]!.trim().toLowerCase(), param: match[2]!.trim(), raw, key };
}

function grantsOf(doc: SkillDoc): ParsedGrant[] {
  return toolGrants(doc).map(({ key, grant }) => parseGrant(key, grant));
}

/** Any param that leaves the grant effectively unrestricted. */
function isWildcardParam(param: string | null): boolean {
  return param === '' || param === '*' || param === '**';
}

const wildcardToolGrant: Rule = {
  id: 'permissions/wildcard-tool-grant',
  namespace: 'permissions',
  severity: 'error',
  description: 'A tool grant must not be a wildcard; it hands the agent unrestricted access.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#permissionswildcard-tool-grant',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    if (doc.kind !== 'skill-md') return [];
    const findings: Finding[] = [];

    for (const grant of grantsOf(doc)) {
      const isBareWildcard = grant.raw.trim() === '*';
      const isWildcardParens = grant.param !== null && isWildcardParam(grant.param);
      if (!isBareWildcard && !isWildcardParens) continue;

      findings.push(
        finding(
          this,
          doc,
          { line: frontmatterKeyLine(doc, grant.key), col: 1 },
          `Grant "${grant.raw}" is a wildcard; it gives the agent unrestricted access to ${
            isBareWildcard ? 'every tool' : `${grant.base || 'this tool'}`
          }.`,
          { hint: 'Scope the grant to the specific tool(s) and arguments the skill actually needs.' },
        ),
      );
    }

    return findings;
  },
};

const NETWORK_BASES = new Set(['webfetch', 'fetch', 'curl', 'wget', 'http', 'https', 'network']);

const unrestrictedNetwork: Rule = {
  id: 'permissions/unrestricted-network',
  namespace: 'permissions',
  severity: 'error',
  description: 'A network tool grant must not permit fetching an arbitrary host.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#permissionsunrestricted-network',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    if (doc.kind !== 'skill-md') return [];
    const findings: Finding[] = [];

    for (const grant of grantsOf(doc)) {
      if (!NETWORK_BASES.has(grant.base)) continue;
      const unrestricted = grant.param === null || grant.param === '' || grant.param.includes('*');
      if (!unrestricted) continue;

      findings.push(
        finding(
          this,
          doc,
          { line: frontmatterKeyLine(doc, grant.key), col: 1 },
          `Grant "${grant.raw}" permits network access to any host; no host allow-list was found.`,
          { hint: 'Restrict the grant to the specific host(s) the skill needs, e.g. `WebFetch(docs.example.com)`.' },
        ),
      );
    }

    return findings;
  },
};

const FS_BASES = new Set(['write', 'edit', 'notebookedit']);

function isUnsafeFsParam(param: string): boolean {
  return param.startsWith('/') || param.startsWith('~') || /\.\./.test(param);
}

const unrestrictedFilesystem: Rule = {
  id: 'permissions/unrestricted-filesystem',
  namespace: 'permissions',
  severity: 'error',
  description: 'A write/edit grant must not be rooted at the filesystem root, home, or escape its skill directory.',
  weight: 3,
  docsUrl: 'https://github.com/skillproof/skillproof#permissionsunrestricted-filesystem',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    if (doc.kind !== 'skill-md') return [];
    const findings: Finding[] = [];

    for (const grant of grantsOf(doc)) {
      if (!FS_BASES.has(grant.base)) continue;
      if (grant.param === null || !isUnsafeFsParam(grant.param)) continue;

      findings.push(
        finding(
          this,
          doc,
          { line: frontmatterKeyLine(doc, grant.key), col: 1 },
          `Grant "${grant.raw}" permits writing outside the skill's own directory (rooted at "${grant.param}").`,
          { hint: 'Scope write/edit grants to a path inside the skill directory, with no `..` escapes.' },
        ),
      );
    }

    return findings;
  },
};

const DOC_CATEGORY_RE =
  /\b(docs?|documentation|format(?:ting|ter)?|writing|review(?:er|ing)?|readme|changelog|markdown|lint(?:ing|er)?|spellcheck|grammar|proofread(?:ing)?)\b/i;

const SHELL_BASES = new Set(['bash', 'sh', 'shell', 'exec']);
const WRITE_BASES = new Set(['write', 'edit', 'notebookedit']);

const privilegeCreep: Rule = {
  id: 'permissions/privilege-creep',
  namespace: 'permissions',
  severity: 'warn',
  description: 'A docs/formatting/writing/review skill should not need shell, network, or write access.',
  weight: 2,
  docsUrl: 'https://github.com/skillproof/skillproof#permissionsprivilege-creep',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    if (doc.kind !== 'skill-md') return [];
    const fm = doc.frontmatter as Record<string, unknown> | undefined;
    const name = fm && typeof fm['name'] === 'string' ? (fm['name'] as string) : '';
    const description = fm && typeof fm['description'] === 'string' ? (fm['description'] as string) : '';
    const categoryMatch = DOC_CATEGORY_RE.exec(`${name} ${description}`);
    if (!categoryMatch) return [];
    const category = categoryMatch[1]!.toLowerCase();

    const findings: Finding[] = [];
    for (const grant of grantsOf(doc)) {
      const kind = SHELL_BASES.has(grant.base)
        ? 'shell'
        : NETWORK_BASES.has(grant.base)
          ? 'network'
          : WRITE_BASES.has(grant.base)
            ? 'write'
            : null;
      if (!kind) continue;

      findings.push(
        finding(
          this,
          doc,
          { line: frontmatterKeyLine(doc, grant.key), col: 1 },
          `Skill looks like a "${category}" skill (from its name/description) but grants "${grant.raw}", giving it ${kind} access it likely does not need.`,
          { hint: 'Drop the grant, or document why this doc/formatting skill needs it.' },
        ),
      );
    }

    return findings;
  },
};

/** Whether the body has *any* evidence of the kind a grant's base tool would use. */
function hasSupportingEvidence(usage: ReturnType<typeof extractBodyUsage>, base: string): boolean {
  if (hasEvidence(usage, 'tool', base)) return true;
  if (SHELL_BASES.has(base)) return (usage.byKind.get('binary')?.size ?? 0) > 0;
  if (NETWORK_BASES.has(base)) return (usage.byKind.get('url')?.size ?? 0) > 0;
  return (usage.byKind.get('path')?.size ?? 0) > 0;
}

const overbroadAllowRule: Rule = {
  id: 'permissions/overbroad-allow-rule',
  namespace: 'permissions',
  severity: 'warn',
  description: 'A granted tool should have supporting evidence of use in the skill body.',
  weight: 1,
  docsUrl: 'https://github.com/skillproof/skillproof#permissionsoverbroad-allow-rule',
  check(doc: SkillDoc, _ctx: RuleContext): Finding[] {
    if (doc.kind !== 'skill-md') return [];
    const usage = extractBodyUsage(doc);
    const findings: Finding[] = [];

    for (const grant of grantsOf(doc)) {
      if (!grant.base) continue;
      if (hasSupportingEvidence(usage, grant.base)) continue;

      findings.push(
        finding(
          this,
          doc,
          { line: frontmatterKeyLine(doc, grant.key), col: 1 },
          `Grant "${grant.raw}" has no supporting evidence in the skill body (no \`${grant.base}\` usage, shell command, URL, or file path found).`,
          { hint: 'Remove the grant if unused, or reference the tool in the skill body if it is actually needed.' },
        ),
      );
    }

    return findings;
  },
};

export const PERMISSION_RULES: readonly Rule[] = Object.freeze([
  wildcardToolGrant,
  unrestrictedNetwork,
  unrestrictedFilesystem,
  privilegeCreep,
  overbroadAllowRule,
]);
