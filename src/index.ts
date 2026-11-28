/** Public library surface. The CLI in `cli.ts` is a thin wrapper over this. */
export * from './types.js';
export * from './schema.js';
export { discover, toPosix, type DiscoveredFile } from './discover.js';
export { parseAll, parseFile, parseSource, posFromBodyOffset, buildLineIndex } from './parse.js';
export { audit, loadConfig, enabledRules, SkillproofError, CONFIG_FILENAME } from './engine.js';
export { ALL_RULES, RULES_BY_ID, getRule, allRuleIds } from './rules/index.js';
export { scoreBundle, scoreSkill, gradeFor, type Grade, type BundleScore, type SkillScore } from './score.js';
export { renderTerminal } from './report/terminal.js';
export { renderJson } from './report/json.js';
export { renderSarif } from './report/sarif.js';
export { renderMarkdown, gradeBadge } from './report/markdown.js';
export { initHook, type InitHookResult } from './hook.js';
