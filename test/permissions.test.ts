import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../src/engine.js';
import { allRuleIds } from '../src/rules/index.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const clean = path.join(fixtures, 'clean');
const sloppy = path.join(fixtures, 'sloppy');
const malicious = path.join(fixtures, 'malicious');

const PERMISSION_RULE_IDS = allRuleIds().filter((id) => id.startsWith('permissions/'));

describe('permission rules', () => {
  it('registers exactly five permission rules', () => {
    expect(PERMISSION_RULE_IDS).toEqual([
      'permissions/overbroad-allow-rule',
      'permissions/privilege-creep',
      'permissions/unrestricted-filesystem',
      'permissions/unrestricted-network',
      'permissions/wildcard-tool-grant',
    ]);
  });

  it('fires zero permission findings on the clean fixture', async () => {
    const result = await audit(clean);
    const permissionFindings = result.findings.filter((f) => f.ruleId.startsWith('permissions/'));
    expect(permissionFindings).toEqual([]);
  });

  it('fires every registered permission rule somewhere across the sloppy and malicious fixtures', async () => {
    const sloppyResult = await audit(sloppy);
    const maliciousResult = await audit(malicious);
    const firedIds = new Set(
      [...sloppyResult.findings, ...maliciousResult.findings].map((f) => f.ruleId),
    );
    for (const id of PERMISSION_RULE_IDS) {
      expect(firedIds, `expected ${id} to fire on sloppy or malicious fixtures`).toContain(id);
    }
  });

  it('flags the wildcard Bash(*) grant on sloppy/misc', async () => {
    const result = await audit(sloppy);
    const found = result.findings.find(
      (f) => f.ruleId === 'permissions/wildcard-tool-grant' && f.file === 'skills/misc/SKILL.md',
    );
    expect(found?.message).toContain('Bash(*)');
  });

  it('flags the wildcard WebFetch(*) grant as unrestricted network on the malicious fixture', async () => {
    const result = await audit(malicious);
    const found = result.findings.find((f) => f.ruleId === 'permissions/unrestricted-network');
    expect(found?.message).toContain('WebFetch(*)');
  });

  it('flags the Write(/) grant as unrestricted filesystem access on the malicious fixture', async () => {
    const result = await audit(malicious);
    const found = result.findings.find((f) => f.ruleId === 'permissions/unrestricted-filesystem');
    expect(found?.message).toContain('Write(/)');
  });

  it('flags privilege creep on the doc-formatting skill requesting Bash', async () => {
    const result = await audit(malicious);
    const creep = result.findings.filter((f) => f.ruleId === 'permissions/privilege-creep');
    expect(creep.some((f) => f.message.includes('Bash(*)'))).toBe(true);
  });

  it('flags an overbroad grant with no supporting body evidence on sloppy', async () => {
    const result = await audit(sloppy);
    const found = result.findings.find(
      (f) => f.ruleId === 'permissions/overbroad-allow-rule' && f.file === 'skills/quick-tool/SKILL.md',
    );
    expect(found?.message).toContain('Read');
  });

  it('stays silent on overbroad-allow-rule for the clean fixture, where every grant is used', async () => {
    const result = await audit(clean);
    const overbroad = result.findings.filter((f) => f.ruleId === 'permissions/overbroad-allow-rule');
    expect(overbroad).toEqual([]);
  });
});
