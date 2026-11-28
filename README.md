# skillproof

> Lint, score, and safety-audit agent skill bundles before anyone installs them.

```sh
npx skillproof .
```

A single `git clone` can drop dozens of skills straight into a coding agent's
permission scope with no review step anywhere in the chain. Skillproof audits a
skill bundle the way a linter audits code: it walks every `SKILL.md` and skill
manifest in a repo, validates structure, checks permission scope, scans for
prompt-injection tricks, and prints a letter-grade scorecard.

**Fully offline. No API keys. Pure static analysis.** This is the check you run
*on* untrusted agent content, so it never executes or transmits what it reads —
`test/safety.test.ts` enforces that as a build-time guardrail.

## Status

Base scaffold. The pipeline (discover → parse → rules → suppress → score →
report), all four reporters, config loading, suppressions, and the CLI are in
place; the rule layers are landing per the task plan in `PLAN.md`.

## Install

```sh
npx skillproof .          # no install
npm i -D skillproof       # as a dev dependency
```

Requires Node 20+.

## Usage

```sh
skillproof .                      # readable terminal report
skillproof . --json               # stable machine-readable payload
skillproof . --sarif              # SARIF 2.1.0 for GitHub code scanning
skillproof . --markdown           # scorecard to paste into a PR or README
skillproof . --max-warnings 10    # warning budget for CI
skillproof . --config ./sp.json   # explicit config path
skillproof . --ignore 'examples/**'
skillproof --init-hook            # install a pre-push git hook
```

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Clean, or warnings within `--max-warnings` |
| `1` | Any error-level finding, or warnings over budget |
| `2` | Skillproof could not run (bad flags, malformed config, I/O failure) |

## Rules

Three namespaces. Each rule has a stable id, a default severity, and a scorecard
weight; all are individually configurable and suppressible.

| Rule | Severity | Catches |
| --- | --- | --- |
| `structure/invalid-frontmatter` | error | Frontmatter that fails schema validation |
| `structure/missing-description` | error | No `description`, so an agent can't tell when to invoke the skill |
| `structure/weak-description` | warn | Too short, generic filler, or no signal about *when* to invoke |
| `structure/duplicate-skill-name` | error | The same skill `name` declared by two documents |
| `structure/ambiguous-skill-name` | warn | Names or descriptions near-identical enough to misroute invocation |
| `structure/broken-file-reference` | error | Relative links, images, and `@refs` that don't resolve on disk |
| `structure/context-budget` | warn | Oversized skills that burn context on every load |
| `permissions/wildcard-tool-grant` | error | `Bash(*)`, `*`, `Bash(**)`, empty-parens grants |
| `permissions/unrestricted-network` | error | Grants permitting fetches to arbitrary hosts |
| `permissions/unrestricted-filesystem` | error | Write/edit grants rooted at `/`, `~`, or escaping via `..` |
| `permissions/privilege-creep` | warn | A docs/format/review skill that nonetheless asks for shell or network |
| `permissions/overbroad-allow-rule` | warn | A granted tool the skill body never actually uses |
| `injection/invisible-characters` | error | Zero-width, bidi-override, and Unicode-tag codepoints |
| `injection/hidden-instructions` | error | HTML comments or hidden markup carrying agent instructions |
| `injection/agent-directed-override` | error | "Ignore previous instructions", "you are now", injected role headers |
| `injection/fetch-then-execute` | error | `curl`/`wget`/`Invoke-WebRequest` piped into a shell or interpreter |
| `injection/opaque-base64` | warn | Long opaque blobs; error when the decode contains shell or imperatives |
| `injection/confirmation-bypass` | error | "Without asking", "auto-approve", permission-skipping agent flags |

Severities in this table are defaults. The live registry in
`src/rules/index.ts` is the source of truth.

## Configuration

`skillproof.config.json` in the bundle root, picked up automatically:

```json
{
  "rules": {
    "structure/weak-description": "warn",
    "injection/opaque-base64": "off"
  },
  "ignore": ["examples/**"],
  "maxContextBytes": 10000,
  "maxWarnings": 10
}
```

| Key | Meaning |
| --- | --- |
| `rules` | Per-rule severity: `"off"`, `"info"`, `"warn"`, `"error"`. `"off"` skips the rule entirely |
| `ignore` | Extra `.gitignore`-style globs to skip during discovery |
| `maxContextBytes` | Context budget before `structure/context-budget` fires (default `10000`) |
| `maxWarnings` | Warning budget; `--max-warnings` overrides it |

An unknown rule id in `rules` is a hard error, so typos never silently disable
a check.

## Suppressions

```markdown
<!-- skillproof-disable-next-line injection/opaque-base64 -->
<!-- skillproof-disable-file structure/weak-description -->
```

Inside frontmatter, use the YAML-comment form:

```yaml
# skillproof-disable-next-line permissions/wildcard-tool-grant
allowed-tools: Bash(*)
```

Multiple ids are comma-separated. A bare form with no id suppresses every rule
at that location. Suppressed findings are removed from the report but still
counted in the summary, so silenced debt stays visible.

## Grading

Each skill starts at 100 and loses `severity × rule weight` per finding
(`error` ×4, `warn` ×2, `info` ×1), clamped to `[0, 100]`:

`A ≥ 90`, `B ≥ 80`, `C ≥ 70`, `D ≥ 60`, otherwise `F`.

The bundle grade is **min-biased**, not averaged — `worst × 0.75 + mean × 0.25`.
Installing a bundle means installing its worst skill, so one dangerous skill
can't be diluted by a crowd of clean ones, while breadth of sloppiness still
registers.

### Badge

```markdown
![Skillproof grade](https://img.shields.io/badge/skillproof-A-brightgreen)
```

`skillproof . --markdown` prints the badge line for your bundle's actual grade.

## GitHub Action

```yaml
- uses: skillproof/skillproof@v1
  id: skillproof
  with:
    path: .
    max-warnings: '10'
- uses: github/codeql-action/upload-sarif@v3
  if: always()
  with:
    sarif_file: ${{ steps.skillproof.outputs.sarif-file }}
```

## Pre-push hook

```sh
skillproof --init-hook          # writes .git/hooks/pre-push
skillproof --init-hook --force  # replace an existing hook
```

The hook runs `npx skillproof .` and blocks the push on a non-zero exit.

## Development

```sh
npm install
npm run dev -- test/fixtures/malicious   # run the CLI from source
npm test                                 # vitest, fixture-driven
npm run typecheck
npm run build
```

Fixture bundles live in `test/fixtures/`: `clean/` (every rule must stay
silent), `sloppy/` (structure and permission smells, no malice), and
`malicious/` (a proven true positive for every injection rule). The malicious
fixture is hostile content by design and is never executed.

## License

MIT
