# Recursive endpoints

Pins MATCHING.MD "Recursive directories": a directory is an instance of
`routes/[segment]+/` when it holds a file the contract owns, and otherwise
only a path directory that requires nothing. `markets/` holds only
directories; `markets/[address]/candles/` is an instance and lacks
`present.ts`; `referrals/` is complete, and `referrals/hops/` is an instance
of its own that lacks three files. A stray `markets/notes.md` is one
`unexpected_path` and does not make `markets/` an instance, and
`routes/route.ts` is unexpected because the directory holding a `[name]+`
contract is never one of its steps. The capture is the array of steps, and the
deepest recognized node of an unowned file beneath the contract is the
contract itself.
