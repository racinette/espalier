# An abstract contract that reaches its parent

Pins INSTANCES.MD "Abstract contracts at depth": the parent of a
`[segment](0..)` contract is a level of it with no directory of its own to
declare it in, so `abstract` on such a contract is refused until that is
decided.
