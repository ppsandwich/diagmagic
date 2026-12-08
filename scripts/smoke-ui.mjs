// Offline interaction test: every browser request is fulfilled from local
// built assets or fixtures. No Apple request or listening server is involved.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getBrowser, closeBrowser } from '../src/browser.js';

process.env.CHROMIUM_MODE ||= 'serverless';
const assets=new Map(await Promise.all([
  ['/', 'index.html','text/html'],['/app.js','app.js','text/javascript'],['/style.css','style.css','text/css']
].map(async([path,file,contentType])=>[path,{body:await readFile('dist/'+file),contentType}])));
const browser=await getBrowser();
const context=await browser.newContext();
let releaseCheck;
let checkStarted;
let mode='normal';
const errors=[];
const session={sessionToken:'offline-fixture-token',expiresAt:Date.now()+600_000};
await context.route('**/*',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(assets.has(path))return route.fulfill(assets.get(path));
  if(path==='/api/connect'||path==='/api/gsx-connect')return route.fulfill({json:session});
  const {serial}=route.request().postDataJSON();
  if(path==='/api/report')return route.fulfill({json:{...session,report:{serial,status:'complete',date:'2026-12-08',timestamp:'2026-12-08T00:00:00Z',suiteId:'test',parts:[{name:'Battery',outcome:'PASS',sourceStatus:'NO_ISSUES'}],filename:`${serial}.pdf`,pdfBase64:Buffer.from('%PDF-1.4 fixture').toString('base64')}}});
  if(path==='/api/find-my'){
    if(mode==='expired')return route.fulfill({status:401,json:{error:{code:'SESSION_EXPIRED',message:'Expired GSX session.'}}});
    if(mode==='pause')await new Promise(resolve=>{releaseCheck=resolve;checkStarted?.();});
    return route.fulfill({json:{...session,result:{serial,findMyStatus:serial==='DEVICE0001'?'on':'not_flagged',checkedAt:'2026-12-08T00:00:00Z',message:serial==='DEVICE0001'?'Find My Device is active.':'No active warning; not an explicit Off confirmation.'}}});
  }
  throw new Error('Unexpected offline request: '+path);
});
const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
try{
  await page.goto('http://127.0.0.1:4317/');
  await page.locator('#serials').fill('DEVICE0001\nDEVICE0002');
  await page.locator('#credential').fill('offline diagnostics fixture');await page.locator('#connect').click();
  await page.locator('#disconnect').waitFor({state:'visible'});
  await page.locator('#run').click();await page.locator('#download-csv').waitFor({state:'visible'});
  const diagnosticsUrl=await page.locator('#download-csv').getAttribute('href');
  await page.locator('#gsx-credential').fill('offline gsx fixture');await page.locator('#gsx-connect').click();
  await page.locator('#gsx-disconnect').waitFor({state:'visible'});
  assert.equal(await page.locator('#gsx-credential').inputValue(),'');
  await page.locator('#find-my-run').click();await page.locator('#find-my-download').waitFor({state:'visible'});
  assert.deepEqual(await page.locator('#find-my-body .badge').allTextContents(),['On','Not flagged']);
  assert.equal(await page.locator('#find-my-download').getAttribute('download'),'Find My - Results.csv');
  assert.equal(await page.locator('#download-csv').getAttribute('href'),diagnosticsUrl);
  const csv=await page.evaluate(async()=>fetch(document.getElementById('find-my-download').href).then(r=>r.text()));
  assert.match(csv,/DEVICE0001,On/);assert.match(csv,/DEVICE0002,Not flagged/);
  assert.doesNotMatch(csv,/pass_fail|report_date/);
  await page.locator('#disconnect').click();
  assert.equal(await page.locator('#find-my-download').isVisible(),true);
  assert.equal(await page.locator('#download-csv').isVisible(),false);
  await page.locator('#gsx-disconnect').click();
  assert.equal(await page.locator('#find-my-download').isVisible(),false);
  await page.locator('#gsx-credential').fill('offline gsx fixture');await page.locator('#gsx-connect').click();
  await page.locator('#gsx-disconnect').waitFor({state:'visible'});
  mode='pause';const started=new Promise(resolve=>{checkStarted=resolve;});
  await page.locator('#find-my-run').click();await started;
  assert.equal(await page.locator('#serials').isDisabled(),true);
  await page.locator('#find-my-cancel').click();mode='normal';releaseCheck();
  await page.locator('#find-my-download').waitFor({state:'visible'});
  assert.deepEqual(await page.locator('#find-my-body .badge').allTextContents(),['On','Not checked']);
  assert.match(await page.locator('#find-my-body').innerText(),/Cancelled/);
  mode='expired';await page.locator('#find-my-run').click();
  await page.locator('#gsx-connect-form').waitFor({state:'visible'});
  assert.equal(await page.locator('#find-my-download').isVisible(),true);
  assert.equal(await page.locator('#find-my-run').isDisabled(),true);
  assert.match(await page.locator('#find-my-body').innerText(),/Not processed/);
  assert.deepEqual(errors,[]);
  console.log('Offline UI checks passed: separate results/CSVs, credential clearing, disconnect, cancellation and session expiry.');
}finally{await context.close();await closeBrowser();}
