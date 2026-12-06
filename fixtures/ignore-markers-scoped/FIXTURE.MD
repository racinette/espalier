# ignore-markers-scoped

Pins [cli/lint/README.MD](../../docs/cli/lint/README.MD#ignoring-a-warning):
*"`unused_ignore` is reported only by a complete run … A scoped run still
applies markers and still reports `malformed_ignore` for files in scope."*

Running `lint src/a.ts`:

- **No false `unused_ignore`.** Line 3 of `src/a.ts` ignores `remote`, which
  the rule linting `src/b.ts` attaches to that line. `src/b.ts` is out of
  scope, so its rule does not run and nothing reports `remote`; the marker
  only looks unused. A rule may attach an issue to any path, so no scoped run
  can know which rules would have reported on a file, and none reports a
  marker unused.
- **Markers still apply.** `local`, reported by `src/a.ts`'s own rule, comes
  back with `ignored`.
- **Malformed markers are reported in scope only.** The one in `src/a.ts`
  is; the one in `src/b.ts` is not.

The complete run of the same repository ignores `remote` as well; the
`ignore-markers` fixture pins what a complete run reports as unused.
