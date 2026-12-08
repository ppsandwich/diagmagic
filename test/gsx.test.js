import test from 'node:test';
import assert from 'node:assert/strict';
import { GsxSession } from '../src/gsx.js';
import { sessionInput } from '../src/session-input.js';
import { openSession, sealSession } from '../src/session-token.js';
import { launchUrl } from '../src/core.js';

test('GSX cURL import uses only fixed-origin cookies from the observed read endpoints',()=>{
  const request="curl 'https://gsx2.apple.com/api/product/eligibility' -b 'session=fake; locale=en-US' -H 'X-Apple-SoldTo: ignored' --data-raw '{\"device\":{\"id\":\"IGNORED000\"}}'";
  const parsed=sessionInput(request,'gsx');
  assert.deepEqual(parsed,{url:'https://gsx2.apple.com/',cookies:[
    {name:'session',value:'fake',url:'https://gsx2.apple.com/',secure:true,httpOnly:true},
    {name:'locale',value:'en-US',url:'https://gsx2.apple.com/',secure:true,httpOnly:true}
  ]});
  for(const url of ['https://gsx2.apple.com/api/repair/create','https://gsx2.apple.com.attacker.example/api/launch','https://idmsa.apple.com/appleauth/auth/signin','https://diagnostics.apple.com/dc/data/whoami','http://gsx2.apple.com/api/launch'])
    assert.throws(()=>sessionInput(`curl '${url}' -b 'session=fake'`,'gsx'));
  assert.throws(()=>sessionInput(request));
  assert.throws(()=>sessionInput("curl 'https://gsx2.apple.com/api/launch' -b 'session=fake'; echo unsafe",'gsx'));
  assert.throws(()=>sessionInput('12345678-1234-1234-1234-123456789abc','gsx'));
});

test('GSX and Diagnostics tokens cannot be substituted for each other',()=>{
  const audience='https://desk.example',cookies=[{name:'session',value:'test'}];
  const gsx=sealSession(cookies,audience,1000,'gsx');
  const diagnostics=sealSession(cookies,audience,1000);
  assert.deepEqual(openSession(gsx.sessionToken,audience,1001,'gsx'),cookies);
  assert.throws(()=>openSession(gsx.sessionToken,audience,1001),e=>e.code==='SESSION_EXPIRED');
  assert.throws(()=>openSession(diagnostics.sessionToken,audience,1001,'gsx'),e=>e.code==='SESSION_EXPIRED');
});

function fakeContext(responses){
  const calls=[];let disposed=0;
  return {calls,get disposed(){return disposed;},request:{fetch:async(url,options)=>{
    calls.push({url,...options});const next=responses.shift();assert.ok(next,'Unexpected extra GSX request');
    return {status:()=>next.status??200,headers:()=>({'content-type':next.type||'application/json'}),json:async()=>next.data,dispose:async()=>{disposed++;}};
  }}};
}
const identity={dsPersonId:'test-person',soldTo:{id:'test-soldto',shipTo:{id:'test-shipto'}},serviceVersion:'test-version'};
test('GSX lookup validates serial, fetches fresh eligibility and never submits a repair',async()=>{
  const serial='W7P7XPWWV3';
  const context=fakeContext([{data:identity},{data:{device:{identifiers:{serial}}}},
    {data:{actions:{repairId:{create:true,update:false}},messages:[{description:'Find My Device is active. See OP1395.'}]}}]);
  const session=new GsxSession(context);await session.identity();const result=await session.lookup(serial);
  assert.equal(result.serial,serial);assert.equal(result.findMyStatus,'on');assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  assert.deepEqual(context.calls.map(c=>new URL(c.url).pathname),['/api/launch','/api/repair/product/details','/api/product/eligibility']);
  assert.equal(context.calls[0].method,'GET');assert.equal(context.calls[1].headers['X-Apple-SoldTo'],'test-soldto');
  assert.equal(context.calls[2].headers['X-Apple-ShipTo'],'test-shipto');assert.deepEqual(context.calls[2].data,{device:{id:serial}});
  assert.ok(context.calls.every(c=>c.maxRedirects===0));assert.equal(context.disposed,3);
  await assert.rejects(session.request('/api/repair/create',{}),e=>e.code==='GSX_ENDPOINT');
  assert.equal(context.calls.length,3);
});
test('GSX refuses mismatched devices, login redirects, denied access, rate limits and malformed responses',async()=>{
  const context=fakeContext([{data:{device:{identifiers:{serial:'OTHER00000'}}}}]);
  await assert.rejects(new GsxSession(context).lookup('W7P7XPWWV3'),e=>e.code==='GSX_DEVICE_MISMATCH');
  assert.equal(context.calls.length,1);assert.equal(context.disposed,1);
  for(const [response,code] of [[{status:302},'SESSION_EXPIRED'],[{status:401},'SESSION_EXPIRED'],[{status:403},'GSX_ACCESS'],[{status:429},'RATE_LIMIT'],[{status:200,type:'text/html'},'SESSION_EXPIRED'],[{data:{errors:[{}]}},'GSX_RESPONSE']]){
    const ctx=fakeContext([response]);
    await assert.rejects(new GsxSession(ctx).request('/api/launch'),e=>e.code===code);assert.equal(ctx.disposed,1);
  }
});

test('GSX obtains a scoped Diagnostics console link without a device or repair payload',async()=>{
  const url=launchUrl('12345678-1234-1234-1234-123456789abc');
  const context=fakeContext([{data:identity},{data:{astAuthURL:url}}]);
  const session=new GsxSession(context);await session.identity();
  assert.equal(await session.diagnosticsLaunchUrl(),url);
  assert.deepEqual(context.calls.map(c=>new URL(c.url).pathname),['/api/launch','/api/diagnostics/console-url']);
  assert.equal(context.calls[1].method,'POST');
  assert.deepEqual(context.calls[1].data,{diagnosticAction:'initiate'});
  assert.equal(context.calls[1].headers['X-Apple-SoldTo'],'test-soldto');
  assert.equal(context.calls[1].maxRedirects,0);assert.equal(context.disposed,2);
});

test('Diagnostics hand-off rejects missing, malformed and unrelated launch URLs',async()=>{
  const valid=new URL(launchUrl('12345678-1234-1234-1234-123456789abc'));
  const malicious=new URL(valid);malicious.hostname='attacker.example';
  const credentials=new URL(valid);credentials.username='user';
  const insecure=new URL(valid);insecure.protocol='http:';
  for(const astAuthURL of [undefined,null,{},'https://diagnostics.apple.com/',malicious.href,credentials.href,insecure.href,'javascript:alert(1)','https://diagnostics.apple.com/dc/sync/clientlogin/GSX?id=bad']){
    const context=fakeContext([{data:{astAuthURL}}]);
    await assert.rejects(new GsxSession(context).diagnosticsLaunchUrl(),e=>e.code==='DIAGNOSTICS_HANDOFF');
    assert.equal(context.calls.length,1);assert.equal(context.disposed,1);
  }
});
