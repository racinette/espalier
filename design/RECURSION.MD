# Recursive directories

A design for declaring a directory contract that holds at any depth, so that a
tree of nested routes is structure the espalier owns and not only something a
constraint checks. None of it is built. It extends
[docs/MATCHING.MD](../docs/MATCHING.MD),
[docs/INSTANCES.MD](../docs/INSTANCES.MD) and
[docs/LOCKS.MD](../docs/LOCKS.MD), and relies on
[quoted text](../docs/MATCHING.MD#literal-names): a real directory named
`[address]` is written `'[address]'` in the rule tree.

## The problem

`[...path]/name` checks files at any depth and declares none of them: a
constraint runs only on a file that already has a structural owner. Structural
rules own files, and they have a fixed depth, because every directory level is
a segment someone wrote. A layout whose depth is open has to be spelled level
by level, and each level is a separate contract.

Two common layouts have that shape:

```text
routes/                              app/
  markets/                             layout.tsx
    [address]/                         page.tsx
      candles/                         blog/
        schema.ts                        page.tsx
        queries.ts                       [slug]/
        present.ts                         page.tsx
        route.ts                       api/
  referrals/                             health/
    schema.ts  queries.ts  …               route.ts
    hops/
      schema.ts  queries.ts  …
```

On the left an endpoint is four files, a directory has all four or none, and
an endpoint may contain further endpoints. On the right, a Next.js `app/`
directory, any directory may hold a `page.tsx` or a `route.ts`.

## Principle

Recursion is a structural node, so it takes part in ownership. Instances,
abstract contracts, requiredness, `create`, freezes, seals and generated
guidance are all defined in terms of ownership, and they then apply at any
depth with few rules of their own.

The node is a loop in the trie, not a wildcard. A constraint's `[...path]`
skips segments and is matched from both ends. A recursive directory is one
contract that may contain itself, so the walk decides at every level, from
what is declared at that level, whether a segment is a child of the contract
or one more step.
Matching stays a single walk with no backtracking, and every governed file
still has exactly one owner.

## The segment

```text
espalier/routes/
  [segment]+/
    ESPALIER.mjs
    schema.ts.mjs
    queries.ts.mjs
    present.ts.mjs
    route.ts.mjs
```

`[name]+` matches one or more nested directories, each of them a directory of
this contract. The segment is one placeholder followed by a repetition, with
no literal text beside it, and is legal only as a directory.

The repetition is the mask vocabulary's, and it stands where a mask writes it:
after the element it repeats. Inside the brackets it repeats a character of
the name; after them it repeats the segment. A mask or case style therefore
keeps its usual place: `[segment@kebab]+`, `[segment=k+]+`.

| Segment | Depth |
|---|---|
| `[segment]+` | one directory or more |
| `[segment](0..)` | none or more: the parent is a level too; see [The parent as a level](#the-parent-as-a-level) |

`?` and `*` cannot appear in a filename on every platform, which is why zero
or more is written as a range. These two are the only repetitions accepted;
any other range is `malformed_placeholder`.

Today a `+` after a placeholder is literal text, so `[name]+` matches
directories whose names end in a plus sign, and `[name](0..)` those that end
in that text. Both readings are given up for a segment of this exact shape. A
`+` or a parenthesis anywhere else in a segment stays literal.

**One or more unless it says zero.** Under `[name]+` the directory holding the
contract, `routes/` above, is an ordinary directory and never an instance. A
contract that reaches its parent says so with `(0..)`, because the parent then
answers to two sets of declarations and that should be visible in the path.

**Its own spelling.** A path containing `[...name]` remains a constraint, and
the path alone still classifies every rule module. `routes/[...segments]/schema.ts.mjs`
is a constraint named `schema` today, so reusing the spelling would put two
opposite meanings behind it and decide between them by something other than
the path.

**Limits.** A path holds at most one `[name]+`, and a directory holds at most
one recursive contract. A constraint's `[...name]` may follow it, never
precede it; see [Constraints beneath the contract](#constraints-beneath-the-contract).

### Captures

The capture is an array of the segments the placeholder spanned. It is empty
only in the parent of a contract that matches zero segments.
`routes/markets/[address]/candles/route.ts` gives
`segment: ["markets", "[address]", "candles"]`. A file in a static
subdirectory of the contract captures only the placeholder's own segments, as
a constraint's capture does.

A bare back-reference to it, `{segment}`, is rejected, since an array has no
one text to repeat, and a grouping cannot group by it. Groups are already
counted per directory, so nothing is lost. `{segment}+` is a different thing,
the contract again; see [Leading back to the contract](#leading-back-to-the-contract).

A mask or case style constrains each segment separately. A directory whose
name the mask refuses is not a step of the contract, and what lies beneath it
is `unexpected_path`.

## Matching

At each level beneath the contract, a segment is tried against the contract's
own children first, by the existing order: static, resolved, bound, dynamic.
A directory that none of them claims is one more step of the contract.

The step competes as a dynamic sibling, compared by the names it admits. An
unmasked `[segment]+` admits every name, so it is the fallback at its own
level and inside itself, and the existing rules need no new tier:

- A static child directory of the contract, such as `[segment]+/components/`,
  owns that name at every level. No route segment can be called `components`.
- A dynamic child directory is accepted when its names are a strict subset of
  the step's, or share none with it, and is otherwise rejected as ambiguous.
- A static or narrower dynamic sibling beside the contract, in the parent,
  wins its names there as it does beside any dynamic directory.

The contract's file leaves are matched in every directory the walk reaches.

## Instances are occupied directories

A directory the walk reaches is an **instance** of the contract when it is
occupied, and is otherwise only **path**.

A directory is occupied when it holds a file the contract owns that is not
reached through a further step or a [way back](#leading-back-to-the-contract),
or when it is [declared](#declared-instances).
A file in one of the contract's own subdirectories counts for the directory
that subdirectory belongs to. A file inside a nested step counts for the
nested directory and not for the one around it.

Only owned files occupy a directory. Elsewhere any governed file instantiates
a dynamic directory, because `clients/stripe/` existing without a client is
drift. Here a directory with no contract files is a legitimate path, so a
stray `markets/notes.md` is one `unexpected_path` and does not make `markets/`
an endpoint that lacks four files.

A path directory is not an instance of anything. It owns no file, it requires
nothing, and it appears only as a name in the captures of what lies beneath
it.

### The parent as a level

Under `[name](0..)` the directory that holds the contract is its level of
depth zero. It is an instance when it is occupied, like any other level, and
the contract's files there are owned by the contract's rules with an empty
capture: `app/page.tsx` is owned by `app/[segment](0..)/page.tsx`, with
`segment: []`.

The parent differs from a deeper level in one way: it keeps declarations of
its own.

- A static module in the parent with the name of one of the contract's
  leaves refines that leaf at depth zero, as a declared instance's file does.
  The contract's check runs, then the parent's. The parent's module may add
  guidance and may make an optional leaf required. It cannot make a required
  leaf optional.
- A refining module demands its file only when the parent is an instance, as
  everything at a level is demanded only then. `routes/route.ts.mjs`, written
  to give the root handler guidance, does not make a root endpoint exist.
- Any other module in the parent is the parent's alone, such as
  `app/globals.css.mjs`. A deeper level cannot add files; the parent can,
  because it is also an ordinary directory.
- A static directory in the parent with the name of one of the contract's
  static child directories is that child at depth zero, refined: its modules
  refine the contract's same-name leaves and it adds none.
- A dynamic leaf or directory of the parent and one of the contract compete in
  the parent as siblings, and are checked for ambiguity as siblings are.

`explain` reports the parent's refining module as the owner and the contract's
rule in the inherited chain, as it does for a declared instance's file, so a
finding names the module that produced it.

**Declaring the parent.** The parent's own directory module declares it an
instance by naming the contract it holds:

```js
// espalier/app/ESPALIER.mjs
export const instanceOf = "[segment](0..)";
```

The class is the subdirectory and the instance is the directory around it,
which is what depth zero means. The parent is then a declared instance: it
must exist and be complete, so the contract's required files and the parent's
refinements are required there. `app/layout.tsx.mjs` beside that declaration
makes the root layout mandatory. `optional = true` lets the parent be absent,
and nothing else. Under an abstract contract an occupied parent without the
declaration is `undeclared_instance`.

A freeze or seal on the contract's directory module reaches the files the
contract owns in the parent, refined or not, and never the parent's own. For
those files the contract's module speaks before the parent's.

Instances nest. An instance found inside another does not inherit from it: both
are instances of the one contract, and the outer one is not a base.

## Naming the steps

A mask or case style on the segment applies to every step, so
`[segment@kebab]+` refuses a directory named `[address]`. A layout with
parameter directories names them as a child that leads
[back to the contract](#leading-back-to-the-contract), with its brackets
quoted:

```text
espalier/routes/
  [segment@kebab]+/
    schema.ts.mjs
    …
    '['[param@camel]']'/
      {segment}(0..)/
        ESPALIER.mjs
```

A step is then a kebab-case name or a camel-case name in brackets, and nothing
else. The two patterns share no name, so neither is ambiguous with the other.
`routes/markets/[address]/candles/route.ts` is owned as before, with
`segment: ["markets", "[address]", "candles"]` and `param: "address"`, and a
parameter directory is an endpoint when it holds the contract's files.

An unmasked segment accepts every name, bracketed ones included, and needs
none of this.

## Leading back to the contract

A child directory of the contract ends the recursion: beneath
`[segment]+/components/` nothing is a route. Some layouts need a child that
has contents of its own and holds routes again. A Next.js slot, `@analytics/`,
must have a `default.tsx` that no route has, and contains routes; a route
group, `(marketing)/`, is a directory of routes that is not a path segment.
Two contracts then contain each other.

A child leads back with the contract's name in braces:

```text
espalier/app/
  [segment](0..)/
    page.tsx.mjs              optional = true
    layout.tsx.mjs            optional = true
    @[slot]/
      default.tsx.mjs         required in every slot
      {segment}(0..)/
        ESPALIER.mjs
    ([group])/
      {segment}(0..)/
        ESPALIER.mjs
    '['[param]']'/            a parameter directory, when the segment is masked
      {segment}(0..)/
        ESPALIER.mjs
    _[private]/
      [file].ts.mjs           no way back: nothing beneath is a route
```

`{name}+` says the directories beneath this child are levels of the contract
again. `{name}(0..)` says the child is itself a level as well, by the rules of
[the parent as a level](#the-parent-as-a-level): a slot keeps its own
`default.tsx` and has the contract's `page.tsx` and `layout.tsx` too.

**Brackets introduce a name; braces never do.** `[segment]+` declares a
contract and calls it `segment`. `{segment}+` is that contract, used again,
as `{provider}` is a captured text, used again. It introduces no name and no
contract of its own, and the segments it spans join the one capture.

Rules:

- It names a recursive segment that encloses it, and stands in a child
  directory of that contract, static or dynamic, at any depth beneath it. It
  cannot stand directly in the contract, which already contains itself.
- It takes `+` or `(0..)`, whatever the contract takes. Its repetition says
  whether the child is a level; the contract's says whether the parent is.
- It is a whole segment, with no mask: the contract's own applies.
- Its directory holds a directory module and nothing else. Git does not keep
  an empty directory, so the module is what makes the declaration exist; it
  may carry `description` and `guidance` for the generated documents.
- A way back does not count against the limit of one `[name]+` in a path.

Matching is as before. Beneath the child, a segment is tried against the
child's own children first, and one that none of them claims is a step of the
contract. From there the walk is in the contract again, and may reach the
child again at any depth.

The child is an ordinary directory of its own kind. A slot is instantiated by
any governed file beneath it, as a dynamic directory is, so a slot that exists
requires its `default.tsx`. It is declared at its real path by its own segment,
`instanceOf = "@[slot]"`, and may be abstract, frozen or sealed. Under `(0..)`
it is in addition a level of the contract when it is occupied.

**Captures.** The array holds every directory between the parent and the
level, as written, including the children the path went through, so it always
identifies one directory. A child's name joins the array when the path goes
on through its way back, and not for the child's own files, as the table
shows. A name bound more than once along a path, as `slot` is in
`dashboard/@a/x/@b/`, has its nearest value.

| Repository path | Owner | Captures |
|---|---|---|
| `app/dashboard/@a/default.tsx` | `@[slot]/default.tsx` | `segment: ["dashboard"]`, `slot: "a"` |
| `app/dashboard/@a/page.tsx` | the contract's `page.tsx` | `segment: ["dashboard", "@a"]`, `slot: "a"` |
| `app/dashboard/@a/x/page.tsx` | the contract's `page.tsx` | `segment: ["dashboard", "@a", "x"]`, `slot: "a"` |
| `app/(shop)/cart/page.tsx` | the contract's `page.tsx` | `segment: ["(shop)", "cart"]`, `group: "shop"` |
| `app/_lib/x/page.tsx` | none, `unexpected_path` | |

A way back points only to an enclosing contract, so the rule tree stays a tree
with loops to ancestors. Any two contracts that contain each other can be
written with one inside the other.

## What must exist

Requiredness applies per instance, by the existing rules:

- A static or resolved leaf of the contract is required in every instance, and
  `optional = true` relaxes it.
- A dynamic leaf is a collection per instance, counted by `minMatches`.
- Requirements in a static subdirectory of the contract apply per instance.
- The contract may have no instances at all.

This is what makes the four endpoint files all or nothing. `markets/` holds
only directories, is path, and requires nothing. `referrals/` holds a
`route.ts`, is an instance, and must have all four, while `referrals/hops/` is
an instance of its own. Since a directory exists only through the files
beneath it, the deepest directory of any chain is occupied, and is therefore a
complete endpoint.

A contract whose leaves are all optional, such as the Next.js one, requires
nothing in any directory. Occupancy still decides which directories an
abstract contract asks to be declared.

## Declared instances

An instance is declared at its own path in the rule tree, with a directory
module naming the contract:

```js
// espalier/routes/markets/'[address]'/candles/ESPALIER.mjs
export const instanceOf = "[segment]+";
export const description = "candles for one market";
```

The directories on the way are written by their names, a bracketed one in
quotes, and need no module.

`instanceOf` names the contract by its segment alone, at any depth. A path
holds at most one recursive contract, so the segment identifies it, and a
declaration that moves deeper or shallower stays valid. A relative path such
as `"../../../[segment]+"` is not accepted. The contract must be the one that
would own the path if the declaration were removed, as for any named
specialization.

A declared instance is occupied by its declaration. It is required, and so are
the contract's required files in it; `optional = true` lets the whole instance
be absent. It may declare the contract's files to add guidance or checks, and
may make an optional file required. It cannot add a file the contract does not
declare, make a required file optional, or remove a check.

### Directories on the way

A static directory in the rule tree, beside the contract or beneath a
declaration, is one of three things, decided by what the rule tree holds
beneath it:

| It is | When | Meaning |
|---|---|---|
| a declared instance | its directory module exports `instanceOf` | above |
| independent | it has no `instanceOf`, and a structural rule module beneath it belongs to no declared instance | as today: a static directory that owns its subtree and wins its name from the contract |
| path | it has no `instanceOf`, and every structural rule module beneath it belongs to a declared instance | transparent: the contract still owns the repository directory |

Only structural rules decide this, since only they own files. A constraint
beneath a path directory, such as `routes/markets/[...path]/no-fetch.ts.mjs`,
leaves it a path directory and selects among the files the contract owns
there.

A directory that would be both independent and path, because it holds a rule
module of its own beside a declared instance, is rejected as
`invalid_instance`: it would shadow the contract its child names.

A path directory needs no module. It may have a directory module without
`instanceOf`, which states things about that one repository directory and
declares no membership:

- `description` and `guidance`, for an area such as `markets/` that is not an
  endpoint itself;
- `locked`, `frozen`, `sealed` and `fold`.

Such a module may sit on a directory that is occupied in the repository. It
does not make the directory required, and under an abstract contract the
directory is still undeclared.

A placeholder directory on the way to a declaration is rejected as
`invalid_instance`. A bracketed name there is either a literal that lacks its
quotes or a declaration for a family of directories, which the first version
does not have.

## Constraints beneath the contract

A constraint above the contract, such as `routes/[...path]/no-fetch.ts.mjs`,
reaches every file under `routes/` and treats them as one set. A constraint
placed beneath the contract is scoped to one instance:

```text
espalier/routes/
  [segment]+/
    schema.ts.mjs
    queries.ts.mjs
    [...path]/
      endpoint.mjs            aggregate = true, targets = ["schema.ts", "queries.ts"]
```

Its reach is the instance's own files: those the contract owns in that
directory and in the contract's own subdirectories, which `[...path]` spans.
It does not reach through a further step or a way back, so a nested instance's
files belong to the nested instance alone. This is the set of files that
[occupy](#instances-are-occupied-directories) the directory, selected further
by the constraint's extension or `targets`.

- A per-file constraint runs once on each selected file, with the instance's
  `segment` and the `path` within it as captures. Every owned file belongs to
  one instance, so no file is visited twice.
- An aggregate runs once per instance, with that instance's selected files.
  The check above compares one endpoint's `queries.ts` with its `schema.ts`,
  and runs again for `referrals/` and for `referrals/hops/`.
- `targets` are relative to the instance's directory, which is the prefix
  before the constraint's recursive placeholder.
- A path directory is not an instance and gets no run. Under `(0..)` the
  parent is a level, and gets one when it is occupied.

Everything else about a constraint holds: it runs only on owned files, it
requires nothing, and it takes no part in ownership.

`[...name]` stands beneath the contract and never above it in the same path.
The contract is a structural node at a fixed place, and a constraint that
skipped directories to reach it would have to find it by searching.

## Abstract contracts

`abstract = true` on the contract's directory module asks for every instance
to be declared. An occupied directory with no declaration is reported as
`undeclared_instance`, on the directory with a trailing slash. Its files are
still owned and the contract's checks still run on them. Path directories are
not instances and need no declaration.

The message names the module to write, with each bracketed directory on the
way in quotes.

`espalier create` refuses a path in an undeclared directory of an abstract
contract as `invalid_create_target`, naming the same module.

## Locks, freezes and seals

**Locks** are unchanged, since they follow the rule tree and not the
repository. A declaration at any depth takes its lock from the nearest
enclosing directory module in the rule tree: a path directory's module, then
the parent's. The contract's module is a sibling of those and encloses none of
them. Locking the contract fixes its files, checks and `abstract`, and leaves
members free to be declared; locking the directory that holds it closes the
member list at every depth.

**Freezes and seals** are decided by the most specific statement, with one
order added for directories. For a file beneath a recursive contract, the
statements about the file itself come first, as they do everywhere: its
instance declaration, a declared group, then its rule. Only when none of them
says anything do the directory modules speak, in this order:

1. declared instances and path directories on the file's real path, deepest
   first;
2. the contract's directory module;
3. directory modules above the contract, nearest first.

A statement about one real directory is more specific than the contract's
statement about all of them, which is the existing rule that a declared
directory speaks before its contract.

Outside a recursive contract the order is interleaved: a directory, its
contract's directory at that level, then one level up. That is right where
each level has a contract module of its own. Here one module speaks for every
level, so it is the least specific statement beneath the parent and comes
after every real directory. Otherwise a sealed contract could be reopened
only one directory at a time, and never for an area such as `markets/`.

Each directory module that seals is one collection, named by its real path; a
seal on the contract's module is one collection for everything it reaches.

A directory therefore never overrides a rule. If the contract's `route.ts`
rule is frozen and `markets/` exports `frozen = false`, every `route.ts`
beneath `markets/` stays frozen, and the directory thaws only the files whose
rules are silent. One endpoint's `route.ts` is thawed by declaring that file
in a declared instance, with `frozen = false`. Seals do not override at all: a
sealed rule and a sealed directory are two collections, and a file answers to
each.

| Sealed | Its members |
|---|---|
| the contract's directory module | every file beneath every directory the contract reaches, path directories included; files directly in the parent are not among them |
| a rule of the contract | the files it owns in all instances, so no instance is added or removed |
| a declared instance or a path directory | every file beneath that repository directory, nested instances included |

`sealed = false` and `frozen = false` on a deeper declared or path directory
reopen it inside a sealed or frozen one above, and a directory below that may
close again.

`espalier guard` opens a directory at depth by writing a directory module
without `instanceOf` there. Nothing is written for the directories on the
way, so opening `candles/` does not turn `markets/` into a required endpoint.

## Create, explain and generated guidance

`espalier create` on a file derives the array capture from the path and passes
it to the template. On a directory it writes the instance's required files
together, so an endpoint is never created in part.

`espalier explain` reports the contract's rule as the owner, the capture, the
declaration if there is one, and for a directory whether it is an instance or
path. For a file the walk does not recognize, the deepest recognized node is
the contract at the last step reached, and what is declared there is the
contract's children.

In generated guidance the contract is stated once, in the document of the
directory that holds it, and the layout marks `[segment]+/` as reaching any
depth, explained in the legend. Declared instances are listed under it by
their path. Each gets its own document at its repository path, which opens by
naming the contract and the document that states its guidance. A path
directory with guidance gets a document of its own in the same way. Folding
decides placement as before.

## Worked example

```text
espalier/routes/
  ESPALIER.mjs
  [segment]+/
    ESPALIER.mjs              abstract = true
    schema.ts.mjs
    queries.ts.mjs
    present.ts.mjs
    route.ts.mjs
  markets/
    '[address]'/
      candles/
        ESPALIER.mjs          instanceOf = "[segment]+"
  referrals/
    ESPALIER.mjs              instanceOf = "[segment]+"
```

| Repository path | Result |
|---|---|
| `routes/markets/[address]/candles/route.ts` | owned by `routes/[segment]+/route.ts`, in a declared instance |
| `routes/markets/` | path; requires nothing |
| `routes/markets/[address]/candles/` without `present.ts` | `missing_required_file` |
| `routes/referrals/` with no files | `missing_required_directory` |
| `routes/referrals/hops/route.ts` | owned; `routes/referrals/hops/` is `undeclared_instance` and lacks three files |
| `routes/markets/notes.md` | `unexpected_path`; `markets/` stays path |
| `routes/route.ts` | `unexpected_path`; under `[segment]+` the parent is never an instance |

A Next.js `app/` directory is the same contract with optional leaves,
reaching its parent, where the layout is required:

```text
espalier/app/
  ESPALIER.mjs                instanceOf = "[segment](0..)": the root is a level
  layout.tsx.mjs              refines the contract's: required at the root
  globals.css.mjs             the parent's own
  [segment](0..)/
    page.tsx.mjs              optional = true
    layout.tsx.mjs            optional = true
    route.ts.mjs              optional = true
```

`app/page.tsx` and `app/blog/[slug]/page.tsx` are owned by the one `page.tsx`
rule, with `segment: []` and `segment: ["blog", "[slug]"]`.

That a directory holds a `page.tsx` or a `route.ts` and not both is the
contract's `lint` to check.

## Building it

The order follows what the source needs first, not the order of this
document.

1. Quoted literals. Built; see [QUOTING.MD](QUOTING.MD).
2. Two changes to matching that everything else stands on: structural checks
   that follow the walk and not the position of a segment, and the instance
   directory recorded with a file's owner.
3. The segment with `+`: parsing, classification, a loop the matcher follows
   while the trie's children stay a tree, the array capture, and the ambiguity
   checks against siblings and children.
4. Occupancy and requiredness per instance, with `unexpected_path` and the
   deepest recognized node.
5. Declarations at depth: `instanceOf` by segment, the three kinds of static
   directory, and `abstract`.
6. Freeze and seal resolution along the real path, `lint --base`, and `guard`.
7. Constraints beneath the contract.
8. `create`, `explain` and generated guidance.
9. `(0..)` and the parent as a level.
10. Ways back to the contract.

Each part moves to `docs/` when it is built: the segment, matching and
requiredness to MATCHING.MD, declarations to INSTANCES.MD, and the order of
directory statements to LOCKS.MD.

## Deferred

- Rule modules in a way back's directory, refining the contract for the levels
  reached through it, such as routes inside a slot.
- One contract used from two unrelated places in the tree. It is written
  twice.
- A declaration for a family of directories, through a placeholder on the way.
- A back-reference to one segment of the capture, such as the last.
- More than one recursive segment in a path.
- Depth limits, such as `[segment](..3)`. The walk would carry a count, and
  what a child directory means below a minimum depth is undecided.

## Open

- Whether the layout in generated guidance lists declared instances as a tree
  or as flat paths once there are many.
- Whether a contract can refuse path directories, for a layout in which every
  level must be an endpoint.
