# ignore-markers

Pins [cli/lint/README.MD](../../docs/cli/lint/README.MD#ignoring-a-warning)
"Ignoring a warning", for a complete run. The one rule reports whatever a line
asks it to, so each case is the marker and the issue side by side; a third
argument, `fixed`, makes it emit `ignorable: false`.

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

- an error, though a marker names it; the marker is forbidden for it, and
  reported as the error `forbidden_ignore`, not as `unused_ignore`;
- of `soft, absent`, the unused `absent` alone is reported;
- a next-line marker naming `malformed_ignore` over a malformed marker: the
  built-in report stands, and the marker is forbidden for it;
- four malformed markers — no code, no reason, an empty reason, and a
  next-line marker with no reason — each reported on its line and column.

`stray.txt` is not declared; its file marker names `unexpected_path`, which
is reported there by espalier itself, so the marker is forbidden for it, with
`metadata.aimedAt` `built-in`: a built-in error is aimed at as a built-in.

`forbidden.ts` — what a rule forbids ignoring, each case with
`metadata.aimedAt` naming what the marker was aimed at:

- a warning and an info with `ignorable: false` under each form of marker:
  the file form naming two codes, the line form, and the next-line form. Each
  issue is reported, unignored and marked `(not ignorable)` in the human
  output, and each code the marker names is `forbidden_ignore`;
- two warnings with one code on one line, one ignorable and one not: the
  first is ignored, and the marker is still forbidden for the second;
- one marker naming four codes, each judged on its own: `used` is ignored,
  `stale` is `unused_ignore`, `locked` is forbidden as `unignorable` and
  `fatal` as an `error`;
- a line marker naming `unused_ignore` beside a stale code: the stale code is
  reported, and the marker is forbidden for that report;
- a line marker naming `forbidden_ignore` beside an error: the marker is
  forbidden for the error, and then for the report that says so. The rule
  emits the error with `ignorable: false`, which forbids recording
  it as debt and is reported with it;
- a file marker naming `forbidden_ignore`: that report always has a line,
  so nothing is reported at the file marker's site, and the code is stale,
  reported as `unused_ignore` like any other.

`notes.md` mentions markers in prose and opts out by naming both built-in
codes in a file marker: its `unused_ignore` and `malformed_ignore` reports
are returned with `ignored`, and not shown. Its last two lines aim a
next-line marker at a malformed one: the `malformed_ignore` is opted out, but
the `forbidden_ignore` about the marker naming it is not, since the opt-out
never covers that code. `quiet.md` opts out the same way
but has nothing malformed, so its `malformed_ignore` is itself unused, and
that report is shown.

`generated.md` carries the provenance header `build` writes, and a malformed
marker that is never reported, because such a file is not read for markers.

The human golden counts ignored issues in the summary and prints none of them.
