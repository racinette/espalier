# Authoring

How to write a rule module.

`espalier init` writes the compact contract agents load to `espalier/AGENTS.MD`,
so an agent editing the tree picks it up by directory convention. Nested
`AGENTS.MD` files are the project's: local notes for that family of rules, not
a second copy of the contract. The shipped source is `authoring/AGENTS.MD`.
[`espalier migrate`](cli/migrate/README.MD) replaces the root copy while it is
still the marked shipped text, and only when `skip` would actually skip
`AGENTS.MD`. A customized file — sentinel removed — is left alone.
[`espalier build`](cli/build/README.MD#the-rules-map) keeps it current, and writes
[the map of which rules may change](APPROVAL.MD#the-rules-map) at its top, in a
customized file too.

The contract is the advice. This page is the route to it.

It opens with what an espalier is and how to agree on architectural changes,
including placement and enforcement boundaries. It lists what is free where rules
need approval and what is not, and says that a rule that is free to change takes
changes the task implies and proposals for open designs, that files marked as needing
approval stay as they are, that a `beforeRelease` holds what is released, and what a project on a base may add.
See [APPROVAL.MD](APPROVAL.MD) and [RELEASES.MD](RELEASES.MD). It then introduces the three
kinds of rule: structural, per-file, and aggregate. How each kind is written in
the tree comes after that. Four plain questions check that the sentence was
filed under the right kind.
The contract presents a filename extension and `targets` as alternative ways
to select files for either kind of constraint. A filename extension is exact;
`targets` uses glob matching. Selection does not pick whether the check runs
per file or over a group.

Read the reference for this CLI with `espalier help types`,
`espalier help matching`, `espalier help instances`, and `espalier help api`.
`espalier help` lists every page. If the contract's example obligations are not enough,
`espalier examples --help` lists the example projects packed with this
version. `espalier examples <name>` locates one;
`espalier examples <name> --copy <directory>` copies it into a new directory.
The complete contracts are [TYPES.MD](TYPES.MD), [MATCHING.MD](MATCHING.MD),
[INSTANCES.MD](INSTANCES.MD), and [API.MD](API.MD).

## Worked example

`espalier examples authoring-corpus` is one connected example: a structural
owner, a per-file well-formedness constraint, and an aggregate over mix and
averages. The SQL-suite shape — share of mutations, mean depth, mean arity —
on toy JSON, so the difference between one file and the set is visible without
a language toolchain.

The helper in that tree parses a string it was given. It does not remember
repository contents. Generated `AGENTS.MD` files in the tree are the
presentation of those rules.

`espalier examples compiler-addon` shows preparation of governed inputs once
per project, compiler services owned per worker, lazy reuse, and explicit
disposal in small rule-body tests. Its README and executable tests are the complete recipe;
see [CONFIG.MD](CONFIG.MD#addons) for the resource contract.

The contract's **Adapting examples** section distinguishes mechanisms worth
copying from vocabulary, module size, state ownership, and demonstration-domain
requirements. The compiler example's `model.ts` exports related operations
together, while `shared/[name].ts` is a dynamic collection. Its README also
describes profiling an actual adopter's rules rather than treating a toy tree
as performance evidence.

The compact contract `init` vendors is `authoring/AGENTS.MD`. That file
and `espalier/AGENTS.MD` are the same text around the map. Policy, helpers, and shared analysis
are stated there rather than restated here.
