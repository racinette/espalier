// The file the run is scoped to.
const a = 1; // REPORT(local,warning) espalier-ignore: local (reported by this file's own rule)
const b = 2; // espalier-ignore: remote (reported here by the rule on b.ts)
// espalier-ignore: (no code)
const c = 3; // REPORT(pinned,warning,fixed) espalier-ignore: pinned, stale (one forbidden, one only looks stale)
const d = 4; // REPORT(fatal,error) espalier-ignore: fatal (an error)
// espalier-ignore-file: forbidden_ignore (stale, which a scoped run cannot say)
// ELSEWHERE(src/b.ts,5,shared,fixed)
