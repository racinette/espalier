# Operational failures

Every code `espalier` reports with `kind: "failure"`. All of them exit `2`.

An operational failure means the run could not complete: the configuration is
wrong, the espalier does not compile, or a rule or addon failed. Findings
already emitted can remain in CLI output, and other child projects may still
run. Exit `2` means that output cannot establish conformance. Programmatic
`check` rejects with `OperationalError` instead of returning partial findings.

Seven codes are **issues** rather than failures and are not listed here:
`unexpected_path`, `missing_required_file`, `missing_required_directory`,
`missing_required_match`, `missing_required_group`, `undeclared_instance` and
`outside_declared_group`. They come from matching, exit `1`, and are documented in [MATCHING.MD](MATCHING.MD#built-in-issues) and [cli/lint/README.MD](cli/lint/README.MD#built-in-issues).
Seven more come from checking a change against a base revision and are documented
in [APPROVAL.MD](APPROVAL.MD#checking-against-a-base-revision): `rule_changed`,
`rule_added`, `file_changed`, `approval_removed`, `config_changed`,
`untraceable_import` and `debt_added`.
One more, `guard_in_place`, is a warning that a module still carries a guard,
documented in [cli/guard/README.MD](cli/guard/README.MD#one-guard-at-a-time).
Three more are about markers that ignore a warning at the site, documented in
[cli/lint/README.MD](cli/lint/README.MD#ignoring-a-warning):
`malformed_ignore` and `unused_ignore` are warnings, and `forbidden_ignore`, a
marker aimed at what cannot be ignored, is an error that exits `1`.
Three are about markers that [record an error as debt](cli/lint/README.MD#recording-debt):
`malformed_debt` is a warning, and `unused_debt` and `forbidden_debt` are errors.

Codes emitted by rule modules are free-form strings chosen by their authors. `espalier` neither validates nor namespaces them. Everything below is `espalier`'s own.

## How a code gets here

Codes are chosen at the throw site, as each failure turns out to be real, and this table is the harvest. A registry written in advance would be a guess at which failures matter, and tailoring the implementation to a table is the wrong direction of fit.

Deciding late is fine; letting the record drift afterwards is not. A test scans `src/` for every `fail()` call and holds the two to each other in both directions: a code in the source and not here fails the suite, and so does a code here that the source cannot throw.

Neither direction proves a code is *reachable*. A validation whose predicate was inverted would satisfy both — the code exists, this table lists it, and nothing ever throws it — so `test/failures.test.ts` drives a real run into each condition and asserts the code that comes out. Every code here is observed firing except `internal_error`, which is by definition a bug rather than an input.

## Configuration

See [CONFIG.MD](CONFIG.MD).

| Code | |
|---|---|
| `config_not_found` | no `espalier.config.yaml` found before the filesystem or linked-worktree boundary |
| `config_malformed` | not valid YAML, or not a mapping |
| `config_unknown_key` | a key `espalier` does not recognize — usually a typo. So are the `pin` and `version` keys, `build.guidanceMode` and `build.inline` of earlier releases, which `espalier migrate` removes, turning a fixed guidance mode into `needsApproval = { rules: true }` and `inline: true` into `fold = true` on the espalier root, and `lint.bases`, which it leaves for a person to replace with [`lint.released`](RELEASES.MD) or delete |
| `config_missing_ignore_files` | `ignoreFiles` is required. `[]` names none; omit is not a decision |
| `config_missing_skip` | `skip` is required. `[]` skips nothing; omit is not a decision |
| `skip_hides_grammar` | a `skip` pattern would individually hide a `.mjs` rule module or an `ESPALIER.mjs` in an inspected directory |
| `config_invalid_value` | a key holds the wrong type, or `root` escapes the repository |
| `espalier_root_missing` | the configured `root` is not a directory |
| `extends_not_found` | `extends` names a path or package specifier that cannot be resolved to a configuration file |
| `extends_cycle` | `extends` forms a circular chain of configurations |
| `ignore_file_missing` | a path in `ignoreFiles` is not there. A config that names a file depends on it. In a base that names a file of the projects extending it, `lint --base` over [its rules alone](APPROVAL.MD#a-change-to-a-base) runs without it |
| `config_exists` | `init` only: a configuration is already here, and it will not be overwritten |
| `unknown_language` | `init --lang` only: no shipped list by that name. The available names are reported with it |
| `contradictory_flags` | two flags that cannot both be honoured — `init --no-ignore-file` with `--ignore-file` |

`build` also reads the configurations of the espaliers enclosing this one,
and the ignore files they name, to decide whether this espalier is nested. A
config an enclosing espalier ignores as content is not read. When a read fails
it reports the code above that the failure carries, or `unreadable_path`, with
a message naming that configuration's path. See
[cli/build/README.MD](cli/build/README.MD#nested-espaliers).

## The espalier tree

See [MATCHING.MD](MATCHING.MD). These are compilation failures, detected before
repository linting begins.

| Code | |
|---|---|
| `invalid_espalier_entry` | a file that is neither a `.mjs` module nor an `ESPALIER.mjs`, and is not skipped; or a rule module or directory inside a [way back](MATCHING.MD#leading-back-to-the-contract), whose directory holds a directory module and nothing else |
| `malformed_placeholder` | an unclosed `[`, `{` or quote, an unmatched `]`, an empty pair of quotes, a quote inside a placeholder or a pair of braces, a name that is not an identifier, a mask or list after `=`, or a case style after `@`, that is not in the vocabulary, such as `[name=kebab]`, `[name@kebab-case]`, `L` or `W`, or a mask that requires no character; a [recursive directory](MATCHING.MD#recursive-directories) `[name]+` or `[name](0..)` as a file, a count or range after a placeholder that fills its segment other than `+` and `(0..)`, such as `[name](2..4)` or `[name](1..)`; or a [way back](MATCHING.MD#leading-back-to-the-contract) standing directly in the contract it names, taking a repetition other than `+` and `(0..)`, or carrying a mask, such as `{name@kebab}+` |
| `ambiguous_captures` | a segment whose captures could split some name in two ways; the message shows the name and both splits |
| `malformed_constraint_leaf` | a constraint missing both selection forms, a malformed filename extension selector, or a quote in a constraint's leaf |
| `malformed_node_description` | invalid directory metadata, a `locked`, `frozen` or `sealed` export, which `needsApproval` replaces and `espalier migrate` rewrites, conflicting guidance formats, a description/guidance function that throws or returns a non-string, or a `literalName` export, whose message names the quoted directory name to rename to; also `abstract` on a declared instance or named level of a [recursive directory](INSTANCES.MD#declaring-an-instance-at-depth), on a directory module inside one other than a child's that leads back, which is not supported yet, or on one reached through a placeholder; or a way back's directory module exporting anything but `description`, `guidance` and the `rules` of a `needsApproval`; or a `referenceImplementation` on a directory module that is not a nonempty string, or on a static directory's module; or a directory module in a [placeholder directory](MATCHING.MD#node-kinds) that nothing else in the rule tree reads: no structural rule module, constraint or way back beneath it, and no named instance naming it |
| `multiple_recursive_placeholders` | more than one `[...name]` in one path, more than one recursive directory, `[name]+` or `[name](0..)`, in one path or in one directory, more than one [way back](MATCHING.MD#leading-back-to-the-contract) in one directory, or a constraint's `[...name]` before one in its path; see [Constraints beneath the contract](MATCHING.MD#constraints-beneath-the-contract) |
| `duplicate_placeholder_name` | the same capture name twice in one path |
| `unbound_backreference` | a `{name}` with no `[name]` earlier in the effective contract path, inherited bindings included, or one naming a recursive directory `[name]+`, whose capture is an array; or a way back, `{name}+` or `{name}(0..)`, that no recursive directory of that name encloses |
| `extension_list_on_structural_leaf` | `{ts,tsx}` on a literal structural leaf, or alternatives in a name with no placeholder, such as `README{,.local}.MD`, where it is unclear which alternative must exist; a name with a placeholder may hold alternatives |
| `ambiguous_siblings` | overlapping siblings in one tier without a provably strictly narrower winner; names one file both match when it can, in its message and as `detail.name` beside `detail.left` and `detail.right`; also a dynamic child directory of a recursive directory, or of a child that leads back to one, that one more step could match, when it is not strictly narrower, and in the directory holding a `[name](0..)` contract, a dynamic leaf or directory of its own and one of the contract's that overlap the same way, or are equivalent; see [The parent as a level](MATCHING.MD#the-parent-as-a-level) |
| `inconsistent_capture_names` | one dynamic directory described under two names |
| `duplicate_structural_rule` | two modules governing the same path, such as `'main'.ts.mjs` beside `main.ts.mjs`, or one directory written two ways, such as `'src'/` beside `src/`, by rule modules or directory modules |
| `outside_base` | a project that extends a base adds a name none of the base's contracts admits, a new pattern or a new constraint; `detail.module` names the module. A layer may add it: write [one](CONFIG.MD#a-layer-beside-a-project) and extend that. The espalier a command runs on is read as a project, and as a layer only by `espalier lint <root> <config>`, which checks its rules alone. See [Building on a base](CONFIG.MD#building-on-a-base) |
| `layer_weakens_base` | a module of a project or a layer weakens what a base beneath it says: a requirement, a minimum, `abstract`, `instanceOf`, `targets`, `aggregate` or a grouping; or makes an exception to one of its rules, or adds a pattern that overlaps one. See [Building on a base](CONFIG.MD#building-on-a-base) |

## Rule modules

See [TYPES.MD](TYPES.MD).

| Code | |
|---|---|
| `module_import_failed` | the module could not be parsed or threw while being imported |
| `module_invalid_export` | an export of the wrong type or on the wrong rule kind, a grouping without `by` outside a restated rule, or one adding to an inherited grouping with a `description` or a `false` flag, `targets` together with a constraint filename extension, a `lint` that is not a function, a `locked`, `frozen` or `sealed` export, which `needsApproval` replaces and `espalier migrate` rewrites, a `literalName` export, whose message names the quoted name to rename the module to, or a `rule` export, which `espalier migrate` renames to `guidance` when it is a direct declaration and refuses when destructured or re-exported; also a grouping by a recursive directory's array capture, or `abstract` on a rule module inside a recursive directory, which is not supported yet |
| `invalid_reference_implementation` | a `referenceImplementation` that is absent, is not a governed file, or is not actually owned or covered by its rule; on a directory module, one that is absent, is not a directory, is not governed, or is not a directory its placeholder directory matches, and for a recursive directory not an instance of it, whether the contract does not reach it, it is a path directory, or it lies inside another instance |
| `invalid_instance` | a specialization has a missing, incompatible, or cyclic base, introduces an unsupported child, or weakens inherited requirements; or a group declaration names no sibling rule with groupings, changes more than its captures and its other placeholders, writes in a value its placeholder does not admit, writes another placeholder other than as the rule does, bare, or as a list of names the rule admits, binds captures no grouping groups by, or declares a group of an inherited grouping away from its rule other than in one named instance; or a restated rule replaces an inherited grouping or adds to one it does not inherit; or a [declaration at depth](INSTANCES.MD#declaring-an-instance-at-depth) that names its recursive directory by a path or names another, a placeholder on the way to it, a name on the way the contract would not own, a directory on the way that also holds a structural rule module of its own, a declaration beneath one of the contract's own directories other than a child that leads back, or, not supported yet, one inside a named instance; or a child that leads back, named at its real path, whose `instanceOf` names anything but the child's own segment, that holds a structural rule module of its own without declaring it, or, not supported yet, a static one with something beneath it inside a declared instance, or a step beneath a directory refining or restating one; or a directory module inside a recursive directory for a directory it declares nothing in; or, in the [parent of a `[name](0..)` contract](MATCHING.MD#the-parent-as-a-level), a module refining one of the contract's leaves that makes a required one optional, a directory refining one of the contract's that declares what the contract's does not, or a declaration beneath such a directory; or a [declaration of the parent](INSTANCES.MD#declaring-the-parent) by a directory holding a `[name]+` contract, naming another segment than the contract the directory holds, behind a placeholder, or, not supported yet, inside a named instance |
| `conflicting_approval` | two declared groups of different groupings could share a file, and one says that it needs approval and the other that it does not. See [APPROVAL.MD](APPROVAL.MD#which-setting-applies) |

## Configuration against the espalier

| Code | |
|---|---|
| `ignored_required_path` | a static leaf hidden by external policy or `.espalierignore` — the configuration asks for both and gets neither. The message names the ignore file |
| `governs_machinery` | a static leaf, required or optional, declares one of espalier's own inputs: the configuration, an `.espalierignore`, an ignore file `ignoreFiles` reads, a path in the espalier root, or a file `build` generated. See [CONFIG.MD](CONFIG.MD#what-is-ignored-without-being-configured) |

## During a run

| Code | |
|---|---|
| `rule_threw` | a `lint` function threw. A bug in the rule, not a finding about the repository |
| `rule_guidance_failed` | a function-valued `guidance` or `description` threw or rejected while rendering declaration guidance, or read `locked` from its context, which `needsApproval` replaced; a directory module's is `malformed_node_description` |
| `invalid_issue` | `emit` was called with something that is not a well-formed issue, or a `lint` gave one the `key` of a [`beforeRelease`](RELEASES.MD#what-an-approval-covers) |
| `invalid_issue_path` | an emitted or read path is not a non-empty relative string, or escapes the repository |
| `read_failed` | a snapshot file could not be read, an aggregate read omitted its path, or an isolated rule test lacks the requested contents |
| `read_ungoverned` | `read` was given a path outside the governed set — ignored, invisible, another espalier's, or not there |
| `unreadable_path` | a path under the root could not be read — a broken symlink, or permissions. What cannot be read cannot be pronounced correct |

## Addons

See [CONFIG.MD](CONFIG.MD#addons).

| Code | |
|---|---|
| `addons_import_failed` | the addons module threw while being imported |
| `addons_invalid_export` | a prepare/setup hook is not a function, setup returns neither a non-null non-array object nor undefined, or the module declares unsupported implementation dependencies |
| `addons_prepare_failed` | addon preparation threw an ordinary exception; context validation failures retain their specific codes |
| `addons_invalid_prepared` | preparation returned data that cannot be cloned to workers |
| `addons_setup_failed` | `setup` threw; no lint invocations start in that project |
| `addons_key_conflict` | two addon modules across extended layers returned the same key on `context.addons` |
| `addons_dispose_failed` | worker-local addon disposal threw |

## Parallel execution

| Code | |
|---|---|
| `invalid_jobs` | jobs is not a positive safe integer or auto |
| `worker_failed` | a worker could not start, crashed, or exited unexpectedly, including exit code zero |

## Command-specific

| Code | |
|---|---|
| `path_outside_repository` | `explain` was given a path outside the root |
| `invalid_adopt_target` | `adopt` was given a path that is outside the repository, is not a directory, is excluded by repository policy, would produce skipped rules or prose, or is the espalier root |
| `unmarked_documentation` | a build-owned documentation path contains an unmarked file; `build --force` may overwrite it, while `adopt --force` first preserves its contents in the corresponding `ESPALIER.mjs` |
| `missing_argument` | a command was invoked without an argument it needs |
| `unexpected_argument` | `guard` or `unguard` was given a path; each target is named with a flag |
| `already_guarded` | `guard`, or a `migrate` that has old exports to rewrite, found a guard in place; run `unguard` first |
| `not_migrated` | `build` found the guide of a release in which a name beside a pattern was a rule of its own, and names that say neither; run `espalier migrate` first. `detail.modules` lists them. See [cli/build](cli/build/README.MD#before-a-migration) |
| `espalier_unreadable` | `migrate` could not compile the espalier as it was written, so it wrote nothing; `detail.cause` names the compile failure |
| `rules_map_markers` | the guide at the espalier's root holds one of the [rules map](APPROVAL.MD#the-rules-map)'s two marker comments; delete the one that is left, with the map beside it, and run `build` |
| `older_espalier` | `migrate` found an espalier too old to read `needsApproval` installed or asked for in the project or a child, and wrote nothing; `detail.found` lists where. See [cli/migrate](cli/migrate/README.MD#an-older-espalier) |
| `base_not_migrated` | `migrate` found a base with exports `needsApproval` replaced; `detail.bases` lists the configuration of each, in the order to upgrade them. See [cli/migrate](cli/migrate/README.MD#needsapproval) |
| `guard_unknown_target` | a `guard` target the espalier admits as no file, directory, group or pattern, one outside the repository or inside the espalier root, or, beneath a [recursive directory](APPROVAL.MD#beneath-a-recursive-directory), a file or a directory inside an instance that is not declared |
| `guard_ambiguous_target` | a `guard` target names a group of more than one rule |
| `guard_invalid_target` | `--close` or `--open` named a pattern, which is not one thing; the message names the directory that holds it |
| `guard_conflict` | one `guard` target was both closed and opened |
| `guard_unsupported_export` | a module exports `needsApproval` by destructuring, which `guard` cannot set |
| `guard_unsupported_module` | a module `guard` would change does not parse, or could not be changed in a way that restores exactly |
| `guard_invalid` | the guarded espalier would not compile, so the guard was taken back; `detail.cause` names the compile failure |
| `guard_tampered` | `unguard` found a guarded module edited since the guard; restore it by hand |
| `invalid_create_target` | `create` was given a path outside the repository, excluded by repository policy, not structurally declared as a file or directory (naming what its deepest recognized directory declares), admitted by an abstract contract without being declared as an instance, or written without a trailing slash with a last name that has an extension where a recursive directory would take it as one more level |
| `invalid_template_arguments` | create options or optional-leaf selections are invalid; template arguments are unknown, missing, outside schema choices, before `--`, or supplied to `help` |
| `create_target_exists` | the requested file or directory already exists; `create` never overwrites |
| `template_threw` | a template renderer threw instead of producing source |
| `template_invalid_result` | a template renderer returned something other than a string |
| `create_write_failed` | the rendered file or staged directory could not be written to its requested path |
| `invalid_check_options` | programmatic check was passed the unsupported cache option |
| `base_unreadable` | `lint --base` could not read the base revision: git is missing or fails, the revision is not a commit, or its configuration or a module there fails to load; `detail.cause` names the underlying code when there is one. See [APPROVAL.MD](APPROVAL.MD#checking-against-a-base-revision) |
| `released_unavailable` | `lint --base` has a `beforeRelease` to run and cannot tell what was released: `lint.released` is missing, names a revision that is not there or has no commit in common with `HEAD`, or a module that fails, has no function as its default export or returns something other than a commit or `null`; or no tag matches in a shallow clone, where the message names the fetch depth. `detail.released` is the value, and `detail.revision` the one it was read at. See [RELEASES.MD](RELEASES.MD#what-counts-as-a-release) |

## Rule-module parse locations

When a rule file fails to parse, `module_import_failed` includes its
repository-relative path and available 1-based line and column in the message
and in JSONL `detail.path`, `detail.line`, and `detail.column`. A nested failure's
path is relative to the Espalier named by its `espalier` field.

Node's dynamic-import errors can omit source coordinates. After a syntax
failure, Espalier uses a bounded Node syntax check of that rule's source to
recover them without executing the module again. This adds no check to a
successful import. If the rule itself parses, the failure may come from an
imported helper or runtime code; no location is guessed for the importing rule.
If the syntax check is unavailable or provides only a line, the original error
is retained with only the coordinates that could be established.

## The runner itself

| Code | |
|---|---|
| `internal_error` | a bug in `espalier`. The stack trace is reported; please open an issue |
