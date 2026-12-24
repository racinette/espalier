# Instances

How one path, or one group of files, gets its own description and guidance
while staying a member of a shared contract, and how a contract can insist on
it.

A dynamic rule such as `clients/[provider].ts.mjs` or `app/[route]/ESPALIER.mjs`
is a contract: it describes every path its pattern admits. Most members need
nothing more. Some deserve a section of their own in the generated guidance,
because an agent working on `clients/stripe.ts` wants to know what is specific
to Stripe, not only what every provider client has in common. That member is
declared as an instance.

## Declaring a file

Write a module at the file's own name, beside the contract:

```js
// espalier/clients/stripe.ts.mjs
export const description = "the Stripe client";
export const guidance = `Uses payment intents, never charges.`;
```

A name that a pattern beside it admits is a member of that pattern, so the
module need not say it. `export const instanceOf = "[provider].ts.mjs"` says the
same out loud and changes nothing. [Members and
exceptions](#members-and-exceptions) has the few cases that need it.

A file named by back-references can be declared the same way. Each
feature's entry file, named after its feature, joins the feature's modules:

```js
// espalier/features/[feature]/{feature}.ts.mjs
export const instanceOf = "[name=a+].ts.mjs";
```

`features/checkout/checkout.ts` is then an instance of `[name=a+].ts`, with
`name = "checkout"`, and counts in that rule's groups. Its value is checked
when it is matched: in `features/Check-Out/` the name is not a member of the
contract, so the declaration names nothing there and requires nothing. The
name must be one the contract could admit, and no sibling the contract would
lose a name to may match it, or compilation fails with `invalid_instance`. A
directory named by a back-reference cannot be declared an instance.

`description` and `guidance` are what a declaration usually carries, and like
every rule export they are optional: a declaration may exist only to ask
[approval](APPROVAL.MD#files) for one member. `lint` is optional too, and adds to the
inherited check rather than replacing it. The contract's `template` creates the file
unless the instance supplies its own.

## Declaring a directory

Write `ESPALIER.mjs` in a directory of the instance's name:

```js
// espalier/app/about/ESPALIER.mjs
export const description = "the about page";
export const guidance = `Company history and the team. No marketing copy.`;
```

The directory inherits every file the contract declares. It may add guidance
to an inherited file by declaring that file too, and may make an optional
inherited file required. It cannot make a required file optional or remove a
check. It may declare files of its own for paths the contract is silent on, such
as `packages/api/src/[file].ts` where the contract fixes only
`packages/[package]/package.json`. Such a module is a new rule, so it needs
approval where [rules do](APPROVAL.MD#rules), belongs in a
[layer](CONFIG.MD#building-on-a-base) where the contract is a base's, and may
not take a name from one of the contract's.

A directory needs no module of its own to be an instance: `app/about/page.tsx.mjs`
alone makes `app/about/` one.

Where `instanceOf` is written, the contract must be a sibling pattern that admits
the name, or compilation fails with `invalid_instance`. [MATCHING.MD](MATCHING.MD#named-instances) has the
composition and requiredness rules in full.

## Members and exceptions

A static name beside a pattern that admits it is one of two things. By default it
is a member, and the pattern's guidance and checks apply. A rule that is meant to
be separate says so:

```js
// espalier/tests/coverage.test.mjs.mjs, beside [name].test.mjs.mjs
export const instanceOf = null;
export const guidance = "Checks the coverage report, so it runs after the others.";
```

It is then a rule of its own: nothing of the pattern applies to it.
`instanceOf = null` where no pattern admits
the name is `invalid_instance`, so a stale one does not linger. A directory is an
exception as a whole, by its `ESPALIER.mjs`. Under a
[base](CONFIG.MD#building-on-a-base) no exception to the base's rules is
accepted.

Where several patterns admit the name, the member's contract is the one that
would own it. Two patterns are never members of each other: the narrower one
owns the names both admit, and needs no `instanceOf = null`.

Beneath a [recursive contract](#declaring-an-instance-at-depth), the instance
is the deepest directory on the path in which the contract declares the rule
found beneath it. One above it is a [named level](#directories-on-the-way), and
so is a directory that has only an `ESPALIER.mjs` without `instanceOf`: the
contract admits every directory on the way to its files, so a name alone does not
say that this one holds them.
Three more declarations need `instanceOf` written, because without it they mean
something else: a [group](#declaring-a-group), whose module is a pattern; a
[child that leads back](#through-a-child-that-leads-back); and the
[directory that holds](#declaring-the-parent) a `[segment](0..)` contract.

## What a declaration changes

- The path is static, or, for a file named by back-references, resolved per
  instance. It is required by default, where a resolved one's value is a
  member of its contract, `optional = true` relaxes that, and `create` makes it
  like any declared file or directory.
- In generated guidance a file gets its own sub-section under its contract,
  with the contract's guidance stated once above. A directory gets a line
  under the contract and its own document, which opens by naming the
  contract and the document that states its guidance. That guidance is not
  repeated. Folded into the contract's document, a directory that says
  nothing of its own has only that line and its row in the layout; see
  [Folding subtrees](cli/build/README.MD#folding-subtrees). `explain` lists
  the inherited chain.
- Every inherited check still runs, and findings keep the module that
  produced them.
- It stays a member of the contract's groupings, with the captures the
  contract binds. See [TYPES.MD](TYPES.MD#groups).

## Abstract contracts

A contract can refuse anonymous members. That suits one whose set of members is
itself part of the architecture, such as the providers a system integrates with:

```js
// espalier/app/[route]/ESPALIER.mjs
export const abstract = true;
export const description = "a route";
```

Every path the pattern admits must then be declared. One that is not is
reported by `espalier lint` as `undeclared_instance`, on the file, or on the
directory with a trailing slash. The message names the module to write and
`metadata.contract` names the contract's declaration. The path is still
owned, so it is not `unexpected_path`, and the contract's own checks still
run against it.

`espalier create` refuses an undeclared path under an abstract contract as
`invalid_create_target`, naming the same module to write, since declaring is
authoring and creation never writes into the espalier. Declare first, then
create.

`abstract` goes on a dynamic structural rule or on a dynamic directory's
`ESPALIER.mjs`, as a boolean. It is rejected on a static rule, on a
constraint, and on a directory that declares nothing. `minMatches` on an
abstract contract counts its members as before; an undeclared member counts
and is reported.

In generated guidance an abstract contract differs from an ordinary one in
three places: the map marks it 📋, the
closing "Adding new instances" note says every member here is declared and an
undeclared one is reported, and with no instances yet the contract says so in
place of the list. See [the build reference](cli/build/README.MD#contracts).

## Declaring an instance at depth

A [recursive directory](MATCHING.MD#recursive-directories), `[segment]+` or
`[segment](0..)`, is one contract at any depth, and a directory its files
occupy is an instance.
An instance is declared at its own path in the rule tree, with a directory
module naming the contract by its segment:

```js
// espalier/routes/markets/'[address]'/candles/ESPALIER.mjs
export const instanceOf = "[segment]+";
export const description = "candles for one market";
```

`instanceOf` names the contract by its segment alone, at any depth, so a
declaration that moves deeper or shallower stays valid: `"[segment]+"`, or
`"[segment](0..)"` for a contract that reaches its parent. A path, such as
`"../../[segment]+"`, is `invalid_instance`. The contract must be the one that
would own the directory if the declaration were removed: the recursive
directory beside the nearest directory on the way that holds one, whose steps
admit every name on the way. Naming another is `invalid_instance`.

A declared instance is occupied by its declaration. It is required, and so are
the contract's required files in it: an absent one is
`missing_required_directory`, and each required file it lacks is
`missing_required_file`. `optional = true` lets the whole instance be absent;
once it exists, its required files are required. It may restate the
contract's files, as a [declared directory](#declaring-a-directory) does, to
add guidance or a check, or to make an optional file required, and may declare
files the contract is silent on. It cannot make a required file optional or
remove a check; each is `invalid_instance`. The contract's checks run, then
its own, and its files stay in the contract's collections.

Instances nest. An instance found inside a declared one is an instance of the
contract and inherits nothing from the one around it: what
`espalier/routes/referrals/present.ts.mjs` restates changes nothing in
`routes/referrals/hops/`. A nested instance is declared at its own path too,
such as `espalier/routes/referrals/hops/ESPALIER.mjs`.

In generated guidance a declared instance appears in the layout at its path,
marked as an instance of the contract, and gets its own document, which opens
by naming the contract and the document that states its guidance. The
contract's section lists every declared instance by its path. Folded into the
contract's document, an instance that says nothing of its own has no section
there, and the layout draws nothing beneath it that it only inherits; see
[Folding subtrees](cli/build/README.MD#folding-subtrees).

### Directories on the way

The directories on the way to a declaration are written by their names, a
bracketed one in quotes, such as `'[address]'`, and need no module. A static
directory in the rule tree, beside the contract or beneath a declaration, is
one of three things, decided by what the rule tree holds beneath it:

| It is | When | Meaning |
|---|---|---|
| a declared instance | its directory module names the contract with `instanceOf`, or it is the deepest level on the path of a structural rule module | above |
| independent | its directory module says `instanceOf = null` | a static directory that owns its subtree and wins its name from the contract |
| a named level | neither, and it is on the way to a declared instance or has a directory module | a step of the contract: the contract still owns the repository directory |

Only structural rule modules decide this, since only they own files. A
constraint beneath a named level, such as
`routes/markets/[...path]/no-fetch.ts.mjs`, leaves it a named level, and runs
on the files the contract owns there. An independent directory that holds a
declared instance of the contract is `invalid_instance`: it would shadow the
contract its child names.

A **named level** is a level of the contract that the rule tree names
without declaring it an instance: it is a
[path directory](MATCHING.MD#instances-are-occupied-directories) until the
contract's files occupy it, and an undeclared instance after. It needs no
module. It may have a directory module without `instanceOf`, which states
things about that one repository directory: `description` and `guidance`, and
`needsApproval` and `fold`. Such a module declares no
membership. The directory is not required, so nothing reports one that does not
exist, and under an abstract contract an occupied one is still undeclared.
`optional` or `abstract` on it is `malformed_node_description`. To require the
directory, or to say `optional`, declare it with `instanceOf = "[segment]+"`. Its document, when it has one, opens by calling
it a named level of the contract and naming the document that states the
contract's guidance. Folded into the contract's document, one that says
nothing of its own has no section there. The layout above it marks it
`(level of [segment]+/)`, as it marks a declared instance
`(instance of [segment]+/)`, so it is not mistaken for an independent
directory.

Every directory on the way must be a step of the contract, so each of these is
`invalid_instance`:

- a placeholder on the way to a declaration or a named level, such as
  `markets/[address]/candles/`: a bracketed name there is either a literal that
  lacks its quotes or a declaration for a family of directories, which is not
  supported;
- a name the contract's mask or case style refuses, or one a sibling of the
  contract would take;
- a name one of the contract's own child directories takes, such as
  `components/` beside `[segment]+/components/`, with a declaration beneath
  it: beneath that child nothing is a step. Inside a declared instance such a
  directory restates the child, as in any declared directory; inside a named
  level it is refused. A child that leads back is the exception, below;
- a declaration or named level inside a [named instance](#declaring-a-directory)
  of an enclosing contract, which is not supported yet.

### Through a child that leads back

A child directory of the contract that [leads back to
it](MATCHING.MD#leading-back-to-the-contract), such as a slot `@[slot]/` with
`{segment}(0..)` inside it, may be named on the way. The directory is written
by its real name, and the walk takes it as the child:

```text
espalier/app/
  [segment](0..)/
    @[slot]/
      default.tsx.mjs
      {segment}(0..)/
        ESPALIER.mjs
  dashboard/
    @analytics/
      ESPALIER.mjs            instanceOf = "@[slot]"
      settings/
        ESPALIER.mjs          instanceOf = "[segment](0..)"
```

`dashboard/` is a named level, `@analytics/` is matched to `@[slot]/`, so
`slot` captures `"analytics"`, and `settings/` is a declared instance of the
contract beneath it, with `segment: ["dashboard", "@analytics", "settings"]`.
Beneath the child, a name none of the child's own directories takes, nor
under `{name}(0..)` the contract's, is a step: a declared instance, a named
level or independent, as above.

The child at its real path is one of two things:

| It is | When | Meaning |
|---|---|---|
| a declared instance of the child | its directory module exports `instanceOf` naming the child by its own segment, such as `"@[slot]"` | required, as any declared directory is, with the child's required files; `optional = true` lets it be absent. It may restate the child's files, and under `{name}(0..)` the contract's leaves at its level, by the rules of a declared instance |
| on the way | it has no `instanceOf` | transparent: what it names is the directories beneath it, and its directory module may carry `description`, `guidance`, `needsApproval` and `fold` about that one directory |

Each of these is `invalid_instance`:

- `instanceOf` naming anything other than the child's own segment;
- a structural rule module beneath the child at its real path that belongs to
  no declaration there, which would restate the child without declaring it;
- inside a declared instance of the contract, a static child that leads back
  named with something beneath it, and beneath a child that refines or
  restates one of the contract's at depth zero, a step: neither is supported;
- a placeholder on the way, or a declaration inside a named instance, as for
  any declaration at depth.

`abstract = true` on the child's own directory module, such as
`app/[segment](0..)/@[slot]/ESPALIER.mjs`, asks for every directory it matches
to be declared at its real path. An undeclared one is `undeclared_instance`
on the directory with a trailing slash, and `metadata.contract` is the child's
directory, `app/[segment](0..)/@[slot]/`; the message names the module to
write, with each bracketed directory on the way in quotes, such as
`espalier/app/blog/'[slug]'/@x/ESPALIER.mjs`. A directory on the way that
declares nothing is undeclared too.

### Abstract contracts at depth

`abstract = true` on the recursive contract's directory module asks for every
instance to be declared. An occupied directory with no declaration is
reported by `espalier lint` as `undeclared_instance`, on the directory with a
trailing slash, and `metadata.contract` is the contract's directory with a
trailing slash. Its files are still owned and the contract's checks still run
on them. A path directory, a named level or not, is not an instance and
needs no declaration. The message names the module to write, with each
bracketed directory on the way in quotes:
`espalier/routes/markets/'[address]'/trades/ESPALIER.mjs`.

`espalier create` refuses a path in an undeclared directory of an abstract
recursive contract as `invalid_create_target`, naming the same module.

`abstract` goes on the contract's directory module. On a declared instance's
or a named level's module, or on a directory module inside the contract
other than a child's that leads back, it is `malformed_node_description`, and on a rule module inside the contract
it is `module_invalid_export`. A contract reached through a placeholder, such as
`[app]/routes/[segment]+/`, cannot be abstract, since a declaration needs a
path without one: `malformed_node_description`.

A contract that reaches its parent, `[segment](0..)`, may be abstract. The
parent is one of its levels, and an occupied parent without a
[declaration of its own](#declaring-the-parent) is `undeclared_instance` too.
A child that leads back with `{segment}(0..)` is a level as well, and an
occupied one is declared at its real path by its own segment, such as
`instanceOf = "@[slot]"`; the message names that line.

### Declaring the parent

Under `[segment](0..)` the directory that holds the contract is the
contract's [level of depth zero](MATCHING.MD#the-parent-as-a-level), an
instance when the contract's files occupy it. Its own directory module
declares it an instance by naming the contract it holds:

```js
// espalier/app/ESPALIER.mjs
export const instanceOf = "[segment](0..)";
```

The class is the subdirectory and the instance is the directory around it,
which is what depth zero means. The parent is then a declared instance: it
must exist and be complete, so the contract's required files and the parent's
refinements are required there. An absent parent is
`missing_required_directory`, and each required file it lacks is
`missing_required_file`. `app/layout.tsx.mjs` beside that declaration makes
the root layout required although `app/` holds no other file of the contract.
`optional = true` lets the parent be absent, and nothing else: once it exists
it must be complete, and while it is absent nothing in it is required, its
own files included. The project root declares itself in
`espalier/ESPALIER.mjs`, and always exists.

`instanceOf` names the contract by its segment, as a declaration at depth
does. Each of these is `invalid_instance`:

- the directory holds a `[segment]+` contract, whose parent is never one of
  its levels;
- `instanceOf` names a segment other than the contract the directory holds;
- a placeholder on the way, such as `[app]/routes/`, which would declare a
  family of directories;
- a declaration inside a named instance, which is not supported yet.

Under an abstract contract an occupied parent without the declaration is
`undeclared_instance`, on the directory with a trailing slash, or `.` for the
project root. The message names the module to write and the line it needs:

```text
declare it with `export const instanceOf = "[segment](0..)";` in `espalier/app/ESPALIER.mjs`
```

`espalier create` refuses the parent, and a file the contract owns in it, as
`invalid_create_target`, naming the same.

The `files` of the parent's `needsApproval` covers the files the contract owns there and
its own alike, as that of any directory does; see
[APPROVAL.MD](APPROVAL.MD#beneath-a-recursive-directory).

In generated guidance the parent's document opens by naming it a declared
instance of the contract at depth zero, the map above it shows the parent as
required, or tags it `(optional)` when it is declared optional, and the
contract's section lists it among its instances.

## Declaring a group

A grouping names sets of a rule's files by the captures they share. See
[TYPES.MD](TYPES.MD#groups). Its `guidance` holds for every group. One
group can say what it is for, such as the migration set that creates the users
table, without repeating that on each of its files.

Write a module at the rule's own name with the grouping's captures written as
values, and name the rule in `instanceOf`. Every other placeholder is written
as the rule writes it, or bare, by its name alone, or
[narrowed](#narrowing-a-group):

```js
// espalier/migrations/[num=0000][ord=00]_[group=a+].sql.mjs
export const groups = {
  set: { by: ["num", "group"], description: "a migration set", guidance: "A set changes one table." },
  release: { by: ["num"], description: "one release's migrations", guidance: "" },
};
```

```js
// espalier/migrations/0001[ord=00]_users.sql.mjs
export const instanceOf = "[num=0000][ord=00]_[group=a+].sql.mjs";
export const description = "create users";
export const guidance = `Creates the users table. Step 01 is the \`CREATE TABLE\`.`;
```

`0001[ord=00]_users.sql` writes in `num` and `group`, so it declares the
`0001`, `users` group of `set`. A module that writes in only `num`, such as
`0002[ord=00]_[group=a+].sql.mjs`, declares one group of `release`, and so
does `0002[ord]_[group].sql.mjs`: a bare placeholder takes the rule's
constraint and adds nothing, so the declaration does not repeat the rule's
masks and does not change when they do. Two groupings never group by the same
captures, so the captures written in always choose one grouping. Compilation
checks that:

- the rule is a sibling dynamic rule that declares groupings,
- every character outside the placeholders is the rule's own, so literal text
  and optional parts keep the rule's shape,
- each value is one its placeholder admits,
- each other placeholder is the rule's, bare, or narrower,
- the name, read with the rule's constraints in its bare placeholders, has one
  reading, as [any pattern](MATCHING.MD#captures-must-be-unambiguous) must,
- the written-in captures are exactly one grouping's `by`.

Any other shape is `invalid_instance`.

The declaration owns no file. Its group's files are still the rule's, checked
by the rule's `lint` and the grouping's `lint` as before. What it adds:

- `description` and `guidance`, both optional. In generated guidance the
  group is a section under its grouping, and `explain` shows a member's
  declared group.
- `lint`, which is optional. It runs once per directory holding the group, with
  the same context as the grouping's `lint`, beside the grouping's own check.
  Its issues carry the declaration's module path, its `description` and its
  `guidance`, and the grouping's name as `group`.
- Requiredness. A declared group must have at least one file in every
  directory the rule reaches, or `lint` reports `missing_required_group` on
  that directory. `optional = true` relaxes that.
- `needsApproval = { files: true }`, which keeps a finished group as it is, such as a
  released migration set: its files do not change without approval, and none joins or
  leaves. Declared groups that could share a file must agree. See
  [APPROVAL.MD](APPROVAL.MD#files).

`template` and `referenceImplementation` describe one file and stay on the
rule. A capture from a directory segment cannot be written in, since a
directory is declared as a directory instance. A group declared beside its
rule is the same declaration in every directory the rule reaches, as with any
sibling instance.

### Narrowing a group

A declaration may admit fewer of its group's files than the rule does, by
listing fewer names where the rule lists several:

```js
// espalier/migrations/[feature=00000][step=00]_[name@snake].[kind={schema,tables,grants}]{,.[role@snake]}.sql.mjs
export const groups = { feature: { by: ["feature"], description: "one feature's steps", guidance: "" } };
```

```js
// espalier/migrations/00002[step]_[name].[kind={schema,tables}]{,.[role]}.sql.mjs
export const instanceOf = "[feature=00000][step=00]_[name@snake].[kind={schema,tables,grants}]{,.[role@snake]}.sql.mjs";
export const description = "orders";
```

Feature `00002` creates tables and grants nothing. A list in a declaration
names values its rule's placeholder admits; one the rule does not admit is
`invalid_instance`. It may name just one, `[kind={schema}]`, which a rule's
list may not: in a rule one name is a static name and is written as one, but a
declaration that wrote `schema` would be writing a value in, as it does for
the grouping's captures, while a one-name list keeps the placeholder and says
it is narrowed. A declaration narrows its rule and never widens it. A mask
or a case style is written exactly as the rule writes it, or left bare:
whether one mask admits only what another does is not something espalier
decides.

A narrowing is a requirement, as everything a declaration adds to its rule is.
The group's files are still the rule's, so `explain` names the rule as their
owner, but each the declaration does not admit, such as
`0000201_orders.grants.admin.sql`, is reported by `lint` as
`outside_declared_group`, naming the declaration to widen, and `explain`
marks the declaration `outside` for it. `create` refuses such a file with
`invalid_create_target`. Only files the declaration admits count toward its
group's requiredness, so a group whose only files lie outside it is also
`missing_required_group`. Where a named instance and its contract both declare
the group, each declaration's narrowing holds.

### In a named instance

A named directory instance inherits its contract's groupings, and it can
declare groups of them that hold only its own files. Write the declaration
in the instance's directory, naming the contract's rule as the sibling it
inherits:

```js
// espalier/features/[feature]/steps/[num=0000]_[t=a+].sql.mjs
export const groups = { step: { by: ["num"], guidance: "A step migrates one thing." } };
```

```js
// espalier/features/checkout/ESPALIER.mjs: an instance of [feature]/
export const description = "the checkout";
```

```js
// espalier/features/checkout/steps/0001_[t=a+].sql.mjs
export const instanceOf = "[num=0000]_[t=a+].sql.mjs";
export const needsApproval = { files: true };
export const guidance = "Checkout's first step has run in production.";
```

The files of checkout's step `0001` need approval; `orders`' step `0001` may still
change. The declaration does everything one beside the rule does, for the instance's
files only: it is required in that one directory, and generated guidance states it in
the instance's own document. The directory must be a named instance, not a pattern.

The contract and an instance may both declare one group, such as a step
`0009` every feature reserves. The instance's declaration adds to the
contract's, as a declared file adds to its contract: both checks run, each
guidance is stated in its own document, and the group is required once when
either requires it. The instance's decides whether its files need approval, since a
contract's declaration stands beneath a pattern and speaks for no one group's, and
`explain` names it as the file's declared group.

### Adding to an inherited grouping

An instance that restates its contract's rule can add to an inherited
grouping without replacing it. Name the grouping and leave out `by`:

```js
// espalier/features/checkout/steps/[num=0000]_[t=a+].sql.mjs
export const groups = {
  step: { abstract: true, guidance: "In checkout every step is declared." },
};
```

Such a grouping may set `abstract` to `true`, add `guidance`,
which is stated after the inherited grouping's, and add a `lint`, which runs
beside the inherited one. It never replaces or loosens what the contract
promises every instance: a `description` or `abstract = false` is `module_invalid_export`, and a grouping with an inherited
grouping's name and its own `by` is `invalid_instance`. A grouping with
another name is the instance's own. Without `by` outside a restated rule, or
naming no inherited grouping, it is refused. Groups the instance declares
attach to the nearest grouping, so they count for the inherited one as well:
a group declared beside the contract satisfies an instance's abstract
grouping, and the other way round.

## Abstract groupings

A grouping can refuse undeclared groups:

```js
export const groups = {
  set: { by: ["num", "group"], abstract: true, description: "a migration set", guidance: "" },
};
```

Every group that exists must then be declared. One that is not is reported by
`espalier lint` as `undeclared_instance` on its directory. The message names
the module to write. `metadata.contract` is the rule's declaration,
`metadata.group` the grouping's name, and `metadata.captures` the group's
values. The grouping's own `lint` still runs on that group.

`espalier create` refuses to make a file whose group is not declared, as
`invalid_create_target`, naming the same module. Once the group is declared,
every member can be created. `abstract` must be a boolean. It is rejected on
a grouping with an empty `by`, whose single group per directory has no name to
declare it by.

In generated guidance an abstract grouping's closing note says every group is
declared and an undeclared one is reported. With no groups declared yet, the
grouping says so. See [the build reference](cli/build/README.MD#groupings).
