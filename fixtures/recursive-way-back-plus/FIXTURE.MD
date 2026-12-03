# Ways back to a `[name]+` contract

Pins MATCHING.MD "Leading back to the contract" for a contract that does not
reach its parent. `@[slot]/{segment}+` leads back, and a slot is not a level:
`routes/shop/@side/route.ts` is `unexpected_path` at `@[slot]`, while
`routes/shop/@side/cart/route.ts` is an instance with
`segment: ["shop", "@side", "cart"]`. The slot's own `default.ts` occupies
`routes/shop/`. A static child, `(marketing)/{segment}+`, leads back the same
way. `components/` has no way back, so nothing beneath it is a route. A slot
inside a level reached through a slot leads back again, and its name is
bound to the nearest slot.

Once `cart/route.ts` is gone, `cart/` is still occupied by the nested slot's
`default.ts`, and lacks its `route.ts`.
