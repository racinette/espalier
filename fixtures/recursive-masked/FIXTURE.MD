# Recursive directory with a case style

Pins MATCHING.MD "The segment": a case style inside the brackets of
`[segment@kebab]+` constrains each step separately, and a directory the style
refuses is not a step, so what lies beneath it is `unexpected_path`, recognized
up to the last step reached. It also pins "How steps are matched": the
contract's dynamic child directory `'['[param@camel]']'/` shares no name with
a kebab-case step, so it is accepted, and `[userId]/` is that child, not a
step.
