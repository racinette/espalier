// What a marker cannot ignore, and markers that ignore nothing.
const a = 1; // REPORT(hard,error) espalier-ignore: hard (an error is not negotiable)
const b = 2; // REPORT(soft,warning) espalier-ignore: soft, absent (one of these is reported here)
// espalier-ignore-next-line: malformed_ignore (only a file marker can name this)
// espalier-ignore: (no code)
// espalier-ignore: soft
// espalier-ignore-file: soft ()
// espalier-ignore-next-line: soft
