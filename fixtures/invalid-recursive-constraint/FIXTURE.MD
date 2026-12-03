# A constraint's recursive placeholder before a recursive directory

Pins MATCHING.MD "Constraints beneath the contract": a constraint's
`[...name]` may follow `[name]+` in its path and never precede it, so
`routes/[...path]/[segment]+/endpoint.mjs` is rejected.
