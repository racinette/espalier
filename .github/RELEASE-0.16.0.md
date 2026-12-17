# Espalier 0.16.0

Layered rule trees via `extends`, multi-addon composition across layers, and
governed project `root` exposed on addon preparation and lint rule contexts.
Existing single-tree configurations work unchanged with no migration required.

## Layered rule trees (`extends`)

An `espalier.config.yaml` may now extend another espalier configuration and
overlay a sparse local rule tree on top:

```yaml
name: my-app
extends: "@scope/react-framework/espalier"
```

Shared architectures can be distributed as versioned npm packages (exporting
their `espalier.config.yaml`) or extended via relative paths in monorepos.
`extends` accepts a single specifier and chains transitively (`base0 → … →
local`), failing on cycles (`extends_cycle`) or missing targets
(`extends_not_found`). When `extends` is set, an absent local `root` directory
is treated as an empty overlay.

- **Config inheritance:** `name` and `.espalierignore` stay local-only; `root`
  and `skip` apply per layer (omitting `skip` locally inherits the base's);
  `ignoreFiles`, `build.*` and `lint.*` inherit when omitted and can be
  overridden locally. Nested espaliers remain independent.
- **Monotonic merging:** Layers merge on virtual espalier-relative paths while
  each module keeps its physical disk path for ESM imports. Cross-layer
  `instanceOf` resolves against the merged tree. On matching paths, `guidance`
  and `lint` append and enforcement flags (`locked`, `frozen`, `sealed`,
  `abstract`, `optional`, `minMatches`, `targets`, `aggregate`, `instanceOf`,
  `groups`) can only tighten (`layer_weakens_base` on weakening). Presentation
  and scaffolding exports (`description`, `template`, `fold`,
  `referenceImplementation`) inherit when omitted and override when exported.
- **Locked directories:** Disjoint new modules are allowed in unlocked base
  directories (such as one reopened with `locked = false`) and refused inside
  locked base directories (`locked_base_directory`), except a local
  `ESPALIER.mjs` adding guidance to an existing base directory without its own.

## Multi-layer `addons` composition

Configured `addons` across extended layers run in order (`base0 → … → local`),
each resolved relative to its own layer's config directory. Each addon's
`prepare` produces an independent cloneable slot; worker `setup` hooks run in
order, merge keys into `context.addons` (failing with `addons_key_conflict` on
duplicate keys), and dispose in reverse order on teardown.

## Governed project `root` on contexts

`PrepareContext` and all lint rule contexts (`LintContext`,
`AggregateLintContext`, `GroupLintContext`, plus `RuleContext` /
`AggregateRuleContext` / `GroupRuleContext` in isolated rule tests) now expose
`root`: the absolute path to the governed consuming project directory. Packaged
addons and rules living in `node_modules/` can resolve project-root paths
reliably even when `espalier` is invoked from a subdirectory.

## Base revision checks and CLI behavior

- **`lint --base <ref>`:** Changes to `extends`, `root` or `addons` in
  `espalier.config.yaml` while locks are in force at `<ref>` are reported as
  `locked_config_changed`. Adding, editing or removing a local overlay on a
  path locked in the base revision is reported as `locked_module_changed` (or
  `locked_directory_changed` for a new local `ESPALIER.mjs` in a locked base
  directory that had none). Relative `extends` targets inside the same git
  repository are materialized from `<ref>` for nested/monorepo projects.
- **`build` / `explain` / `create` / `guard`:** Generated documents show
  read-only base provenance using the `extends` label instead of linking into
  `node_modules/`. `explain` reports layer provenance when `extends` is set.
  `create` resolves templates from the merged tree. `guard` writes marks
  strictly in the local espalier root and refuses opening targets frozen or
  sealed by a base layer.

## Upgrading from 0.15.2

```bash
npm install --save-exact espalier@0.16.0
npx espalier lint
npx espalier build --check
```

No migration is needed. Single-tree repositories see no change in lint findings
or generated documentation.

Full changes: https://github.com/racinette/espalier/compare/v0.15.2...v0.16.0
