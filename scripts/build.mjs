import { build } from 'esbuild';
import { mkdir, copyFile, rm, readFile, access } from 'node:fs/promises';
await rm('dist',{recursive:true,force:true});await mkdir('dist');
await Promise.all(['index.html','style.css'].map(file=>copyFile('public/'+file,'dist/'+file)));
await build({entryPoints:['public/app.js'],bundle:true,minify:true,format:'esm',platform:'browser',target:['es2022'],outfile:'dist/app.js',legalComments:'eof'});
await access('node_modules/@sparticuz/chromium/bin/chromium.br');
const html=await readFile('dist/index.html','utf8');
if(html.includes('masthead'))throw new Error('The removed navbar must not appear in the build.');
console.log('Built static assets and checked the bundled Chromium binary. Vercel API: api/index.js.');
