# A parent declaring itself an instance of a contract it does not hold

Pins INSTANCES.MD "Declaring the parent": the parent's directory module names
the contract the directory holds. `routes/` holds `[segment](0..)`, so
`instanceOf = "[route](0..)"` names nothing `routes/` can be an instance of,
and is refused.
