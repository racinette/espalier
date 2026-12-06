# ignore-markers

Pins [cli/lint/README.MD](../../docs/cli/lint/README.MD#ignoring-a-warning)
"Ignoring a warning", for a complete run. The one rule reports whatever a line
asks it to, so each case is the marker and the issue side by side.

`suppressed.ts` — every form ignoring what it covers:

- the line form on its own line, the next-line form above, and the file form
  on the issue with no line;
- a warning on line 6 with the same code as the file marker is **not**
  ignored: the file form covers only issues without a line;
- an `info` is ignored like a warning;
- one marker naming two codes ignores both;
- two markers on one line each run to the next, a code listed twice counts
  once, and a reason may hold parentheses. The first of those two markers,
  `third`, ignored nothing and is reported as `unused_ignore`.

`reported.ts` — what is not ignored:

- an error, though a marker names it; the marker is unused, and the message
  says errors cannot be ignored;
- of `soft, absent`, the unused `absent` alone is reported;
- a next-line marker naming `malformed_ignore` over a malformed marker: the
  built-in report stands, and the marker is unused because only a file marker
  can name that code;
- four malformed markers — no code, no reason, an empty reason, and a
  next-line marker with no reason — each reported on its line and column.

`stray.txt` is not declared; its file marker names `unexpected_path`, which
is a built-in error, so it is unused with the errors message.

`notes.md` mentions markers in prose and opts out by naming both built-in
codes in a file marker: its `unused_ignore` and `malformed_ignore` reports
are returned with `ignored`, and not shown. `quiet.md` opts out the same way
but has nothing malformed, so its `malformed_ignore` is itself unused, and
that report is shown.

`generated.md` carries the provenance header `build` writes, and a malformed
marker that is never reported, because such a file is not read for markers.

The human golden counts ignored issues in the summary and prints none of them.
