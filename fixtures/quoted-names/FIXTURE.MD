# Quoted names

Pins MATCHING.MD "Literal names". A Next.js-shaped tree: `app/'[slug]'/` is a
directory whose name is `[slug]`, quoted in the rule tree and specialized as
an instance of the `[route]/` pattern beside it, so it inherits the page and
makes the optional loading state required. `pages/'[id]'.tsx` declares a file
whose name is `[id].tsx`, `notes/'O''Brien'.md` one whose name holds an
apostrophe, and `drafts/'{draft}'/` a directory named in braces, whose
computed guidance sees its `pattern` as authored and its `path` as the
repository holds it.

Pins that a wholly quoted node is static: it owns its path ahead of the
dynamic sibling, its files are required by default, and it reports no capture
of its own, while the inherited `[route]` rule still sees `route = "[slug]"`.
Its `pattern` keeps the quotes as authored, and its document is written where
the repository holds the directory. The map shows it without quotes and marks
it `literal name`. `notes/'[todo]'.md` is an optional literal name with no
file, which lint accepts; its line reads `(literal name, optional)`, one pair
of parentheses with `optional` last, and the legend says once that a named
file must exist unless it is tagged `(optional)`. A quoted `[lang=a+].tsx` is a name, not a mask, so its
document explains no mask.

Pins that quotes beside a placeholder make a pattern with literal brackets:
`routes/'['[param@camel]']'/` captures `post` from `[post]`, and
`routes/'[...'[rest@camel]']'/` is a structural directory, not a recursive
placeholder, capturing `path` from `[...path]`. The map shows both as
authored, and the legend explains quotes once.

`routes/'['[param@camel]']'/` exports `referenceImplementation =
"routes/[post]"`, a directory it matches, written without its trailing slash:
its section prints "Reference implementation: routes/[post]/", and the
legend's quoting note says the pattern is a directory named with real
brackets, such as `[post]`.
