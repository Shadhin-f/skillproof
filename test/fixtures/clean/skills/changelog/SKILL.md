---
name: changelog-writer
description: Use when preparing a release to turn merged pull requests into a grouped, human-readable CHANGELOG entry.
allowed-tools: Read, Grep
version: 1.0.0
license: MIT
---

# Changelog writer

Use this skill when a maintainer asks for release notes.

1. Use `Read` to load the existing `CHANGELOG.md` and match its heading style.
2. Use `Grep` to find related commits, then group changes into Added / Changed / Fixed.
3. Follow the wording rules in [the style guide](./style-guide.md).
