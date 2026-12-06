// Each form ignoring a warning or info at its own site.
const a = 1; // REPORT(style,warning) espalier-ignore: style (kept for the legacy parser)
// espalier-ignore-next-line: noisy (the table below is generated)
const b = 2; // REPORT(noisy,info)
// espalier-ignore-file: whole (this file predates the rule) FILEREPORT(whole,warning)
const c = 3; // REPORT(whole,warning)
const d = 4; // REPORT(first,warning) REPORT(second,info) espalier-ignore: first, second (both are expected here)
// espalier-ignore: third (one) espalier-ignore-next-line: fourth, fourth (two, with (nested) parentheses)
const e = 5; // REPORT(fourth,warning)
