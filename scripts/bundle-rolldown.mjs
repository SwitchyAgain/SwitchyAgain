import {rolldown} from 'rolldown';
import {createRequire} from 'node:module';
import path from 'node:path';

const requireFromCwd = createRequire(path.join(process.cwd(), 'package.json'));

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const index = arg.indexOf('=');
    if (index < 0) {
      return [arg, ''];
    }
    return [arg.slice(0, index), arg.slice(index + 1)];
  })
);

const entry = args['--entry'];
const outfile = args['--outfile'];
const format = args['--format'] || 'iife';
const globalName = args['--global-name'];
const platform = args['--platform'] || 'browser';
const target = args['--target'] || 'es2026';
const external = args['--external'] ? args['--external'].split(',').filter(Boolean) : [];
const alias = Object.fromEntries(
  (args['--alias'] || '')
    .split(',')
    .filter(Boolean)
    .map((mapping) => {
      const index = mapping.indexOf('=');
      if (index < 1 || index === mapping.length - 1) {
        throw new Error(`Invalid alias mapping: ${mapping}`);
      }
      const value = mapping.slice(index + 1);
      return [mapping.slice(0, index), value.startsWith('npm:') ? requireFromCwd.resolve(value.slice(4)) : value];
    })
);

if (!entry || !outfile || (format === 'iife' && !globalName)) {
  throw new Error(
    'Usage: node scripts/bundle-rolldown.mjs --entry=<file> --outfile=<file> [--format=cjs|iife] [--global-name=<name>] [--platform=browser|node] [--target=es2026] [--external=a,b] [--alias=a=b,c=d] [--minify]'
  );
}

const bundle = await rolldown({
  cwd: process.cwd(),
  input: path.resolve(entry),
  external,
  resolve: {alias},
  platform,
  transform: {
    define: platform === 'browser' ? {global: 'globalThis'} : {},
    target
  }
});

await bundle.write({
  comments: {annotation: false, jsdoc: false, legal: true},
  file: path.resolve(outfile),
  format,
  minify: '--minify' in args,
  name: globalName
});
await bundle.close();
