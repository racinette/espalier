<!-- shipped by espalier; delete this line to keep your own copy -->

<!-- espalier rules map: written by espalier build -->

## What this espalier represents

> A command-line tool specified by its documents: each page under `docs/` says how
> something behaves, and a module of `src/` makes it so. The rules mostly hold the
> two together, so that neither moves without the other.

## Which rules may change

No rule here needs approval, and nothing comes from a base.

<!-- end of the rules map -->

# Authoring rules

This directory is the espalier: the architecture of the repository, written
down as files. Espalier reads it, writes `AGENTS.MD` guidance beside the
project code, and checks the working tree against the same rules. The
generated files are for whoever writes the code. This file is for whoever
writes the rules.

It holds what you need before any change here. The manual has the rest; read
the page for what you are about to do:

| To | Read |
| --- | --- |
| write a rule well, and test it | `espalier help authoring` |
| name a rule file: placeholders, masks, precedence, any depth | `espalier help matching` |
| look up what a module exports and its functions receive | `espalier help types` |
| declare a named member or a group, or require every member to be declared | `espalier help instances` |
| see what needs a person's approval | `espalier help approval` |
| hold what was released | `espalier help releases` |
| change the configuration, write a layer or an addon | `espalier help config` |
| start from a working example | `espalier examples --help` |

`espalier explain <path>` says which rules apply to one path.

## Before you change a rule

`needsApproval` says what does not change in this repository without a person's
approval: `rules: true`, the rules; `files: true`, a file, or all that is in one
directory or group. Where rules need it, these are free:

- adding a member of a pattern, with its first note;
- declaring a group, or describing a directory that has no module yet;
- any work on the code that the rules already admit.

These need approval that names the change, however obvious it is:

- changing or removing a rule that is there, its guidance and its
  `needsApproval` included;
- adding a pattern, a constraint, or a name no pattern admits;
- adding an exception, `instanceOf = null`;
- whatever takes a `true` of `needsApproval` away;
- in a project on a base, changing `extends` or `root`, whatever the settings say.

Report what the work needs and pause that part of it. A file that needs approval
is not edited, renamed or deleted without it, and a directory or group whose
files do takes no new one.

Where `extends` names a base, nothing outside the base's shape can exist here.
You may declare members of its patterns and add guidance and checks to them; the
tree at the top of this file shows the patterns. A new pattern, constraint or path
belongs in the base or in a layer.

Where rules are free to change, a change that follows directly from the task is
part of the task: make it and report it. When the design is open, explain the
gap, recommend an approach, and get agreement first. Say which files become
permitted, required, checked or excluded. Do not weaken a check, or place work
in a catch-all, to make an implementation pass.

## Three kinds of rule

The tree mirrors the repository: a rule in `espalier/src/clients/` applies
under `src/clients/`. Each rule is one `.mjs` file.

| Kind | Example | What it does |
| --- | --- | --- |
| structural | `src/buttons/[button].tsx.mjs` | owns each file it matches: where it lives and what it contains |
| per-file constraint | `src/[...path]/no-as-any.{ts,tsx}.mjs` | checks each selected file by itself, and owns none |
| aggregate | `src/[...path]/mutation-share.sql.mjs`, with `aggregate = true` | checks the selected files together |

- A structural rule file is named as the file it governs, with `.mjs` appended.
  `main.ts.mjs` owns `main.ts`; `[button].tsx.mjs` owns the other `.tsx` files
  beside it; `[provider]/{provider}.ts.mjs` owns `stripe/stripe.ts`.
- A literal name wins over a placeholder, and a narrower pattern over a broader
  one. A literal name the pattern admits is still its member and keeps its
  rules, unless it says `instanceOf = null`.
- A constraint selects by the extension in its name or by `targets`, a list of
  globs.
- `ESPALIER.mjs` describes the directory it stands in.

## A rule file

```js
export const description = "a button component";

export const guidance = `Default-exports a function named after the file, and
exports the interface of its props.`;

export async function lint({ read, captures, emit }) {
  const source = await read();
  if (!source.includes(`export default function ${captures.button}(`)) {
    emit({ code: "button_export", message: `Default-export ${captures.button}.` });
  }
}
```

- Write `guidance` for someone about to create or change the file. State every
  requirement the check enforces, so nobody has to read the check.
- Keep what is permitted, required and reported in the rule file. Helpers parse
  and calculate; they do not decide.
- Read governed files with `read` and `files` from the context, never with
  `fs`. The result depends on nothing but what the context gives.
- Name a real file as `referenceImplementation` before writing longer prose.
- Give a rule whose files people will create a `template`, for
  `espalier create`.

## After you change a rule

1. Test that the check accepts a valid file and reports each violation;
   `espalier help api` has `runRule`, `runAggregate`, `runGroup` and `check`.
2. Run `espalier lint`.
3. Run `espalier build`, and read the guidance it changed as its reader would.
4. Run `espalier build --check` before committing.
