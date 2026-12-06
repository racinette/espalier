# ignore-markers-scoped

Pins [cli/lint/README.MD](../../docs/cli/lint/README.MD#ignoring-a-warning):
*"`unused_ignore` is reported only by a complete run … A scoped run still
applies markers, still reports `malformed_ignore` for files in scope, and
still reports `forbidden_ignore`."*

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
- **Forbidden markers are reported.** Line 5 of `src/a.ts` names `pinned`,
  which its rule reports with `ignorable: false`, and line 6 names `fatal`,
  an error: both issues were reported by this run, so both markers are
  `forbidden_ignore`, and the run exits 1. The `stale` code beside `pinned`
  is not reported: this run is not complete, so it cannot call a code stale.
- **Wherever the issue lands.** The rule on `src/a.ts` attaches `shared`,
  not ignorable, to line 5 of `src/b.ts`, which is out of scope. The issue
  was reported, so the marker there is `forbidden_ignore` too.
- **A marker whose issue was not reported is not judged.** Line 3 of
  `src/b.ts` names `pinned`, which its own rule would report with
  `ignorable: false`, but that rule does not run, so nothing is said of it.
- **A file marker naming `forbidden_ignore` is stale, and only a complete
  run says so.** A `forbidden_ignore` report always has a line, so nothing
  is reported at a file marker's site; the ones in `src/a.ts` and `src/b.ts`
  are not reported by this run.

The complete run of the same repository ignores `remote` as well; the
`ignore-markers` fixture pins what a complete run reports as unused.
