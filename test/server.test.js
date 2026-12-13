import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../src/server.js';
import { createHandler, withSession } from '../src/handler.js';
import { AppError, launchUrl } from '../src/core.js';
import { openSession, sealSession } from '../src/session-token.js';

const cookies=[{name:'session',value:'fake-apple-session',domain:'diagnostics.apple.com',path:'/'}];
function driver(){return {close:async()=>{},cookies:async()=>cookies,latest:async serial=>{
  if(serial==='MISSING000')throw new AppError('NO_REPORT','No report found.',404);
  return {serial,status:'complete',date:'2026-11-30',timestamp:'2026-11-30T05:28:43.273Z',suiteId:'suite',parts:[{name:'Battery',outcome:'PASS',sourceStatus:'NO_ISSUES'}],filename:`${serial} - Diagnostics - 2026-11-30.pdf`,pdf:Buffer.from('%PDF-1.4\n'+serial)};
}};}

test('stateless HTTP requests survive a new handler and enforce session and origin boundaries',async t=>{
  process.env.PORT='14317';process.env.SESSION_ENCRYPTION_KEY='ab'.repeat(32);
  let restored=0,closed=0;
  const Driver={connect:async()=>({...driver(),close:async()=>{closed++;}}),restore:async value=>{assert.deepEqual(value,cookies);restored++;return {...driver(),close:async()=>{closed++;}};}};
  const gsxCookies=[{name:'gsx-session',value:'fake-gsx-session',domain:'gsx2.apple.com',path:'/'}];
  let gsxRestored=0,gsxClosed=0;
  const gsxDriver=()=>({cookies:async()=>gsxCookies,close:async()=>{gsxClosed++;},lookup:async serial=>({serial,findMyStatus:'on',checkedAt:'2026-12-08T00:00:00.000Z',message:'Find My Device is active.'})});
  const GsxDriver={connect:async()=>gsxDriver(),restore:async value=>{assert.deepEqual(value,gsxCookies);gsxRestored++;return gsxDriver();}};
  // A fresh handler for every request models different function instances.
  const server=createServer((req,res)=>createHandler(Driver,GsxDriver)(req,res));server.listen(14317,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const base='http://127.0.0.1:14317';
  async function request(path,body,extra={}){return fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Diagnostics-Request':'diagnostics-desk',...extra},body:JSON.stringify(body)});}
  assert.equal((await request('/api/report',{serial:'G044D639LC'})).status,401);
  assert.equal((await request('/api/connect',{credential:'test'},{Origin:'https://attacker.example'})).status,403);
  assert.equal((await request('/api/connect',{credential:'test'},{'X-Diagnostics-Request':''})).status,403);
  const connected=await request('/api/connect',{credential:'test'});assert.equal(connected.status,200);
  assert.equal(connected.headers.get('set-cookie'),null);
  const session=await connected.json();assert.ok(session.sessionToken);assert.equal(closed,1);
  assert.equal(JSON.stringify(session).includes('fake-apple-session'),false);
  const pdf=await request('/api/index?route=report',{sessionToken:session.sessionToken,serial:'G044D639LC'});
  assert.equal(pdf.status,200);const data=await pdf.json();assert.match(Buffer.from(data.report.pdfBase64,'base64').toString(),/^%PDF/);assert.equal(restored,1);assert.equal(closed,2);
  assert.equal((await request('/api/report',{sessionToken:data.sessionToken,serial:'MISSING000'})).status,404);assert.equal(closed,3);
  assert.equal((await request('/api/report',{sessionToken:session.sessionToken+'x',serial:'G044D639LC'})).status,401);
  assert.equal((await request('/api/report',{sessionToken:session.sessionToken,serial:'../../etc/passwd'})).status,400);
  const gsx=await(await request('/api/gsx-connect',{credential:'test'})).json();assert.ok(gsx.sessionToken);assert.equal(gsxClosed,1);
  assert.equal(JSON.stringify(gsx).includes('fake-gsx-session'),false);
  const lookup=await request('/api/index?route=find-my',{sessionToken:gsx.sessionToken,serial:'w7p7xpwwv3'});
  assert.equal(lookup.status,200);const findMy=await lookup.json();
  assert.equal(findMy.result.serial,'W7P7XPWWV3');assert.equal(findMy.result.findMyStatus,'on');
  assert.ok(findMy.sessionToken);assert.equal(gsxRestored,1);assert.equal(gsxClosed,2);
  assert.equal((await request('/api/find-my',{sessionToken:session.sessionToken,serial:'W7P7XPWWV3'})).status,401);
  assert.equal((await request('/api/report',{sessionToken:gsx.sessionToken,serial:'G044D639LC'})).status,401);
  assert.equal((await request('/api/find-my',{sessionToken:gsx.sessionToken,serial:'../../etc/passwd'})).status,400);
  assert.equal(gsxRestored,1);
});

test('Vercel accepts the production custom domain and rejects cross-origin requests before opening Apple',async t=>{
  const env={VERCEL:'1',VERCEL_URL:'diagnostics-preview.vercel.app',APP_ORIGIN:'https://another.example',SESSION_ENCRYPTION_KEY:'ab'.repeat(32)};
  for(const [name,value] of Object.entries(env)){
    const previous=process.env[name];process.env[name]=value;
    t.after(()=>{if(previous===undefined)delete process.env[name];else process.env[name]=previous;});
  }
  let opened=0;
  const handler=createHandler({connect:async()=>{opened++;return driver();}});
  async function request(origin,host,header='diagnostics-desk'){
    let status,body;
    await handler({method:'POST',url:'/api/connect',body:{credential:'test'},headers:{origin,host,'content-type':'application/json','x-diagnostics-request':header}},
      {setHeader(){},writeHead(value){status=value;},end(value){body=JSON.parse(value);}});
    return {status,body};
  }
  const production='https://diagmagic.sandwich.codes';
  for(const configured of [undefined,'https://another.example']){
    if(configured===undefined)delete process.env.APP_ORIGIN;else process.env.APP_ORIGIN=configured;
    const result=await request(production,'diagmagic.sandwich.codes');
    assert.equal(result.status,200);assert.ok(result.body.sessionToken);
  }
  assert.equal((await request('https://another.example','another.example')).status,200);
  assert.equal((await request('https://diagnostics-preview.vercel.app','diagnostics-preview.vercel.app')).status,200);
  const before=opened;
  for(const args of [
    ['https://attacker.example','diagmagic.sandwich.codes'],
    ['https://attacker.example','attacker.example'],
    [production,'attacker.example'],
    ['http://diagmagic.sandwich.codes','diagmagic.sandwich.codes'],
    ['https://diagmagic.sandwich.codes.attacker.example','diagmagic.sandwich.codes.attacker.example'],
    [undefined,'diagmagic.sandwich.codes'],
    [production,'diagmagic.sandwich.codes','']
  ]){
    const result=await request(...args);assert.equal(result.status,403);assert.equal(result.body.error.code,'ORIGIN');
  }
  assert.equal(opened,before);
});

test('timeout closes the per-request browser context and returns a specific error',async()=>{
  let closed=false,stop;
  const pending=new Promise((_,reject)=>{stop=reject;});
  const fake={close:async()=>{closed=true;stop(new Error('closed'));}};
  await assert.rejects(withSession(async()=>fake,()=>pending,15),e=>e.code==='REPORT_TIMEOUT');
  assert.equal(closed,true);
});

test('MRI endpoint uses the Diagnostics session, renews it and rejects invalid requests before launch',async t=>{
  const origin='https://diagmagic.sandwich.codes';
  const env={VERCEL:'1',SESSION_ENCRYPTION_KEY:'ab'.repeat(32)};
  for(const [name,value] of Object.entries(env)){
    const previous=process.env[name];process.env[name]=value;
    t.after(()=>{if(previous===undefined)delete process.env[name];else process.env[name]=previous;});
  }
  let opened=0,closed=0,launched=0,fail=false;
  const Driver={restore:async value=>{
    assert.deepEqual(value,cookies);opened++;
    return {cookies:async()=>cookies,close:async()=>{closed++;},startMri:async serial=>{
      launched++;assert.equal(serial,'DG262VC2HF');
      if(fail)throw new Error('Internal failure with private data');
      return {serial,status:'ready',sessionId:'session-1',suiteId:'1797204943948',requestedAt:'2026-12-14T00:00:00Z'};
    }};
  }};
  const session=sealSession(cookies,origin);
  async function request(body,path='/api/mri-start',requestOrigin=origin){
    let status,data;
    await createHandler(Driver)({method:'POST',url:path,body,headers:{origin:requestOrigin,host:'diagmagic.sandwich.codes','content-type':'application/json','x-diagnostics-request':'diagnostics-desk'}},
      {setHeader(){},writeHead(value){status=value;},end(value){data=JSON.parse(value);}});
    return {status,data};
  }
  const body={serial:'dg262vc2hf',sessionToken:session.sessionToken};
  const result=await request(body,'/api/index?route=mri-start');
  assert.equal(result.status,200);assert.equal(result.data.run.status,'ready');
  assert.deepEqual(openSession(result.data.sessionToken,origin),cookies);
  assert.equal(opened,1);assert.equal(closed,1);assert.equal(launched,1);
  assert.equal((await request(body,'/api/mri-start','https://attacker.example')).status,403);
  assert.equal((await request({...body,sessionToken:sealSession(cookies,origin,Date.now(),'gsx').sessionToken})).status,401);
  assert.equal((await request({...body,serial:'bad/serial'})).status,400);
  assert.equal((await request({...body,sessionToken:'invalid'})).status,401);
  assert.equal(launched,1);
  fail=true;const uncertain=await request(body);
  assert.equal(uncertain.status,502);assert.equal(uncertain.data.error.code,'MRI_START_UNCONFIRMED');
  assert.doesNotMatch(JSON.stringify(uncertain),/private data/);
  assert.equal(closed,2);
});

test('one GSX connection returns separate verified tokens and preserves GSX when Diagnostics fails',async t=>{
  const env={VERCEL:'1',SESSION_ENCRYPTION_KEY:'ab'.repeat(32)};
  for(const [name,value] of Object.entries(env)){
    const previous=process.env[name];process.env[name]=value;
    t.after(()=>{if(previous===undefined)delete process.env[name];else process.env[name]=previous;});
  }
  const origin='https://diagmagic.sandwich.codes';
  const gsxCookies=[{name:'gsx-session',value:'private-gsx-cookie',domain:'gsx2.apple.com',path:'/'}];
  const launch=launchUrl('12345678-1234-1234-1234-123456789abc');
  let opened=0,closed=0,handoffs=0,diagnosticsOpened=0,diagnosticsClosed=0,failHandoff=false,failGsx=false,failDiagnostics=false;
  const Driver={connect:async url=>{
    assert.equal(url,launch);diagnosticsOpened++;
    if(failDiagnostics)throw new AppError('SESSION_EXPIRED','Diagnostics expired.',401);
    return {cookies:async()=>cookies,close:async()=>{diagnosticsClosed++;}};
  }};
  const GsxDriver={connect:async credential=>{
    assert.equal(credential,'one-gsx-request');opened++;
    if(failGsx)throw new AppError('SESSION_EXPIRED','GSX expired.',401);
    return {cookies:async()=>gsxCookies,close:async()=>{closed++;},diagnosticsLaunchUrl:async()=>{
      handoffs++;if(failHandoff)throw new Error('Internal error with private launch details');return launch;
    }};
  }};
  const handler=createHandler(Driver,GsxDriver);
  async function request(requestOrigin=origin,path='/api/connect-all'){
    let status,body;
    await handler({method:'POST',url:path,body:{credential:'one-gsx-request'},headers:{origin:requestOrigin,host:'diagmagic.sandwich.codes','content-type':'application/json','x-diagnostics-request':'diagnostics-desk'}},
      {setHeader(){},writeHead(value){status=value;},end(value){body=JSON.parse(value);}});
    return {status,body};
  }
  const result=await request();assert.equal(result.status,200);
  assert.equal(result.body.gsx.connected,true);assert.equal(result.body.diagnostics.connected,true);
  assert.deepEqual(openSession(result.body.gsx.sessionToken,origin,Date.now(),'gsx'),gsxCookies);
  assert.deepEqual(openSession(result.body.diagnostics.sessionToken,origin),cookies);
  assert.throws(()=>openSession(result.body.gsx.sessionToken,origin),e=>e.code==='SESSION_EXPIRED');
  assert.throws(()=>openSession(result.body.diagnostics.sessionToken,origin,Date.now(),'gsx'),e=>e.code==='SESSION_EXPIRED');
  assert.doesNotMatch(JSON.stringify(result.body),/private-gsx-cookie|fake-apple-session/);
  assert.equal(opened,1);assert.equal(closed,1);assert.equal(handoffs,1);
  assert.equal(diagnosticsOpened,1);assert.equal(diagnosticsClosed,1);
  failHandoff=true;
  const partial=await request(origin,'/api/index?route=connect-all');
  assert.equal(partial.status,200);assert.equal(partial.body.gsx.connected,true);
  assert.equal(partial.body.diagnostics.connected,false);assert.equal(partial.body.diagnostics.sessionToken,undefined);
  assert.equal(partial.body.diagnostics.error.code,'DIAGNOSTICS_HANDOFF');
  assert.doesNotMatch(JSON.stringify(partial.body),/private launch details/);
  assert.deepEqual(openSession(partial.body.gsx.sessionToken,origin,Date.now(),'gsx'),gsxCookies);
  assert.equal(closed,2);
  assert.equal(diagnosticsOpened,1);
  failHandoff=false;failDiagnostics=true;
  const rejected=await request();assert.equal(rejected.status,200);
  assert.equal(rejected.body.gsx.connected,true);assert.equal(rejected.body.diagnostics.connected,false);
  assert.equal(rejected.body.diagnostics.sessionToken,undefined);assert.equal(closed,3);
  failGsx=true;
  const expired=await request();assert.equal(expired.status,401);assert.equal(expired.body.gsx,undefined);
  assert.equal(handoffs,3);
  assert.equal((await request('https://attacker.example')).status,403);assert.equal(opened,4);
  delete process.env.SESSION_ENCRYPTION_KEY;
  assert.equal((await request()).status,503);assert.equal(opened,4);
});
