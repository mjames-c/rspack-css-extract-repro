# Rspack CSS extraction re-executes shared modules

When 4,000 CSS Modules compose classes from the same chain of 20 stylesheets,
`CssExtractRspackPlugin.loader` executes those **20 shared modules 80,000 times**
in a single development build.

## Reproduce

Use Node.js 22.12+ and npm. The lockfile pins `@rspack/core` 2.3.7 and `css-loader` 7.1.5.

```sh
npm ci
npm run repro
```

The pinned versions produce these counts.

```text
Rspack 2.3.7 | 4000 importers | 20 shared stylesheets
All modules: 108000 executions of 4026 distinct module IDs
Shared CSS: 80000 executions of 20 distinct module IDs
```

The two optional arguments set the number of importers and the length of the shared chain.

```sh
npm run repro -- 4000 0  # Same number of importers, no composes
npm run repro -- 3 2     # Small example with six shared CSS executions
```

## What changes when the importers share CSS?

| Importers | Shared files | Distinct module IDs | All executions | Shared CSS executions | Build time |
| --------: | -----------: | ------------------: | -------------: | --------------------: | ---------: |
|     4,000 |            0 |               4,006 |         28,000 |                     0 |     2.44 s |
|     4,000 |           20 |               4,026 |        108,000 |                80,000 |     4.23 s |

Times are medians of three runs per case with Rspack 2.3.7 and Node.js 26.15.1 on
macOS arm64. The script reports Rspack's build time, excluding fixture generation.
The execution counts also matched on Rspack 2.4.0-rc.0.

## How it works

[repro.mjs](./repro.mjs) generates one JS entry that imports every `m*.css` file.
With `3 2`, three importers share a chain of two stylesheets. Each arrow represents
a `composes` declaration.

```text
m0.css ─┐
m1.css ─┼─► shared0.css ─► shared1.css
m2.css ─┘
```

The extract loader calls `this.importModule()` for each importer. Each call starts
with a fresh module cache, so both shared stylesheets run three times each.
The script counts `compilation.hooks.executeModule` calls by `moduleObject.id`
and removes the temporary files after the build. The totals include four Rspack
runtime modules and two css-loader runtime modules.

Could the extract loader reuse shared evaluations within a compilation while
still tracking dependencies for every importer?
