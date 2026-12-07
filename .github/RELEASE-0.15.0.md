# Espalier 0.15.0

A rule can forbid ignoring one of its warnings or infos, and a marker aimed
at anything that cannot be ignored is now an error. A directory module
declares its directory: prose written for a directory with no rule beneath it
is no longer dropped in silence.

Both change what an existing repository may see. A marker aimed at an error
or a built-in issue was a warning and is an error. A directory described only
by its `ESPALIER.mjs` gains a row in the layout and a document, so
`espalier build --check` fails there until `espalier build` is run. Review
the upgrade instructions below.

## Findings that cannot be ignored

A rule reports a finding that should be fixed, not waved through, without
making it an error:

```js
emit({ code: "legacy_client", message: "…", severity: "warning", ignorable: false });
```

- **`ignorable` is decided by the rule, per issue**, as severity is. It
  defaults to `true`. On an error it says nothing, since an error is never
  ignorable. A value that is not a boolean is `invalid_issue`.
- **The finding says so.** `human` output ends its line with
  `(not ignorable)`; `jsonl` and the API carry `"ignorable": false`.
- **A marker naming it ignores nothing**, and is reported as an error.

### A marker aimed at what cannot be ignored is an error

Each code a marker names is judged on its own, against what is reported at
the marker's site:

| At the marker's site, with that code | Report |
|---|---|
| nothing is reported | `unused_ignore`, a warning, by a complete run only (unchanged) |
| an error is reported | `forbidden_ignore`, an error |
| a built-in issue is reported | `forbidden_ignore`, an error |
| a warning or info with `ignorable: false` is reported | `forbidden_ignore`, an error |

```text
3:46  error  forbidden_ignore   `legacy_client` is reported on line 3 by a rule that forbids ignoring it; fix what it reports instead, and remove it from this espalier-ignore marker
```

- **`forbidden_ignore` is new, built in, and an error.** In 0.13.0 and
  0.14.0 a marker aimed at an error or a built-in issue was `unused_ignore`,
  a warning.
- **It is reported by every run**, with path arguments or `--rule` as well,
  and by a run that stops with a failure, since the issue it is aimed at was
  reported in that run. `unused_ignore` is still reported by a complete run
  only.
- **Nothing ignores it.** No marker can name it to any effect, and the file
  opt-out, a file marker naming `unused_ignore` and `malformed_ignore`, does
  not cover it. The opt-out itself is unchanged.
- **Its metadata says what it was aimed at:** `aimedAt` is `error`,
  `built-in` or `unignorable`, beside the `code` and `form` that
  `unused_ignore` carries.
- **A site with both kinds.** Where an ignorable finding and one that is not
  share a code and a line, the first is ignored and the marker is still
  forbidden for the second.

`espalier help lint`, "Ignoring a warning", is the specification.

## A directory module declares its directory

An `ESPALIER.mjs` in a directory with no rule module or declaration beneath
it was compiled and then read by nothing: `build` dropped its prose, the
layout left the directory out, and `explain` called it not declared.

```text
espalier/
  packages/
    ESPALIER.mjs      description and guidance, nothing else
```

- **A static directory that holds an `ESPALIER.mjs` is a directory of the
  layout**, whatever is beneath it. It has a row with its description, its
  guidance is rendered where placement puts it, and `explain` recognizes it.
  This is what an outer espalier needs to describe a `packages/` that holds
  only nested espaliers.
- **What the directory may hold is still declared only by what is beneath
  it.** With nothing beneath it, a file in it is `unexpected_path`. The
  directory is not required to exist.
- **Its flags take effect.** `fold`, `locked`, `frozen` and `sealed` on such
  a module were ignored with it and now apply as on any directory.
- **A directory that holds only constraints** gains its row too when it has
  a directory module. Without one it is unchanged.
- **It is static in ownership.** Beside `[package]/`, a `legacy/` described
  by its own directory module owns `legacy/` and is no longer an instance of
  `[package]/`; its files are then `unexpected_path`. `instanceOf` is how it
  follows `[package]/` instead.
- **A directory written two ways is refused.** `'src'/ESPALIER.mjs` beside
  `src/…` is `duplicate_structural_rule`, as it is for rule modules.

### Placeholder directories

A directory module on a path with a placeholder declares no directory, since
one there would claim every name its pattern matches.

- **Where only a constraint reaches it**, as with `tools/[tool]/ESPALIER.mjs`
  beside `tools/[tool]/[...path]/no-imports.ts.mjs`, its description and
  guidance are now rendered as a section before that constraint's, in the
  document that receives the constraint. Its prose was dropped before. It
  still has no row in the layout.
- **Where nothing reaches it**, it is `malformed_node_description`, naming
  the module: declare what the directory holds beneath it, or remove the
  module.

### A base from before this release

`lint --base` reads a base revision that still holds a placeholder
directory's module nothing reads, or a directory written two ways, as it was
written, with no effect, instead of stopping with `base_unreadable`. The
commit that removes one is therefore checked like any other.

`espalier help matching`, "Node kinds", is the specification.

## Smaller changes

- A rule's findings leave its worker when its invocation ends, not one by
  one, so that of two identical findings the one that says
  `ignorable: false` is the one reported. Their order and content are
  unchanged.
- `explain` on a directory declared only by its module exits 1, as on any
  recognized prefix with no rules.

## Upgrading from 0.14.0

1. Install `espalier@0.15.0`. No migration is needed.
2. Run `espalier build`. If it stops with `malformed_node_description` for a
   placeholder directory's module, or with `duplicate_structural_rule` for a
   directory written two ways, fix the rule tree as the message says.
   Commit the regenerated guidance: a directory described only by its module
   gains a row and a document.
3. Run `espalier lint`.
   - `forbidden_ignore` marks a marker aimed at an error or a built-in issue.
     Remove the code from the marker.
   - `unexpected_path` in a directory that has its own `ESPALIER.mjs` beside
     a placeholder directory means the module now declares it. Add
     `instanceOf` to the module to keep it an instance of the placeholder,
     or declare what it holds.
4. If a tool reads `lint --format jsonl`, it may now see the code
   `forbidden_ignore` and the field `ignorable`.

Full changes: https://github.com/racinette/espalier/compare/v0.14.0...v0.15.0
