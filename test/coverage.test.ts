import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../src/engine.js';
import { ALL_RULES } from '../src/rules/index.js';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const sloppy = path.join(fixtures, 'sloppy');
const malicious = path.join(fixtures, 'malicious');

describe('all-rules coverage gate', () => {
  it('fires every registered rule somewhere across the sloppy and malicious fixtures', async () => {
    const [sloppyResult, maliciousResult] = await Promise.all([audit(sloppy), audit(malicious)]);
    const firedIds = new Set(
      [...sloppyResult.findings, ...maliciousResult.findings].map((f) => f.ruleId),
    );

    for (const rule of ALL_RULES) {
      expect(firedIds.has(rule.id), `rule "${rule.id}" has no positive test coverage`).toBe(true);
    }
  });
});
