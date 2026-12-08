// Explicit opt-in live integration check. Reads a launch link from hidden stdin.
// Writes only report artifacts, never credentials, to the ignored .runtime folder.
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, writeFile } from 'node:fs/promises';
const base='http://127.0.0.1:4317';
if(process.stdin.isTTY)execFileSync('stty',['-echo'],{stdio:'inherit'});
console.log('Ready for launch link on hidden stdin.');
const rl=createInterface({input:process.stdin});
let credential;
for await(const line of rl){credential=line.trim();break;}
rl.close();
async function api(path,body){
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json','X-Diagnostics-Request':'diagnostics-desk'},...(body?{body:JSON.stringify(body)}:{})});
  const j=await r.json();
  if(!r.ok)throw new Error(j.error?.message||'Request failed');
  return j;
}
try {
  const session=await api('/api/connect',{credential});credential=undefined;
  console.log('Apple session connected without a password.');
  const {report}=await api('/api/report',{sessionToken:session.sessionToken,serial:'G044D639LC'});
  await mkdir('.runtime',{recursive:true});
  await writeFile('.runtime/'+report.filename,Buffer.from(report.pdfBase64,'base64'));
  const {csvFor}=await import('./core.js');
  await writeFile('.runtime/Diagnostics - Results.csv',csvFor([report]));
  console.log(`Downloaded ${report.filename} and its CSV.`);

}catch(error){console.log(error.message);process.exitCode=1;}
finally{credential=undefined;if(process.stdin.isTTY)execFileSync('stty',['echo'],{stdio:'inherit'});}
