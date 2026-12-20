# invalid: a group declaration lists a name its rule does not admit

The rule admits the kinds `schema` and `tables`. The declaration of set `01`
narrows `kind` to a list that also names `views`. A declaration narrows its
rule and never widens it, since a file of kind `views` would not be the
rule's at all, so the espalier does not compile.

Pins: INSTANCES.MD "Narrowing a group".
