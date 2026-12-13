# Espalier 0.15.1

One fix: `espalier lint` no longer cuts its report short when the reader of a
piped stdout or stderr is slower than the run. Nothing else changes: no
rule-module exports, configuration, matching or generated guidance.

## A slow reader delays the run and receives the whole report

When `lint` wrote a report larger than the pipe buffer (64 KB on Linux) to a
pipe whose reader had not caught up, the run stopped partway. This has been
possible since 0.8.0, when `lint` began running rules in workers: starting a
worker leaves a piped standard stream non-blocking, so a write to a full pipe
failed instead of waiting.

What the reader saw depended on how the report's bytes fell in the pipe:

- **A report cut at a line boundary, ending in a failure.** The run exited 2
  with nothing on stderr, and the last line received was an `internal_error`
  failure naming `EAGAIN`. With `--format jsonl` every line still parsed.
- **A report cut at a line boundary, with exit code 1.** When the failure line
  did not fit either, the run crashed with a Node stack trace on stderr and
  exit code 1, the same code as a run that found errors.

`lint` now waits for the reader. The report is complete, stderr is empty, and
the exit code reports the result, however slow the reader is. A write larger
than the room left in the pipe is also completed, where it could have been cut
mid-line.

A reader that leaves early, as `head` does, still ends the output and not the
run. `--out <file>` was never affected.

## Upgrading from 0.15.0

```bash
npm install --save-exact espalier@0.15.1
npx espalier lint
npx espalier build --check
```

No migration is needed. A consumer that read the piped report through
`--out <file>` to work around this can read stdout again.

Full changes: https://github.com/racinette/espalier/compare/v0.15.0...v0.15.1
