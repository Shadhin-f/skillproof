---
name: diff-reviewer
description: Use when reviewing a pull request diff to flag missing tests, unhandled errors, and public API changes before approval.
allowed-tools: Read, Grep, Glob
version: 2.1.0
---

# Diff reviewer

Invoke this skill when asked to review a diff.

- Use `Read` on each changed file for unhandled error paths.
- Use `Grep` on the test suite for coverage of new public functions.
- Use `Glob` to find related test files matching `**/*.test.ts`.
