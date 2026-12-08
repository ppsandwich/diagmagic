import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { zipSync } from 'fflate';
import { execFileSync } from 'node:child_process';
execFileSync(process.execPath,['scripts/build.mjs'],{stdio:'inherit'});
const files={};
async function include(path){
  for(const entry of await readdir(path,{withFileTypes:true})){
    const name=path+'/'+entry.name;
    if(entry.isDirectory())await include(name);else files['gsx-diagnostics/'+name]=new Uint8Array(await readFile(name));
  }
}
for(const directory of ['api','src','public','scripts','test'])await include(directory);
for(const file of ['package.json','package-lock.json','vercel.json','README.md','DEPLOYMENT.md','.env.example','.gitignore','.vercelignore'])files['gsx-diagnostics/'+file]=new Uint8Array(await readFile(file));
await mkdir('release',{recursive:true});
const target='release/gsx-diagnostics-vercel.zip';await writeFile(target,zipSync(files));
console.log(`Packaged ${Object.keys(files).length} source files in ${target}. No secrets, reports or node_modules included.`);
