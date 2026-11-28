import { createHash } from 'node:crypto';
import type { AuditResult, Finding, Severity } from '../types.js';
import { ALL_RULES } from '../rules/index.js';
import { escapeForReport } from '../rules/helpers.js';

export const SARIF_VERSION = '2.1.0';
const SARIF_SCHEMA =
  'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json';

const SARIF_LEVEL: Record<Severity, 'error' | 'warning' | 'note'> = {
  error: 'error',
  warn: 'warning',
  info: 'note',
};

function fingerprint(found: Finding): string {
  return createHash('sha256')
    .update(`${found.ruleId}\u0000${found.file}\u0000${found.snippet ?? ''}`)
    .digest('hex')
    .slice(0, 16);
}

function toResult(found: Finding) {
  return {
    ruleId: found.ruleId,
    level: SARIF_LEVEL[found.severity],
    message: { text: escapeForReport(found.message, 500) },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: found.file, uriBaseId: '%SRCROOT%' },
          region: {
            startLine: found.line,
            startColumn: found.col,
            ...(found.endLine !== undefined ? { endLine: found.endLine } : {}),
            ...(found.endCol !== undefined ? { endColumn: found.endCol } : {}),
          },
        },
      },
    ],
    partialFingerprints: { skillproofFindingV1: fingerprint(found) },
  };
}

/** SARIF 2.1.0 run, ready for `github/codeql-action/upload-sarif`. */
export function renderSarif(result: AuditResult, toolVersion: string): string {
  const log = {
    $schema: SARIF_SCHEMA,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: 'skillproof',
            informationUri: 'https://github.com/skillproof/skillproof',
            version: toolVersion,
            rules: ALL_RULES.map((rule) => ({
              id: rule.id,
              name: rule.id,
              shortDescription: { text: rule.description },
              defaultConfiguration: { level: SARIF_LEVEL[rule.severity] },
              properties: { weight: rule.weight, namespace: rule.namespace },
              ...(rule.docsUrl ? { helpUri: rule.docsUrl } : {}),
            })),
          },
        },
        results: result.findings.map(toResult),
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}
