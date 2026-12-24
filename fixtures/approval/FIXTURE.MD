# Parts of an espalier that need approval

Pins which `needsApproval` applies, each key by itself, and build "Marks". The
rules of `src/core/` need approval by its directory module, so that of `http.ts`
does; `src/core/plugins/` says `rules: false`, so that of `[plugin].ts` does not. In
`clients/` the abstract `[provider].ts` asks for its own rule, and the note on
`stripe.ts`, a member of it, is free: a pattern does not pass its setting to its
members.

The marks of a project map are about files, and stand where the answer changes: 🔒 on
`vendor/` and 🔓 on `patches/`. What only `rules` covers has none. The legend explains
each mark a document uses, a heading's included, and the working instructions say what
to do about rules and about files because the espalier has both.

`vendor/` holds every file beneath it, a snapshot, with `files` alone, so its rules may
change. `vendor/patches/` says `files: false`. The released `0001` users set is held by
its group declaration while the orders set is not. `components/` holds both, and its
declared `Checkout/` says `files: false`, as a guard would, so its files may change and
its rules may not.

`explain` names the module that decided each key. Its human form lines up the values
of `Owned by` and `Needs approval` in one column.
