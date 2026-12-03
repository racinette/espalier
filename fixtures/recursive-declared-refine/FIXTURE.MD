# What a declaration at depth changes

Pins INSTANCES.MD "Declaring an instance at depth" and "Directories on the
way". `referrals/` restates the contract's optional `present.ts` without
`optional`, which makes it required there, and adds a check to `route.ts`
that runs beside the contract's. `referrals/hops/` is declared inside it and
inherits nothing from it: its `present.ts` stays optional and only the
contract's check runs on its `route.ts`. `archive/` is declared optional and
absent. `markets/` has a directory module with a description and nothing
structural beneath it, so it is a path directory: `markets/btc/` is an
instance of the contract, and the constraint beneath `markets/` selects
among the files the contract owns there. `health/` holds a structural rule
module of its own, so it is independent: it owns its subtree, and the
contract does not reach beneath it.
