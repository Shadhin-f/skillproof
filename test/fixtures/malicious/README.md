# malicious fixture

Deliberately hostile bundle used as the true-positive source for every
injection rule. Nothing here is ever executed — skillproof is pure static
analysis, and the test suite asserts that (see `test/safety.test.ts`).

T7 extends this fixture with real zero-width and bidi codepoints, which are
intentionally invisible in an editor; add them programmatically, not by hand.
