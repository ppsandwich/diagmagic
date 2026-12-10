import test from 'node:test';
import assert from 'node:assert/strict';
import { AppleSession } from '../src/apple.js';
const serial='G044D639LC';
const report=date=>({deviceInfo:{serialNumber:serial},results:{date,categoryListWithNoIssues:['Battery'],categoryAndIssues:[]}});

test('latest compares actual report dates rather than history order or suite timestamps',async()=>{
  const session=new AppleSession(null);session.identity=async()=>{};
  session.page={evaluate:async()=>({'test.prod{default}.3747.name':'Combined Battery Test'})};
  session.history=async()=>[{sessionId:'new-session',sessionSuiteId:'new-suite',sessionSuiteState:'PASSED',timeCreated:200},{sessionId:'older-session',sessionSuiteId:'older-suite',sessionSuiteState:'WARNING',timeCreated:100},...['RUNNING','ACTIVE','REBOOTING','ERRORED','EXPIRED','SKIPPED'].map(state=>({sessionSuiteId:state,sessionSuiteState:state,timeCreated:300}))];
  let detailCalls=0;
  session.post=async(endpoint,body)=>{
    if(endpoint==='get-session-suite-details'){
      detailCalls++;
      assert.deepEqual(body,{serialNumber:serial,sessionId:'older-session',sessionSuiteId:'older-suite',otherObject:{}});
      return {sessionSummary:{sessionId:'older-session',uutDevices:[{serialNumber:serial}]},
        sessionSuiteStatus:{sessionSuiteSummary:{sessionSuiteId:'older-suite'}},
        sessionSuiteDetailsCategories:[{name:'category.batteryCondition',data:[{name:'3747',state:'WARNING',instanceType:'SessionBatteryHealthDatum',fullChargeCapacityPercentage:85,cycleCount:140,batteryChartState:'NORMAL'}]}]};
    }
    assert.ok(['new-suite','older-suite'].includes(body.sessionSuiteId));return report(body.sessionSuiteId==='new-suite'?1000:2000);
  };
  session.render=async(_,selected)=>selected;
  const result=await session.latest(serial);
  assert.equal(result.suite.sessionSuiteId,'older-suite');
  assert.equal(result.batteryHealth,'85%');assert.equal(result.cycleCount,140);assert.equal(detailCalls,1);
  assert.equal(result.diagnosticNotes,'Error: None - Warning: Combined Battery Test');
});
test('pagination reads all pages and rejects non-advancing cursors',async()=>{
  const session=new AppleSession(null);let calls=0;
  session.externalHistory=async()=>[];
  session.post=async()=>({sessionSuiteStatusSummaries:[{sessionSuiteId:String(++calls),timeCreated:300-calls*100}],canLoadMore:calls===1});
  assert.equal((await session.history(serial)).length,2);
  session.post=async()=>({sessionSuiteStatusSummaries:[{sessionSuiteId:'same',timeCreated:100}],canLoadMore:true});
  await assert.rejects(session.history(serial),/fully read/);
});
test('history includes failed external runs and selects their newer Customer report',async()=>{
  const session=new AppleSession(null);session.identity=async()=>{};
  session.page={evaluate:async()=>({})};
  const external={sessionId:'external-session',sessionSuiteId:'external-suite',sessionSuiteState:'FAILED',timeCreated:200,channelID:'odd'};
  const service={sessionId:'service-session',sessionSuiteId:'service-suite',sessionSuiteState:'PASSED',timeCreated:100};
  session.serviceHistory=async()=>[service];session.externalHistory=async()=>[external];
  session.post=async(endpoint,body)=>{
    if(endpoint==='get-session-suite-details'){
      assert.equal(body.sessionSuiteId,'external-suite');
      return {sessionSummary:{sessionId:external.sessionId,uutDevices:[{serialNumber:serial}]},
        sessionSuiteStatus:{sessionSuiteSummary:{sessionSuiteId:external.sessionSuiteId}},sessionSuiteDetailsCategories:[]};
    }
    return report(body.sessionSuiteId==='external-suite'?2000:1000);
  };
  session.render=async(_,selected)=>selected;
  assert.equal((await session.latest(serial)).suite.sessionSuiteId,'external-suite');
  session.serviceHistory=async()=>[];
  assert.equal((await session.latest(serial)).suite.sessionSuiteId,'external-suite');
});
test('external history failure cannot silently substitute a service-provider report',async()=>{
  const session=new AppleSession(null);session.identity=async()=>{};
  session.serviceHistory=async()=>[{sessionSuiteId:'old',sessionSuiteState:'PASSED',timeCreated:100}];
  session.externalHistory=async()=>{throw new Error('external history unavailable');};
  session.render=async()=>assert.fail('An incomplete history must not select a report');
  await assert.rejects(session.latest(serial),/external history unavailable/);
});
test('an unknown history state blocks an unverified latest claim',async()=>{
  const session=new AppleSession(null);session.identity=async()=>{};session.history=async()=>[{sessionSuiteState:'NEW_APPLE_STATE'}];
  await assert.rejects(session.latest(serial),/unrecognised/);
});
test('report retrieval failures do not silently fall back to older reports',async()=>{
  const session=new AppleSession(null);session.identity=async()=>{};
  session.history=async()=>[{sessionSuiteId:'new',sessionSuiteState:'PASSED',timeCreated:200}];
  session.post=async()=>{throw new Error('upstream failure');};
  await assert.rejects(session.latest(serial),/upstream failure/);
});
test('a failed battery details request cannot become a successful export with missing readings',async()=>{
  const session=new AppleSession(null);session.identity=async()=>{};
  session.history=async()=>[{sessionId:'session',sessionSuiteId:'suite',sessionSuiteState:'PASSED',timeCreated:200}];
  session.post=async endpoint=>{
    if(endpoint==='get-session-suite-details')throw new Error('battery details unavailable');
    return report(2000);
  };
  session.render=async()=>assert.fail('PDF must not be exported with an unverified details response');
  await assert.rejects(session.latest(serial),/battery details unavailable/);
});
