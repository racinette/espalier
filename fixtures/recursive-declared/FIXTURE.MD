# Declared instances of a recursive directory

Pins the worked example of INSTANCES.MD "Declaring an instance at depth" and
"Abstract contracts at depth". `routes/[segment]+/` is abstract.

`markets/'[address]'/candles/` is declared at its own path, with the
bracketed directory on the way in quotes: it is a declared instance, and lacks
`present.ts`. `markets/` is a path directory and requires nothing; a stray
`markets/notes.md` does not change that. `referrals/` is declared and
complete. `referrals/hops/route.ts` is owned, and `hops/` is an undeclared
instance that lacks three files.

`markets/[address]/trades/` is complete and undeclared; its message names the
module to write with `'[address]'` quoted. `markets/'[address]'/` has a
directory module of its own, a description, which declares no membership:
once the contract's files occupy it, it is an undeclared instance too.

Once `referrals/` is gone, its declaration still requires it:
`missing_required_directory`. `routes/route.ts` is unexpected, since under
`[segment]+` the parent is never an instance.
