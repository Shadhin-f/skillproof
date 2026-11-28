import type { Rule } from '../types.js';
import { STRUCTURE_RULES } from './structure.js';
import { PERMISSION_RULES } from './permissions.js';
import { INJECTION_RULES } from './injection.js';

/**
 * The flat rule registry. Consumed by the engine (to run checks), the SARIF
 * reporter (for `tool.driver.rules`), the scorer (for weights), and the
 * README rule-table generator. Order here is the order rules run in.
 */
export const ALL_RULES: readonly Rule[] = Object.freeze([
  ...STRUCTURE_RULES,
  ...PERMISSION_RULES,
  ...INJECTION_RULES,
]);

export const RULES_BY_ID: ReadonlyMap<string, Rule> = new Map(
  ALL_RULES.map((rule) => [rule.id, rule]),
);

export function getRule(id: string): Rule | undefined {
  return RULES_BY_ID.get(id);
}

/** Every registered rule id, sorted — used by the test coverage gate. */
export function allRuleIds(): string[] {
  return ALL_RULES.map((rule) => rule.id).sort();
}
