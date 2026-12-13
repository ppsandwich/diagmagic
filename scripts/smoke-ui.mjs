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
let connectionMode='both';
let heldRequest;
const mriRequests=[];
function holdDevice(path,serial){
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  heldRequest={path,serial,pending};
  return ()=>{heldRequest=null;release();};
}
const errors=[];
const session={sessionToken:'offline-diagnostics-token',expiresAt:Date.now()+600_000};
const gsxSession={...session,sessionToken:'offline-gsx-token'};
await context.route('**/*',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(assets.has(path))return route.fulfill(assets.get(path));
  if(path==='/api/connect-all'){
    if(connectionMode==='expired')return route.fulfill({status:401,json:{error:{code:'SESSION_EXPIRED',message:'Expired GSX session.'}}});
    return route.fulfill({json:{gsx:{connected:true,...gsxSession},diagnostics:connectionMode==='both'?{connected:true,...session}:{connected:false,error:{code:'DIAGNOSTICS_HANDOFF',message:'GSX connected. Connect Diagnostics separately.'}}}});
  }
  if(path==='/api/connect')return route.fulfill({json:session});
  assert.equal(route.request().postDataJSON().sessionToken,path==='/api/find-my'?gsxSession.sessionToken:session.sessionToken);
  const {serial}=route.request().postDataJSON();
  if(path==='/api/mri-start')mriRequests.push(serial);
  if(heldRequest?.path===path&&heldRequest.serial===serial)await heldRequest.pending;
  if(mode==='device-error'&&serial==='DEVICE0001')return route.fulfill({status:502,json:{error:{code:'UPSTREAM_ERROR',message:'This device lookup failed.'}}});
  if(path==='/api/report')return route.fulfill({json:{...session,report:{serial,status:'complete',date:'2026-12-08',timestamp:'2026-12-08T00:00:00Z',suiteId:'test',parts:[{name:'Battery',outcome:'PASS',sourceStatus:'NO_ISSUES'}],filename:`${serial}.pdf`,pdfBase64:Buffer.from('%PDF-1.4 fixture').toString('base64')}}});
  if(path==='/api/find-my'){
    if(mode==='expired')return route.fulfill({status:401,json:{error:{code:'SESSION_EXPIRED',message:'Expired GSX session.'}}});
    if(mode==='pause')await new Promise(resolve=>{releaseCheck=resolve;checkStarted?.();});
    return route.fulfill({json:{...gsxSession,result:{serial,findMyStatus:serial==='DEVICE0001'?'on':'not_flagged',checkedAt:'2026-12-08T00:00:00Z',message:serial==='DEVICE0001'?'Find My Device is active.':'No active warning; not an explicit Off confirmation.'}}});
  }
  if(path==='/api/mri-start'){
    if(mode==='mri-expired')return route.fulfill({status:401,json:{error:{code:'SESSION_EXPIRED',message:'Diagnostics session expired.'}}});
    return route.fulfill({json:{...session,run:{serial,status:'ready',sessionId:'session-'+serial,suiteId:'1797204943948',requestedAt:'2026-12-14T00:00:00Z',message:'AST accepted MRI. The device can connect to diagnostics when ready.'}}});
  }
  throw new Error('Unexpected offline request: '+path);
});
const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
try{
  await page.goto('http://127.0.0.1:4317/');
  await page.locator('#serials').fill('DEVICE0001\nDEVICE0002');
  await page.locator('#credential').fill('offline gsx fixture');await page.locator('#connect').click();
  await page.locator('#disconnect').waitFor({state:'visible'});
  assert.equal(await page.locator('#credential').inputValue(),'');
  assert.equal(await page.locator('#connect-form').isVisible(),false);
  assert.equal(await page.locator('#diagnostics-fallback').isVisible(),false);
  assert.match(await page.locator('#gsx-session-state').textContent(),/^GSX connected$/);
  assert.match(await page.locator('#session-state').textContent(),/^Diagnostics connected$/);
  const releaseReport=holdDevice('/api/report','DEVICE0002');
  await page.locator('#run').click();
  await page.locator('#results-body .pdf-link').waitFor({state:'visible'});
  assert.equal(await page.locator('#results-body tr').count(),1);
  assert.match(await page.locator('#results-body').innerText(),/DEVICE0001.*\n?/);
  assert.equal(await page.locator('#progress-count').textContent(),'1 / 2');
  assert.equal(await page.locator('#download-csv').isVisible(),false);
  assert.equal(await page.locator('#download-csv').getAttribute('href'),null);
  assert.equal(await page.locator('#download-pdfs').isVisible(),false);
  const pdf=await page.evaluate(async()=>fetch(document.querySelector('#results-body .pdf-link').href).then(r=>r.text()));
  assert.match(pdf,/^%PDF-/);
  await page.locator('#results-body .pdf-link').focus();
  await page.evaluate(()=>{window.firstReportRow=document.querySelector('#results-body tr');});
  releaseReport();
  await page.locator('#download-csv').waitFor({state:'visible'});
  assert.equal(await page.locator('#results-body tr').count(),2);
  assert.equal(await page.evaluate(()=>window.firstReportRow===document.querySelector('#results-body tr')),true);
  assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('#results-body .pdf-link')),true);
  const diagnosticsUrl=await page.locator('#download-csv').getAttribute('href');
  const releaseFindMy=holdDevice('/api/find-my','DEVICE0002');
  await page.locator('#find-my-run').click();
  await page.locator('#find-my-body .badge').waitFor({state:'visible'});
  assert.deepEqual(await page.locator('#find-my-body .badge').allTextContents(),['On']);
  assert.equal(await page.locator('#find-my-progress-count').textContent(),'1 / 2');
  assert.equal(await page.locator('#find-my-download').isVisible(),false);
  assert.equal(await page.locator('#find-my-download').getAttribute('href'),null);
  await page.evaluate(()=>{window.firstFindMyRow=document.querySelector('#find-my-body tr');});
  releaseFindMy();
  await page.locator('#find-my-download').waitFor({state:'visible'});
  assert.equal(await page.evaluate(()=>window.firstFindMyRow===document.querySelector('#find-my-body tr')),true);
  assert.deepEqual(await page.locator('#find-my-body .badge').allTextContents(),['On','Confirmed OFF via GSX']);
  assert.equal(await page.locator('#find-my-download').getAttribute('download'),'Find My - Results.csv');
  assert.equal(await page.locator('#download-csv').getAttribute('href'),diagnosticsUrl);
  const csv=await page.evaluate(async()=>fetch(document.getElementById('find-my-download').href).then(r=>r.text()));
  assert.match(csv,/DEVICE0001,On/);assert.match(csv,/DEVICE0002,Confirmed OFF via GSX/);
  assert.doesNotMatch(csv,/pass_fail|report_date/);
  const releaseMri=holdDevice('/api/mri-start','DEVICE0002');
  await page.locator('#mri-run').click();
  await page.waitForFunction(()=>document.querySelector('#mri-body .badge')?.textContent==='MRI ready');
  assert.deepEqual(await page.locator('#mri-body .badge').allTextContents(),['MRI ready','Submitting MRI']);
  assert.equal(await page.locator('#mri-progress-count').textContent(),'1 / 2');
  assert.equal(await page.locator('#run').isDisabled(),true);
  assert.equal(await page.locator('#find-my-run').isDisabled(),true);
  await page.evaluate(()=>{window.firstMriRow=document.querySelector('#mri-body tr');});
  releaseMri();
  await page.waitForFunction(()=>document.getElementById('mri-cancel').hidden);
  assert.deepEqual(await page.locator('#mri-body .badge').allTextContents(),['MRI ready','MRI ready']);
  assert.deepEqual(mriRequests,['DEVICE0001','DEVICE0002']);
  assert.equal(await page.evaluate(()=>window.firstMriRow===document.querySelector('#mri-body tr')),true);
  assert.equal(await page.locator('#download-csv').getAttribute('href'),diagnosticsUrl);
  assert.equal(await page.locator('#find-my-download').isVisible(),true);
  const releaseCancelledMri=holdDevice('/api/mri-start','DEVICE0001');
  await page.locator('#mri-run').click();
  await page.waitForFunction(()=>document.querySelector('#mri-body .badge')?.textContent==='Submitting MRI');
  await page.locator('#mri-cancel').click();releaseCancelledMri();
  await page.waitForFunction(()=>document.getElementById('mri-cancel').hidden);
  assert.deepEqual(await page.locator('#mri-body .badge').allTextContents(),['MRI ready','Not submitted']);
  assert.deepEqual(mriRequests,['DEVICE0001','DEVICE0002','DEVICE0001']);
  // Restarting hides the previous export; failed devices also appear before
  // the final request completes, and remain in the finished batch's CSV.
  mode='device-error';
  for(const [path,run,body,download] of [
    ['/api/report','#run','#results-body','#download-csv'],
    ['/api/find-my','#find-my-run','#find-my-body','#find-my-download']
  ]){
    const release=holdDevice(path,'DEVICE0002');
    await page.locator(run).click();
    await page.locator(body+' .badge.error').waitFor({state:'visible'});
    assert.equal(await page.locator(body+' tr').count(),1);
    assert.match(await page.locator(body).innerText(),/This device lookup failed/);
    assert.equal(await page.locator(download).isVisible(),false);
    assert.equal(await page.locator(download).getAttribute('href'),null);
    release();
    await page.locator(download).waitFor({state:'visible'});
    assert.equal(await page.locator(body+' tr').count(),2);
    const exported=await page.locator(download).evaluate(async link=>fetch(link.href).then(r=>r.text()));
    assert.match(exported,/This device lookup failed/);
    assert.match(exported,/DEVICE0002/);
  }
  const releaseFailedMri=holdDevice('/api/mri-start','DEVICE0002');
  await page.locator('#mri-run').click();
  await page.locator('#mri-body .badge.error').waitFor({state:'visible'});
  assert.match(await page.locator('#mri-body').innerText(),/This device lookup failed/);
  releaseFailedMri();await page.waitForFunction(()=>document.getElementById('mri-cancel').hidden);
  assert.deepEqual(await page.locator('#mri-body .badge').allTextContents(),['Check AST','MRI ready']);
  mode='mri-expired';const beforeExpiry=mriRequests.length;
  await page.locator('#mri-run').click();
  await page.waitForFunction(()=>document.getElementById('mri-cancel').hidden && document.getElementById('mri-run').disabled);
  assert.deepEqual(await page.locator('#mri-body .badge').allTextContents(),['Check AST','Not submitted']);
  assert.equal(mriRequests.length,beforeExpiry+1);
  assert.equal(await page.locator('#find-my-run').isDisabled(),false);
  mode='normal';
  await page.locator('#disconnect').click();
  assert.equal(await page.locator('#mri-body tr').count(),0);
  assert.equal(await page.locator('#mri-run').isDisabled(),true);
  assert.equal(await page.locator('#download-csv').isVisible(),false);
  assert.equal(await page.locator('#run').isDisabled(),true);
  assert.equal(await page.locator('#find-my-run').isDisabled(),true);
  assert.equal(await page.locator('#find-my-download').isVisible(),false);
  await page.locator('#credential').fill('offline gsx fixture');await page.locator('#connect').click();
  await page.locator('#disconnect').waitFor({state:'visible'});
  mode='pause';const started=new Promise(resolve=>{checkStarted=resolve;});
  await page.locator('#find-my-run').click();await started;
  assert.equal(await page.locator('#serials').isDisabled(),true);
  assert.equal(await page.locator('#find-my-body tr').count(),0);
  assert.equal(await page.locator('#find-my-download').isVisible(),false);
  assert.equal(await page.locator('#find-my-download').getAttribute('href'),null);
  await page.locator('#find-my-cancel').click();mode='normal';releaseCheck();
  await page.locator('#find-my-download').waitFor({state:'visible'});
  assert.deepEqual(await page.locator('#find-my-body .badge').allTextContents(),['On','Not checked']);
  assert.match(await page.locator('#find-my-body').innerText(),/Cancelled/);
  mode='expired';await page.locator('#find-my-run').click();
  await page.locator('#connect-form').waitFor({state:'visible'});
  assert.equal(await page.locator('#find-my-download').isVisible(),true);
  assert.equal(await page.locator('#find-my-run').isDisabled(),true);
  assert.match(await page.locator('#find-my-body').innerText(),/Not processed/);
  // A new GSX connection can succeed alone. It must clear the old Diagnostics
  // token and enable only Find My until the fallback verifies Diagnostics.
  connectionMode='partial';
  await page.locator('#credential').fill('another gsx fixture');await page.locator('#connect').click();
  await page.locator('#diagnostics-credential').waitFor({state:'visible'});
  assert.equal(await page.locator('#run').isDisabled(),true);
  assert.equal(await page.locator('#find-my-run').isDisabled(),false);
  assert.equal(await page.locator('#mri-run').isDisabled(),true);
  assert.equal(await page.locator('#find-my-download').isVisible(),true);
  assert.match(await page.locator('#session-state').textContent(),/^Diagnostics not connected$/);
  await page.locator('#diagnostics-credential').fill('offline diagnostics fixture');
  await page.locator('#diagnostics-connect').click();
  await page.locator('#diagnostics-fallback').waitFor({state:'hidden'});
  assert.equal(await page.locator('#diagnostics-credential').inputValue(),'');
  assert.equal(await page.locator('#run').isDisabled(),false);
  assert.equal(await page.locator('#find-my-run').isDisabled(),false);
  assert.equal(await page.locator('#mri-run').isDisabled(),false);
  await page.locator('#disconnect').click();
  connectionMode='expired';
  await page.locator('#credential').fill('expired gsx fixture');await page.locator('#connect').click();
  await page.locator('#notice').waitFor({state:'visible'});
  assert.equal(await page.locator('#run').isDisabled(),true);
  assert.equal(await page.locator('#find-my-run').isDisabled(),true);
  assert.equal(await page.locator('#disconnect').isVisible(),false);
  assert.deepEqual(errors,[]);
  console.log('Offline UI checks passed: MRI acknowledgements without device waits, cancellation, errors, expiry, combined connection, partial connection/fallback, isolated tokens, incremental results/PDFs, stable rows and focus, batch-only CSVs, separate results, credential clearing and disconnect.');
}finally{await context.close();await closeBrowser();}
