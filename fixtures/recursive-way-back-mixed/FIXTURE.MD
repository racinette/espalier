# A way back that takes `+` under a contract that reaches its parent

Pins MATCHING.MD "Leading back to the contract": a way back's repetition is
its own. `app/[segment](0..)/` reaches the directory holding it, so `app/` is
a level, and its slot `@[slot]/` leads back with `{segment}+`, so the slot is
not a level itself and the directories beneath it are.

`app/page.tsx` is the contract's at depth zero. In `app/dashboard/@a/` only
the slot's own `default.tsx` is declared, so a `page.tsx` there is
`unexpected_path`, while `app/dashboard/@a/x/page.tsx` is a level beneath the
slot, with `segment: ["dashboard", "@a", "x"]`. The slot's own file counts for
the level it is in, `app/dashboard/`.
