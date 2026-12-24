# `espalier guard`

Closes parts of the repository for one piece of work, and opens what the work
needs, by writing [`needsApproval`](../../APPROVAL.MD) into the espalier.
[`espalier unguard`](../unguard/README.MD) takes the whole guard back.

```bash
espalier guard --close . \
  --open src/components/Checkout/ \
  --open src/router.ts --open migrations/
```

The work may now build the checkout component, wire it into the router and add
migrations. Everything else needs approval: changing a file, adding or removing one
elsewhere, and changing a rule. Where the rule
for migrations has a [`beforeRelease`](../../RELEASES.MD), it still holds the released
ones inside the opening.

## Usage

```text
espalier guard [options]

  --close <target>      its rules and files need approval; repeat for more
  --close-rules <target>
                        its rules need approval
  --open <target>       inside what is closed: files change freely, rules do not
  --no-build            do not rebuild the generated documentation
  --dry-run             print what would be written, write nothing
  --config <path>       use this config file instead of discovering one
  --format <fmt>        human or jsonl (default: human)
  --out <dest>          stdout, stderr, or a file path (default: stdout)
```

Every flag may repeat, and their order does not matter: the closing flags are
applied first, then the opening ones, and each file answers to the most
specific statement about it. A target both closed and opened is refused as `guard_conflict`. Without `--no-build`, the generated
documents are rebuilt afterwards, so the guard and the marks the working agent
reads, 🔒 where it closes and 🔓 where it opens, are committed together with
the [rules map](../../APPROVAL.MD#the-rules-map).

## Targets

A target is a repository path, or the espalier's own name for a set of files.
Guard writes to the one module that speaks for exactly that set:

| Target | Example | Module |
|---|---|---|
| a directory | `src/components/Checkout/` | its `ESPALIER.mjs`, or a new declaration under its contract |
| a file with a fixed name | `src/router.ts` | its rule module |
| a file a pattern admits | `src/routes/orders.ts` | a new file declaration |
| a group | `migrations/0003[ord=00]_users.sql` | its group declaration, new if need be |
| a directory a recursive directory reaches | `routes/markets/btc/` | a directory module at its own path, new if need be, without `instanceOf` |

`--close-rules` also takes a pattern, `src/routes/[route].ts`, or a pattern directory,
`src/components/[component]/`, and covers its rule. `--close` and `--open` refuse one
as `guard_invalid_target`, since a pattern is not one thing whose [files could need
approval](../../APPROVAL.MD#files); the message names the directory that holds it.

A repository path whose name holds brackets, such as `app/[slug]/`, names the
module the rule tree declares it at, `app/'[slug]'/ESPALIER.mjs`, and a
declaration guard creates for one is written at the
[quoted name](../../MATCHING.MD#literal-names). Brackets outside quotes in a
target's own name are the espalier's, as in a group or a pattern.

A trailing `/` names a directory; one that exists is a directory either way.
A declaration guard creates carries only `instanceOf` and the export, which is
all a declaration needs. Guard never invents architecture: a target the
espalier does not admit is refused as `guard_unknown_target`, and so is a path
inside the espalier root, because a guard governs the work, not the rules.

Beneath a [recursive directory](../../MATCHING.MD#recursive-directories), such
as `routes/[segment]+/`, a directory the contract reaches is guarded through a
directory module at its own path, written without `instanceOf`, with each
bracketed name on the way in quotes. Nothing is written for the directories on
the way, so opening `routes/markets/btc/` does not make `markets/` a required
endpoint, and the module declares no instance. Such a module speaks for the files
beneath it; see
[APPROVAL.MD](../../APPROVAL.MD#beneath-a-recursive-directory). A file there is
guarded only in a [declared instance](../../INSTANCES.MD#declaring-an-instance-at-depth),
where its module restates the contract's file; a file, or a directory inside
an instance, that no declaration holds is refused as `guard_unknown_target`.
Under `[segment](0..)` a file the contract owns directly in the directory that
holds it, such as `routes/route.ts`, is guarded through a module of the parent
at its name, which [refines the contract's](../../MATCHING.MD#the-parent-as-a-level)
there. A child directory that [leads back to the
contract](../../MATCHING.MD#leading-back-to-the-contract), such as the slot
`app/dashboard/@a/`, is guarded the same way, through a directory module at
its real path without `instanceOf`, and so is a level beneath it, such as
`app/dashboard/@a/x/`; the module speaks for every file beneath that real
directory. Another directory inside the slot, such as `app/dashboard/@a/_lib/`
under `_[private]/`, lies inside the slot's undeclared level and is refused.
With `--close-rules`, the contract's rules and directory module are named as the rule tree
writes them, such as `routes/[segment]+/route.ts`.

A target under a directory the espalier admits only through a contract, such
as `src/features/checkout/api.ts` under `src/features/[feature]/`, needs that
directory declared before a module beneath it means anything. Guard declares
each such directory on the way, with only `instanceOf`, and `unguard` deletes
those declarations with the rest. Inside one, a file the contract names, such
as `api.ts`, is opened at its own name, and a file a pattern admits is declared
as the pattern's instance, and a group, such as
`src/features/checkout/steps/0001_[t=a+].sql`, is declared there and holds
only that directory's files. See
[INSTANCES.MD](../../INSTANCES.MD#in-a-named-instance).

| Flag | Writes |
|---|---|
| `--close` | `needsApproval = { rules: true, files: true }` |
| `--close-rules` | `needsApproval = { rules: true }` |
| `--open` | `needsApproval = { rules: true, files: false }` |

A key that a flag does not write keeps the value the module gives it. A member's first
note is [free](../../APPROVAL.MD#rules) in all three. `--open` takes a file, a directory
or a group, and a file that does not exist yet, so a guard can admit one new file
without opening its directory. Opening a directory leaves the
[`beforeRelease`](../../RELEASES.MD) of a rule in it standing: `--open migrations/` lets
new migrations come, and a change to a released one is reported. Opening a directory
lets files join it as well as change, so a work that must not add files opens the files
by name.

A declared directory or file is required by default, so a component the guard
declares and the work has not yet created is reported by lint as missing. The
guard doubles as the list of what the work must deliver.

## What it writes

Closing a directory covers everything beneath it, so a module there that says `false`
for what is closed has that key taken away; otherwise the closed set would not be
closed. A `true` stays, so closing what needs approval already writes nothing, and a
guard with nothing to write says so.

In a project that [extends](../../CONFIG.MD#extends) a base, guard writes only
to the project's own rule tree, whose settings are the only ones that count there.
The guard holds no module of the base itself, whose changes [are not
the project's to report](../../APPROVAL.MD#in-a-project-with-a-base).

A guard never deletes what an author wrote. A statement it changes is commented
out line by line and its replacement is fenced:

```js
// espalier guard: export const needsApproval = { rules: false };
// espalier guard begin
export const needsApproval = { rules: true, files: true };
// espalier guard end
```

An export that already says as much is left alone, and a module that does not
export it gains a fenced line at its end. A module the guard creates opens with
`// espalier guard created` and a hash of its contents. The export may be
written in any form a module can export it: a value over several lines, one of
several declarations, an export list, or a re-export. One that is destructured,
`export const { needsApproval } = settings`, is refused as `guard_unsupported_export`,
since there is no line to set it on. Every edit is restored in memory before it
is written, and one that would not come back byte for byte is refused as
`guard_unsupported_module`.

Everything is planned and checked before the first write. The written espalier
is then compiled, and a guard that would leave it unable to compile is taken
back and reported as `guard_invalid`. `--dry-run` stops before writing, so it
plans and checks the targets but does not compile the result. Guard never
touches git.

## One guard at a time

A repository holds one guard. While any module carries a guard's marks, `guard`
refuses with `already_guarded`; run `unguard` first. Lint reports each marked
module as `guard_in_place`, a warning: expected on the branch the guard is for,
and a reminder anywhere it would be merged.

A nested espalier is a separate system, and a guard reaches no further than the
espalier it is run in. Run `guard` inside the child to guard it.

## The workflow

```bash
espalier guard --close . --open src/components/Checkout/ --open src/router.ts
git add -A                                        # guard creates modules too
git commit -m "Guard the checkout work"           # the guard commit
# the agent works, and checks with:
espalier lint --base <guard commit>
espalier unguard
git commit -am "Lift the guard"
```

`lint --base` judges each change by the espalier at the guard commit, so the
work cannot free what it edits. See
[APPROVAL.MD](../../APPROVAL.MD#guarding-a-piece-of-work). A break of the last release that
the guard commit has already is not reported as the work's.

Every operational failure code is listed in [ERRORS.MD](../../ERRORS.MD).
