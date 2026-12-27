# `espalier lint`

Validates the repository against the espalier. This is where enforcement happens — everything `espalier build` produces is advisory, and `lint` is what makes the advice true.

```bash
espalier lint
espalier lint src/clients
espalier lint --format jsonl
```

## Usage

```text
espalier lint [paths...]

  paths                 restrict the run to these files and directories

  --format human|jsonl  output format (default: human)
  --out <dest>          stdout, stderr, or a file path (default: stdout)
  --rule <module>       run one rule module only
  --config <path>       use this config file instead of discovering one
  --no-guidance         omit guidance bodies from output
  --jobs <n|auto>       maximum workers (default: lint.jobs, otherwise auto)
  --base <rev>          report what is new since a git revision and needs approval
```

## What it does

1. **Compile the espalier.** Load the config, read the tree, parse every path into a pattern, import every rule module, validate its exports, build the matcher, and render computed descriptions, guidance, and directory guidance. Anything wrong here — an ambiguous espalier, a module that fails to import, an export with an invalid value, a guidance callback that fails — stops the run before repository linting begins. Workers receive rendered guidance text and descriptions; they do not evaluate those callbacks. `--no-guidance` suppresses output, not compilation or callback validation.
2. **Collect files.** Walk the filesystem from the repository root, never descending into a directory an exclusion matches, then drop the unconditionally invisible paths. Symlinks are followed, a link onto a directory containing it is not, and a traversal failure stops the run. The walk never consults git; only `--base` reads a revision from it, separately. See [CONFIG.MD](../../CONFIG.MD).
3. **Resolve ownership.** Each file gets exactly one structural owner, or none. Files with no owner report `unexpected_path` and are otherwise left alone. A match of an abstract contract that no instance declares reports `undeclared_instance`, and a file a narrowing group declaration does not admit reports `outside_declared_group`. Required named leaves with no file report `missing_required_file`; absent required named directory instances report `missing_required_directory`; collections below their minimum report `missing_required_match`. See [MATCHING.MD](../../MATCHING.MD).
4. **Prepare execution.** Capture governed source contents, await addon preparation, and initialize all participating workers.
5. **Run rules.** For every owned file: its inherited structural checks and local `lint`, plus each per-file constraint whose directory pattern and selector admit it. Run each aggregate once over its complete selected group, or, beneath a recursive directory, once per instance over that instance's selected files, and each grouping of a dynamic rule once per group of files sharing its `by` captures in one directory.
6. **Report and clean up.** Dispose worker-local addons, apply the ignore markers in governed files to the distinct issues every invocation reported, and report them. See [Ignoring a warning](#ignoring-a-warning).

Rules execute independently and in unspecified order. A rule may read any governed file through `read` and list governed files through `files`, but must not depend on another rule having run. Helpers and addons receive repository contents from those functions. Shared analysis may reuse identical inputs when answers remain independent of previous calls. See [TYPES.MD](../../TYPES.MD#execution).

For expensive custom checks, measure program construction and analysis queries
separately from total lint time. `espalier examples compiler-addon` provides a
shared compiler pattern and a profiling recipe; its tiny correctness fixtures
are not a performance benchmark.

## Constraint selection

A constraint selects files by either a filename extension or an exported
`targets` array of relative positive globs. An extensionless filename requires
`targets`; a filename with an extension forbids it. A filename selector matches
the complete extension exactly: `.ts` does not include `.d.ts`. A target glob
such as `**/*.ts` matches both names. Selectors intersect the
constraint's directory pattern and cannot make an ignored, ungoverned, or
structurally unowned path admissible. Per-file constraints run once per
selected path; aggregates receive the complete selected set. See
[MATCHING.MD](../../MATCHING.MD#target-selectors).

## Aggregate constraints

A constraint exporting `aggregate = true` runs once over its complete selected
population rather than once per file. Its filename extension or `targets`
selects that population by the same rule as a per-file constraint. Its sorted
`matches` retain each file's captures, and the group may be empty. The callback receives
`patterns`, the admission globs, rather than a singular `pattern`. See
[TYPES.MD](../../TYPES.MD#aggregate).

Aggregate execution is not a post hook. It cannot observe findings or mutable
state from ordinary rules, whose order remains unspecified. It is one ordinary
deterministic invocation whose input happens to be a set of matches.

The match set is complete even during a scoped lint. If the requested scope
intersects a selected member, the rule receives its whole repository-wide
group; calculating an average over only the CLI selection would make the same
repository pass or fail depending on how lint was invoked. An empty group uses
the constraint's static prefix to decide whether it intersects the scope.

Only files a rule owns are members. A file reported as `unexpected_path` is
not in the group, so what the constraint would say of it is first reported once
the espalier declares a place for it.

An aggregate beneath a recursive directory runs once per instance, and its
group is that instance's own selected files; an instance with none uses its
directory to decide whether it intersects the scope. See
[MATCHING.MD](../../MATCHING.MD#constraints-beneath-the-contract).

Choosing whether an obligation is per-file or aggregate is
[`espalier help authoring`](../help/README.MD).

## Rules and files that need approval

`--base <rev>` names a git revision, such as a pull request's target branch or
`HEAD`. Lint then also reads the repository at that revision and reports every
change in the working tree to what [`needsApproval`](../../APPROVAL.MD) covered there:
`rule_changed`, `rule_added`, `file_changed`, `approval_removed`, `config_changed` and
`untraceable_import`, each with the revision that
showed it as `metadata.base`. Adding a member of a pattern, with a note of its
own, is not reported. A module whose rule needs approval is compared together with every repository
file it imports, and a changed file that several of them import is reported
once, on that file. In a project that [extends](../../CONFIG.MD#extends) a
base, only the project's own files and rules are covered, by its own settings, and a
change to `extends` or `root` is always reported; see [In a project with a
base](../../APPROVAL.MD#in-a-project-with-a-base).

The same run asks every [`beforeRelease`](../../RELEASES.MD) what the change does to the
last release, which [`lint.released`](../../CONFIG.MD#lintreleased) names, and reports
what the revision did not have already. Until something is released it says in one line
that there is nothing to compare with. A release that cannot be found out stops the run
with `released_unavailable`.

`--base` takes one revision, and is refused when given twice. Each child espalier is
checked against the same revision, and against its own last release. Without `--base`,
lint never consults git. What each setting covers, and what the check can and cannot see, is
[APPROVAL.MD](../../APPROVAL.MD#checking-against-a-base-revision).

Every module carrying a guard's marks is reported as `guard_in_place`, on the
module's path under the espalier root with the `module` in metadata. It is a
warning: on the branch the guard is for
it is expected. Where a guard must never land, such as the main branch, a CI
step can fail on the code in `--format jsonl` output. See
[cli/guard/README.MD](../guard/README.MD#one-guard-at-a-time).

## Groupings

A dynamic structural rule may export `groups`, naming subsets of its captures
that identify groups of its files: the steps of one migration set, say, by
number and group name. Each grouping's `lint` runs once per distinct value of
those captures per directory, with the members and the shared captures. Groups
are induced by the files present, so none is empty. See
[TYPES.MD](../../TYPES.MD#groups).

A grouping is scoped like an aggregate: if the scope reaches one member, the
grouping receives the whole group. Its issues carry the rule's module path,
the grouping's name as `group`, the shared captures, and the grouping's own
guidance text; the default issue path is the group's directory.

A declared group's own `lint` runs beside its grouping's, once per directory
holding the group, with the same context. Its issues carry the declaration's
module path and guidance and the grouping's name. When the contract and a
named instance both declare a group, both checks run in the instance's
directory. `--rule` selects any of these checks by its module path. See [INSTANCES.MD](../../INSTANCES.MD#declaring-a-group).

## Scoping

A path argument restricts the file set, at the cost of completeness:

- `unexpected_path` is reported for files in scope
- `missing_required_file` is reported only for required leaves inside the scope
- `missing_required_match` is reported only for containing directories inside the scope, counting their full owned membership
- structural and per-file constraint invocations are limited to owned files in scope; an aggregate whose selection intersects the scope still receives its complete group, and so does a grouping one of whose members is in scope

A scoped run cannot tell you the repository conforms — only that the part you asked about does. The human summary says so explicitly. **CI runs unscoped.**

Use an unscoped run to establish repository conformance. A scoped run only establishes conformance within the requested scope.

There is no `--staged`. A hook that genuinely wants a narrow run already knows which files it is about to commit, and passing them as arguments is one shell substitution — `espalier lint $(git diff --name-only --cached)`. Building that into the tool would have meant a git-index dependency, a flag whose behaviour nobody could pin without making fixtures into git repositories, and a second spelling of scoping that already exists.

## Parallel execution

Lint callbacks execute in Node worker threads with separate JavaScript heaps.
The coordinator owns repository discovery, preparation, scheduling, and output.

Without an explicit CLI or API jobs option, each project uses
[`lint.jobs`](../../CONFIG.MD#lintjobs), defaulting to `auto`. An explicit
number or `auto` overrides every project's setting for this invocation;
otherwise nested projects use their own defaults.

`--jobs auto` uses up to four workers, bounded by available CPU parallelism and
the number of jobs. `--jobs N` accepts a positive safe integer and caps the
worker pool at N; `--jobs 1` uses the same worker lifecycle with serial execution.
The API spelling is `check({ cwd: ".", jobs: N })` or
`check({ cwd: ".", jobs: "auto" })`.

The coordinator resolves ownership, captures a governed source snapshot, and
awaits addon preparation. It starts only the workers needed for the selected
jobs, with one worker even when there are no jobs so the addon lifecycle remains
well-defined. All worker setups finish before any lint callback starts.

One file and its applicable structural/per-file rules form a job. Each aggregate
is one job containing its complete selected match set, and so is each group of
a grouping. Free workers take the next
job from the queue. Rules and their context API remain unchanged; rules must not
rely on worker assignment or invocation order. Findings are collected centrally
as they arrive and reported once the project's checks have finished, because
whether a marker ignores one is only known then. Findings, including metadata, must support structured cloning
to cross the worker boundary. The issue set is independent of the worker count; stream order
is unspecified. Duplicate suppression remains local to each invocation.

Each worker pays the CPU and memory cost of addon `setup`. Building a compiler
program in every worker can dominate a small lint run, making additional
workers more expensive without reducing elapsed time. Compare worker counts
on the actual project and set `lint.jobs` accordingly. Share transferable
analysis through `prepare` where possible; live compiler resources remain
local to each worker.

Nested projects run in turn, each with separate preparation and worker-local
addons. Their pools do not overlap, so the job limit bounds the whole command.
An initialization failure prevents all lint jobs in that project. An execution
failure stops dispatch, allows active jobs to finish, disposes initialized
addons, and fails the project. An unexpected worker exit is an operational
failure, including exit code zero. Successful results from a partial failed run
are not a conformance claim.

Every selected check executes on every run. No persistent findings cache is
read or written. `--cache` is not an accepted option. Per-run source snapshots
and addon analysis reuse do not persist findings between runs.

## Nested espaliers

A directory holding an `espalier.config.yaml` of its own is a child espalier, and its subtree belongs to it rather than to the outer one. See [CONFIG.MD](../../CONFIG.MD#nested-espaliers).

`lint` runs them all. The outer run finishes first — including `addons` disposal, since a child shares nothing with it — and each child is then visited in turn as a complete separate run. A child's own children are found by the child's run, so nesting has no depth limit.

**Paths are re-rooted.** A child reports paths relative to itself; the outer run rewrites them relative to where the command was invoked, so `packages/web/src/index.ts` reads the same whether it came from the root espalier or the one inside `packages/web`. The `espalier` field on the issue says which one spoke.

**Scoping applies first.** A child whose directory does not intersect the path arguments is not run at all. `espalier lint packages/api` visits the espalier in `packages/api` and no other.

**A base is checked by its rules alone.** `espalier lint <root> <config>`, naming an espalier's rule tree and its configuration, checks it as a layer that other espaliers extend. A layer inside a project's folder is checked this way by the project's own `lint`. See [APPROVAL.MD](../../APPROVAL.MD#a-change-to-a-base).

**A child that fails does not stop its siblings.** The run reports the failure with its `espalier` field set, continues to the next child, and exits `2`. This is the one place a failure is not the end of the run, and the partition is why: the outer espalier and every sibling are complete without it, and a broken package hiding a violation in another package would be a worse report than the one that names both. What a `2` promises is unchanged — the output is partial, however much of it arrived.

## Issues

An issue is one finding at one path. JSONL issue fields come from the `emit`
call, plus what the runner knows:

| Field | |
|---|---|
| `path` | repo-relative path the issue is attached to |
| `code` | machine-readable identifier, from the rule |
| `message` | human-readable description, from the rule |
| `severity` | `error`, `warning`, or `info`; defaults to `error` |
| `rule` | espalier-relative module path, or `null` for built-in issues |
| `group` | the grouping that reported it; present only on a grouping's issues |
| `espalier` | repo-relative directory of the espalier that reported it, or `null` for the one this command loaded |
| `pattern` | the rule's declaration as authored, without `.mjs`, or `null` for built-in issues |
| `captures` | values from placeholders in the declaration; for a grouping, the values its members share |
| `line`, `column` | 1-based, or `null` |
| `metadata` | arbitrary structured data from the rule |
| `guidance` | the module's `guidance` body, or the grouping's |
| `ignored` | `{ "reason": string, "line": number }`: the reason and line of the marker that ignored it; present only on an ignored issue. See [Ignoring a warning](#ignoring-a-warning) |
| `debt` | `{ "reason": string, "line": number }`: the reason and line of the marker that records this error as debt; present only then. The severity stays `error`. See [Recording debt](#recording-debt) |
| `ignorable` | `false`: the rule forbids a marker to ignore this warning or info, or to record this error as debt; present only then. See [Ignoring a warning](#ignoring-a-warning) |
| `approvable` | `true`: a person may approve this, as a change to something that needs approval or a break of the last release; present only then. See [Approval in a commit gate](../../RELEASES.MD#approval-in-a-commit-gate) |
| `key` | what a finding of a `beforeRelease` says breaks; present only where the rule names it. See [What an approval covers](../../RELEASES.MD#what-an-approval-covers) |

Human output uses the rendered description in rule headings. The JavaScript
API also exposes `description` and `referenceImplementation` on its `Issue`
objects; JSONL lint issue records omit those two fields. JSONL `explain`
records include descriptions.

`rule` is the module's path in the espalier — `clients/[provider]/client.ts.mjs` — because that is the thing you open to change the behaviour. Identity never derives from description prose, which collides and changes.

**`guidance` is included by default,** in both formats, in `human` output [once for each rule](#human). Delivering the rule at the moment it was violated is the mechanism by which agents learn what the repository expects; a violation that says only "this is wrong" wastes the one moment the agent is guaranteed to be paying attention. `--no-guidance` drops it for machine consumers that do not need it.

### Attaching an issue elsewhere

A rule may attach its issue to a different path than the one being linted:

```js
emit({
  path: "clients/registry.ts",
  code: "unregistered_client",
  message: `${provider} is not listed in the registry`,
});
```

A rule that discovers a problem while examining one file can report it against the file that must change.

The target must be a repository-relative path inside the repository. It does not have to be governed, declared, or even to exist: a rule may well find that the file which must change is one the espalier has not got around to describing yet, and refusing to report that would punish exactly the person doing the work incrementally. An absolute path, or one escaping the root, is malformed rather than merely undeclared and fails the run.

A rule invoked separately for forty files can report the same conclusion forty
times. Deduplication is local to one invocation; use an aggregate constraint
when the conclusion belongs to the group.

### Built-in issues

These codes come from espalier rather than from a rule module. Their `rule` is `null` and their severity is fixed by espalier; the "severity is decided by the rule" principle does not apply where no rule exists to decide. The ones from matching, below, are errors. `guard_in_place`, [`malformed_ignore` and `unused_ignore`](#ignoring-a-warning) are warnings, and [`forbidden_ignore`](#ignoring-a-warning), a marker aimed at what cannot be ignored, is an error. Of the [markers of debt](#recording-debt), `malformed_debt` is a warning, and `unused_debt` and `forbidden_debt` are errors.

`unexpected_path` — no structural rule owns this file.

`missing_required_file` — a required static or resolved leaf has no corresponding file in its owning branch. A leaf whose module exports `optional = true` never reports it, at any depth or in any instance of a dynamic directory.

`missing_required_directory` — a required named `instanceOf` directory does
not exist. Its contents can all be optional and the directory itself still be
required. An optional instance is permitted to be absent, but its required
contents are checked when it exists.

`missing_required_match` — a dynamic leaf with `minMatches = N` owns fewer
than N files in an existing owning directory or on the required static spine.
Named specializations count toward their inherited collections. The path is its containing directory
(`.` at the root); metadata names `declared`, `rule`, and enclosing `captures`.
The check uses the full governed file set, even during a partial run, but
reports only collections whose containing directory is inside the scope.

`missing_required_group` — a group declared by its own module has no files
it admits in a directory its rule reaches. The path is that directory with a trailing
slash, or `.` at the root. Metadata names the `rule`, the `group`, its
`captures`, and the `declared` module. A group declared `optional = true`
never reports it. A partial run reports only directories inside the scope.

`undeclared_instance` — an abstract contract admits this file, or this
directory reported with a trailing slash, and no instance declares it. The
message names the module to write, and for the directory holding an abstract
`[name](0..)` contract, reported as `.` at the project root, or a child that
leads back to one with `{name}(0..)`, the `instanceOf` line it needs; see
[Declaring the parent](../../INSTANCES.MD#declaring-the-parent).
`metadata.contract` is the contract's
declaration, `clients/[provider].ts` or `app/[route]/`. The path
is owned, so the contract's own checks still run. An abstract grouping
reports a group no module declares the same way, on the group's directory,
with `metadata.group` and the group's `metadata.captures`. See
[INSTANCES.MD](../../INSTANCES.MD).

`outside_declared_group` — this file is in a declared group whose declaration
[narrows its rule](../../INSTANCES.MD#narrowing-a-group) and does not admit
the file's name. The file is still owned, so its rule's and grouping's checks
still run. Metadata names the `declared` module to widen, the `group`, and its
`captures`.

`unexpected_path` carries the **deepest recognized node** in `metadata`: how far the path was recognized by the espalier, and what is declared at that point. It is never a ranked guess at where the file belongs — see [MATCHING.MD](../../MATCHING.MD).

```json
"metadata": {
  "recognized": "clients/[provider]",
  "captures": {"provider": "acme"},
  "declared": ["client.ts", "requestModels.ts"]
}
```

## Ignoring a warning

A warning or info a rule reported can be ignored where it is reported, by a
marker written in the file the issue is attached to, with the reason it does
not apply, unless the rule forbids it. An error cannot be ignored. Espalier
does not parse languages, so a marker is recognized as plain text anywhere on
a line, inside whatever comment the file's language uses:

| Marker | Ignores an issue with that code |
|---|---|
| `espalier-ignore: code (reason)` | reported on the marker's line |
| `espalier-ignore-next-line: code (reason)` | reported on the line below the marker |
| `espalier-ignore-file: code (reason)` | reported on the file without a line (`line` is `null`) |

```ts
const legacy = fetchAll(); // espalier-ignore: unbatched_fetch (the old client batches internally)
```

```md
<!-- espalier-ignore-file: missing_summary (a stub page the release fills in) -->
```

**The grammar.** The marker's name is followed immediately by a colon, and
is not the end of a longer word: `xespalier-ignore:` is no marker. Then come
one or more codes separated by commas, each a single word, and the reason in
parentheses. The reason is mandatory and must not be empty; it runs to the
parenthesis that balances its opening one, so it may hold parentheses of its
own, and text after it, such as a comment's closing `-->` or `*/`, is not
part of the marker. A code listed twice counts once. A line may hold several
markers; each runs until the next one. Lines end at a line feed, and a
carriage return before it is not part of the line.

**What can be ignored.** Only an issue a rule module emitted, with severity
`warning` or `info`, whose code the marker names, at the site the marker
covers, and which the rule did not emit with `ignorable: false`. The file
form covers only issues with no line: a warning reported on line 12 needs a
marker on line 12 or 11, even in a file that carries a file marker for the
same code. An error is never ignored, and neither is a built-in issue, with
the one exception below.

**A rule can forbid it.** Whether a finding may be waved through at the site
is the rule's decision, like its severity, and never the configuration's. A
rule that reports a warning or info nobody may ignore emits it with
`ignorable: false`:

```js
emit({ code: "legacy_client", message: "…", severity: "warning", ignorable: false });
```

The default is `true`. A reusable check exposes the choice as an argument,
as it does severity. On an error it forbids [recording it as debt](#recording-debt),
since an error is never ignored. A value other than `true` or `false` fails the run with
`invalid_issue`. Such a finding carries `"ignorable": false` in `jsonl` and
the API, and `human` output ends its line with `(not ignorable)`, so a reader
sees it before writing a marker for it. An ignorable finding, and an error
that can be recorded as debt, carry no `ignorable` field.

**What is ignored still counts as reported.** An ignored issue does not
appear in `human` output and does not count as a warning or an info, but the
summary line states how many were ignored: `1 error, 2 warnings, 3 ignored`,
or only `3 ignored` when nothing else was reported. `jsonl` and the API still
carry it, as an issue with an `ignored` field holding the marker's reason and
line, so the reasons can be collected and reviewed. Exit codes are unchanged,
since they depend on errors alone.

**Where markers work.** A marker works only in a file the espalier governs,
because `lint` reads markers from the snapshot of governed files it already
holds, and reads no other file for them. That leaves gaps, accepted rather
than worked around:

- an issue attached to a directory, to a path that does not exist, or to a
  file the espalier does not govern cannot be ignored
- a file that cannot hold a comment, such as JSON, cannot hold a marker
- a file that needs approval cannot gain one without it, since adding it changes the file
- a file `espalier build` wrote is not read for markers at all, since
  nobody can maintain a marker in it

Each espalier applies the markers in the files it governs to the issues it
reported itself, so in a repository with child espaliers a marker inside a
child is applied by the child, once.

**Markers are checked too.** Each code a marker names is judged on its own,
against what is reported with that code at the marker's site. An issue there
that can be ignored is ignored. Otherwise the code is one of two things:

- **stale**: nothing with that code is reported at the site. The marker
  ignores nothing for it, and it should go.
- **forbidden**: something that cannot be ignored is reported with that code
  at the site: an error, a built-in issue, or a warning or info its rule
  emitted with `ignorable: false`. The marker can never work, and it must go;
  for a finding its rule forbids ignoring, fix what the rule reports
  instead.

If one site holds both an issue that can be ignored and one that cannot, with
the same code, the first is ignored and the marker is still forbidden for the
second. A marker naming several codes can be used for one, stale for another
and forbidden for a third.

Three built-in issues report on markers:

- `malformed_ignore`, a warning: the text of a marker's name followed by a
  colon is there, but no code, no reason, or an empty reason follows, as in
  `espalier-ignore: unbatched_fetch` with no reason. It is reported on the
  marker's line and column, and it ignores nothing.
- `unused_ignore`, a warning: a code is stale. It is reported once per stale
  code, on the marker's line and column, with the code in `metadata.code` and
  the marker's form, `line`, `next-line` or `file`, in `metadata.form`.
- `forbidden_ignore`, an error: a code is forbidden. It is reported once per
  forbidden code, on the marker's line and column, with the same
  `metadata.code` and `metadata.form`, and `metadata.aimedAt` saying what the
  marker was aimed at: `error`, `built-in` or `unignorable`, for a finding its
  rule forbids ignoring. A built-in error, such as `unexpected_path`, is
  `built-in`. The message says which, and tells the reader to remove the
  code from the marker. It makes `lint` exit `1`.

`unused_ignore` is reported only by a complete run: no path arguments and no
`--rule`. A rule may attach its issue to any path, so a scoped run, which ran
only some rules over some files, cannot know that no rule would have reported
a marker's issue. A scoped run still applies markers and still reports
`malformed_ignore` for files in scope. `forbidden_ignore` is reported by every
run, scoped or not, wherever the marker is, because the issue it names was
reported by that run; a marker whose issue a scoped run did not report is not
judged at all. A run that stops with an operational failure still reports
the issues found before it, and still reports `forbidden_ignore` for a marker
aimed at one of them, though no `malformed_ignore` or `unused_ignore`. Every
file the espalier governs is checked for stale markers by a complete run, not
only files with issues.

**Opting a file out.** Detection is textual, so a file that only mentions a
marker, such as this page or a test writing one into a string, is reported
for it. Such a file names the built-in codes in a file marker:

```md
<!-- espalier-ignore-file: unused_ignore, malformed_ignore, unused_debt (this page documents the markers) -->
```

`unused_debt` and `malformed_debt` are named the same way where a file mentions
the [markers of debt](#recording-debt). For these four codes only, the file marker covers every such report in the
file, whatever its line; when several file markers name a code, each of them
counts as used. It is checked like any other marker: a code it names
that silenced nothing is reported as `unused_ignore`, and that report cannot
be silenced, by this marker or any other. It never covers a
`forbidden_ignore` report, which no marker ignores. A file marker naming
`forbidden_ignore` ignores nothing and is reported as unused: that report
always has a line, so nothing is reported at the file marker's site. A line
or next-line marker naming any of the three codes is judged like any other:
if that report is made at its site, as when a stale code beside it makes one,
the marker is forbidden for it, and otherwise it is stale.

## Recording debt

A new rule often finds breaches that are real and cannot all be fixed at once.
An error a rule reported can be recorded as debt where it is reported: a
marker names its code and says why it stands. The error is still reported, as
debt, and does not fail the run. Every breach without a marker fails it as before.

```ts
import { operators } from "../query/operators.js"; // espalier-debt: import_against_direction (moves below the catalog in the split)
```

An ignore marker says that a warning does not apply here. A debt marker says
that the error is right and a fix is owed. The forms, the grammar and the places a marker
works are those of [an ignore marker](#ignoring-a-warning):

| Marker | Records an error with that code |
|---|---|
| `espalier-debt: code (reason)` | reported on the marker's line |
| `espalier-debt-next-line: code (reason)` | reported on the line below the marker |
| `espalier-debt-file: code (reason)` | reported on the file without a line (`line` is `null`) |

A line marker covers its line alone, so the next breach in the same file is an
error. A file marker covers every error with its code that has no line,
later ones included, so a rule that reports the line keeps debt precise. A
file that cannot hold a comment, or that a program writes again, cannot record debt.

**What can be debt.** Only an error a rule's `lint` emitted. A warning or info has
an ignore marker instead, a built-in issue such as `unexpected_path` has none, and a
finding of a [`beforeRelease`](../../RELEASES.MD) has approval. A rule whose
error nobody may leave standing emits it with `ignorable: false`:

```js
emit({ code: "secret_in_source", message: "…", ignorable: false });
```

**It stays in sight.** `human` output prints each debt on one line with its reason, without
the rule's guidance, and the summary counts it apart: `2 errors, 14 debts`.
In `jsonl` and the API the issue keeps the severity `error` and carries a `debt` field
holding the marker's reason and line, so a consumer that counts errors leaves
out those with the field.

**It leaves when it is paid.** Three built-in issues report on debt markers, with the
same `metadata` as those on ignore markers:

- `unused_debt`, an error: no error with that code is reported at the site.
  The debt was paid, so remove the marker. Only a complete run reports it, as it does
  `unused_ignore`.
- `forbidden_debt`, an error: what is reported there with that code cannot be
  debt. `metadata.aimedAt` is `built-in`, `approvable` for a finding of a
  `beforeRelease`, `not-error` for a warning or info, or `unignorable`.
- `malformed_debt`, a warning: the marker names no code or gives no reason. It
  records nothing, so the error it was meant for still fails the run.

**Adding it needs approval.** `lint --base <rev>` reports each debt that is new
since the revision as `debt_added`, whatever needs approval otherwise, and removing
one is free: see [Debt](../../APPROVAL.MD#debt). A run without
`--base` cannot tell new debt from old. In a project that never uses `--base`, anyone,
an agent included, can record an error as debt and pass, and only the count shows it.

## Output

`--format` chooses the encoding and `--out` chooses the destination. The two are independent, and everything the run has to say — issues, the partial-run warning, an operational failure — goes through the chosen format to the chosen destination. There is no second channel and no message that arrives by another route, so nothing depends on the reader having guessed which stream it landed on. A consumer that wants two of them runs the command twice. A reader
that closes the stream early, such as `head`, ends the output but not the run,
and the exit code still reports the result. A reader slower than the run delays
it and still receives the whole report.

### `human`

The default. Issues are grouped by path, then by the Espalier and rule module
that emitted them. Each group's guidance text and reference implementation appear
before its findings. A guidance text is printed in full once in a report, at
the first path its rule reports on; a later group of the rule names that path instead:
`Guidance (the provider's HTTP client): printed above, under clients/stripe/client.ts`. Groups follow first occurrence; findings retain
their arrival order within each group. Distinct modules remain separate even
when their prose is identical. Every finding is printed, including findings
sharing a location, code, or message. The summary counts findings, not groups.

```text
clients/acme/random.ts
  error  unexpected_path   this path is not declared in the espalier

    The espalier recognizes  clients/[provider]/   (provider = "acme")
    Declared there:
      client.ts
      requestModels.ts

clients/stripe/client.ts

    Guidance (the provider's HTTP client):
      Export a single create<Provider>Client(config) factory.
      All requests go through the shared request helper.

    Reference implementation: clients/twilio/client.ts

  12:3  error  missing_factory   no create<Provider>Client factory is exported

2 errors
```

Ignored issues are not printed; the summary counts them as `N ignored`. A
warning or info its rule forbids ignoring ends its line with
`(not ignorable)`, two spaces after the message:

```text
  4  warning  legacy_client   the legacy client is still imported  (not ignorable)
```

See [Ignoring a warning](#ignoring-a-warning).

Debt prints `debt` for its severity and its reason in parentheses. A rule that found nothing
else in a file prints no guidance there:

```text
  3  debt  import_against_direction   the catalog imports src/query/operators.ts  (moves below the catalog in the split)
```

Built-in issues have no rule behind them, so they show the deepest recognized
node beside each finding. `--no-guidance` omits prose while retaining every
finding and the reference implementation, when present.

`referenceImplementation` is a repository path and reads as one line:
`Reference implementation: <path>`. Inline source is deliberately unsupported;
the report only points to validated code in the repository.

### `jsonl`

One JSON object per line, nothing else. No header, no summary object, no wrapping array, so a consumer can process the stream without buffering it. The lines of one espalier are written together once its checks have finished, not as each issue is found.

Every line carries a `kind` — `issue`, `warning`, or `failure`. A reader dispatches on one field rather than inferring from which keys happen to be present, and a line whose `kind` it does not recognize is one it can skip rather than one it misreads.

```json
{"kind":"issue","path":"clients/acme/random.ts","espalier":null,"code":"unexpected_path","message":"…","severity":"error","rule":null,"pattern":null,"captures":{},"line":null,"column":null,"metadata":{"recognized":"clients/[provider]","captures":{"provider":"acme"},"declared":["client.ts","requestModels.ts"]},"guidance":null}
{"kind":"issue","path":"clients/stripe/client.ts","espalier":null,"code":"missing_factory","message":"…","severity":"error","rule":"clients/[provider]/client.ts.mjs","pattern":"clients/[provider]/client.ts","captures":{"provider":"stripe"},"line":12,"column":3,"metadata":{},"guidance":"…"}
{"kind":"issue","path":"clients/acme/client.ts","espalier":null,"code":"unbatched_fetch","message":"…","severity":"warning","rule":"clients/[provider]/client.ts.mjs","pattern":"clients/[provider]/client.ts","captures":{"provider":"acme"},"line":4,"column":null,"metadata":{},"guidance":"…","ignored":{"reason":"the old client batches internally","line":4}}
{"kind":"warning","message":"partial run: 3 of 214 files checked. A scoped run cannot tell you the repository conforms."}
{"kind":"failure","espalier":null,"code":"ambiguous_siblings","message":"…","detail":{"left":"[name]-page.ts","right":"get-[name].ts","name":"get-page.ts"}}
```

### Ordering and duplicates

The runner promises nothing about the order issues arrive in. Within one lint
invocation, it reports the first occurrence of each distinct finding and drops
identical repeats. Equality uses the normalized path, code, message, severity,
line, column, `key`, and deeply equal metadata; object key order does not matter.
Omitted defaults and their explicit equivalents describe the same finding.
`ignorable` is not part of equality: a finding repeated with
`ignorable: false` is the same finding, reported once, and the one reported
cannot be ignored, whichever copy came first.

Different locations, severities, or metadata remain distinct. Separate rules
and separate invocations keep their findings, even when the reported fields
agree: their matches and captures can carry different meaning. The same
behavior applies to per-file and aggregate rules, every worker count, and the API.

Presentation is the formatter's business, and formatters may buffer. `human`
groups by path and rule identity. `jsonl` does not reorder or group anything;
each issue retains its own guidance text unless `--no-guidance` is selected.

## Exit codes

| | |
|---|---|
| `0` | no error-severity issues, other than [debt](#recording-debt) |
| `1` | one or more error-severity issues that are not debt |
| `2` | operational failure |

In a repository with child espaliers the code is the worst of every run: `2` if any espalier failed, otherwise `1` if any reported an error-severity issue, otherwise `0`.

Warnings and info do not fail the run, and an ignored issue is never an error. There is no flag to make them fail: severity belongs to the rule that emits it, and a project that wants a build to break changes the rule rather than the invocation. One rule, one answer, everywhere it runs.

### Failures are not issues

An operational failure means `espalier` could not complete its job. It exits `2`
and reports the failure through the chosen format and destination:

- config missing, malformed, or contradictory
- the espalier is ambiguous, or a rule path is invalid
- a rule module fails to import, or exports an invalid value
- addon preparation, setup, or disposal fails
- prepared data cannot be cloned, or a worker exits unexpectedly
- a path under the root cannot be read
- a `lint` or `beforeRelease` function throws

A rule that throws is a bug in the rule, not a finding about the repository. Degrading it to a warning would let a broken espalier report a clean repository, which is the one outcome this tool exists to prevent.

Configuration and compilation failures stop the run before rules execute.
A failure during execution can leave findings already emitted in the output.
The exit code is the authority on whether the run means anything: a `2` says
the output cannot establish conformance, however much of it arrived.

Every operational failure code is listed in [ERRORS.MD](../../ERRORS.MD).

`missing_required_directory` reports an absent required named directory
instance, including an instance whose inherited contents are all optional.
Optional instances are checked when present. Inherited file checks execute
before local checks in the same per-file job. `--rule` selects the authored
module, including a shared base module. Findings retain that module's pattern
and captures.

<!-- espalier-ignore-file: unused_ignore, malformed_ignore (this page documents the markers) -->
