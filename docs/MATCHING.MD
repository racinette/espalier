# Matching

This document defines the espalier tree: how a path inside `espalier/` becomes a pattern, and how that pattern claims files in the repository.

Everything else reads from this. `espalier lint` uses it to decide which rules run against which files, `espalier build` uses it to place and render documentation, and `espalier explain` uses it to answer what applies to a given path.

## Node kinds

The espalier is a directory tree. Every entry in it is one of four things.

**Directories** correspond to directories in the repository. `espalier/components/buttons/` describes `components/buttons/`.

**Structural rule modules** are `.mjs` files whose name is the name of the file they govern, plus `.mjs`:

```text
main.ts.mjs               governs  main.ts
[button].tsx.mjs          governs  files with complete extension .tsx here
[migration].up.sql.mjs    governs  files with complete extension .up.sql here
[file].{ts,d.ts,tsx}.mjs  governs  those three complete extensions
```

**Constraint rule modules** are `.mjs` files that sit on a path containing a recursive placeholder. Their filename supplies a rule name and an extension selector, or their module exports `targets` instead:

```text
[...path]/no-as-any.ts.mjs              selects  files with complete extension .ts throughout the project
backend/[...path]/no-fetch.ts.mjs       selects  files with complete extension .ts under backend/
src/[...path]/message-registry.json.mjs selects  files with complete extension .json under src/
src/[...path]/message-registry.mjs      selects  the module's `targets` under src/
```

**Directory modules** are named `ESPALIER.mjs`. They describe their containing
directory, rather than a governed file:

```js
export const description = "Outbound API integrations";
export const guidance = `Every upstream provider gets its own directory.
Nothing outside src/clients/ performs HTTP requests directly.`;
export const fold = false;
```

These exports are optional. `description` and `guidance` may instead be
sync/async functions of the [compilation context](TYPES.MD#directory-modules).
The full list, including `instanceOf` and `abstract`, is in
[TYPES.MD](TYPES.MD#directory-modules); `needsApproval` is in
[APPROVAL.MD](APPROVAL.MD).
`fold = true` folds this directory and its entire subtree
into the nearest enclosing generated document. It changes placement only.
See [Named instances](#named-instances) for context and inheritance.

**A directory module declares its directory.** The tree's directories come
from what the rule tree holds: every directory on the path of a structural
rule module or of a declaration, such as a [named instance](#named-instances)
or a [way back](#leading-back-to-the-contract), and every static directory
that holds an `ESPALIER.mjs`. A constraint's path adds none, so a directory
that holds only constraints is a selection scope and not a directory of the
layout, unless a directory module declares it. A static directory is one whose
path has no placeholder and no back-reference; a [quoted name](#literal-names)
such as `'[slug]'` is static. Such a directory is a directory of the layout
whatever is beneath it: it has a row in the project layout with its
description, its `guidance` is rendered where
[build placement](cli/build/README.MD#where-files-go) puts it, and `explain`
recognizes it. It is static in [ownership](#ownership) too, so beside
`[package]/` a `legacy/` described only by its directory module owns
`legacy/`, as its [instance](INSTANCES.MD#members-and-exceptions), or as a
directory of its own where it says `instanceOf = null`. What the
directory may hold is still declared only by what is beneath it: with nothing
beneath it, every file in it is `unexpected_path`, and it is not required to
exist (see [What must exist](#what-must-exist)).

A directory module in a placeholder directory, one whose path has a
placeholder or a back-reference, does not declare its directory, because a
directory there would claim every name its pattern matches. It is read
through what else the rule tree holds there: a structural rule module or a way
back beneath it, a constraint whose path passes through it, or a named
instance that names it as its contract. Where only a constraint reaches it,
the directory has no row and the walk does not recognize it, and its prose is
rendered beside that constraint, in the document the constraint's
[placement](cli/build/README.MD#where-files-go) gives it. A directory module
there with none of these is read by nothing, and is
`malformed_node_description`.

`ESPALIER.mjs` is reserved. `ESPALIER.mjs.mjs` governs a repository file
named `ESPALIER.mjs`. Legacy `ESPALIER.MD` remains accepted as migration input;
both directory formats in the same directory are rejected.

**Dot-prefixed paths are ordinary paths.** `.env.mjs` declares `.env`, and
`.github/workflows/[workflow].yml.mjs` declares workflow files. The same rules
apply to matching, constraints, creation, documentation, and adoption.

**`skip` excludes rule-tree entries.** Patterns are relative to the espalier
root and use gitignore syntax, read by the same code as `.espalierignore` and
`ignoreFiles`, so a rule directory named `[slug]` is skipped with
`app/\[slug\]/`. Matching directories are pruned before reading their contents, including
any `.mjs` or `ESPALIER.mjs` inside. In directories that are inspected, matching
non-grammar files are skipped; individually skipping a `.mjs` module or
`ESPALIER.mjs` is `skip_hides_grammar`. Exclude a tooling directory as a whole,
for example `.claude/`, rather than hiding individual rule files. Bare names
match at any depth. Dot-prefixed names have no implicit exclusion.
The root `.cache/` directory is reserved for Espalier's bookkeeping and is
not compiled. See [CONFIG.MD](CONFIG.MD#skip).


## Classification

A rule module path that contains `[...name]` outside [quotes](#literal-names) is a **constraint**. Every other rule module is **structural**.

That single signal decides that the leaf is a constraint. The filename and `targets` decide which files it selects; `aggregate` decides how often its `lint` runs:

```text
main.ts.mjs                         structural   leaf is a filename
clients/[provider]/client.ts.mjs    structural   leaf is a filename
[...path]/no-as-any.ts.mjs          constraint   name is no-as-any; selects .ts
src/[...path]/registry.json.mjs     constraint   name is registry; selects .json
src/[...path]/registry.mjs          constraint   name is registry; needs targets
```

`main.ts.mjs` and `no-as-any.ts.mjs` are spelled the same way. They mean different things because one sits on a recursive path and the other does not. For any constraint, the first dot in the leaf separates its rule name from its extension selector; `.mjs` is only the module suffix. All the remaining dotted parts belong to the selector: `migration-order.up.sql.mjs` selects the complete extension `.up.sql`, not `.sql`. A constraint name cannot contain a dot, and an extension selector cannot have an empty dotted part. An extensionless leaf requires `targets`; a leaf with an extension must not export `targets`. A missing or malformed selector is `malformed_constraint_leaf`, and declaring both forms is `module_invalid_export`.

These rules apply equally to per-file and aggregate constraints. `element-frequency.json.mjs` selects files with complete extension `.json` even when it exports `aggregate = true`. That export makes one invocation with the complete selected group; it does not reinterpret the filename.

A path may contain at most one recursive placeholder.

A [recursive directory](#recursive-directories), `[name]+`, is a structural
segment. It does not make a path a constraint.

## Placeholders

Square brackets mark variable parts of a path. Matching preserves the segment's
text, including spaces and line breaks.

`[name]` matches within a single path segment and captures the matched text as a string. It may carry literal text on either side: `[button].tsx`, `test-[name].ts`, `[provider]`. It matches one character or more — `[button].tsx` does not match a file named `.tsx`. In a structural filename with an extension selector, the capture cannot include a dot: `[file].ts` matches `foo.ts`, not `foo.d.ts`. Use `[file].d.ts` or an explicit union to include the latter.

This dot restriction applies to captures, not to literal text or back-references.
`foo.[file].ts` matches `foo.bar.ts`, capturing `bar`. Structural rules match
the authored filename pattern; they do not classify the resulting filename's
complete extension.

A constraint's filename selector does classify that extension: everything from
the first dot in the actual filename. `foo.bar.ts` has complete extension
`.bar.ts`, so a `.ts` constraint does not select it, a `.bar.ts` constraint
does, and `targets = ["**/*.ts"]` selects it by suffix. Structural ownership
and constraint selection answer separate questions.

`[...name]` matches zero or more complete path segments and captures them as an array of strings. It must occupy an entire segment — `foo[...bar]` is invalid — and it is legal only in constraint paths.

`[name]+` matches one or more nested directories, each a directory of the
same contract, and captures them as an array of strings. It is structural,
not a constraint. See [Recursive directories](#recursive-directories).

Segments may follow `[...name]`. `backend/[...path]/handlers/no-fetch.ts` selects files with complete extension `.ts` in matching `backend/**/handlers/` directories, and captures only the segments the placeholder itself spanned — `backend/orders/handlers/create.ts` gives `path: ["orders"]`, not `["orders", "handlers"]`.

`{name}` matches the text a `[name]` earlier in the same path already captured. It is a back-reference, not a placeholder: it captures nothing and introduces no name of its own. See [Back-references](#back-references). Brackets introduce a name and braces never do: `{name}+` and `{name}(0..)`, where `[name]+` or `[name](0..)` is a recursive directory above them, are that contract used again, not a text. See [Leading back to the contract](#leading-back-to-the-contract).

`{a,b}`, with a comma, matches exactly one of its alternatives, and an empty
alternative makes that part of the name optional. See
[Alternatives](#alternatives).

Placeholder names must be unique within a single path. `[provider]/[provider].ts` is rejected — the second one is either a mistake or a back-reference, and `[provider]/{provider}.ts` says which.

Two different placeholders never constrain each other. Both `stripe/stripe.ts` and `stripe/client.ts` match `[provider]/[implementation].ts`, because `[implementation]` is a fresh name that captures whatever is there. When two parts of a path must agree, that is what `{name}` is for.

### Masks

A capture may constrain the text it accepts. The constraint follows the name
after `=` and is a *mask*: a picture of the text, one mask character per
character of the name.

```text
[seq=000000]_[name].tables.sql       six digits, an underscore, then anything
[at=0(14)]_[name].rb                 fourteen digits
[code=AAA]-[n=00]                    three capital letters, a dash, two digits
[slug=a+]                            lowercase letters, one or more
[day=0(4)-0(2)-0(2)]_[title].md      a date, captured as one value
[seq=0(4..)]_[name].sql              four digits or more
[code=A(2..3)0(..2)]                 two or three capitals, then up to two digits
[rev=h(12)]_[name].py                twelve lowercase hex digits
[id=w(11)]                           eleven letters or digits, either case
```

The mask vocabulary is deliberately small. A lowercase mask character means
lowercase and a capital means capitals; only `l` and `w` mean either case:

| Mask | Matches one ASCII |
|---|---|
| `0` | digit |
| `#` | digit, or nothing |
| `a` | lowercase letter |
| `A` | capital letter |
| `l` | letter of either case |
| `x` | lowercase letter or digit |
| `X` | capital letter or digit |
| `w` | letter or digit of either case |
| `h` | digit or `a` to `f` |
| `H` | digit or `A` to `F` |
| `k` | lowercase letter, digit or `-` |
| `K` | capital letter, digit or `-` |
| `s` | lowercase letter, digit or `_` |
| `S` | capital letter, digit or `_` |
| `-` `_` | that character, literally |

`L` and `W` are rejected with a pointer to `l` and `w`, so no capital means
either case.

Suffixes repeat the element before them: `+` means one or more times, and
`(n)` means exactly `n` times. A range counts between two bounds, either of
which may be left open: `(m..n)` is `m` to `n` times, `(m..)` at least `m`
times, and `(..n)` at most `n` times, zero included. `0+` is one or more
digits; `0(4..6)` is four to six, and so are `0(4)#(2)` and `0000##`. `a(..3)`
is up to three letters, which `#` cannot say. `#+`, `a(0..)` and `a(..3)` may
match nothing, so they are legal only beside something required: a mask must
require at least one character, so a capture never matches the empty string,
mask or no mask. A range's bounds must differ, as `(4)` already says
`(4..4)`, and a range takes no `+`.

A mask describes the shape of a name, not its meaning. `0(14)` is fourteen
digits whether or not they form a date; whether they do is a question for the
rule's `lint`, which receives the capture. There are no named formats for the
same reason: a timestamp is fourteen digits in one migration tool and ten in
another, and the mask spells whichever one the repository uses. The one
exception is a [case style](#case-styles), a convention for names that a mask
cannot spell.

`k`, `K`, `s` and `S` are the characters kebab and snake names are written
in, lowercase or screaming, and say nothing about their order: `[NAME=S+]`
accepts `MAX_RETRIES` and also `___`. A digit or a separator is both lowercase
and screaming, so `k+` and `K+` both accept `---`. To require the words and
their separators in order, use a [case style](#case-styles).

Masks never contain a dot, so the dot restriction on structural captures is
unaffected: every mask class excludes `.`, and a bare `[name]` keeps excluding
it in an extension-bearing structural filename.

The two literal characters exist for values that are one thing. A date, a
version or an identifier with internal separators is a single capture when it
is a single value, and templates, back-references and `create` then see it
whole. Split it into several captures when the parts are separately meaningful.

A capture may instead list the names it accepts, in braces:

```text
[kind={tables,views,functions}].sql
```

The alternatives are literal, case-sensitive, nonempty and distinct, and at
least two are required: a single alternative is a static name and should be
written as one. A group declaration's name is the exception, where one name
[narrows its rule](INSTANCES.MD#narrowing-a-group). They may contain `-` and `_` and no other punctuation. A mask
cannot appear inside a list and a list cannot appear inside a mask; a name
that must accept two shapes is two sibling rules, and ownership decides between
them. Inside a capture, braces are always a list; a back-reference is `{name}`
outside one.

A back-reference repeats the bound text and carries no mask of its own:
`{seq=0+}` is rejected. A name is declared once per path, mask included, so
`[seq=000000]` and a later `[seq=0+]` are a duplicate, not a refinement.

Anything after `=` that is not a mask or a list is rejected as
`malformed_placeholder`, naming the offending character. The vocabulary is
built from characters every filesystem accepts, which is why the separators
are `=` and `@` rather than `:`, and why `?` and `*` do not appear.

### Case styles

A capture may require a naming convention instead of a mask. `=` pictures
the characters of a name; `@` names a convention, and the style's name is
written in that style:

```text
[Name@Pascal].tsx                    SubmitButton.tsx, HTMLView.tsx
[name@camel].ts                      useCart.ts, parseHTML.ts
[slug@kebab].ts                      order-history.ts, utf-8.ts
[name@snake].py                      send_email.py
[NAME@SNAKE].ts                      MAX_RETRIES.ts
[NAME@KEBAB].txt                     CONTENT-TYPE.txt
```

| Style | Usually called | Accepts | Not |
|---|---|---|---|
| `kebab` | kebab-case | `user`, `user-id`, `utf-8` | `User`, `user_id`, `user--id`, `-user`, `1-user` |
| `snake` | snake_case | `user`, `user_id`, `utf_8` | `User`, `user-id`, `user__id`, `_user` |
| `KEBAB` | SCREAMING-KEBAB-CASE | `USER`, `USER-ID`, `UTF-8` | `User`, `USER_ID`, `USER--ID` |
| `SNAKE` | SCREAMING_SNAKE_CASE | `MAX`, `MAX_RETRIES`, `HTTP2` | `Max`, `MAX-RETRIES`, `_MAX` |
| `camel` | camelCase | `user`, `userId`, `parseHTML`, `v2Api` | `User`, `user-id`, `2fa` |
| `Pascal` | PascalCase | `User`, `UserId`, `HTMLParser`, `V2` | `user`, `User_Id`, `2Fa` |

`kebab`, `snake`, `KEBAB` and `SNAKE` are words of letters and digits,
lowercase or capital, joined by single dashes or single underscores, starting
with a letter. `camel` and `Pascal` are letters and digits, starting with a
lowercase or a capital letter; capitals may run together, so an acronym is
accepted either way it is written. None of them contains a dot.

A style is the whole constraint: it cannot be combined with a mask, and the
names are case-sensitive and exact, so `[name@kebab-case]` is rejected with a
pointer to `kebab`, and `[name=kebab]` with a pointer to `[name@kebab]`. A
single lowercase word, such as `user`, is kebab, snake and camel at once, and a
single capital word is KEBAB and SNAKE, so sibling rules in two such styles
overlap and are [rejected](#ambiguity-is-rejected); a bare `[name]` beside a
style is a fallback, as beside a mask.

### Captures must be unambiguous

Because captures feed templates, back-references, named instances and
`create`, a name must determine its captures. A segment is rejected as
`ambiguous_captures` when some name could be split between its captures in
more than one way:

```text
[a][b].sql          rejected — "xyz.sql" is a="x" b="yz" or a="xy" b="z"
[a]_[b].sql         rejected — "x_y_z.sql" is a="x" b="y_z" or a="x_y" b="z"
[a=0+]_[b].sql      accepted — a digit run cannot contain the underscore
[a]_[b=0+].sql      accepted — the underscore must follow a, and b is digits
[a]_[b=0+]_[c].sql  rejected — "x_1_2_y.sql" is a="x" b="1" c="2_y" or a="x_1" b="2" c="y"
[a=0(6)]_[b].sql    accepted
[a=x+]-[b=x+].sql   accepted — neither side can contain the dash
```

The error names a filename that splits two ways and shows both splits. The
check is exact: it decides whether any name admits two parses, not whether the
pattern looks ambiguous. The remedy is a mask that excludes the separator, or
a separator that no neighbouring capture can contain.

A segment with [alternatives](#alternatives) is checked once per combination
of them, and is also rejected when two combinations can match one name, since
the name would not say which alternative it took:

```text
{[x]-a,b-[x]}.md    rejected — "b-a.md" is x="b" by the first or x="a" by the second
[a]{,.x}.md         accepted — the second alternative is the first plus ".x"
```

A back-reference inside such a segment is treated as text that no capture can
absorb, because its value is fixed by the enclosing instance before the
segment is matched. A name that could be split differently around that bound
text is matched with the earliest possible split.

### The pattern a rule reports

A rule's `pattern` is its declaration exactly as authored, relative to the
rule-tree root, without the final `.mjs`:

```text
components/buttons/[button].tsx.mjs   →  components/buttons/[button].tsx
clients/[provider]/client.ts.mjs      →  clients/[provider]/client.ts
[...path]/no-as-any.{ts,tsx}.mjs      →  [...path]/no-as-any.{ts,tsx}
backend/[...path]/no-fetch.ts.mjs     →  backend/[...path]/no-fetch.ts
```

That is what `lint` receives as `context.pattern`, what an issue records, what
`explain` reports, and what a computed `guidance` or `description` callback is
given. Nothing is normalized away: placeholder names, masks, back-references,
extension unions and [quotes](#literal-names) all survive, because they carry meaning a glob cannot
express. The file that matched is `context.path`, exact, and the values the
declaration left open are `context.captures`. An inherited check reports its
base declaration, even inside a named instance.

Nothing matches against a `pattern`. The matcher walks segments, and the glob
an aggregate receives as `context.patterns` is its admission selector, derived
from a filename extension or `targets`, not its declaration.

Patterns use `/` as separator on every platform, match case-sensitively even on case-insensitive filesystems, and match dotfiles like any other name. Structural extension unions and constraint filename extension lists are parsed as rule syntax; neither is glob brace expansion.

### Captures

`[name]` produces a string. `[...name]` produces an array of segments, possibly empty. `[name]+` produces a nonempty array of the directories its steps matched. `[name](0..)` produces the same array, empty in the directory that holds the contract. A path with no placeholders produces an empty object. A placeholder inside an alternative the name did not take is absent from the captures, not an empty string: no value and an empty value are different facts.

Matching `clients/stripe/stripe.ts` against `clients/[provider]/[implementation].ts`:

```js
{ provider: "stripe", implementation: "stripe" }
```

Matching `backend/deep/nested/handler.ts` against `backend/[...path]/no-fetch.ts`:

```js
{ path: ["deep", "nested"] }
```

Constraint captures come only from the directory portion of the path. The leaf of a constraint is a rule name, optionally followed by an extension selector, not a placeholder, so the filename is not captured. Read `context.path` on a per-file constraint, or each match's `path` on an aggregate.

### Back-references

A `[name]` says *some text goes here and I will call it name*. A `{name}` says *that same text, again*.

```text
clients/[provider]/{provider}.ts.mjs
```

`clients/stripe/stripe.ts` matches. `clients/stripe/client.ts` does not, and neither does `clients/stripe/twilio.ts`. The directory named the file.

A back-reference repeats dots too. For a provider named `foo.bar`, this rule
requires `clients/foo.bar/foo.bar.ts`. That filename's complete extension is
`.bar.ts`, so a `.ts` constraint does not select it. Repeating a directory name
does not change how constraints classify the resulting filename.

**A back-reference resolves to exactly one name once its capture is bound.** Everything else follows from that sentence. It is required for each instance, the way a static leaf is required — `clients/twilio/` without a `twilio.ts` reports `missing_required_file`. It beats a dynamic sibling for ownership, because naming one file is more specific than matching many. And it can never be ambiguous with a static sibling, because by the time it is compared it is a literal too.

It must refer to a `[name]` **earlier in the effective contract path**. A named
`instanceOf` specialization retains captures from its base. For example, a
required `stripe/` specializing `[provider]/` binds `provider = "stripe"`, so
an inherited `{provider}.ts` requires `stripe/stripe.ts`. An unbound
`{provider}` is `unbound_backreference`, reported at compile time.

It carries literal text like any other segment part: `[provider]/{provider}.test.ts`, `[provider]/test-{provider}.ts`. Nothing stops it appearing in a directory segment either — `[provider]/{provider}-config/settings.ts` — though the leaf is where it earns its keep.

A segment may hold a back-reference **and** a placeholder: `[provider]/{provider}-[kind].ts` names one file per provider per kind. Such a segment is *bound* rather than resolved, because it still matches many, and it outranks every plain dynamic sibling, because each of its names is tied to its instance. It competes only with bound siblings, and is checked against them for ambiguity.

A generated document for one named instance writes its bound values in:
under `stripe/`, `{provider}-[kind].ts` is shown as `stripe-[kind].ts`.

Back-references state naming relationships directly in the tree.
`[provider]/[implementation].ts` captures the filename stem independently of
the provider name; `[provider]/{provider}.ts` requires the names to agree.
The relationship is part of structural matching rather than a separate lint
check, and `create` can derive the required filename from the directory.

### Literal names

Some repositories name real paths with brackets. A Next.js app router has a
directory called `[slug]` and a pages router has a file called `[id].tsx`,
and the brackets are the name. A rule module's path is its pattern, so text
between single quotes in a rule-tree name is literal: every character there
stands for itself, and the quotes are not part of the name.

```text
app/'[slug]'/page.tsx.mjs           governs  app/[slug]/page.tsx
pages/'[id]'.tsx.mjs                governs  pages/[id].tsx
app/'['[param@camel]']'/            a directory named a camel-case word in brackets
app/'[...'[rest@camel]']'/          app/[...path]/, capturing rest = "path"
docs/'{draft}'.md.mjs               governs  docs/{draft}.md
releases/[name]'+'/                 a directory whose name ends in a plus sign
```

A quoted part is literal text like any other in a segment. A segment whose
only variable-looking parts are quoted is static: it names one path, its files
are required by default, it beats a dynamic sibling for the path it names, and
it is an instance of the pattern that admits it, so `[slug]` inherits
everything a `[route]` must have:

```js
// espalier/app/'[slug]'/ESPALIER.mjs
export const description = "a route with a parameter";
```

It captures nothing of its own: an inherited `[route]` rule sees
`route = "[slug]"`, and so does the quoted rule, as that rule's instance. A segment
with a quoted part beside a placeholder is dynamic, and takes part in
ownership and in the [ambiguity checks](#ambiguity-is-rejected) by the names
it matches: `'['[param@camel]']'` matches `[post]`, capturing
`param = "post"`, and does not match `post`.

- A quote opens literal text and the next quote closes it. Inside, `''` is one
  quote character, so a name with an apostrophe is written `'O''Brien'`.
- A quote with no partner is `malformed_placeholder`, and so is an empty pair.
  Outside quotes an apostrophe is never text: a name that holds one quotes it.
- Quotes do not nest, and do not stand inside a placeholder, a mask, a list or
  a pair of braces; they sit between those parts. A quote in one of them is
  `malformed_placeholder`.
- Quoting text that needs no quotes changes nothing: `'main'.ts.mjs` is
  `main.ts.mjs`. Names are compared without their quotes, so the two spellings
  in one directory are one declaration written twice, and are rejected as
  `duplicate_structural_rule`. So is one directory written both ways.
- A dot inside quotes is a dot, and takes part in the extension as any literal
  dot does: `[name]'.d'.ts` has the extension `.d.ts`. A bracket inside quotes
  stays text when the extension is read: `'[id]'.tsx` has no placeholder.
- A constraint's leaf is a rule name and a selector, not a path, and a quote
  there is `malformed_constraint_leaf`. Its directory segments accept quotes,
  and a `[...` inside quotes is text, not a recursive placeholder.

A reference to a rule-tree name is written as the name is:
`instanceOf = "'['[param]']'"` names that sibling. A rule's
[`pattern`](#the-pattern-a-rule-reports) and `explain` show the declaration as
authored, quotes included, while `context.path` and the captures hold what the
repository holds.

The generated layout is read to find where a real file goes, so it shows a
static name as the repository has it and a pattern as it was written. A static
name holding a bracket, a brace or a quote is shown without its quotes and
marked `literal name`: `[slug]/` with `(literal name, instance of [route]/)`.
Without the mark, a bracketed name on the map is a placeholder. A name with a
quoted part beside a placeholder is shown as authored, `'['[param@camel]']'/`,
since the quotes are what tell its literal brackets from its placeholder, and
the legend of a document that shows one explains quotes once, with a real
name it matches when a `referenceImplementation` passes through it.

`targets`, `context.files()`, `.espalierignore`, `skip` and every ignore file
keep their own syntax. They are globs and gitignore patterns, where a bracket
is escaped with a backslash and a quote is an ordinary character: the target
`"\\[slug\\]/**"` selects under the repository's `[slug]/`, and `skip` names
the rule-tree directory `'[slug]'` as `app/'\[slug\]'/`.

The module export `literalName`, which once declared a whole name literal, is
rejected: `module_invalid_export` on a rule module and
`malformed_node_description` on a directory module, with the quoted name to
rename the module or directory to. [`espalier migrate`](cli/migrate/README.MD)
makes the rename.

### Multiple extensions

A dynamic structural file leaf may list alternative fixed suffixes; a constraint
leaf may list alternative complete extensions:

```text
[file].{ts,d.ts,tsx}.mjs            owns files with exactly those complete extensions
[...path]/no-as-any.{ts,tsx}.mjs     applies to files with complete extensions .ts and .tsx
```

This is one rule with several explicit branches, not glob brace expansion.
Structural branches retain the same dot-free capture rule: `[file].{ts,tsx}`
does not own `foo.d.ts`, but `foo.[file].{ts,tsx}` owns `foo.bar.ts`.
Constraint branches compare the actual filename's complete extension, so
`.ts` does not include `.d.ts` or `.bar.ts`. Each owned file invokes its
structural rule once. Each selected file invokes a per-file constraint once,
even if more than one branch or target glob could admit it.

Per-file and aggregate constraint leaves may both list extensions. Each listed suffix may contain dots: `migration-order.{up.sql,down.sql}.mjs` selects both migration file kinds. Dynamic structural leaves may do the same. A literal structural leaf names one required file, however, so `main.{ts,tsx}.mjs` would leave requiredness ambiguous. It is rejected as `extension_list_on_structural_leaf`; write two literal rules or a dynamic rule, whichever reflects the intended structure.

Braces therefore mean four things, and which one is decided by place and by
a comma:

```text
braces after the rule name in a constraint leaf          an extension list
braces after = inside a capture                          a list of names
braces holding a comma, in a structural path             alternatives
braces holding one name, in a structural path            a back-reference
```

An extension union is alternatives at the end of a dynamic filename. Braces
inside [quotes](#literal-names) are text and mean none of these.

A constraint leaf is a rule name plus an optional selector rather than a segment
that matches a file, so a back-reference has nothing to refer to there. A
literal structural filename cannot list alternatives; a dynamic one can. A
single `{name}` in a structural path remains a back-reference, including in a
filename such as `[file].{provider}.ts`; a comma marks the extension union.

### Alternatives

Braces holding a comma, anywhere in a structural path, match exactly one of
the alternatives between the commas. An empty alternative makes that part of
the name optional. Migration steps that are tables, indexes or grants, where a
grant also names the role it is for, are one rule:

```text
[num=00000][ord=00]_[table=a+].[kind={tables,indexes,grants}]{,.[role=a+]}.sql

0000900_user.tables.sql           num 00009, ord 00, table user, kind tables
0000902_user.grants.admin.sql     num 00009, ord 02, table user, kind grants, role admin
```

`{,.[role=a+]}` is either nothing or a dot and a role. Because all three kinds
are one rule's files, one [grouping](TYPES.MD#groups) by `num` and `table`
judges a table's whole set. That a role belongs only on a grant is the rule's
`lint` to check, in one line.

An alternative holds literal text, placeholders and back-references. A
placeholder in an alternative the name did not take is absent from the
captures. One name may appear in several alternatives and is then one capture,
bound by whichever matched. A grouping may not group by a capture that some
alternative leaves out, since some files would have no value for it; that is
`module_invalid_export`.

Alternatives do not nest, and none may be written twice; either is
`malformed_placeholder`. A name whose only variable part is a set of
alternatives, such as `README{,.local}.MD`, names several files with no
placeholder to tell them apart, so whether it is required has no one answer:
it is rejected as `extension_list_on_structural_leaf`, as an extension list on
a literal filename is. Two alternatives that could match one name are
`ambiguous_captures`; see [Captures must be unambiguous](#captures-must-be-unambiguous).

Inside a filename with an extension, captures in an alternative stay free of
dots, as every capture there does, so the dots of `{,.[role=a+]}` are the
literal text that separates the parts. Alternatives take part in ownership like
any other part of a pattern: `[n=a+].x.md` is strictly narrower than
`[n=a+]{,.x}.md` and wins beside it. Generated guidance explains an empty
alternative in the document's legend.

### Target selectors

The module export `targets` selects files when the constraint filename has no
extension selector:

```js
export const targets = ["*/queries.sql"];
```

The selector patterns are relative to the compiled prefix **before** the
recursive placeholder, taken from directory segments. Beneath a
[recursive directory](#constraints-beneath-the-contract) that prefix is the
instance's own directory. They form a positive
union and intersect the directory pattern. A filename extension selects the
complete extension exactly; a target glob such as `**/*.ts` also matches
`foo.d.ts`. Generated guidance distinguishes these forms. Neither form can
claim an unowned path, override an ignore, or declare that a file must exist.
Captures still come from the constraint path. Scoped `lint` and `explain` do
not move the selector origin.

```text
[...path]/registry.mjs                      origin is the repository root
backend/[...path]/registry.mjs             origin is backend/
src/[area]/[...path]/registry.mjs           origin is src/*/
backend/[...path]/handlers/registry.mjs    origin is backend/
routes/[segment]+/[...path]/registry.mjs   origin is each instance, such as routes/markets/btc/
```

Trailing directory segments stay in candidate matching, not in the origin.
The directory pattern of `backend/[...path]/handlers/registry.mjs` admits only
candidates matching `backend/**/handlers/*`; a selector `*/foo.ts` becomes
`backend/*/foo.ts` and is then intersected with those candidates.

For `fixtures/[...fixture]/query-count.mjs`, `targets = ["*/queries.sql"]`
selects `fixtures/alpha/queries.sql` while rejecting
`fixtures/alpha/schema.sql`. The directory pattern still determines which
paths can match; `targets` does not extend its reach.

To select all file types in scope, use an extensionless filename and
`targets = ["**/*"]`. Ignored, ungoverned, and structurally unowned files
never join the selection.

### Glob syntax

`targets` and `context.files()` use [minimatch](https://github.com/isaacs/minimatch)
to match paths already known to Espalier. They do not perform another filesystem
walk. `targets` uses the origin described above; `files()` patterns are relative
to the repository root and query governed files, including those without a
structural owner.

Supported syntax includes `*` within a segment, `?` for one character,
character classes such as `[a-z]`, brace alternatives such as `*.{ts,tsx}`,
brace ranges such as `file{1..3}.ts`, and extglobs such as `@(main|index).ts`.
`**` crosses directory boundaries when it occupies a whole segment;
`**/` also matches zero directories. Embedded stars, as in `a**b`, stay
within one segment.

Matching is case-sensitive, includes dotfiles in the eligible set, and uses
`/` separators on every platform. A pattern matches the whole path, not just
its basename: `*.ts` does not match `src/main.ts`. Leading `#` is literal,
not a comment. Whole-pattern negation is disabled; `targets` additionally
rejects leading `!` as part of its positive-selector contract.

Backslashes escape glob punctuation. In a JavaScript string, write
`"src/literal\\?.ts"` to match the literal path `src/literal?.ts`.
`targets = ["**/*.{ts,tsx}"]` is equivalent to
`targets = ["**/*.ts", "**/*.tsx"]`. Both also select compound names ending
in those suffixes, such as `foo.d.ts`; structural extension unions keep their
separate filename-pattern semantics.

Espalier escapes literal text from structural directory segments when composing
constraint admission globs. A directory named `literal?` in a rule path stays
literal; only exported target patterns introduce glob syntax there.

External ignore files, `.espalierignore` and `skip` use gitignore syntax.

## Ownership

Every governed file must be owned by **exactly one** structural rule. An unowned
file is a violation, not a second kind of valid ownership.

Structural rules compile into a trie, one node per path segment, together with every static directory that holds a [directory module](#node-kinds). Matching walks the trie segment by segment, and at each level a more specific node wins:

```text
static  >  resolved  >  bound  >  dynamic
```

A **static** segment is a literal, including a bracketed name in quotes,
such as `'[slug]'` (see [Literal names](#literal-names)). A **resolved** segment contains a back-reference and becomes a literal once the captures above it are bound. A **bound** segment contains both a `[name]` and a back-reference, such as `[step]_{feature}.sql`: it matches many, but only names tied to its instance. A **dynamic** segment contains a `[name]` and no back-reference.

The order is specificity, not a table to memorise: a segment that names one file beats one that names many, a segment that always names the same file beats one that names a different file per instance, and a name tied to its instance beats one that is not. Only siblings of one kind compete, so `[step]_{feature}.sql` owns `0001_checkout.sql` in `checkout/` beside `[step]_[name].sql`, whatever either admits elsewhere.

Within dynamic siblings, a pattern that matches a strict subset of another
pattern's names wins. Every name matched by the narrower pattern also matches
the broader one, and the broader pattern admits additional names.
`[name]-checksonly/` therefore owns
`011_flight_arrivals-checksonly/` beside `[world]/`; `[world]/` owns the
remaining directories. This applies to file leaves too: `test-[name].ts`
owns `test-a.ts` beside `[file].ts`. The comparison uses the names the
patterns can match, not their lengths, capture names, or declaration order.
The winning directory alone declares its contents; a failed match inside it
does not fall back to a broader sibling. A static name, or a file
named by back-references, is the exception: it is an [instance](INSTANCES.MD#members-and-exceptions) of the pattern that admits
it, and inherits that contract, unless it says `instanceOf = null`.

Given:

```text
clients
└─ [provider]
   ├─ requestModels.ts.mjs
   └─ [implementation].ts.mjs
```

`clients/stripe/requestModels.ts` is owned by the static rule, not by `[implementation].ts`, even though both patterns match it. It is an instance of `[implementation].ts`, whose checks run on it too, unless the static rule says `instanceOf = null`.

The winning structural rule's `lint` runs, together with every contract it
explicitly inherits. Unrelated matching siblings do not run. See
[Named instances](#named-instances). A rule's `groups` run once per group
beside it; see [TYPES.MD](TYPES.MD#groups).

Constraints work differently. They do not participate in ownership and they do not compete. **Every** constraint whose directory pattern and selector admit a file runs against it, in addition to that file's structural owner.

A constraint only runs on a file that **has** a structural owner. The espalier's reach is the tree it declares: a file no structural rule claims is reported once as `unexpected_path` and otherwise left alone. Nothing has said that file belongs to this project, so nothing gets to say how it should be written.

In a conforming repository this distinction is invisible — every file has an owner, so every matching constraint applies. It matters only while the repository is out of conformance, where it stops one undeclared file from producing an issue for every constraint whose selector happens to match it.

## Ambiguity is rejected

Structural ownership must be unambiguous before repository files can be
linted. The following configuration errors stop compilation and exit `2`.

**Overlapping dynamic siblings.** Two dynamic patterns competing for files or
directories conflict when they overlap and neither matches a strict subset of
the other's names, and the error names the shortest name both match.
Equivalent patterns also conflict:

```text
[component].tsx
[helper].tsx          rejected — both are *.tsx
```

```text
[name].ts
test-[name].ts        accepted — the test pattern is a strict subset
```

```text
[name]-test.ts
test-[name].ts        rejected — "test-x-test.ts" matches both
```

Dynamic siblings that cannot collide are fine:

```text
[component].tsx
[helper].ts           accepted — no filename ends in both
```

A broad fallback can sit beside several disjoint specializations:

```text
prefix1-[name]/
prefix2-[name]/
[world]/              accepted — the prefixed patterns win their directories
```

It cannot resolve an overlap between incomparable patterns:

```text
prefix-[name]/
[name]-suffix/
[world]/              rejected — "prefix-suffix" matches both specializations
```

Nested strict subsets are allowed, and the narrowest matching pattern wins.
A mask narrows a capture the same way, so masked and unmasked siblings can
coexist:

```text
[seq=0(6)]_[name].sql
[seq=0+]_[name].sql
[stem].sql            accepted — each owns what the narrower ones do not
```

An extension union follows the same rule: `[file].ts` wins its files beside
`[file].{ts,tsx}`, which owns the remaining `.tsx` files.
Containment is established from the patterns, independently of repository
contents. Back-references share their bound values; common bound prefixes and
suffixes can be compared directly. If remaining back-references prevent
Espalier from proving strict containment or disjointness, the overlap is rejected.

Siblings only conflict within their own tier. Static names cannot collide with each other at all, and a static, resolved or bound sibling beside a dynamic one is decided by specificity rather than by guessing — `requestModels.ts`, `{provider}.ts` or `[kind]_{provider}.ts` beside `[implementation].ts` are all fine. Two bound siblings are checked for ambiguity as dynamic ones are. Two *resolved* siblings are also checked for ambiguity, because different back-references can resolve to the same text:

```text
[region]/[provider]/{region}.ts
[region]/[provider]/{provider}.ts     rejected — "eu/eu/eu.ts" satisfies both
```

Whether the two captures are ever equal is a fact about the repository, not about the espalier, so it cannot be settled at compile time. Undecidable is undecidable.

References to the same capture share one value. A shared prefix or suffix
therefore cannot make otherwise distinct names collide:

```text
clients/[client]/{client}.ts
clients/[client]/{client}.test.ts    accepted — the same name, different suffixes
```

For `clients/foo.bar/`, these require `foo.bar.ts` and `foo.bar.test.ts`.

Within a tier, the conflict is between siblings competing for the same thing: two leaves that could own one file, or two directories that could claim one subtree. A dynamic directory beside a dynamic leaf is not a conflict even when their names overlap, because a directory never owns a file:

```text
clients/[provider]/client.ts
clients/[list].ts     accepted — one claims directories, the other files
```

It is a strange enough shape to be worth a second look when you write it, and it makes a directory harder to describe — everything nested under the catch-all directory and everything caught beside it have to be explained in the same breath. But it is decidable, and decidable is the bar.

**Recursive directories.** A recursive directory competes with its siblings
by the names one step admits, and a dynamic child directory of it is compared
with one more step; see [How steps are matched](#how-steps-are-matched). In
the directory that holds a `[name](0..)` contract, the directory's own
patterns and the contract's compete as siblings; see
[The parent as a level](#the-parent-as-a-level).

**Inconsistent capture names.** A dynamic directory is one node in the trie, so it has one name:

```text
clients/[provider]/client.ts.mjs
clients/[vendor]/requestModels.ts.mjs     rejected
```

Both branches describe the same directory. Pick one name:

```text
clients/[provider]/client.ts.mjs
clients/[provider]/requestModels.ts.mjs   accepted
```

Ambiguity is never resolved by declaration order or alphabetically. An espalier that cannot decide is a broken espalier.

## What must exist

Ordinary directories derive their requirements from their contents. A named
directory instance is itself required unless
it exports `optional = true`; an absent required instance reports
`missing_required_directory`, even when all its children are optional.

**Static leaves are required unless their module says otherwise.** `main.ts.mjs` means `main.ts` must exist, and its absence is `missing_required_file`. A module exporting `optional = true` declares a file that *may* exist: it is owned, documented and linted whenever it is there, and nothing is reported when it is not. See [TYPES.MD](TYPES.MD#optional).

**Resolved leaves are required per instance.** `[provider]/{provider}.ts.mjs` means each provider directory must contain a file named after itself. It behaves as a static leaf does, one instance at a time: `clients/stripe/` without `stripe.ts` reports `missing_required_file`, and `optional` relaxes it the same way. A required named specialization can bind the placeholder and make the resolved
file required without waiting for an unnamed dynamic instance to appear.

**Bound leaves are collections per instance.** `[provider]/{provider}-[kind].ts.mjs`
is a collection in each provider directory, counted and constrained by
`minMatches` as a dynamic leaf is below.

**Dynamic leaves are collections.** `[util].ts.mjs` allows zero or more owned
files by default. `minMatches = N` requires at least N owned files in the
containing directory. `optional` is invalid on dynamic leaves. Each owned file
follows its rule; a matching file claimed by a more specific sibling follows
that sibling's rule instead and does not count toward the collection, unless
the sibling is an instance of it. An `abstract`
collection admits the same files but reports any that are not declared
instances; see [INSTANCES.MD](INSTANCES.MD).

A required collection on the static spine must meet its minimum even if its
containing directory is absent. Beneath a dynamic directory, each instantiated
owning directory must satisfy it separately. Static subdirectories retain that
requirement, but uninstantiated dynamic subdirectories do not. An extension
list such as `[name].{ts,tsx}` is one collection: either extension can satisfy
it. Ignored, externally invisible, and child-espalier files do not count.
Linked worktrees remain outside the parent's authority.

A collection with fewer owned files than its `minMatches` reports
`missing_required_match` against its containing directory (`.` at the repository root), with the declaration,
rule module and bound directory captures in metadata. The author chooses a
concrete filename; Espalier cannot derive one from a placeholder.

**Dynamic directories are collections.** `clients/[provider]/` may have zero instances.

**Instantiating a dynamic directory makes its static and resolved descendants required.** Given:

```text
clients
└─ [provider]
   ├─ client.ts.mjs
   └─ requestModels.ts.mjs
```

An empty `clients/` is valid. Once `clients/stripe/client.ts` exists, `clients/stripe/requestModels.ts` is required and its absence is reported. A sibling `clients/stripe/notes.md` is `unexpected_path` unless another structural rule owns it or it is ignored.

Any governed file under the instance instantiates it, whether or not a structural rule owns that file. `clients/stripe/notes.md` alone is enough: something is there, so the directory exists, and a `clients/stripe/` that exists without a client is exactly the drift this reports. Ungoverned files do not count.

**An independent directory a more specific sibling describes is not an instance.** Requiredness uses the same specificity as ownership: static, then resolved, then bound, then the narrowest matching dynamic pattern. Thus `clients/` beside `[area]/`, where its module says `instanceOf = null`, is `clients/`, and nothing under it is asked to satisfy `[area]/`. One that does not say so is an instance and keeps the inherited requirements. Likewise `[name]-checksonly/` beside `[world]/` requires only the checksonly branch's descendants in matching directories. Otherwise a broad pattern would demand files inside a directory a different rule describes. The two questions — who owns this file, and what must exist — are answered from one tree and must be answered the same way.

**Optional descendants stay optional per instance.** `clients/[provider]/webhook.ts.mjs` marked optional means any provider may have a webhook and none has to. The shared files remain required for every instance; the optional file has
an explicit rule whenever it is present.

**Ordinary directories derive requiredness from their contents.** Named directory
instances are required themselves, even when their inherited contents are optional.
An instance with `optional = true` may be absent; its required contents apply
when it exists. A static directory that a directory module declares with
nothing beneath it is an ordinary directory that requires nothing: it may be
absent, and while it holds only ignored files or a child espalier nothing is
reported about it. `optional` on
its module is `malformed_node_description`, as on every directory module
that describes no instance.

**Constraints require nothing.** They describe how matching files are written. They never make a file mandatory.

Use a static leaf when a particular file is mandatory, and a dynamic leaf with
`minMatches = 1` when a collection must be nonempty.

A [recursive directory](#recursive-directories) is instantiated differently:
only the files its contract owns, or a declaration, make a directory one of
its instances.

## Recursive directories

A recursive directory is one directory contract that holds at any depth:

```text
espalier/routes/
  [segment]+/
    ESPALIER.mjs
    schema.ts.mjs
    queries.ts.mjs
    present.ts.mjs
    route.ts.mjs
```

It fits nesting that is itself the architecture, such as a tree of routes. Where files
at any depth share only a check, a `[...name]` constraint says that.

### The segment

`[name]+` matches one or more nested directories, each of them a directory of
this contract. Each directory it matches is a **step**. The segment is one
placeholder followed by a repetition, with no literal text beside it, and is
legal only as a directory: as a file it is `malformed_placeholder`.

| Segment | Depth |
|---|---|
| `[name]+` | one directory or more |
| `[name](0..)` | none or more: the directory that holds the contract is a level too; see [The parent as a level](#the-parent-as-a-level) |

`?` and `*` cannot appear in a filename on every platform, which is why none
or more is written as a range. These two are the only repetitions accepted;
any other count or range, such as `[name](2..4)` or `[name](1..)`, is
`malformed_placeholder`.

A contract is one directory or more unless it says otherwise. A contract that
reaches the directory holding it says so with `(0..)`, because that directory
then answers to two sets of declarations, its own and the contract's, and the
path should show it.

A mask, a list or a case style keeps its place inside the brackets and
constrains each step separately: `[segment@kebab]+`, `[segment=k+]+`. A
directory whose name the mask refuses is not a step, and what lies beneath it
is `unexpected_path`. A layout whose steps include names the mask refuses,
such as parameter directories `[address]` beside kebab-case ones, names them
as a child that leads back; see
[Naming the steps](#naming-the-steps).

A `+` or a `(0..)` after a placeholder repeats the segment only in a segment
of exactly this shape. Anywhere else it is literal text: `[name]x+` matches
names ending in `x+`, `[name]'+'` names ending in a plus sign, and
`x[name](0..)` names that start with `x` and end in `(0..)`.

A path holds at most one recursive directory, and so does a directory; either
excess is `multiple_recursive_placeholders`. A constraint's `[...name]` may
follow `[name]+` or `[name](0..)` in its path, and a `[...name]` before it is
`multiple_recursive_placeholders` too; see
[Constraints beneath the contract](#constraints-beneath-the-contract).

### The array capture

The capture is an array of the directories the steps matched, in order.
`routes/markets/[address]/candles/route.ts` gives
`segment: ["markets", "[address]", "candles"]`. A file in a static
subdirectory of the contract captures only the steps:
`routes/markets/components/chart.ts` under `[segment]+/components/[name].ts`
gives `segment: ["markets"]`. The array is empty only for a file the contract
owns in the directory that holds a `(0..)` contract: `app/page.tsx` under
`app/[segment](0..)/page.tsx` gives `segment: []`. Beneath a child that
[leads back](#leading-back-to-the-contract) the array holds that child's name
too.

A back-reference to the array, `{segment}`, is `unbound_backreference`: an
array has no one text to repeat. `{segment}+` and `{segment}(0..)` are a
different thing, the contract again; see
[Leading back to the contract](#leading-back-to-the-contract). A
[grouping](TYPES.MD#groups) cannot group by the array, which is
`module_invalid_export`; groups are already counted per directory.

### How steps are matched

Under `[segment]+` the directory that holds the contract, `routes/` above, is
an ordinary directory and never a step: `routes/route.ts` is
`unexpected_path`. Under `[segment](0..)` it is a level of the contract as
well; see [The parent as a level](#the-parent-as-a-level).

At each level beneath the contract, a directory is tried against the
contract's own children first, by the order of [Ownership](#ownership):
static, resolved, bound, dynamic. A directory none of them claims is one more
step. A name with an extension, such as `x.ts/`, is a level like any other for
matching and `lint`; only `espalier create` asks for it with a trailing slash,
since without one the name reads as a file. See
[A name with an extension](cli/create/README.MD#a-name-with-an-extension).
The step competes as a dynamic sibling of the contract's children,
compared by the names it admits:

- A static child directory, such as `[segment]+/components/`, owns that name
  at every level, so no step is called `components`. Beneath it nothing is a
  step.
- A dynamic child directory is accepted when its names are a strict subset of
  the step's, or share none with it, and is otherwise `ambiguous_siblings`.
  `[segment]+/_[private]/` takes every directory starting with `_`; an
  unmasked `[segment]+` beside `[segment]+/[other]/` is rejected.
- A static or strictly narrower dynamic sibling beside the contract, in the
  directory that holds it, wins its names there as beside any dynamic
  directory. An overlapping sibling that is not narrower is
  `ambiguous_siblings`.

The contract's file leaves are matched in every directory the walk reaches.
Matching is one walk with no backtracking, and every governed file has at most
one owner.

### Instances are occupied directories

A directory the steps reach is an **instance** of the contract when it is
occupied, and is otherwise only a **path** directory.

A directory is occupied when it holds a file the contract owns that is not
reached through a further step or a
[way back](#leading-back-to-the-contract), or when it is a
[declared instance](INSTANCES.MD#declaring-an-instance-at-depth). A file in
one of the contract's own subdirectories counts for the directory that
subdirectory belongs to. A file inside a nested step counts for the nested
directory and not for the one around it, so instances nest, and each is an
instance of its own.

Only owned files occupy a directory. A stray `routes/markets/notes.md` is one
`unexpected_path`, and `markets/` stays a path directory. A path directory
owns no file, and none of the contract's files is required in it.

The contract's directory module may name one instance as its
[`referenceImplementation`](TYPES.MD#referenceimplementation), such as
`"routes/orders/history/"`; a path directory is refused.

A step may be named in the rule tree at its own path: a declared instance,
such as `espalier/routes/markets/'[address]'/candles/ESPALIER.mjs` exporting
`instanceOf = "[segment]+"`, and the named levels on the way to one. The
walk takes such a directory by its static name, and it is still a step: its
name joins the capture, the contract's children are matched inside it, and a
further step may follow. A static directory beside the contract that holds a
structural rule module of its own is a declared instance. One whose module says
`instanceOf = null` is not a step: it owns its subtree and wins its name, as
beside any dynamic directory. See
[Directories on the way](INSTANCES.MD#directories-on-the-way).

### What an instance requires

Requiredness applies per instance, by the rules of
[What must exist](#what-must-exist):

- A static or resolved leaf of the contract is required in every instance,
  and `optional = true` relaxes it.
- A dynamic leaf is a collection per instance, counted by `minMatches`.
- Requirements in a static subdirectory of the contract apply per instance.
- The contract may have no instances at all.

With the four endpoint files above, `routes/markets/` that holds only
directories requires nothing, `routes/referrals/` that holds a `route.ts` must
have all four, and `routes/referrals/hops/route.ts` makes `hops/` an instance
of its own that must have all four too. A contract whose leaves are all
optional requires nothing anywhere.

### The parent as a level

Under `[name](0..)` the directory that holds the contract is its level of
depth zero:

```text
espalier/app/
  ESPALIER.mjs                instanceOf = "[segment](0..)": the root is a level
  layout.tsx.mjs              refines the contract's: required here
  globals.css.mjs             the parent's own
  [segment](0..)/
    page.tsx.mjs              optional = true
    layout.tsx.mjs            optional = true
    route.ts.mjs              optional = true
```

The parent is an instance when it is occupied, by the rule of
[Instances are occupied directories](#instances-are-occupied-directories), or
when its own directory module
[declares it one](INSTANCES.MD#declaring-the-parent), as `app/ESPALIER.mjs`
does above. The contract's files in it are owned by the contract's rules with an empty
array: `app/page.tsx` is owned by `app/[segment](0..)/page.tsx` with
`segment: []`, and `app/blog/[slug]/page.tsx` by the same rule with
`segment: ["blog", "[slug]"]`. In the parent the contract's children are
matched beside the parent's own, by the order of [Ownership](#ownership), and
a directory none of them claims is a step. The contract's children are offered
there, never copied, so matching stays one walk over a tree.

The parent differs from a deeper level in one way: it is an ordinary directory
too, and keeps declarations of its own.

- A static module in the parent with the name of one of the contract's leaves
  refines that leaf at depth zero, as a
  [declared instance](INSTANCES.MD#declaring-an-instance-at-depth)'s file
  does. The contract's check runs, then the parent's; the parent's module owns
  the file, with the contract's rule in its inherited chain, and the file stays
  in the contract's collections. It may add guidance and a check, and may make
  an optional leaf required, so `app/layout.tsx.mjs` makes the root layout
  required where the root is an instance, while the contract leaves it
  optional elsewhere. Making a required leaf optional is `invalid_instance`.
- A static directory in the parent with the name of one of the contract's
  static child directories is that directory at depth zero, refined: its
  modules refine the contract's leaves of the same name, and one the
  contract's directory does not declare is `invalid_instance`. Beneath it
  nothing is a step, as beneath the contract's.
- Any other module in the parent is the parent's alone, such as
  `app/globals.css.mjs`. A static file whose name one of the contract's
  patterns admits must say `instanceOf = null`, or it is `invalid_instance`. A static directory beside the contract is a declared
  instance, a named level or independent, as under `[name]+`; see
  [Directories on the way](INSTANCES.MD#directories-on-the-way).
- A dynamic leaf or directory of the parent and one of the contract's compete
  in the parent as siblings, and are checked for ambiguity as siblings are: an
  overlap with no strictly narrower winner is `ambiguous_siblings`, and so is
  a pattern equivalent to one of the contract's.

The parent requires what its own modules require, whether or not it is an
instance: a static module there that refines nothing, such as
`app/globals.css.mjs`, is required unless it exports `optional = true`. A
refining module, and a module inside a refined directory, demands its file
only when the parent is an instance, as everything at a level is demanded only
then: `routes/route.ts.mjs`, written to give the root handler guidance, does
not make a root endpoint exist. When the parent is an instance it requires
what the contract requires at depth zero, with its refinements in place, each
file once. Above, `app/` is declared, so `app/layout.tsx` and
`app/globals.css` are required although `app/` holds no other file of the
contract, and nothing else is. Without the declaration `app/layout.tsx` is
required only once a file of the contract occupies `app/`.

Instances deeper down inherit nothing from the parent: what
`app/layout.tsx.mjs` says is about `app/layout.tsx` alone.

### Constraints beneath the contract

A constraint above the contract, such as `routes/[...path]/no-fetch.ts.mjs`,
reaches every file under `routes/` that has an owner and treats them as one
set. A constraint placed beneath the contract is scoped to one instance:

```text
espalier/routes/
  [segment]+/
    schema.ts.mjs
    queries.ts.mjs
    components/
      [name].ts.mjs
    [...path]/
      endpoint.mjs            aggregate = true, targets = ["schema.ts", "queries.ts"]
```

Its reach is the instance's own files: those the contract owns in that
directory and in the contract's own subdirectories, which `[...path]` spans.
It does not reach through a further step or a
[way back](#leading-back-to-the-contract), so a nested instance's files belong
to the nested instance alone, and a level reached through a way back gets a
run of its own. This is the set of files that occupy the
directory, selected further by the constraint's extension or `targets`.

- A per-file constraint runs once on each selected file. Its captures are
  those of its path before `[name]+`, the instance's array as the `[name]+`
  array, and the directories within the instance as the `[...name]` array:
  `routes/markets/btc/components/chart.ts` under
  `routes/[segment]+/[...path]/` gives `segment: ["markets", "btc"]` and
  `path: ["components"]`. Every owned file belongs to one instance, so no file
  is visited twice.
- An aggregate runs once per instance, with that instance's selected files.
  The check above compares one endpoint's `queries.ts` with its `schema.ts`,
  and runs again for `referrals/` and for `referrals/hops/`.
- `targets` are relative to the instance's directory, followed by any
  segments between `[name]+` and `[...name]`: for `routes/markets/btc/`,
  `schema.ts` selects `routes/markets/btc/schema.ts`.
- A path directory is not an instance and gets no run. A
  [declared instance](INSTANCES.MD#declaring-an-instance-at-depth) is an
  instance, so an aggregate runs there once it holds anything, even when none
  of its own files are selected.
- Under `[name](0..)` the directory that holds the contract is a level, and
  gets a run when it is occupied, or when it is declared and holds anything:
  its `[name]` array is empty, and it reaches the contract's files in it and in
  the contract's own directories there, refined or not, and none of the
  parent's own.

The path before `[name]+` is matched against the repository directory that
holds the contract the file was owned through, so a constraint reaches only
files whose walk went through a recursive directory standing where its
`[name]+` does. The constraint's `[name]+` holds the names the contract's own
segment matched to its mask; a child a way back went through is in the array
and is held to its own. Everything else about a constraint holds: it runs only on
owned files, it requires nothing, and it takes no part in ownership.

`[...name]` stands beneath the contract and never above it in the same path:
`routes/[...path]/[segment]+/endpoint.mjs` is
`multiple_recursive_placeholders`. The contract is a structural node at a
fixed place, and a constraint that skipped directories to reach it would have
to find it by searching.

### Leading back to the contract

A child directory of the contract ends the recursion: beneath
`[segment]+/components/` nothing is a step. A child that has contents of its
own and holds levels of the contract again leads back with the contract's
name in braces. A Next.js slot, `@analytics/`, has a `default.tsx` that no
route has and holds routes; a route group, `(marketing)/`, is a directory of
routes that is not a path segment:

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
    '['[param]']'/
      {segment}(0..)/
        ESPALIER.mjs
    _[private]/
      [file].ts.mjs           no way back: nothing beneath it is a route
```

`{name}+` says that the directories beneath the child are levels of the
contract again. `{name}(0..)` says that the child is itself a level as well,
by the rules of [The parent as a level](#the-parent-as-a-level): a slot keeps
its own `default.tsx` and has the contract's `page.tsx` and `layout.tsx` too,
and a module of the child with the name of one of the contract's leaves
refines that leaf at the child's level and demands its file only where that
level is an instance. The child's own files, such as its `default.tsx`, are
required wherever the child exists.

Brackets introduce a name; braces never do. `[segment]+` declares a contract
and calls it `segment`; `{segment}+` is that contract, used again, as
`{provider}` is a captured text used again. A way back introduces no name and
no contract of its own, and the directories it spans join the one array.

A way back:

- names a recursive directory that encloses it, and stands in a child
  directory of that contract, static or dynamic, at any depth beneath it. One
  that names no enclosing recursive directory is `unbound_backreference`; one
  standing directly in the contract, which already contains itself, is
  `malformed_placeholder`.
- takes `+` or `(0..)`, whatever the contract takes. Its repetition says
  whether the child is a level; the contract's says whether the directory
  holding the contract is. Any other repetition is `malformed_placeholder`,
  and a second way back in one child is `multiple_recursive_placeholders`.
- is a whole segment with no mask, since the contract's own applies to every
  step: `{segment@kebab}+` is `malformed_placeholder`.
- is a directory holding a directory module and nothing else. Git does not
  keep an empty directory, so the module is what makes the way back exist. It
  may carry `description` and `guidance`, which generated guidance shows, and
  the `rules` of a `needsApproval`; any other export is
  `malformed_node_description`. A rule module or
  a directory inside a way back is `invalid_espalier_entry`.
- does not count against the one recursive directory a path holds.

After an ordinary capture the same spelling keeps its literal meaning:
`[provider]/{provider}+/` names the directory `stripe+/` inside `stripe/`.

Matching is as elsewhere beneath the contract. Beneath the child, a directory
is tried against the child's own children first, and under `{name}(0..)`
against the contract's beside them, by the order of [Ownership](#ownership);
one that none of them claims is a step of the contract. The step competes as
a dynamic sibling of the child's own directories, which are checked against it
for ambiguity as the contract's children are. From there the walk is in the
contract again, and may reach the child again at any depth. A child with no
way back ends the recursion.

The child is an ordinary directory of its own kind. A slot is instantiated by
any governed file beneath it, as a dynamic directory is, whether or not the
level it is in is occupied, so a slot that exists requires its `default.tsx`.
It is declared at its real path by its own segment, `instanceOf = "@[slot]"`,
and may be abstract; see
[Declaring an instance at depth](INSTANCES.MD#declaring-an-instance-at-depth).
Under `{name}(0..)` it is in addition a level of the contract when the
contract's files occupy it. A file of the child's own, such as its
`default.tsx`, counts for the level the child is in, as a file in any of the
contract's own subdirectories does.

**Captures.** The array holds every directory between the parent and the
level, as written, the children the path went through included, so it always
identifies one directory. A child's name joins the array when the path goes on
through its way back, and not for the child's own files. A name bound more
than once along a path, as `slot` is in `dashboard/@a/x/@b/`, has its nearest
value.

| Repository path | Owner | Captures |
|---|---|---|
| `app/dashboard/@a/default.tsx` | `@[slot]/default.tsx` | `segment: ["dashboard"]`, `slot: "a"` |
| `app/dashboard/@a/page.tsx` | the contract's `page.tsx` | `segment: ["dashboard", "@a"]`, `slot: "a"` |
| `app/dashboard/@a/x/page.tsx` | the contract's `page.tsx` | `segment: ["dashboard", "@a", "x"]`, `slot: "a"` |
| `app/(shop)/cart/page.tsx` | the contract's `page.tsx` | `segment: ["(shop)", "cart"]`, `group: "shop"` |
| `app/_lib/x/page.tsx` | none, `unexpected_path` | |

A level reached through a way back is an instance like any other: it requires
what the contract requires there when it is occupied, it gets its own run of a
[constraint beneath the contract](#constraints-beneath-the-contract), and its
array names it. A way back points only to an enclosing contract, so the rule
tree stays a tree with loops to ancestors.

### Naming the steps

A mask or case style on the segment applies to every step, so
`[segment@kebab]+` refuses a directory named `[address]`. A layout with
parameter directories names them as a child that leads back, with its
brackets quoted:

```text
espalier/routes/
  [segment@kebab]+/
    schema.ts.mjs
    …
    '['[param@camel]']'/
      {segment}(0..)/
        ESPALIER.mjs
```

A step is then a kebab-case name or a camel-case name in brackets, and
nothing else. The two patterns share no name, so neither is ambiguous with
the other. `routes/markets/[address]/candles/route.ts` is owned by
`routes/[segment@kebab]+/route.ts`, with
`segment: ["markets", "[address]", "candles"]` and `param: "address"`, and a
parameter directory is an endpoint when it holds the contract's files:
`routes/markets/[address]/route.ts` gives `segment: ["markets", "[address]"]`.
The contract's mask holds the names its own segment matched, `markets` and
`candles`; the parameter directory is held to its own. With `{segment}+` in
its place a parameter directory is never an endpoint itself, and only the
directories beneath it are levels.

An unmasked segment accepts every name, bracketed ones included, and needs
none of this.

### What is not supported

These forms are rejected when the espalier compiles:

- A rule module inside a way back, refining the contract for the levels
  reached through it, such as routes inside a slot: `invalid_espalier_entry`.
- `abstract` beneath the contract's directory module: on a directory module
  inside the contract, `malformed_node_description`, unless it is the
  directory module of a child that leads back, and on a rule module inside it,
  `module_invalid_export`. It goes on the contract's own directory module; see
  [Abstract contracts at depth](INSTANCES.MD#abstract-contracts-at-depth).
- A directory module inside the contract for a directory it declares nothing
  in: `invalid_instance`. A directory the contract reaches is described at its
  own path, beside the contract.

What a declaration at depth may not do is in
[Declaring an instance at depth](INSTANCES.MD#declaring-an-instance-at-depth).

## Files espalier does not see

Five kinds of path are invisible unconditionally, because espalier reporting on its own machinery is a bug rather than a finding: `espalier.config.yaml`, discovered `.espalierignore` files, external ignore files Espalier reads, the espalier source root, and files `espalier build` generated.

Nested linked worktrees are excluded automatically. Git metadata follows
explicit ignore policy, with `.git` in the shipped defaults — see
[CONFIG.MD](CONFIG.MD#what-is-ignored-without-being-configured).

External ignore files first define which paths exist to Espalier. Everything remaining is governed unless `.espalierignore` assigns it a documented purpose outside the project layout — see [CONFIG.MD](CONFIG.MD#espalierignore).

Symlinks are not another unconditional exclusion. A link is followed, and what it points at is governed under the path the link occupies — see [CONFIG.MD](CONFIG.MD#symlinks).

Ignoring is not declaring. If a path is both required by a static leaf and ignored, the configuration contradicts itself and espalier fails at startup rather than silently passing. An ignored *optional* leaf is not a contradiction — nothing was promised, so hiding it breaks no promise — but the rule is then unreachable, which is worth knowing before you write one.

## The deepest recognized node

Resolving ownership walks the file's segments through the trie. When the walk fails, the node it reached last is worth keeping: it is the point at which the espalier stopped recognizing the path.

That node is what `unexpected_path` reports. Given:

```text
clients
└─ [provider]
   ├─ client.ts.mjs
   └─ requestModels.ts.mjs
```

`clients/acme/random.ts` walks through `clients`, matches `[provider]` against `acme`, and fails at the filename. The deepest recognized node is `clients/[provider]`, with `provider` captured as `acme`, and what is declared there is `client.ts` and `requestModels.ts`.

`components/Modal.tsx` in an espalier that declares only `components/buttons/` reaches `components` and stops. What is declared there is the directory `buttons/` — true, useful, and not a claim about where a modal belongs.

`backend/orders/handler.ts` in an espalier that declares no `backend/` reaches the root and recognizes nothing. Then there is nothing to report beyond the violation itself.

A directory that only its [directory module](#node-kinds) declares is recognized like any other. With `espalier/packages/ESPALIER.mjs` and nothing beneath it, `packages/stray.txt` reaches `packages`, where nothing is declared.

Beneath a [recursive directory](#recursive-directories) the steps are one
node. `routes/markets/notes.md` under `routes/[segment]+/` reaches the
contract at its last step, so the deepest recognized node is
`routes/[segment]+`, with `segment` captured as `["markets"]`, and what is
declared there is the contract's children. A step the rule tree names, a
declared instance or a named level, is recognized at its own path: with
`espalier/routes/markets/` in the rule tree, the deepest recognized node is
`routes/markets`, and what is declared there is the contract's children and
the directories the rule tree names inside it. Under `[name](0..)`, what is
declared in the directory holding the contract is its own children, the
contract among them, and the contract's: `app/notes.md` reaches `app`, where
`page.tsx`, `layout.tsx` and `route.ts` are declared beside `[segment](0..)/`
and `globals.css`. A child that [leads back](#leading-back-to-the-contract)
is recognized as the child: `app/_lib/x/page.tsx` reaches
`app/[segment](0..)/_[private]`, where `[file].ts` is declared, and a name in
a slot that nothing owns reaches `app/[segment](0..)/@[slot]`, where the
slot's own children are declared and, under `{name}(0..)`, the contract's.

What is declared at a node is every child it has, files and directories together, sorted, with directories carrying a trailing `/`. The two kinds are not separated: an agent asking what may exist here wants the answer, and whether a given answer happens to be a directory is already visible in the name.

**The deepest recognized node is never a ranked guess.** It would be easy to search the whole tree for declarations sharing the file's extension and nominate the closest one, and that would be actively harmful: a modal is not a button, and an agent told to place it in `components/buttons/` may comply. The repository then lints clean while the architecture is wrong, which is the one outcome this tool exists to prevent. Report what is declared where the path stopped being recognized, or report nothing.

## Built-in issues

These issue codes come from matching rather than from a rule module. Their `rule` field is null, because no module produced them, and their severity is fixed at `error`.

`unexpected_path` — the file is not owned by any structural rule.

`missing_required_file` — a required static or resolved leaf has no corresponding
file. A leaf marked `optional = true` never reports it.

`missing_required_directory` — a named directory instance is absent, and does not export `optional = true`.

`missing_required_match` — a dynamic leaf with a positive `minMatches` owns too few
files in an owning directory.

`missing_required_group` — a declared group has no files it admits in a directory its
rule reaches, or, when a named instance declares it, in that instance's
directory. A group declared `optional = true` never reports it, and a group
both the contract and an instance declare is reported once.

`undeclared_instance` — an abstract contract admits this file or directory and
no instance declares it, or an abstract grouping has a group no module
declares. The path is still owned. See [INSTANCES.MD](INSTANCES.MD).

`outside_declared_group` — the file is in a declared group whose declaration
narrows its rule and does not admit the file's name. The file is still owned
by the rule; the declaration to widen is in `metadata.declared`. See
[INSTANCES.MD](INSTANCES.MD#narrowing-a-group).

Seven more built-in codes come from `lint --base`; see
[APPROVAL.MD](APPROVAL.MD#checking-against-a-base-revision). Seven others do not
come from matching either. Three of them are warnings rather than errors: `guard_in_place`, a module still carrying a guard (see
[cli/guard/README.MD](cli/guard/README.MD#one-guard-at-a-time)), and
`malformed_ignore` and `unused_ignore`, a marker that ignores a warning at the
site and does not parse or ignores nothing. The fourth, `forbidden_ignore`, is
an error: a marker aimed at an issue that cannot be ignored (see
[cli/lint/README.MD](cli/lint/README.MD#ignoring-a-warning)). The last three,
`malformed_debt`, a warning, and `unused_debt` and `forbidden_debt`, errors, say the same of a
marker that [records an error as debt](cli/lint/README.MD#recording-debt).

Everything that makes the espalier itself invalid — ambiguous siblings, inconsistent capture names, more than one recursive placeholder in a path, a duplicate placeholder name, a contradiction between an exclusion and a required leaf — is an operational failure, not an issue. It exits `2` and no files are linted. Every code is listed in [ERRORS.MD](ERRORS.MD).

## Worked example

```text
espalier
├─ ESPALIER.mjs
├─ main.ts.mjs
├─ components
│  └─ buttons
│     └─ [button].tsx.mjs
├─ clients
│  └─ [provider]
│     ├─ client.ts.mjs
│     └─ requestModels.ts.mjs
├─ backend
│  └─ [...path]
│     └─ no-fetch.ts.mjs
└─ [...path]
   └─ no-as-any.{ts,tsx}.mjs
```

Against this repository:

```text
main.ts
components/buttons/Submit.tsx
clients/stripe/client.ts
clients/stripe/requestModels.ts
backend/orders/handler.ts
components/Modal.tsx
```

| Repository file | Structural owner | Captures | Constraints |
|---|---|---|---|
| `main.ts` | `main.ts` | — | `no-as-any` |
| `components/buttons/Submit.tsx` | `components/buttons/[button].tsx` | `button: "Submit"` | `no-as-any` |
| `clients/stripe/client.ts` | `clients/[provider]/client.ts` | `provider: "stripe"` | `no-as-any` |
| `clients/stripe/requestModels.ts` | `clients/[provider]/requestModels.ts` | `provider: "stripe"` | `no-as-any` |
| `backend/orders/handler.ts` | none → `unexpected_path` | — | none |
| `components/Modal.tsx` | none → `unexpected_path` | — | none |

The last two files sit outside the espalier's reach. Both match constraint patterns — `no-as-any` covers `**/*.ts` and `**/*.tsx`, `no-fetch` covers `backend/**/*.ts` — but neither has a structural owner, so neither is constrained. Each produces exactly one issue.

Declaring the shape of `backend/` is a separate, structural job. The constraint at `backend/[...path]/no-fetch.ts` says how backend TypeScript is written; it never declares that backend TypeScript should exist.

## Named instances

A static name beside a pattern that admits it is a named instance of that
pattern, unless its module says `instanceOf = null`; see
[INSTANCES.MD](INSTANCES.MD#members-and-exceptions). A directory may say so with
`instanceOf = "../[group]"` in its `ESPALIER.mjs`, which names one matching
sibling dynamic directory, and changes nothing by it.
An instance of a [recursive directory](#recursive-directories) is declared at
its own path at any depth and names the contract by its segment alone,
`instanceOf = "[segment]+"` or `instanceOf = "[segment](0..)"`; see
[INSTANCES.MD](INSTANCES.MD#declaring-an-instance-at-depth).
A static file says it with `instanceOf = "[module].ts.mjs"`, naming a matching
sibling dynamic leaf in the effective inherited directory. So may a file named
by back-references, such as `{feature}.ts`, which names one file per instance;
see [INSTANCES.MD](INSTANCES.MD#declaring-a-file). References are
contract names, not JavaScript imports. A directory inherits its base's entire
structure. Local declarations may specialize admitted children and, in the espalier
that has the contract or in a [layer](CONFIG.MD#building-on-a-base) on it, declare
paths the base is silent on; they take no name from one of the base's rules. Same-name
inherited static children are refined implicitly.

Inherited checks always execute, followed by local checks. Each check retains
its source module, pattern, and captures. Named members still count toward
inherited collections. A static node that no sibling pattern admits, or one that
says `instanceOf = null`, owns its path independently. A named specialization
must use the contract that would own its path if the specialization were
removed; it cannot select a broader fallback to bypass a narrower rule.

A named file is required by default. `optional = true` permits absence unless
the inherited named file is required. A named directory is required by default;
`optional = true` permits the entire instance to be absent, but an existing
instance must satisfy all inherited requirements. Dynamic ancestors are not
invented: requirements beneath them apply per existing instance. A dynamic
file collection uses `minMatches`, a nonnegative safe integer defaulting to
zero; `optional` is not valid on a dynamic leaf. Collection minimums are
independent of whether any particular named member is optional.

Removing a specialization from a passing project's declarations must leave
the same source valid under the base contract. Specialization can add
requirements, never remove inherited requirements. Constraints retain their
ordinary scope and complete aggregate membership.

Directory guidance lives in `ESPALIER.mjs`; its exports and callback context
are described under [Node kinds](#node-kinds) and in
[TYPES.MD](TYPES.MD#directory-modules).

In generated guidance an instance reads under its contract: the contract's
guidance is stated once in the document that lists the instances, and each
instance adds its own. An instance directory's document opens by naming its
contract and restating that contract's guidance. Folding continues to control
placement. `explain` exposes the full inherited rule chain.

### Abstract contracts

A dynamic rule, or a dynamic directory's `ESPALIER.mjs`, may export
`abstract = true`. Matching is unchanged: the pattern still admits the same
names, with the same precedence, and a declared instance still wins as a
static sibling. What changes is the verdict on a match that no instance
declares. It is reported as `undeclared_instance` rather than accepted, and
`create` refuses to make it as `invalid_create_target`.
[INSTANCES.MD](INSTANCES.MD) is the how-to.
