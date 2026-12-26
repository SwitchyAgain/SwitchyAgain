import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {rolldown} from 'rolldown';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = path.join(root, '../..');

type StaticCopy = [src: string, dest: string];

async function ensureDir(filePath: string) {
  await fs.mkdir(path.dirname(filePath), {recursive: true});
}

async function copyFile(src: string, dest: string) {
  await ensureDir(dest);
  await fs.copyFile(resolveSource(src), path.join(root, dest));
}

async function copyTree(src: string, dest: string) {
  await fs.cp(resolveSource(src), path.join(root, dest), {
    recursive: true
  });
}

function resolveSource(src: string) {
  if (src.startsWith('node_modules/')) {
    return path.join(workspaceRoot, src);
  }
  return path.join(root, src);
}

function scriptTag(src: string, type = '') {
  return `  <script${type ? ` type="${type}"` : ''} src="${src}"></script>`;
}

async function writeRootReactHtml(dest: string, title: string, script: string, extraScripts: string[] = [], scriptType = '') {
  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8">',
    `  <title>${title}</title>`,
    '  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">',
    '  <link rel="stylesheet" href="lib/bootstrap/css/bootstrap.min.css">',
    '  <link rel="stylesheet" href="css/options.css">',
    '  <link rel="stylesheet" href="react/react_options.css">',
    '</head>',
    '<body>',
    '  <div id="react-root"></div>',
    ...extraScripts.map((src) => scriptTag(src)),
    scriptTag(script, scriptType),
    '</body>',
    '</html>',
    ''
  ].join('\n');
  await ensureDir(path.join(root, dest));
  await fs.writeFile(path.join(root, dest), html);
}

async function bundleReactEntries(entries: Record<string, string>) {
  await ensureDir(path.join(root, 'build/react/index.js'));
  const bundle = await rolldown({
    cwd: root,
    input: Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, path.join(root, entry)])),
    platform: 'browser',
    transform: {
      jsx: 'react-jsx',
      target: 'es2026'
    }
  });
  await bundle.write({
    chunkFileNames: 'chunks/[name]-[hash].js',
    codeSplitting: true,
    dir: path.join(root, 'build/react'),
    entryFileNames: '[name].js',
    format: 'es',
    minify: true
  });
  await bundle.close();
}

async function listJsFiles(dir: string) {
  const files: string[] = [];
  const entries = await fs.readdir(dir, {withFileTypes: true});
  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listJsFiles(entryPath)));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(entryPath);
    }
  }
  return files;
}

async function disableRawHtmlAssignments(dir: string) {
  for (const file of await listJsFiles(dir)) {
    const source = await fs.readFile(file, 'utf8');
    const patched = source.replace(
      /\b[A-Za-z_$][\w$]*\.innerHTML\s*=\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|[A-Za-z_$][\w$]*)/g,
      '(()=>{throw Error("innerHTML disabled")})()'
    );
    if (/\.innerHTML\s*=/.test(patched)) {
      throw new Error(`Unsafe innerHTML assignment remains in ${path.relative(root, file)}`);
    }
    if (patched !== source) {
      await fs.writeFile(file, patched);
    }
  }
}

async function clean() {
  await fs.rm(path.join(root, 'build'), {recursive: true, force: true});
  await fs.rm(path.join(root, 'tmp'), {recursive: true, force: true});
}

async function main() {
  await clean();

  const staticCopies: StaticCopy[] = [
    ['../proxy-engine/proxy_engine.min.js', 'build/js/proxy_engine.min.js'],
    ['build-ts/js/log_error.js', 'build/js/log_error.js'],
    ['vendor/bootstrap/3.3.7/css/bootstrap.min.css', 'build/lib/bootstrap/css/bootstrap.min.css'],
    ['vendor/bootstrap/3.3.7/fonts/glyphicons-halflings-regular.woff2', 'build/lib/bootstrap/fonts/glyphicons-halflings-regular.woff2'],
    ['vendor/bootstrap/3.3.7/LICENSE', 'build/lib/bootstrap/LICENSE'],
    ['img', 'build/img'],
    ['src/popup', 'build/popup'],
    ['src/css/options.css', 'build/css/options.css'],
    ['src/react/react_options.css', 'build/react/react_options.css']
  ];

  for (const [src, dest] of staticCopies) {
    if (src.endsWith('/')) {
      await copyTree(src, dest);
    } else if (src === 'img' || src === 'src/popup') {
      await copyTree(src, dest);
    } else {
      await copyFile(src, dest);
    }
  }
  await writeRootReactHtml(
    'build/options.html',
    'SwitchyAgain Options',
    'react/options_app.js',
    ['js/log_error.js', 'js/proxy_engine.min.js'],
    'module'
  );
  await bundleReactEntries({
    options_app: 'src/react/options_entry.tsx',
    popup_app: 'src/react/popup_app.tsx',
    proxy_not_controllable: 'src/react/proxy_not_controllable.tsx'
  });
  await disableRawHtmlAssignments(path.join(root, 'build/react'));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
