# Authoring

How to write rules well: what to agree on first, where a rule belongs, which kind
it is, what its guidance says, and how to test it.

What a module may export is [TYPES.MD](TYPES.MD) (`espalier help types`), how its
name becomes a pattern is [MATCHING.MD](MATCHING.MD) (`espalier help matching`), and
how one member or group is declared is [INSTANCES.MD](INSTANCES.MD)
(`espalier help instances`).

## Agreeing on a design

A change to the rules is a change to the architecture. Where rules
[need approval](APPROVAL.MD#rules), a person approves it. Where they do not, the task
decides:

- A change that follows directly from the task is part of the task. Make it and
  report it.
- When several places or roles are reasonable, or a rule there would require or
  permit something else, the design is open. Explain the gap, present the options
  and their tradeoffs, recommend one, and get agreement before writing it. A feature
  request does not settle an open architectural design by itself.

Say what the change does to files. Name those that become permitted, required, checked
or excluded, and each guarantee that goes away. Selectors, exclusions and requiredness
count as much as patterns: a narrower pattern or a moved file can leave a check behind
without anybody editing the check.

Implement an agreed design without asking again, and reopen the discussion if the work
turns out to need a materially different one. Keep existing guarantees unless changing
them is part of the agreement. Do not weaken a check, or exclude governed code, to make
an implementation pass. Where the work does not fit, report the gap.

## Choosing a place

Choose a place by its documented purpose, not by which pattern accepts the path. A
catch-all such as `modules/[module].ts` holds general-purpose code that fits its
purpose. Passing lint there does not make it the right place, so raise a missing role
before putting the work in a catch-all.

- **A known role gets a static name.** Write `model.ts.mjs`, not `[file].ts.mjs`, where
  every feature has one model.
- **A pattern is for members that share a responsibility and a contract.** The same
  extension, or similar filenames, do not make a shared role. Keep the fixed parts
  of a repeated structure static: `messages/languages/[language].ts` varies only the
  language.
- **Files that are judged together belong to one rule.** One name with
  [alternatives](MATCHING.MD#alternatives) lets one grouping see them all, and sibling
  rules do not.
- **A [recursive directory](MATCHING.MD#recursive-directories) is for nesting that is
  itself the architecture**, such as a tree of routes. Where files at any depth share
  only a check, write a `[...name]` constraint.

Judge the structure that [`adopt`](cli/adopt/README.MD) infers in the same way.

## Choosing the kind of rule

There are three kinds. Write the requirement as a sentence first; the sentence
usually shows which one it is.

**A structural rule is about one file: where it lives, and what it contains.**

- `src/main.ts` exports `async function main()`, and the last line of the file is
  `main()`.
- `components/buttons/SubmitButton.tsx` default-exports a function named
  `SubmitButton` and provides a named export for the interface `SubmitButtonProps`.
- `clients/stripe/client.ts` exports `createStripeClient()`.
- `models/User.ts` exports an interface named `User`.

**A per-file constraint checks each selected file by itself.** It does not say where
files may live:

- Every `.ts` file contains no `as any`.
- Every file outside `src/clients/` does not call `fetch`. A file under
  `src/clients/` may.
- Every markdown file's first line is a `#` heading.
- Every component filename is PascalCase. `SubmitButton.tsx` passes, and
  `submitButton.tsx` does not.

**An aggregate checks the selected files together**, and may check several conditions
on them:

- Across `fixtures/*/queries.sql`, at least 25% of statements are `INSERT`, `UPDATE`,
  or `DELETE`. The mean number of nested subqueries is at least 1.5. The mean number of
  bound parameters is at least 1.5.
- Each `src/routes/*.ts` exports a `weight`. The weights sum to 100.
- Across `src/**/*.test.ts`, the mean number of `test(` calls per file is at least 3.
- Every function exported from `src/**/*.ts` is called from some `src/**/*.test.ts`.
- Every file in `locales/` lists the same keys. If one file contains `login.title`,
  every other file must contain it too.

Four questions catch a sentence filed under the wrong kind:

1. **Where**: which part of the repository?
2. **Which files**: which of the files there?
3. **One file or the group**: each file on its own, or the matching files together?
4. **What else is read**: which other files does the check consult?

Only the third question separates a per-file constraint from an aggregate. Both select
files with the extension in their name or with [`targets`](TYPES.MD#targets), and that
choice says nothing about how often the check runs.

A structural rule that is a pattern can also judge several of its own files together,
with a [grouping](TYPES.MD#groups). Use one where the invariant is about the files of
one set: numbering without gaps, completeness, agreement. Use the rule's own `lint` where
each file can be judged alone.

## Writing guidance

`guidance` reaches the reader in the generated documents, in `explain`, and with each
issue. Write it for somebody about to create or change the file:

- For a structural rule, name the file and what it must contain.
- For a per-file constraint, name the kind of file and what each must or must not
  contain.
- For an aggregate, name the group and the conditions it must satisfy.

State every requirement the check enforces, so nobody has to read the check. A message
of the check can point at one place, as in "This call …".

Guidance under a directory placeholder holds for every directory the pattern owns, its
named members included. What is true of one member goes into that member's own module.
A member adds to the shared guidance and does not repeat it. Before declaring one, read the
shared guidance: that the pattern admits the name does not show that the role is right.

Keep each owner's text in its own module, even when several say the same thing today.
Each can then change with its owner. Leave `ESPALIER.mjs` out of a directory that has
nothing to say and declares no instance or abstract contract.

Name a file that gets the rule right as
[`referenceImplementation`](TYPES.MD#referenceimplementation) before writing longer
prose. A reader follows an example more reliably than a description. Never paste its
source into `guidance`.

An issue is an error unless the rule says otherwise. A
[warning or info can be ignored](cli/lint/README.MD#ignoring-a-warning) at the site,
with a reason, and an error can be [recorded as debt](cli/lint/README.MD#recording-debt).
So a new rule needs no list of the breaches it found: report each as an error, with its
line, and mark those that must wait. An exception that is meant to stay is no debt, and
belongs in the rule. Where neither is acceptable, say `ignorable: false`.

## Writing templates

A [`template`](TYPES.MD#template) is a starting point with the shape of the file. Its
output need not parse or pass lint, and it does not invent an implementation to
satisfy checks. Mark what is unfinished with a TODO comment, or a placeholder that
suits the format, and say what goes there. Test templates of files that depend on each
other together, with the project's own checks.

## The decision stays in the rule file

What is permitted, required and reported is decided in the rule file. Helpers parse
data, calculate facts, or check a condition the rule file gives them:

```js
export async function lint({ read, emit }) {
  const parsed = parseCase(await read());
  if (!parsed.ok) emit({ code: "malformed_case", message: parsed.error });
}
```

Do not hand the whole check to a dispatcher:

```js
export async function lint(context) {
  return dispatch(context);
}
```

It hides the policy from whoever reads the rule file, and the requirements can no
longer be reviewed beside the check.

A helper that one rule uses can stay in that rule file. One that several use goes
outside the rule tree, and each rule passes it its own policy values.

## Helpers and addons

Import ordinary helpers and packages directly. An [addon](CONFIG.MD#addons) is for a
resource that each lint worker should own once, such as a compiler service, a parser
or a language server. Importing a compiler and owning its instances are separate
choices.

The functions of an addon are pure to their callers: the same inputs give the same
results, whichever rule calls them and whatever was called before. Build analysis
from prepared data, or lazily from the contents and settings a rule supplies, and
release what is retained at disposal.

## Reading and shared analysis

Read governed files with the context's `read` and `files`, and pass their contents to
helpers and addons. Nothing else opens a governed file. Each result follows from the
rule's inputs, whatever the order of execution, and an aggregate does not depend on what
another rule found. A shared parser may remember its analysis of identical inputs where
a fresh one would give the same answer. [Execution](TYPES.MD#execution) has the rules in
full.

## Handwritten guidance in dynamic instances

An instance can carry notes on its domain, decisions and maintenance without
specializing the shared architecture. Declare the file as an ordinary optional leaf,
for example `espalier/src/features/[feature]/AGENTS.md.mjs`:

```js
import { createTemplate } from "espalier";

export const description = "local feature notes";
export const optional = true;
export const guidance = `Start with a level-one heading. Describe this feature's
purpose, domain decisions, and maintenance considerations. Read these notes
when working in this feature. They supplement the shared feature contract;
they do not authorize changing or weakening it.`;

export const template = createTemplate(({ captures }) =>
  `# ${captures.feature}\n\nTODO: Describe this feature and its local decisions.\n`
);

export async function lint({ read, emit }) {
  if (!(await read()).startsWith("# ")) {
    emit({ code: "notes_heading", message: "Start feature notes with a level-one heading." });
  }
}
```

`espalier create src/features/example-feature/AGENTS.md` writes the notes of a feature
that exists, and `espalier create src/features/example-feature --with AGENTS.md` writes
them with a new one. Match the filename and casing that the agent reading them expects.
How `build` treats such a file, and what to do where it would generate a document at the
same path, is in
[the build reference](cli/build/README.MD#handwritten-notes-inside-dynamic-instances).

## Testing

- [`runRule`](API.MD#runrulemodule-context) tests a structural rule or a per-file
  constraint with a file context you supply.
- [`runAggregate`](API.MD#runaggregatemodule-context) tests an aggregate with a set of
  matches you supply. Test the empty set too.
- [`runGroup`](API.MD#rungroupmodule-context) tests the `lint` of a grouping, or of a
  declared group, with a set of members you supply.
- [`check`](API.MD#checkoptions) tests rules against a repository: matching, ownership,
  file selection and scoped runs. The other three validate `targets` and do not select
  with it.

Show that the check accepts valid files and reports each violation of the written
requirements. Where a case shows that the requirements and the check disagree, decide
which is right and change the other.

After changing rules, run `espalier build` and read the documents it changed. A reader
should be able to tell which files each rule applies to, and to understand every
requirement without the check's source. Then run `espalier build --check`.

## Working examples

`espalier examples --help` lists the projects packed with this version, `espalier
examples <name>` prints where one is, and `espalier examples <name> --copy <directory>`
copies it into a new directory.

`authoring-corpus` is one connected example of the three kinds: a structural owner, a
per-file constraint that a file is well formed, and an aggregate over a mix and
averages, on toy JSON. `compiler-addon` prepares governed inputs once per project and
owns a compiler service in each worker, with small tests of the rule bodies and of
creation. Its README is the complete recipe, and describes how to profile a real
project's rules.

Copy the mechanisms: owning rules, requirements and templates beside them, and analysis
of governed inputs. Choose vocabulary, module size and state ownership for your own
language and application. An example's file-per-function layout or global state is not
an Espalier rule. A cohesive module may export several related functions, under a static
name such as `features/[feature]/model.ts`; a collection such as `shared/[name].ts` is
for members with one responsibility and contract.

Keep reusable architecture in the rules and `ESPALIER.mjs`, and what a demonstration
application does in its own documentation, so that whoever adopts the architecture does
not inherit the demonstration's requirements.

## The guide in the espalier

Every espalier has a short guide at its root, `espalier/AGENTS.MD`, which agents that
edit rules there load by convention. `espalier init` writes it, and
[`build`](cli/build/README.MD#the-rules-map) keeps it current with
[a section on this espalier](APPROVAL.MD#the-rules-map) at its top. Delete its first line
to keep a copy of your own; `build` then writes only that section. An `AGENTS.MD` in
a directory further down is the project's: a note for the rules there, not a second copy.
