# Espalier 0.13.0

A rule's warning or info can be ignored where it is reported, by a marker in
the file that states the reason: `espalier-ignore: code (reason)`. Errors
cannot be ignored. Generated layouts no longer mark required entries with ❗:
a named file or directory is required unless it is tagged `(optional)`.

Every generated document that showed ❗ changes, so `espalier build --check`
fails until `espalier build` is run. Review the upgrade instructions below.

## Ignoring a warning

A marker is plain text on a line of the file the issue is attached to, inside
whatever comment the file's language uses:

```ts
const legacy = fetchAll(); // espalier-ignore: unbatched_fetch (the old client batches internally)
```

| Marker | Ignores an issue with that code |
|---|---|
| `espalier-ignore: code (reason)` | reported on the marker's line |
| `espalier-ignore-next-line: code (reason)` | reported on the line below the marker |
| `espalier-ignore-file: code (reason)` | reported on the file without a line |

- **The reason is mandatory.** Several codes may be listed, separated by
  commas, before the one reason in parentheses.
- **Only a rule's `warning` or `info` can be ignored.** An error is never
  ignored, so a rule that must not be overruled at the site reports an error.
  Built-in issues are not ignorable either.
- **The file form covers only issues with no line.** A warning reported on
  line 12 needs a marker on line 12 or 11.
- **An ignored issue still counts as reported.** `human` output hides it and
  adds a count to the summary: `1 error, 2 warnings, 3 ignored`. `jsonl` and
  the API keep the issue, with an `ignored` field holding the marker's reason
  and line. Exit codes are unchanged.
- **Markers work in governed files.** `lint` reads them from the snapshot of
  governed files it already holds. An issue on a directory, on a missing path
  or on an ungoverned file cannot be ignored, and a file `espalier build`
  wrote is not read for markers.

### Markers are checked

Two built-in warnings are new:

- `malformed_ignore`: a marker's name and colon are there, but no code, no
  reason or an empty reason follows. It ignores nothing.
- `unused_ignore`: a marker names a code for which it ignored nothing. The
  message says so when an error or a built-in issue with that code was
  reported at the site. It is reported only by a complete run, with no path
  arguments and no `--rule`.

Detection is textual, so a file that only mentions a marker, such as a page
documenting them or a test writing one into a string, is reported. Such a
file opts out with a file marker naming the two codes:

```md
<!-- espalier-ignore-file: unused_ignore, malformed_ignore (this page documents the markers) -->
```

An opt-out that silences nothing is itself reported, and that report cannot
be silenced.

`espalier help lint`, "Ignoring a warning", is the specification.

## Required by default in generated layouts

```text
src/
├─ cli.ts      the command line
├─ lint.ts     running the rules
└─ notes.md    developer notes (optional)
```

- ❗ is gone from layouts and from their legend.
- A named file, named directory instance or declared level that the rule tree
  declares `optional` is tagged `(optional)`, last inside its parentheses:
  `(literal name, optional)`.
- The legend gains "A named file or directory must exist unless it is tagged
  `(optional)`." in a document whose layout tags something.
- Placeholder entries, plain directories and ways back are never tagged;
  their counts already say whether they may be absent.
- `explain --format jsonl` gains `optional: true` on such layout entries. `required` is
  unchanged.

## Smaller changes

- `lint` holds each espalier's issues until its checks finish, since whether a
  marker was used is known only then. `human` and `jsonl` output therefore
  arrive per espalier rather than issue by issue. If a run fails partway,
  the issues found so far are still printed.
- The authoring guide `init` copies to the espalier root describes the
  markers.

## Upgrading from 0.12.0

1. Install `espalier@0.13.0`. No migration is needed; `espalier migrate`
   has nothing to do.
2. Run `espalier build` and commit the regenerated guidance.
3. Run `espalier lint`. A governed file that already holds the text
   `espalier-ignore:`, `espalier-ignore-next-line:` or `espalier-ignore-file:`
   is now read for markers and may report `malformed_ignore` or
   `unused_ignore`. Fix the marker, or opt the file out as shown above.
4. If a tool reads `lint --format jsonl` and counts warnings, skip issues
   that carry `ignored`.
5. If a tool reads generated layouts or `explain` output for ❗, read
   `required` and `optional` from `explain --format jsonl` instead.

Full changes: https://github.com/racinette/espalier/compare/v0.12.0...v0.13.0
