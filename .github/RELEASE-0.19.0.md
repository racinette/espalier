# Espalier 0.19.0

An error a rule reports can be recorded as debt where it is reported: it stays
in the report and no longer fails the run. `lint --base` asks for approval of what
is added. Human reports print each rule's guidance once, and every command answers `--help`.

An issue with severity `error` can now be one that does not fail `lint`. Anything that
reads `jsonl` or `check()` and counts errors needs a change: see
[Upgrading](#upgrading).

## Recording debt

A new rule often finds breaches that are real and cannot all be fixed at once.
Until now such a rule needed a list of exceptions of its own, and a check that the
list was not stale. A marker at the site replaces both:

```ts
import { operators } from "../query/operators.js"; // espalier-debt: import_against_direction (moves below the catalog in the split)
```

| Marker | Records an error with that code |
|---|---|
| `espalier-debt: code (reason)` | reported on the marker's line |
| `espalier-debt-next-line: code (reason)` | reported on the line below the marker |
| `espalier-debt-file: code (reason)` | reported on the file without a line |

- **Debt is shown and counted.** `human` output prints it on one line with its reason,
  without guidance, and the summary ends `2 errors, 14 debts`.
- **A breach without a marker still fails the run**, in the same file too.
- **Paid debt must go.** A marker whose error is gone is `unused_debt`, an error,
  reported by a complete run.
- **Adding debt needs approval.** `lint --base` reports new debt as `debt_added`,
  which is `approvable`, whatever `needsApproval` says. Removing it is free. Debt is compared
  for each file and code, so moving a line adds none, and moving it to another file does.
  Without `--base` nothing tells new debt from old, so use it in CI.
- **A rule can refuse it** with `ignorable: false`, which until now did nothing on an error.
- **Only errors of a rule's `lint` can be debt.** On a warning, a built-in issue or a
  finding of a `beforeRelease`, the marker is `forbidden_debt`, an error. A marker
  without a code or a reason is `malformed_debt`, a warning.

See "Recording debt" in `espalier help lint`.

## Shorter human reports

A rule's guidance is printed in full under the first path it reports on. Later paths
name that one: `Guidance (a client): printed above, under clients/a.ts`. `jsonl`
still carries it on every issue.

## `--help` after a command

`espalier lint --help` failed with "Unknown option". Every command now prints its own
part of the synopsis. For `create`, `--help` stands in place of the path.

## Upgrading

1. No configuration changes, and generated guidance is the same.
2. Where a script counts errors in `jsonl` or `check()`, leave out issues with a `debt`
   field, and those with an `ignored` field. A commit gate that allows approvable
   findings becomes:

   ```bash
   jq -e -s 'all(.[]; .kind != "failure" and (.severity != "error" or .approvable or .debt or .ignored))' /tmp/findings.jsonl
   ```

3. Text of the form `espalier-debt:` in a governed file is now read as a marker. A page that
   only mentions it opts out with an `espalier-ignore-file` marker naming `unused_debt`,
   `malformed_debt`, or both.
4. An error that a rule emits with `ignorable: false` now carries that field, and ends with
   `(not ignorable)` in `human` output.
5. Exception lists kept in rules go on working. To move one, delete it with its check for
   stale entries, and mark what `lint` then reports.

<!-- espalier-ignore-file: unused_debt, malformed_debt (these notes show the markers) -->
