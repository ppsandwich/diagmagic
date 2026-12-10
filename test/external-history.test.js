import test from 'node:test';
import assert from 'node:assert/strict';
import { AppleSession } from '../src/apple.js';
import { externalHistoryPage } from '../src/external-history.js';

const serial='DEVICE0001';
// Redacted structure from the external Mac Resource Inspector failure that
// the legacy REST history endpoint omitted.
const row=(time=1000,state='FAILURE')=>({suiteResultsKey:String(time),
  devices:[{serialNumber:serial,diagEventEndResult:state}],
  consoleDetails:{sessionID:'external-session',channelID:'odd'},
  others:{timeCreated:String(time),timeModified:String(time+1)}});
const payload=rows=>({Batch100:{GetSuiteSummaries301:{suiteSummaries:rows}}});

test('external FAILURE maps to FAILED using the requested device and correct suite key',()=>{
  const source=row();source.devices.unshift({serialNumber:'OTHER0000',diagEventEndResult:'SUCCESS'});
  assert.deepEqual(externalHistoryPage(payload([source]),serial),{canLoadMore:false,rows:[{
    sessionId:'external-session',sessionSuiteId:'1000',suiteResultsKey:'1000',
    sessionSuiteState:'FAILED',timeCreated:1000,channelID:'odd'
  }]});
  assert.equal(externalHistoryPage(payload([row(1000,'SUCCESS')]),serial).rows[0].sessionSuiteState,'PASSED');
  assert.equal(externalHistoryPage(payload([row(1000,'WARNING')]),serial).rows[0].sessionSuiteState,'WARNING');
});
test('external history rejects missing data, mismatched devices, unknown statuses and invalid dates',()=>{
  for(const data of [null,{},payload(null)])assert.throws(()=>externalHistoryPage(data,serial),{code:'HISTORY_SCHEMA'});
  for(const mutate of [r=>r.devices=[],r=>r.devices[0].serialNumber='OTHER0000',r=>r.devices[0].diagEventEndResult='NEW_STATE',
    r=>r.consoleDetails=null,r=>r.suiteResultsKey=null,r=>r.others.timeCreated='',r=>r.others.timeCreated=null]){
    const source=row();mutate(source);assert.throws(()=>externalHistoryPage(payload([source]),serial),{code:'HISTORY_SCHEMA'});
  }
  assert.deepEqual(externalHistoryPage(payload([]),serial),{rows:[],canLoadMore:false});
});
test('external pagination reads the extra record on the next page and respects configured channels',async()=>{
  const session=new AppleSession(null);session.page={evaluate:async()=> 'wbd, odd, supportapp, mas'};
  let calls=0;
  session.externalHistoryRequest=async(requested,timestamp,channels)=>{
    assert.equal(requested,serial);assert.deepEqual(channels,['wbd','odd','supportapp','mas']);
    if(calls++===0)return payload(Array.from({length:51},(_,i)=>row(1000-i)));
    assert.equal(timestamp,950);return payload([row(950)]);
  };
  const history=await session.externalHistory(serial);
  assert.equal(history.length,51);assert.equal(history.at(-1).sessionSuiteId,'950');assert.equal(calls,2);
});
test('external pagination rejects stalled cursors, unordered pages and tied boundaries',async()=>{
  const rows=Array.from({length:51},(_,i)=>row(1000-i));
  const session=new AppleSession(null);session.page={evaluate:async()=> 'odd'};
  session.externalHistoryRequest=async()=>payload(rows);
  await assert.rejects(session.externalHistory(serial),{code:'HISTORY_INCOMPLETE'});
  assert.throws(()=>externalHistoryPage(payload([row(100),row(200)]),serial),{code:'HISTORY_SCHEMA'});
  rows[50]=row(951);
  assert.throws(()=>externalHistoryPage(payload(rows),serial),{code:'HISTORY_INCOMPLETE'});
});
test('external GraphQL errors and HTTP failures do not become empty history',async()=>{
  const session=new AppleSession(null);
  for(const response of [
    {status:200,data:{data:payload([]),errors:[{message:'upstream failure'}]}},
    {status:500},{status:200,data:{}},
  ]){
    session.page={evaluate:async()=>response};
    await assert.rejects(session.externalHistoryRequest(serial,1000,['odd']),{code:'APPLE_RESPONSE'});
  }
  session.page={evaluate:async()=>({status:429})};
  await assert.rejects(session.externalHistoryRequest(serial,1000,['odd']),{code:'RATE_LIMIT'});
});
test('external history refreshes authentication once and preserves the read query',async()=>{
  const session=new AppleSession(null);let calls=0,refreshes=0;
  session.identity=async()=>{refreshes++;};
  session.page={evaluate:async(_,args)=>{
    assert.deepEqual(args.variables,{serialNumber:serial,startTime:'1000',pageSize:51,filterValues:['odd']});
    assert.match(args.query,/filterType: "INCLUDE"/);
    return calls++===0?{status:406}:{status:200,data:{data:payload([])}};
  }};
  assert.deepEqual(await session.externalHistoryRequest(serial,1000,['odd']),payload([]));
  assert.equal(calls,2);assert.equal(refreshes,1);
  session.page={evaluate:async()=>({status:406})};
  await assert.rejects(session.externalHistoryRequest(serial,1000,['odd']),{code:'SESSION_EXPIRED'});
  assert.equal(refreshes,2);
});
