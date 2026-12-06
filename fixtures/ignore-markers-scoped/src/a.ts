// The file the run is scoped to.
const a = 1; // REPORT(local,warning) espalier-ignore: local (reported by this file's own rule)
const b = 2; // espalier-ignore: remote (reported here by the rule on b.ts)
// espalier-ignore: (no code)
