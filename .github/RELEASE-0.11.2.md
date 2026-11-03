# Espalier 0.11.2

Two fixes to the `untraceable_import` check in `espalier lint --base`. Nothing
else changes: no rule-module exports, configuration, matching or generated
guidance.

## `import.meta` is not an import

`import.meta` was read as an import of a computed path, so a locked module
using it, or importing a file that did, was reported as `untraceable_import`.
Since the `addons` module counts as part of every locked rule, one
`import.meta.url` beneath it reported every locked module, on a tree with no
changes at all. It is no longer reported.

## A template with a substitution is a computed path

``import(`./${name}.mjs`)`` was read as a literal path that named no file, so
it was neither reported nor followed, and a change to the file it reached went
unseen. It is now reported as `untraceable_import`, as `import(name)` always
was. A template without a substitution is still a literal path, and is followed.

## Upgrading from 0.11.1

```bash
npm install --save-exact espalier@0.11.2
npx espalier lint
npx espalier build --check
```

No migration is needed. A project with a template import under a locked module
gets a new `untraceable_import` from `lint --base`, which is correct: import
with a literal path.

Full changes: https://github.com/racinette/espalier/compare/v0.11.1...v0.11.2
