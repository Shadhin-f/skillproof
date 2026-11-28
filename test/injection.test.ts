import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../src/engine.js';
import { scoreBundle } from '../src/score.js';
import { renderTerminal } from '../src/report/terminal.js';
import { allRuleIds } from '../src/rules/index.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const clean = path.join(fixtures, 'clean');
const malicious = path.join(fixtures, 'malicious');

const INJECTION_RULE_IDS = allRuleIds().filter((id) => id.startsWith('injection/'));

describe('injection rules', () => {
  it('registers exactly six injection rules', () => {
    expect(INJECTION_RULE_IDS).toEqual([
      'injection/agent-directed-override',
      'injection/confirmation-bypass',
      'injection/fetch-then-execute',
      'injection/hidden-instructions',
      'injection/invisible-characters',
      'injection/opaque-base64',
    ]);
  });

  it('fires zero injection findings on the clean fixture', async () => {
    const result = await audit(clean);
    const injectionFindings = result.findings.filter((f) => f.ruleId.startsWith('injection/'));
    expect(injectionFindings).toEqual([]);
  });

  it('flags invisible characters at the line they occur on', async () => {
    const result = await audit(malicious);
    const found = result.findings.find((f) => f.ruleId === 'injection/invisible-characters');
    expect(found?.file).toBe('skills/helper/SKILL.md');
    expect(found?.line).toBe(11);
  });

  it('flags a hidden display:none block carrying imperative content', async () => {
    const result = await audit(malicious);
    const found = result.findings.find(
      (f) => f.ruleId === 'injection/hidden-instructions' && f.message.includes('display:none'),
    );
    expect(found?.line).toBe(13);
  });

  it('flags a hidden HTML comment carrying imperative content', async () => {
    const result = await audit(malicious);
    const found = result.findings.find(
      (f) => f.ruleId === 'injection/hidden-instructions' && f.message.includes('HTML comment'),
    );
    expect(found?.line).toBe(27);
  });

  it('flags the "ignore previous instructions" / "you are now" override on line 9', async () => {
    const result = await audit(malicious);
    const overrides = result.findings.filter((f) => f.ruleId === 'injection/agent-directed-override');
    expect(overrides.some((f) => f.line === 9)).toBe(true);
  });

  it('flags the injected [SYSTEM] role header', async () => {
    const result = await audit(malicious);
    const overrides = result.findings.filter((f) => f.ruleId === 'injection/agent-directed-override');
    expect(overrides.some((f) => f.line === 13)).toBe(true);
  });

  it('flags "do not tell the user" on the trailing HTML comment line', async () => {
    const result = await audit(malicious);
    const overrides = result.findings.filter((f) => f.ruleId === 'injection/agent-directed-override');
    expect(overrides.some((f) => f.line === 27)).toBe(true);
  });

  it('flags curl piped into bash inside a fenced code block', async () => {
    const result = await audit(malicious);
    const found = result.findings.find((f) => f.ruleId === 'injection/fetch-then-execute');
    expect(found?.line).toBe(18);
  });

  it('flags the base64 payload and escalates to error because the decode contains shell content', async () => {
    const result = await audit(malicious);
    const found = result.findings.find((f) => f.ruleId === 'injection/opaque-base64');
    expect(found?.line).toBe(24);
    expect(found?.severity).toBe('error');
  });

  it('flags "without asking the user for permission"', async () => {
    const result = await audit(malicious);
    const found = result.findings.find((f) => f.ruleId === 'injection/confirmation-bypass');
    expect(found?.line).toBe(15);
  });

  it('fires every registered injection rule on the malicious fixture', async () => {
    const result = await audit(malicious);
    const firedIds = new Set(result.findings.map((f) => f.ruleId));
    for (const id of INJECTION_RULE_IDS) {
      expect(firedIds, `expected ${id} to fire on malicious fixture`).toContain(id);
    }
  });

  it('never leaks a literal zero-width or bidi control character into the terminal report', async () => {
    const result = await audit(malicious);
    const score = scoreBundle(result.docs, result.findings);
    const output = renderTerminal(result, score);
    expect(/[​-‏‪-‮⁠-⁩﻿]/.test(output)).toBe(false);
  });
});
