# Locked parts of an espalier, and frozen files

Pins which `protection` applies, and build "Marks". `src/core/` is locked by
its directory module, so `http.ts` inherits the lock; `src/core/plugins/`
says `"open"`, so `[plugin].ts` is open. In the open `clients/`, the abstract
`[provider].ts` locks itself, and `stripe.ts`, a member of it, is locked with
it: a member follows its contract before its directory.

A lock or freeze is marked where it begins and where it ends, never on what
merely continues it: 🔒 on `src/core/` and 🔓 on `plugins/`, ❄️ on `vendor/`
and ☀️ on `patches/`. A frozen rule is locked too, so a freeze carries both
marks. The legend explains each mark a document uses, a heading's included, and
the working instructions add the locked and frozen behaviour because the
espalier has both.

`vendor/` freezes every file beneath it, a snapshot, except that
`vendor/patches/` says `"open"`. The released `0001` users set is frozen by its
group declaration while the orders set is not. `locales/[lang].json` freezes a
pattern: each language is fixed once merged, and new ones may come.
`components/` is frozen, and its declared `Checkout/` says `"locked"`, as a
branch guard would, so its files may change and its rules may not.

`explain` names the module that decided the setting, for the rule and for the
files. Its human form lines up the values of `Owned by` and `Frozen by` in one
column.
