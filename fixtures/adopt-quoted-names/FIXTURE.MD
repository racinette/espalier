# adopt: a real name holding brackets or a quote is declared quoted

`pages/[id].tsx` is a file whose name holds brackets, as a Next.js pages
router names its dynamic page, and `pages/O'Brien.md` one whose name holds an
apostrophe. Each is kept at its own name, and a rule-tree name reads brackets
as placeholders and a quote as the start of quoted text, so `adopt` declares
them quoted: `'[id]'.tsx.mjs` and `'O''Brien'.md.mjs`. Declared unquoted, the
first would be a pattern admitting every `.tsx` file and the second would not
compile.

Pins: cli/adopt/README.MD "Inference" and MATCHING.MD "Literal names".
