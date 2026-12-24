# `espalier explain`

Answers what the espalier says about a path, without running any checks.

```bash
espalier explain src/clients/
espalier explain src/clients/stripe/client.ts
espalier explain components/Modal.tsx
```

`espalier build` writes this same information into the repository as documentation, and `espalier lint` delivers the relevant part of it attached to a violation. `explain` is the direct query: useful while authoring an espalier, and useful to an agent that wants the rules for an area before writing anything.

Compilation evaluates function-valued descriptions, guidance, and directory guidance. A file query
uses the declaration's rendered text; it does not rerun the prose callback with
that file's lint captures. See [computed guidance](../../TYPES.MD#guidance).

## Usage

```text
espalier explain <path> [--concise]

  <path>                a file path or a directory prefix
  --concise             show a human summary without authored prose
  --format human|jsonl  output format (default: human)
  --out <dest>          stdout, stderr, or a file path (default: stdout)
  --config <path>       use this config file instead of discovering one
```

A trailing `/` always means a prefix. Without one, the argument is a prefix if the espalier recognizes a directory at that path **and no structural rule owns it as a file**, and a file path otherwise. `espalier explain src/clients` should not answer "not declared" about a directory the espalier plainly describes, and the trie already knows which it is — asking it is cheaper than a flag the reader has to remember.

Both can be true at once. Where a dynamic directory sits beside a dynamic leaf — the shape [MATCHING.MD](../../MATCHING.MD#ambiguity-is-rejected) permits — `clients/registry.ts` matches `clients/[provider]` as readily as it matches `clients/[summary].ts`. The file wins: something owns it, that owner is what the reader is about to write against, and the subtree answer would describe an instance that does not exist. Write the trailing slash to ask the other question.

The path does not have to exist either way. Matching is pure.

## Concise lookup

Use `--concise` to look up ownership and structure without repeating the full
policy text. The default remains the complete explanation.

For a file, the summary keeps its description, owning rule, captures, and
reference implementation. Each applicable constraint appears by name and
source module path, so constraints with the same name remain distinguishable.
Rule bodies are omitted:

```text
$ espalier explain clients/stripe/client.ts --concise

clients/stripe/client.ts                  an integration with an external API

  Owned by  clients/[provider]/client.ts
            provider = "stripe"

  Reference implementation
    clients/stripe/client.ts

  Constraints:
    no-as-any  [...path]/no-as-any.{ts,tsx}.mjs
```

For a directory, the summary keeps its description, captures, declaration
tree (including requiredness), closed-set statement, and child Espalier
boundaries. It omits directory prose and the individual structural-rule
sections; constraints list names and module paths as in file queries.
An empty constraint list has no heading.

Nested answers still identify the Espalier that owns the path. Undeclared and
ungoverned paths retain their complete explanation and exit code. Use the
same query without `--concise` to read the requirements before changing code.

This flag controls human presentation only. `--format jsonl` always carries
the complete answer, including guidance text, whether or not `--concise` is passed.
Both human views support the same `--out` destinations.

## A prefix

Returns everything the espalier declares beneath it: what may exist, which files are required, the rule for each, and every constraint that applies in that subtree.

A concrete directory resolves by the same
[specificity rules](../../MATCHING.MD#ownership) as structural ownership.
Its structural declarations come from the winning branch, rather than merging
with those of broader siblings. Within the returned subtree, maps and rule
lists put narrower patterns before their fallbacks, as in generated guidance.

```text
$ espalier explain components/

components/                              shared UI components

Everything rendered by more than one screen lives here.

A component used by exactly one screen belongs beside that screen instead.

  Declared here:
    ├─ buttons/
    │  │
    │  └─ [button].tsx 0+  a button component
    │
    └─ layouts/
       │
       └─ [layout].tsx 0+  a layout component

  A count after a pattern, such as `0+` or `1+`, is the fewest matching names
  that must exist.

  Every path under components/ must fit the project layout or a documented
  repository-specific purpose.

── components/buttons/[button].tsx ───────────────────────────────────

  a button component

  Guidance
    Default-export a single component named after the file.

  Reference implementation
    components/buttons/SubmitButton.tsx

── components/layouts/[layout].tsx ───────────────────────────────────

  a layout component

  Guidance
    Accept children and no other required prop.

── Constraints applying under components/ ────────────────────────────

  no-as-any                              **/*.ts, **/*.tsx
    Never write as any. Narrow the type instead.
```

**The map, its suffixes and the closed-set sentence are the same text `espalier build` writes into `components/AGENTS.MD`,** from the same code, wrapped to the same width less its indent. One difference: `build` stops its map where a deeper document takes over, while `explain` draws through it. What is required, what may repeat, and where the subtree ends are read off the same lines in both places.

That matters more than it looks. The tempting alternative is to phrase it a second way here — "`[button]` matches one filename segment. Zero or more may exist." — which is the same fact in different words from a different code path, and two code paths stating one fact is a promise to drift. `explain` is the direct query and `build` is the written form of the same answer; if they can disagree, the tool has lost the property it exists to provide.

A static directory that only its [directory module](../../MATCHING.MD#node-kinds) declares is answered here too, with its description and prose, an empty map and no rules: it is a directory of the layout that declares nothing beneath it. It exits `1`, since the prefix holds no declaration.

A child espalier inside the subtree is named, for the reason the generated document names it: the closed-set sentence is absolute, and a boundary a reader can see has to be one the answer accounts for. Names and nothing else, and the same closing sentence — see [build](../build/README.MD#governed-elsewhere).

### A prefix the espalier does not recognize

Answered the way an undeclared path is, in the same words, because it is the same question about a name that is not there:

```text
$ espalier explain components/nosuch/

components/nosuch/ is not declared.

  The espalier recognizes components/
  Declared there:
    buttons/
    layouts/
```

The trailing slash is the question, so a name the espalier declares as a file and not as a directory is answered here too: `clients/registry.ts/` is not a directory, and `Declared there:` is where `registry.ts` appears. Answering with the file's rule would be answering a question that was not asked.

No constraint is listed. A constraint runs on files a structural rule owns, and nothing here owns anything, so the ones whose patterns reach this prefix are rules that will never run.

### A prefix espalier does not govern

Answered like the path of the same name — `node_modules/ is not governed by espalier.` and what excluded it. Exclusion is checked before declaration for a prefix exactly as it is for a path, so the two forms of one question cannot give two answers.

## A path

Returns the rule that owns it, its captures, and every constraint that applies.

```text
$ espalier explain clients/stripe/client.ts

clients/stripe/client.ts                 an integration with an external API

  Owned by  clients/[provider]/client.ts
            provider = "stripe"

  Guidance
    Export a single `create<Provider>Client(config)` factory.

  Reference implementation
    clients/stripe/client.ts

── Constraints applying to clients/stripe/client.ts ──────────────────

  no-as-any                              **/*.ts, **/*.tsx
    Never write as any. Narrow the type instead.
```

A constraint is listed only when this path is admitted by the same directory
pattern and filename-extension or `targets` selector that `lint` uses.
`patterns` are admission globs, not exact filename-selector semantics:
`**/*.ts` as a glob includes `foo.d.ts`, but a `.ts` filename selector does
not. An aggregate does not appear on
an unselected sibling in the same scope.

The path does not have to exist. Matching is pure, so `explain` answers "would this be legal, and what would apply" before the file is written — the same question `lint` answers afterwards, from the same source. The two commands cannot disagree about matching. Whether the `guidance` and the `lint` function describe the same obligation is the author's.

For a path nothing declares, the answer is the deepest recognized node:

```text
$ espalier explain components/Modal.tsx

components/Modal.tsx is not declared.

  The espalier recognizes components/
  Declared there:
    buttons/
    layouts/
```

When the walk reaches only the root, there is nothing to report beyond the violation itself:

```text
  The espalier recognizes nothing on this path.
```

What is declared at a node is names, not descriptions — every child it has, files and directories together, sorted, with directories carrying a trailing `/`. See [MATCHING.MD](../../MATCHING.MD#the-deepest-recognized-node). Ask about one of those names to get its description; the point of this answer is the boundary, and a description here would read as a recommendation.

This is never a ranked guess at where the file belongs.

For a path `espalier` does not govern, the answer says so and names what excluded it:

```text
$ espalier explain package.json

package.json is not governed by espalier.

  Excluded by a pattern in .espalierignore.
```

The exclusion cases read:

```text
  Excluded by a pattern in .espalierignore.
  Not visible to espalier because of a pattern from .gitignore.
  Invisible unconditionally: espalier does not report on its own machinery.
  This path belongs to a linked Git worktree. Run Espalier inside that worktree.
```

Configured exclusions name their source: `.espalierignore` records a governance
exclusion, while an external ignore file records that the path was never part
of Espalier's input. Automatic exclusions identify tool machinery or a linked checkout instead. See [CONFIG.MD](../../CONFIG.MD#ignorefiles).

## Beneath a recursive directory

A file a [recursive directory](../../MATCHING.MD#recursive-directories) owns
is answered with the contract's rule as its owner and the steps as the array
capture. The answer adds `recursive`: the contract's directory as authored,
the instance the file occupies, and the directory module that declares that
instance, or null when none does. [A rule alone can declare
one](../../INSTANCES.MD#declaring-a-directory): `declaredBy` is then the
directory in the rule tree, with a trailing slash and no module named, and the
human form reads `declared by the rules in …`. The human form prints it as
`Instance`:

```text
$ espalier explain routes/markets/[address]/candles/route.ts

routes/markets/[address]/candles/route.ts  the handler

  Owned by  routes/[segment]+/route.ts
            segment = [markets, [address], candles]
  Instance  routes/markets/[address]/candles/, declared in routes/markets/'[address]'/candles/ESPALIER.mjs
```

```json
"recursive":{"contract":"routes/[segment]+/","instance":"routes/markets/[address]/candles/","declaredBy":"routes/markets/'[address]'/candles/ESPALIER.mjs"}
```

A prefix the steps reach carries `recursive` too, and says whether the
directory is an instance or a path directory. It is an instance when it is
declared, or when a file the contract owns occupies it, and `instance` is then
the directory itself; for one of the contract's own subdirectories, such as
`routes/markets/btc/components/`, it is the step that subdirectory is in. For a
path directory `instance` is null, and none of the contract's files is
required there: they have `required` false in the map, since they are
required only in an instance, while a declared instance beneath it keeps its
own. The human map draws them as the contract declares them, tagging only the
ones it declares `optional`:

```text
$ espalier explain routes/markets/

routes/markets/                          market endpoints

  A path directory of routes/[segment]+/: none of the contract's files is
  required in it, and it becomes an instance once it holds one, which then needs
  every file the contract requires.
```

When an instance there would require nothing, because the contract requires
no file, `recursive` adds `requiresNothing: true`, and the human form says so
in place of what an instance needs: "A path directory of …: it becomes an
instance once it holds one of the contract's files; none of them is
required." For the directory holding a `(0..)` contract, and a child leading
back with `{name}(0..)`, the modules of that level refining the contract's
count too.

The human form of an instance reads `An instance of routes/[segment]+/,
declared in …` or `…, occupied by the contract's files.`, and of one of the
contract's own subdirectories `Inside the instance routes/markets/btc/ of
routes/[segment]+/, …`, in place of the `An instance of` line a named instance
gets.

Under `[segment](0..)` the directory holding the contract is a level of it,
and `recursive` adds `parent`, that directory with a trailing slash, wherever
the instance asked about is the parent: on the parent's own prefix, on one of
the contract's directories in it, and on a file the contract owns there. Such a
file is answered with the contract's rule as its owner and `segment: []`, or,
where a module of the parent refines the contract's leaf, with that module as
its owner and the contract's rule first in `inherited`:

```json
"recursive":{"contract":"app/[segment](0..)/","instance":"app/","declaredBy":null,"parent":"app/"}
```

The parent's prefix answer draws its own children, the contract among them.
Its own rules are required as authored, whether or not it is an instance; a
rule refining one of the contract's is required only where the parent is an
instance, and is otherwise `required: false`. A parent
[declared an instance](../../INSTANCES.MD#declaring-the-parent) is one
wherever it exists: `instance` is the parent and `declaredBy` its directory
module, such as `app/ESPALIER.mjs`. The human form says what the parent is,
and when it is not occupied, that it becomes an instance once it holds one of
the contract's files; inside it, one of the contract's directories names it
the same way:

```text
$ espalier explain app/

app/

  The directory holding app/[segment](0..)/, and its level of depth zero: an
  instance of it, occupied by the contract's files.
```

A declared parent reads `…: an instance of it, declared in app/ESPALIER.mjs,
which needs every file the contract or its own refinements require.`, or with
`requiresNothing` `…, declared in app/ESPALIER.mjs; none of the contract's
files is required.`

For a name in the parent that nothing owns, what is declared there is the
parent's children and the contract's.

A child directory that [leads back to the
contract](../../MATCHING.MD#leading-back-to-the-contract), such as a slot
`app/dashboard/@a/` beneath `app/[segment](0..)/@[slot]/{segment}(0..)/`,
adds `child` to `recursive`: the child's directory as authored, with a
trailing slash. Under `{name}(0..)` the child is a level of the contract,
whatever the contract's own repetition: `recursive` adds `level: true`, and
`instance` is the child itself when the contract's files occupy it, or null;
under `{name}+` it is the level the child is in. A file the contract owns
beneath the child is answered with the array down to its level, the child's
name included, and its own `recursive` names that level:

```json
"recursive":{"contract":"app/[segment](0..)/","instance":"app/dashboard/@a/","declaredBy":null,"child":"app/[segment](0..)/@[slot]/","level":true}
```

The child's prefix answer draws the child's own entries, the way back among
them, and lists the contract's rules as well, reached through the way back as
the rule tree writes it, such as `app/dashboard/@a/{segment}(0..)/page.tsx`.
What the child requires it requires wherever it exists, so its own rules are
required as authored. The human form names the child and the contract it leads
back to:

```text
$ espalier explain app/dashboard/@a/

app/dashboard/@a/

  A directory of app/[segment](0..)/@[slot]/, which leads back to
  app/[segment](0..)/: a level of it as well, and an instance of it, occupied by
  the contract's files.
```

Under `{name}+` it reads `…, which leads back to routes/[segment]+/: each
directory beneath it that it does not name is a level of the contract again.`,
followed by the instance it lies in. A child declared at its real path, such
as `app/dashboard/@analytics/ESPALIER.mjs` with `instanceOf = "@[slot]"`, has
`instanceOf` naming the child it is an instance of.

Every name beneath the contract could be one more step, so without a trailing
slash a name the rule tree does not give is asked about as a directory only
where the repository has one; otherwise it is a file, written or not. For a
file the walk does not recognize there, the deepest recognized node is the
contract at the last step reached, or a named level or declared instance
the rule tree names at its own path; see
[MATCHING.MD](../../MATCHING.MD#the-deepest-recognized-node).

## Nested espaliers

The espalier that answers is the nearest one at or above the path — the same rule matching uses, so the answer is the one that would actually govern the file. See [CONFIG.MD](../../CONFIG.MD#nested-espaliers).

```text
$ espalier explain packages/web/src/index.ts

  Answered by  packages/web
```

This is what makes `explain` trustworthy in a monorepo: run it from the repository root or from inside the package and the answer is the same, because the espalier is chosen by the path rather than by the working directory. `explain` never recurses — one path has one owner, so there is nothing to aggregate.

A prefix is a different question. It lists what one espalier declares, so a prefix spanning a child boundary lists only the outer espalier's declarations and says where the boundary is.

## Human layout

Fixed, so the output is scannable and diffable:

- Descriptions align to **column 41** — on the header line and beside a constraint's patterns. The map aligns by its own rule, [as in a generated document](../build/README.MD#the-map).
- A section rule is `── ` plus a title plus a space, padded with `─` to **70 columns**.
- Composed prose wraps at **78** and is indented two, so nothing exceeds 80.
- Text an author wrote — node prose, guidance bodies — is never re-wrapped, exactly as in [build](../build/README.MD#rendering).
- A section with nothing to say is omitted, along with its heading.

The root prefix displays as `./`.

`referenceImplementation` is a repository path and appears on one line beneath
the `Reference implementation` heading. Inline source is not a second form;
when no validated implementation exists, the rule simply has no reference yet.

## Output

As with `lint`, `--format` chooses the encoding and `--out` the destination.

`jsonl` emits **one object**, tagged with a `kind` as in [lint](../lint/README.MD#jsonl). One query, one answer: a consumer parses a single line rather than reassembling a stream, and there is nothing here whose size makes streaming worth that.

The closed-set statement is generated by the same code `espalier build` uses. `explain` and the documentation in the repository cannot drift apart, because there is nothing for them to drift between.

### A declared file path

Carries the owning rule, its declaration as `pattern`, the captures, and every constraint that also applies. When the owner is an abstract contract and no instance declares the file, the answer adds `"abstract":true` and the human form prints an `Undeclared` line under `Owned by`; the exit code stays 0, since the path is owned. In an espalier that [extends](../../CONFIG.MD#extends) another, the answer adds `layers`, the layers the module comes from, base first, each by the `extends` that names it and the project's own by its espalier root; the human form prints them as `Layer`. A prefix answer, each entry of its `rules` and each constraint carry `layers` too.

Where a module sets [`protection`](../../LOCKS.MD) for the rule, the answer adds `protection` and `protectedBy`, the module that decides it. Where one sets it for the file, `files` holds the same two for the file, which a declared group or a directory may decide apart from the rule. In a project on a base these are the project's own settings. The human form prints `Locked by` for a rule that is `"locked"` or `"frozen"`, since changing either needs approval, and `Frozen by` for a frozen file, each with the module. Where an [append-only](../../LOCKS.MD#append-only-collections) collection holds the path, `appendOnly` lists each one, smallest member first, as `{"unit":"file","by":"migrations/[number=0000]_[name].sql.mjs"}`, with `unit` `file`, `group` or `directory`, and the human form prints an `Append-only` line that says what may be added. A prefix answer reports the same for its directory. A rule entry and a grouping that are append-only carry `"appendOnly":true`.

```json
{"kind":"explanation","espalier":null,"path":"clients/stripe/requestModels.ts","rule":"clients/[provider]/requestModels.ts.mjs","pattern":"clients/[provider]/requestModels.ts","captures":{"provider":"stripe"},"description":"request payload types","guidance":"Types only, no runtime code.","referenceImplementation":null,"constraints":[{"name":"no-as-any","rule":"[...path]/no-as-any.{ts,tsx}.mjs","patterns":["**/*.ts","**/*.tsx"],"description":"applies to files with exactly `.ts` or `.tsx` as their extension in this project","guidance":"Never write `as any`.","referenceImplementation":null,"captures":{"path":["clients","stripe"]}}]}
```

### An undeclared file path

`rule`, `pattern` and the guidance text are null, and the answer is the deepest recognized node — never a ranked guess:

```json
{"kind":"explanation","espalier":null,"path":"components/Modal.tsx","rule":null,"pattern":null,"captures":{},"recognized":"components","declared":["buttons/","layouts/"],"constraints":[]}
```

`constraints` is empty because a constraint only runs on a file that has a structural owner. Reporting the ones whose patterns happen to match would describe rules that will never run on it.

### A path espalier does not govern

`ignoredBy` names what removed it from governance: `.espalierignore`, the external
ignore file that hid it, `espalier` for tool machinery, or `worktree` for a path
in a nested linked worktree. Git metadata follows the configured ignore rules.
The human explanation identifies the exclusion and directs worktree queries
to run inside that checkout:

```json
{"kind":"explanation","espalier":null,"path":"package.json","ignoredBy":".espalierignore","rule":null,"pattern":null,"captures":{},"constraints":[]}
```

### A prefix

```json
{"kind":"explanation","espalier":null,"prefix":"components/","description":"shared UI components","body":"Everything rendered by more than one screen lives here.\n\nA component used by exactly one screen belongs beside that screen instead.","referenceImplementation":null,"captures":{},"rules":[{"path":"components/buttons/[button].tsx","pattern":"components/buttons/[button].tsx","rule":"components/buttons/[button].tsx.mjs","description":"a button component","guidance":"Default-export a single component named after the file.","referenceImplementation":"components/buttons/SubmitButton.tsx","required":false},{"path":"components/layouts/[layout].tsx","pattern":"components/layouts/[layout].tsx","rule":"components/layouts/[layout].tsx.mjs","description":"a layout component","guidance":"Accept children and no other required prop.","referenceImplementation":null,"required":false}],"map":[{"path":"buttons/","description":null,"required":null},{"path":"buttons/[button].tsx","description":"a button component","required":null},{"path":"layouts/","description":null,"required":null},{"path":"layouts/[layout].tsx","description":"a layout component","required":null}],"closedSet":"Every path under components/ must fit the project layout or a documented repository-specific purpose.","governed":[],"constraints":[{"name":"no-as-any","rule":"[...path]/no-as-any.{ts,tsx}.mjs","patterns":["**/*.ts","**/*.tsx"],"description":"applies to TypeScript files throughout the project","guidance":"Never write as any. Narrow the type instead.","referenceImplementation":null}]}
```

`rules` is every structural rule in the subtree, in the same order `build`
lists them. `required` is true for named required files and nonempty collections
reachable without inventing dynamic directory instances. It is false for
optional named files, collections that may be empty, and declarations beneath
uninstantiated dynamic directories. For a required dynamic leaf, the requirement is a minimum number of owned
matches rather than a literal filename. `description` and
`body` come from the directory's `ESPALIER.mjs`, and so does
`referenceImplementation`, a directory a placeholder directory matches, or
null; see [TYPES.MD](../../TYPES.MD#referenceimplementation). The human form
prints it after the body as `Reference implementation`, as for a file, and
does so with `--concise` too. For a named instance
directory, `instanceOf` names the contract, such as `[group]/`, and
`captures` holds the instance's bindings. `body` is the instance's own
guidance only. Human output names the contract in both forms. A rule entry
whose contract is abstract carries `"abstract":true`, and one whose module is
not open its `protection`.

It is called `rules` rather than `declared` because `declared` already means something narrower and is already in the output above: the names of a node's immediate children, which is what `lint` attaches to `unexpected_path`. One key, one shape.

`map` is the same subtree the human form draws, as data: one entry per node in map order, `path` relative to the prefix and carrying a trailing `/` for a directory. `required` is null for ordinary directories and zero-or-more dynamic leaves.
It is true for required named leaves, required named directory instances, and
collections with a positive minimum; it is false for optional named leaves
and directory instances. A named entry the rule tree declares optional, a leaf
whose module exports `optional = true` or a named directory instance or
declared level whose `ESPALIER.mjs` does, also carries `"optional":true`,
rendered as the suffix `optional`; it is left out otherwise. Unlike `required`
false, it does not depend on where the entry stands: a recursive contract's
file in a path directory, or a level's refinement where the level is not an
instance, has `required` false and no `optional`. Collection entries include `minMatches` when the
minimum exceeds one. Named specializations include `instanceOf`, the sibling
contract name without a module suffix and with a trailing `/` for directories.
Human maps, including `--concise`, render it as `instance of <contract>`. A
[named level](../../INSTANCES.MD#directories-on-the-way) carries `levelOf`,
the recursive contract it is a level of, by its segment and with a trailing
`/`, such as `"levelOf":"[segment]+/"`, rendered as `level of <contract>`. A
static name whose quoted text holds a bracket, a brace or a quote carries
`"literal":true`, rendered as `literal name`, and its `path` shows the name
as the repository has it, without quotes; a pattern with quoted text beside a
placeholder carries `example`, a real name it matches taken from a
`referenceImplementation` whose path passes through it, when one does, which
the legend's quoting sentence names as `build` does; an abstract contract carries `"abstract":true`, rendered as
📋; an append-only pattern carries `"appendOnly":true`, rendered as
`append-only`; a [way back](../../MATCHING.MD#leading-back-to-the-contract), such as
`{segment}(0..)/`, carries `"wayBack":true`, rendered as 🔙; and a node
whose files are frozen `"frozen":true`. The JSON states each node's own state; a
human map marks only where a freeze begins or ends, ❄️ and ☀️, as a generated
document does, against the prefix's own state, which the answer states above the
map. It lists every member, where a document
[counts](../build/README.MD#counted-members) those with nothing to say.

Each entry also summarizes its declared name. `rank` is how specific it is for
[ownership](../../MATCHING.MD#ownership): `static`, `resolved`, `bound` or
`dynamic`. `captures` lists its captures in order, each with its `name` and,
when constrained, its `mask`, `list` or case `style`, and `optional: true` for
one an alternative can leave out. `backReferences` names the captures it
repeats with `{name}`. Both are left out when empty. In a named instance's map
`path` shows the values the instance binds, `[step=0000]_checkout.sql`, while
`rank` and `backReferences` still describe the declaration,
`[step=0000]_{feature}.sql`:

```json
{"path":"[step=0000]_checkout.sql","description":"a step","required":null,"rank":"bound","captures":[{"name":"step","mask":"0000"}],"backReferences":["feature"]}
```

Human maps use
the same [marks](../build/README.MD#marks) as generated documents, with the
same legends under the map: one for the marks, and one for the masks, lists
and case styles the map shows.
The drawing is not in the JSON, because branch characters and line breaks are a rendering, and a consumer of this format is not reading prose.

`closedSet` is a single unwrapped string, for the same reason.

An unrecognized or ungoverned prefix carries the shapes above rather than a shape of its own, with the queried prefix — trailing slash and all — in `path`. One question answered two ways would be two shapes for a consumer to learn, and the answer does not depend on how the reader spelled it.

A constraint is listed under a prefix when its static prefix and the queried prefix are prefixes of one another — that is, when the subtree could contain a file it matches. It is a deliberately generous test: a constraint that reaches a subtree but happens to match nothing in it today will still match the next file added there.

## Exit codes

| | |
|---|---|
| `0` | the path is declared, or the prefix contains declarations |
| `1` | the path is not declared, or the prefix contains none |
| `2` | operational failure |

A path espalier does not govern exits `1`. Ignored is not declared — the espalier says nothing about it, which is the same answer as for a path it never described, arrived at by a different route. The route is in `ignoredBy`, for anyone who needs to tell the two apart.

Every operational failure code is listed in [ERRORS.MD](../../ERRORS.MD).

## Groupings

A file owned by a rule that exports `groups` is in one group per grouping.
Its explanation lists them under `groups`, each with the grouping's `name`,
`by`, `description`, `guidance`, and `captures`: the values of the `by`
captures, which every member of that group shares. A rule summary under a
prefix lists the same groupings without `captures`, since no file is in hand.
Human output shows each as "Grouped as <name> by <by names>  <description>",
followed by the group's values and guidance; concise output omits the guidance.

An abstract grouping carries `abstract: true`. When the file's group is
declared, the grouping also carries `instance`: the declaring module as
`rule`, its `pattern`, `captures`, `description` and `guidance`, and
`outside: true` when the declaration [narrows its rule](../../INSTANCES.MD#narrowing-a-group)
and does not admit the file. Human output adds "Declared as <pattern>" with
that guidance, and an "Outside" line for a file the declaration does not
admit, or a line saying the group must be declared when an abstract grouping
has no declaration for it. A rule
summary under a prefix lists each grouping's declared groups as `instances`.
A grouping a named instance adds to is one grouping in a file's explanation:
the inherited guidance comes first, the instance's after it, and the nearest
declared group answers. See [INSTANCES.MD](../../INSTANCES.MD#declaring-a-group).

## Inherited contracts

A named specialization remains the concrete owner. File explanations also
include an `inherited` list, in base-first execution order, with each source
rule, pattern, captures, description, and guidance text. Directory rule summaries
include the inherited sources and prose without inventing captures for
uninstantiated members. Human file output names the inherited rules; concise
output keeps their identities and omits long prose. `minMatches` greater than
one appears on collection map entries and in the rendered count.
