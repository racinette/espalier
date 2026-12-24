# Locked parts of an espalier, and frozen files

Pins which `protection` applies, and build "Marks". `src/core/` is locked by
its directory module, so `http.ts` inherits the lock; `src/core/plugins/`
says `"open"`, so `[plugin].ts` is open. In the open `clients/`, the abstract
`[provider].ts` locks itself, and the note on `stripe.ts`, a member of it, is
open: a pattern does not pass its setting to its members.

A freeze is marked where it begins and where it ends, never on what merely
continues it: ❄️ on `vendor/` and ☀️ on `patches/`. A lock has no mark. The
legend explains each mark a document uses, a heading's included, and the working
instructions add the locked, frozen and append-only behaviour because the espalier
has all three.

`vendor/` freezes every file beneath it, a snapshot, except that
`vendor/patches/` says `"open"`. The released `0001` users set is frozen by its
group declaration while the orders set is not. `locales/[lang].json` is
append-only, which its row says, and the grouping of `themes/` in its section.
`components/` is frozen, and its declared `Checkout/` says `"locked"`, as a
branch guard would, so its files may change and its rules may not.

`explain` names the module that decided the setting, for the rule and for the
files. Its human form lines up the values of `Owned by` and `Frozen by` in one
column.
