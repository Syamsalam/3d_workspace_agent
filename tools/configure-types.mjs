import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(process.argv[2] || process.cwd());
const runtime = resolve(process.argv[3] || root);
const modules = join(runtime, 'node_modules').replaceAll('\\', '/');
const paths = Object.fromEntries(['react', 'react-dom', 'three'].flatMap(name => [
  [name, [`${modules}/@types/${name}/index.d.ts`]],
  [`${name}/*`, [`${modules}/@types/${name}/*`]],
]));
paths['*'] = [`${modules}/*`, `${modules}/@types/*`];
paths.pngjs = [`${modules}/@types/pngjs/index.d.ts`];
paths['@vitejs/plugin-react'] = [`${modules}/@vitejs/plugin-react/dist/index.d.ts`];
const config = root === runtime ? {} : { compilerOptions: { paths, typeRoots: [`${modules}/@types`, modules] } };
const target = join(root, 'tsconfig.toolchain.json');
const output = JSON.stringify(config, null, 2) + '\n';
if (await readFile(target, 'utf8').catch(() => '') !== output) await writeFile(target, output);