import { mkdir, copyFile } from 'node:fs/promises';
import { build } from 'esbuild';
await mkdir('dist/static', {recursive:true});
for (const file of ['app.css','app.js']) await copyFile('static/'+file, 'dist/static/'+file);
await build({entryPoints:['cloud/upload.mjs'], outfile:'dist/static/upload.js', bundle:true, minify:true, platform:'browser', target:'es2020'});
