# invalid: an optional rule declares a file `ignoreFiles` names

`.customignore` is named in `ignoreFiles`, so it is configuration the run
reads and is invisible unconditionally. `.customignore.mjs` declares it
anyway. Optional, the rule reports nothing about a missing file, so a fix
that only refused required rules passes this one quietly; the rule would
still promise a check that never runs, and espalier refuses to start.

Pins: CONFIG.MD "What is ignored without being configured".
