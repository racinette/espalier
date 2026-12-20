# Espalier 0.17.0

Group declarations no longer restate their rule's whole pattern, a project can
choose which revisions `lint --base` checks a change against, and `create`
warns before a file joins a sealed collection. Two configurations that ran
before now stop: a rule declaring one of espalier's own files, and `--base`
given twice. See [Upgrading from 0.16.0](#upgrading-from-0160).

## Group declarations can leave placeholders bare or narrow them

A group was declared by a module at its rule's full name with the grouping's
captures written in, so every declaration repeated every mask, and adding a
kind to the rule renamed all of them. A declaration may now leave its rule's
other placeholders bare, taking the rule's constraint:

```text
# the rule
migrations/[feature=00000][step=00]_[name@snake].[kind={schema,tables,grants}]{,.[role@snake]}.sql.mjs

# one feature, written once
migrations/00001[step]_[name].[kind]{,.[role]}.sql.mjs
```

A declaration may also narrow a list to fewer names, one included, such as
`[kind={schema,tables}]` or `[kind={schema}]`. A file of the group the
declaration does not admit is still owned by the rule, and `lint` reports it
as the new built-in issue `outside_declared_group`, naming the declaration to
widen. `explain` marks the declaration `outside` for that file, `create`
refuses to make it, and only admitted files count toward
`missing_required_group`. A list naming a value the rule does not admit, or a
mask or case style other than the rule's, is `invalid_instance`. The full
form keeps working unchanged. See INSTANCES.MD "Narrowing a group".

## Choosing the revisions `lint --base` checks against

`lint.bases` in `espalier.config.yaml` names a module whose default export
receives `{ base, root }` and returns the revisions to check the change
against, for example the `--base` revision and the last release tag:

```yaml
lint:
  bases: tools/espalier-bases.mjs
```

The module is read at the `--base` revision, never from the working tree, so
a branch cannot edit it to skip the check; while locks are in force there,
changing `lint.bases` or the module is a `locked_config_changed`. A module
that fails or returns anything but a non-empty list of revisions stops the run
with `invalid_bases`. A finding several revisions show is reported once, and
every base-check issue now names the revision that showed it as
`metadata.base`. Without `lint.bases`, `lint --base <rev>` checks against
`<rev>` alone, as before. LOCKS.MD "Choosing the bases" has an example that
also checks a guard commit alone, and now says to lock a freeze that must
hold: an unlocked `frozen` export can be removed by one change and the file
edited by the next, each passing on its own.

## `create` warns before a file joins a sealed collection

`create` writes a file into a sealed directory, rule, grouping or declared
group, and prints a warning naming each seal it joins, counted as
`lint --base` counts them: a new file of an existing group of a sealed
grouping joins nothing. Preview warns too, and the exit code stays `0`, since
a seal the same change adds admits its first files.

## Smaller changes

- `ignored_required_path` names the ignore file that hid the required path,
  rather than the `ignore` key.
- The lint page lists `locked_config_changed` among the base-check issues.

## Upgrading from 0.16.0

```bash
npm install --save-exact espalier@0.17.0
npx espalier lint
npx espalier build --check
```

No migration is needed, but two configurations that ran under 0.16.0 now stop
with exit `2`:

- **A rule declaring one of espalier's own files:** the configuration, an
  `.espalierignore`, a file `ignoreFiles` names or a nested ignore file, a path
  in the espalier root, or a file `build` generated. 0.16.0 reported a required
  one as `missing_required_file` and accepted an optional one silently. Both
  now stop with `governs_machinery`, naming the module; espalier never governs
  that file, so delete the module.
- **`--base` given twice:** 0.16.0 used the last one. Pass one, and name the
  others in `lint.bases`.

Full changes: https://github.com/racinette/espalier/compare/v0.16.0...v0.17.0
