import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

// Optional private-review deployment. The original Vercel build remains usable without this manifest.
if (existsSync('.openai/hosting.json')) {
  const assets = {};
  const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
  async function collect(directory, prefix = '') {
    for (const item of await readdir(directory, { withFileTypes: true })) {
      if (item.name === 'server' || item.name === '.openai') continue;
      const name = `${prefix}/${item.name}`;
      if (item.isDirectory()) await collect(path.join(directory, item.name), name);
      else assets[name] = { data: (await readFile(path.join(directory, item.name))).toString('base64'), type: mime[path.extname(item.name)] ?? 'application/octet-stream' };
    }
  }
  await collect('dist');
  await mkdir('dist/server', { recursive: true });
  await build({ stdin: { contents: `import { createHandler } from './worker/sites-handler.ts'; export default createHandler(${JSON.stringify(assets)});`, resolveDir: process.cwd(), sourcefile: 'sites-entry.ts', loader: 'ts' }, outfile: 'dist/server/index.js', bundle: true, format: 'esm', platform: 'node', target: 'es2022', external: ['node:*'], minify: true });
  await mkdir('dist/.openai', { recursive: true });
  await writeFile('dist/.openai/hosting.json', await readFile('.openai/hosting.json'));
  console.log('Private review build prepared.');
}
