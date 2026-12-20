# invalid: a group declaration rewrites a mask

The rule's step is `[step=00]`. The declaration of set `01` writes
`[step=0+]`, a different mask. Whether one mask admits only what another
does is not something espalier decides, so a declaration writes a mask or a
case style exactly as its rule does, or leaves the placeholder bare, as `kind`
is here.

Pins: INSTANCES.MD "Narrowing a group".
