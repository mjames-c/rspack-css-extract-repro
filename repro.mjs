import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { rspack } from '@rspack/core';

const args = process.argv.slice(2).map(Number);
const [importers = 4000, shared = 20] = args;
if (args.length > 2 || !args.every(Number.isSafeInteger) || importers < 1 || shared < 0) {
  throw new Error('Usage: node repro.mjs [importers >= 1] [shared >= 0]');
}

// `node repro.mjs 3 2` creates this temporary tree and removes it after the build.
//
// .fixture-<random>/
// ├── index.js       imports m0.css, m1.css and m2.css
// ├── m0.css         composes s0 from shared0.css
// ├── m1.css         composes s0 from shared0.css
// ├── m2.css         composes s0 from shared0.css
// ├── shared0.css    composes s1 from shared1.css
// ├── shared1.css    defines s1 at the end of the chain
// └── dist/          emitted by Rspack
//     ├── main.css
//     └── main.js
function generate(dir) {
  const compose = i => (i < shared ? `composes: s${i} from "./shared${i}.css";` : '');
  for (let i = 0; i < shared; i++) {
    writeFileSync(join(dir, `shared${i}.css`), `.s${i} { ${compose(i + 1)} top: ${i}px; }\n`);
  }

  let entry = '';
  for (let i = 0; i < importers; i++) {
    writeFileSync(join(dir, `m${i}.css`), `.m${i} { ${compose(0)} left: ${i}px; }\n`);
    entry += `import "./m${i}.css";\n`;
  }
  writeFileSync(join(dir, 'index.js'), entry);
}

const counts = new Map();
function countExecutions(compiler) {
  compiler.hooks.compilation.tap('Count', compilation => {
    compilation.hooks.executeModule.tap('Count', ({ moduleObject: { id } }) => {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    });
  });
}

const dir = mkdtempSync(join(import.meta.dirname, '.fixture-'));
try {
  generate(dir);
  const stats = await promisify(rspack)({
    mode: 'development',
    devtool: false,
    context: dir,
    entry: './index.js',
    output: { path: join(dir, 'dist') },
    module: {
      rules: [
        {
          test: /\.css$/,
          type: 'javascript/auto',
          use: [
            rspack.CssExtractRspackPlugin.loader,
            { loader: 'css-loader', options: { modules: { namedExport: false } } },
          ],
        },
      ],
    },
    plugins: [new rspack.CssExtractRspackPlugin(), countExecutions],
  });
  if (stats.hasErrors()) throw new Error(stats.toString('errors-only'));

  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const sharedIds = [...counts.keys()].filter(id => /[\\/]shared\d+\.css$/.test(id));
  const sharedRuns = sharedIds.reduce((sum, id) => sum + counts.get(id), 0);

  console.log(
    `Rspack ${rspack.rspackVersion} | ${importers} importers | ${shared} shared stylesheets`,
  );
  console.log(`All modules: ${total} executions of ${counts.size} distinct module IDs`);
  console.log(`Shared CSS: ${sharedRuns} executions of ${sharedIds.length} distinct module IDs`);
  console.log(`Build time: ${stats.endTime - stats.startTime} ms`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
