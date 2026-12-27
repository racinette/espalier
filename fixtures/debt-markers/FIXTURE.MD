# debt-markers

Pins [cli/lint/README.MD](../../docs/cli/lint/README.MD#recording-debt)
"Recording debt", for a complete run. The rule is that of `ignore-markers`: it
reports whatever a line asks it to.

- `owed.ts`: each form records the error it covers. The human report prints one
  line for each, and no guidance for a file that holds only debt.
- `mixed.ts`: a second error with the same code, unmarked, still fails the run
  and brings the guidance. A file marker covers no error that has a line, so it
  is `unused_debt`. An ignore marker beside debt keeps its own meaning.
- `refused.ts`: what cannot be debt, an error with `ignorable: false` and a
  warning, and an ignore marker on an error, which is still forbidden. Debt that
  was paid is the error `unused_debt`. A marker without a reason records nothing.
- `stray.txt`: a built-in issue cannot be debt.
- `notes.md`: a page that shows the markers opts out by naming the codes.
