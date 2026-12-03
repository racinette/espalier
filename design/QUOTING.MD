# Quoted literals

Writing a syntax character as text in a rule-tree name, with single quotes, in
place of the `literalName` export. It is built, and specified in
[docs/MATCHING.MD](../docs/MATCHING.MD#literal-names); the migration is in
[docs/cli/migrate/README.MD](../docs/cli/migrate/README.MD).
[RECURSION.MD](RECURSION.MD) relies on it.

What remains is a gap in the migration.

## Apostrophes in names written before quoting

A rule-tree name that held an apostrophe before quoting existed is now read as
quoted text. `espalier migrate` cannot always tell the two apart, because the
tree records no version: `rock'n'roll` is a valid spelling of `rocknroll`.

Migration rewrites a name only when its quotes cannot be read as quotes: one
with no partner, an empty pair, or a quote inside brackets or braces. A name
whose quotes read correctly and enclose nothing that needed quoting is left
as it is and reported with a warning, since running the migration twice must
change nothing.

A constraint's leaf rejects quotes, so a constraint named with an apostrophe
can no longer be written. Migration leaves it, and lint reports
`malformed_constraint_leaf`.

## Open

- Whether the warned case needs more than a warning. An old `rock'n'roll`
  silently governs `rocknroll` until its author reads the warning.
- A group declaration whose contract's name held an apostrophe can be quoted
  differently from its contract after migration.
