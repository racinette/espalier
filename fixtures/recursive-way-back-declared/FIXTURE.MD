# Declarations beneath a child that leads back

Pins MATCHING.MD "Leading back to the contract" and INSTANCES.MD "Declaring
an instance at depth" where the path goes through a slot. A slot is declared
at its real path by its own segment, `instanceOf = "@[slot]"`, and an
instance of the contract beneath it by the contract's,
`app/dashboard/@analytics/settings/ESPALIER.mjs` with
`instanceOf = "[segment](0..)"`, which restates `page.tsx` and makes it
required. `@analytics` on the way is matched to the slot, so the settings page
captures `slot: "analytics"`, and `dashboard/` is a path directory.

`@[slot]` is abstract: `app/blog/[slug]/@x/` is `undeclared_instance`, with
the module to write in quotes. `@team` is declared optional; once a file is
beneath it, it needs its `default.tsx`, and once the settings page is gone the
declared instance lacks it.
