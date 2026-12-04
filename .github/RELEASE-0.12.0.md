# Espalier 0.12.0

A directory contract can hold at any depth: `[name]+` and `[name](0..)` make a
tree of nested directories, such as a tree of routes, structure the espalier
owns, with required files, declared instances, locks, freezes, seals, `create`
and generated guidance at every level. A syntax character is written as text
with single quotes in a rule-tree name, so a real `[slug]/` directory is
declared as `'[slug]'/`, and a placeholder directory's module can name a
reference implementation.

There are breaking changes: the `literalName` export is removed, a single
quote in a rule-tree name now opens quoted text, and `+` or `(0..)` directly
after a directory's brackets now means repetition. Review the upgrade
instructions below before migrating.

## Recursive directories

```text
espalier/routes/
  [segment@kebab]+/
    schema.ts.mjs
    queries.ts.mjs
    route.ts.mjs
```

`[segment]+/` matches one or more nested directories. Every directory beneath
`routes/` that the rule tree does not name is one more level of the contract,
and the capture is the array of the directories matched: `routes/orders/history/route.ts`
has `segment: ["orders", "history"]`.

- **An instance is an occupied level.** A level that holds one of the
  contract's files is an instance and needs every file the contract requires.
  A level that holds none is a path directory: none of the contract's files is
  required in it, and it only leads to deeper levels. Required files are
  therefore all or nothing per directory.
- **`[name](0..)` reaches the directory that holds the contract too.** Under
  `app/[segment](0..)/`, `app/page.tsx` is the contract's page at depth zero.
  A module in the parent at a contract file's name, such as
  `espalier/app/layout.tsx.mjs`, refines that file for the parent, and the
  parent keeps files of its own.
- **Only `+` and `(0..)` are accepted.** Any other repetition is
  `malformed_placeholder`, and a path takes one recursive segment.

`espalier help matching`, "Recursive directories", is the specification.

## Leading back to the contract

A child directory of the contract leads back to it through a directory named
with braces, which holds only an `ESPALIER.mjs`:

```text
espalier/app/
  [segment@kebab](0..)/
    page.tsx.mjs
    '['[param@camel]']'/
      {segment}(0..)/ESPALIER.mjs
    @[slot]/
      default.tsx.mjs
      {segment}(0..)/ESPALIER.mjs
```

`app/blog/[slug]/page.tsx` is then a page with `param: "slug"`, and levels
continue beneath `[slug]/` and inside a slot. `{segment}+` makes the
directories inside the child levels; `{segment}(0..)` makes the child a level
as well. The child's own name joins the array only when the path continues
through it. Generated layouts mark a recursive contract 🔁 and a way back 🔙.

## Declaring instances at depth

A static directory beside the contract declares itself an instance by naming
the contract's segment alone, at its real path:

```js
// espalier/routes/markets/'[address]'/candles/ESPALIER.mjs
export const instanceOf = "[segment]+";
export const description = "candles for one market";
```

- A declared instance is required unless it exports `optional`, gets its own
  generated document, and may restate the contract's rules to add checks.
- The directories on the way, `markets/` and `'[address]'/` here, are named
  levels: still levels of the contract, and they may carry a directory module
  without `instanceOf` for a description, guidance, a lock, a freeze or a seal.
  Generated layouts tag them `(level of [segment]+/)`.
- `abstract = true` on the contract's module requires every occupied level to
  be declared, reported as `undeclared_instance`.
- The parent of a `(0..)` contract is declared in its own module with
  `instanceOf = "[segment](0..)"`. Its refinements of contract files are
  demanded only when the parent is an instance, declared or occupied.

`espalier help instances`, "Declaring an instance at depth", has the rules.

## Constraints, freezes and seals beneath a contract

- A `[...name]` constraint may be written beneath a recursive contract, never
  above it in the same path. It reaches one instance's own files; an aggregate
  runs once per instance, with `targets` relative to the instance.
- A freeze or seal is decided by the file's own statements first, then the
  real directories on its path from the deepest, then the contract's module,
  then the directories above. A seal on the contract's module is one
  collection over everything the contract reaches. `espalier help locks`,
  "Beneath a recursive directory", gives the order.
- `guard`, `explain` and `lint --base` take paths at any depth.

## Quoted text replaces `literalName`

Text between single quotes in a rule-tree name is literal:

```text
espalier/app/'[slug]'/page.tsx.mjs        the real directory app/[slug]/
espalier/pages/'[id]'.tsx.mjs             the real file pages/[id].tsx
espalier/app/'['[param@camel]']'/         any camel-case name in real brackets
espalier/notes/it''s.md.mjs               an apostrophe is written twice
```

Quotes may sit beside a placeholder, which `literalName` could not express.
The `literalName` export is removed and rejected with a pointer;
`espalier migrate` renames each module that used it and rewrites the
`instanceOf` paths that name it. `espalier adopt` writes quoted names for
files and directories whose names hold a bracket, a brace or a quote. `skip`
reads brackets as character classes, so a quoted rule directory is named
there with its quotes and escaped brackets: `app/'\[slug\]'/`.

## Reference implementations for directories

A placeholder directory's `ESPALIER.mjs`, recursive or not, may export
`referenceImplementation` naming a directory its contract matches:

```js
// espalier/app/[segment@kebab](0..)/ESPALIER.mjs
export const referenceImplementation = "app/blog/[slug]/";
```

It is validated when the repository opens, as a file's is: the directory must
exist, be governed and be matched by the contract, and for a recursive
contract be an instance. Generated guidance and `explain` print it, and the
note under a layout that explains a quoted name takes its example from it.
The export was silently ignored on directory modules before; on a static
directory's module or a way back's module it is now
`malformed_node_description`.

## Smaller changes

- `create` beneath a recursive contract refuses a name with an extension that
  the contract does not declare, such as `routes/orders/x.ts`, because it
  would create a directory. Write the trailing slash to create that level.
- Generated layouts that show 🔁 or 🔙 list their legend one mark per line.
  Other documents keep the one-paragraph legend.
- `explain` JSON gains `recursive` on an answer beneath a contract, `levelOf`
  and `example` on layout entries, and `referenceImplementation` on directory
  answers.
- `espalier init --help` shows `-i, --ignore-file <path>`.
- The authoring guide `init` copies to the espalier root describes recursive
  directories, quoting and reference implementations.

## Upgrading from 0.11.2

1. Install `espalier@0.12.0` and preview migration with
   `espalier migrate --dry-run`.
2. Run `espalier migrate`. It moves each module that declares `literalName` to
   its quoted name and drops the export, rewrites the `instanceOf` paths that
   name it, and quotes an apostrophe that cannot be read as a quote, so
   `notes/it's.md.mjs` becomes `notes/it''s.md.mjs`.
3. Read migrate's warnings. A name whose apostrophes do read as quotes, such
   as `rock'n'roll.md.mjs`, is left as it is and now governs `rocknroll.md`;
   write it `rock''n''roll.md.mjs` if the apostrophes are part of the name. A
   constraint's leaf takes no quotes, and lint reports one that holds an
   apostrophe as `malformed_constraint_leaf`.
4. Check the rule tree for a directory whose brackets are directly followed
   by `+` or `(0..)`, which is now a recursive contract. Quote the suffix to
   keep it as text: `[name]'+'/`.
5. Update `skip` entries that named a `literalName` rule directory:
   `app/\[slug\]/` becomes `app/'\[slug\]'/`.
6. Remove `referenceImplementation` from any static directory's module, where
   it did nothing and is now an error.
7. Run `espalier lint`, `espalier build`, and `espalier build --check`.

Full changes: https://github.com/racinette/espalier/compare/v0.11.2...v0.12.0
