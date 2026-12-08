import { readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
for(const directory of ['api','src','public','scripts'])for(const name of await readdir(directory))if(/\.(m?js)$/.test(name))execFileSync(process.execPath,['--check',directory+'/'+name],{stdio:'inherit'});
console.log('JavaScript syntax checks passed.');
