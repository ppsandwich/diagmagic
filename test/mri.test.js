import test from 'node:test';
import assert from 'node:assert/strict';
import { startMri, selectMriSuite, mriLaunchKey } from '../src/mri.js';
import { AppleSession } from '../src/apple.js';

const serial='DG262VC2HF';
const suite={id:'5052137',enabled:true,category:'SYSTEMIOSCOMPANION',groups:['TRIAGE'],type:'GENERIC'};
const strings={'test-suite.5052137.name':'Mac Resource Inspector'};
function fixture(){
  const calls=[];
  const session={serialNumber:serial,sessionId:'session-1',sessionState:'ACTIVE',isQueuingEnabled:false,ownerPersonId:'owner',
    uutDevices:[{serialNumber:serial,isConnected:false}],mostRecentSessionSuiteId:null,mostRecentSessionSuiteState:null};
  const driver={auth:{accessToken:'owner'},page:{evaluate:async()=>strings},
    post:async(...args)=>{calls.push(args);return session;},
    mriGraphql:async(...args)=>{
      calls.push(args);
      if(args[0]==='get-testSuites-for-device')return {ListTestSuites13:{TestSuite:[suite]}};
      if(args[0]==='can-start-test-suite')return {CanStartTestSuite32:{CanUpdate:true}};
      if(args[0]==='start-test-suite')return {SelectTestSuite17:{SUITE_RESULT_KEY:'1797204943948',RETRY:null,initCheckStatus:'NA'}};
      assert.fail('Unexpected operation');
    }};
  return {driver,session,calls};
}

test('MRI launches for a disconnected device using its verified MRI suite and returns the acknowledgement',async()=>{
  const {driver,calls}=fixture();
  const result=await startMri(driver,serial);
  assert.equal(result.status,'ready');assert.equal(result.serial,serial);
  assert.equal(result.suiteId,'1797204943948');assert.equal(result.alreadyQueued,false);
  assert.deepEqual(calls[0],['start-session-for-device',{serialNumber:serial,otherObject:{symptom:''}},true,false]);
  const launch=calls.find(call=>call[0]==='start-test-suite');
  assert.equal(launch[4],false,'Mutation retries must be disabled');
  assert.equal(launch[3].type,'ASU');assert.equal(launch[3].sessionId,'session-1');
  assert.equal(launch[3].subscriber,'owner');assert.equal(launch[3].serialNumber,serial);
  assert.equal(launch[3].testQueue.length,1);
  assert.equal(launch[3].testQueue[0].suiteId,5052137);
  assert.equal(launch[3].testQueue[0].serialNumber,serial);
  assert.deepEqual(launch[3].config,{repair:'',stationId:'',siteId:'',scanConfiguration:''});
});

test('MRI selection uses exact localised names and refuses other or ambiguous tests',()=>{
  assert.equal(selectMriSuite([suite],strings),suite);
  assert.equal(selectMriSuite([suite],{'test-suite.5052137.name':'Mobile Resource Inspector'}),suite);
  for(const name of ['Full System Diagnostic','MRI for Screening','Restore Device'])
    assert.throws(()=>selectMriSuite([suite],{'test-suite.5052137.name':name}),e=>e.code==='MRI_UNAVAILABLE');
  assert.throws(()=>selectMriSuite([suite,suite],strings),e=>e.code==='MRI_SCHEMA');
  assert.throws(()=>selectMriSuite(null,strings),e=>e.code==='MRI_SCHEMA');
});

test('already queued MRI is acknowledged without submitting another test, even if its catalogue entry is disabled',async()=>{
  const {driver,session,calls}=fixture();
  Object.assign(session,{mostRecentSessionSuiteId:'1797204943948',mostRecentSessionSuiteState:'PENDING',mostRecentSessionSuiteInCurrentSession:true,mostRecentTestSuite:{id:suite.id}});
  driver.mriGraphql=async(...args)=>{calls.push(args);return {ListTestSuites13:{TestSuite:[{...suite,enabled:false}]}};};
  const result=await startMri(driver,serial);
  assert.equal(result.alreadyQueued,true);assert.equal(result.suiteId,'1797204943948');
  assert.deepEqual(calls.map(call=>call[0]),['start-session-for-device','get-testSuites-for-device']);
});

test('wrong devices, owners, unknown states and another active suite never trigger MRI',async()=>{
  for(const change of [
    {serialNumber:'OTHER0001'}, {uutDevices:[]}, {ownerPersonId:'another-owner'},
    {sessionState:'EXPIRED'}, {mostRecentSessionSuiteState:'UNKNOWN_STATE'},
    {mostRecentSessionSuiteState:'RUNNING',mostRecentSessionSuiteInCurrentSession:true,mostRecentTestSuite:{id:'other'}}
  ]){
    const {driver,session,calls}=fixture();Object.assign(session,change);
    await assert.rejects(startMri(driver,serial));
    assert.equal(calls.some(call=>call[0]==='start-test-suite'),false);
  }
});

test('disabled MRI or refused CanUpdate never triggers a test',async()=>{
  for(const mode of ['disabled','refused']){
    const {driver,calls}=fixture();
    driver.mriGraphql=async(...args)=>{
      calls.push(args);
      if(args[0]==='get-testSuites-for-device')return {ListTestSuites13:{TestSuite:[{...suite,enabled:mode!=='disabled'}]}};
      return {CanStartTestSuite32:{CanUpdate:false}};
    };
    await assert.rejects(startMri(driver,serial),e=>['MRI_UNAVAILABLE','MRI_BUSY'].includes(e.code));
    assert.equal(calls.some(call=>call[0]==='start-test-suite'),false);
  }
});

test('an uncertain start is never retried or reported as ready',async()=>{
  for(const reply of [null,{SelectTestSuite17:{}},{SelectTestSuite17:{SUITE_RESULT_KEY:'1797204943948',RETRY:true}},{SelectTestSuite17:{initCheckStatus:'FAIL'}}]){
    const {driver,calls}=fixture();const original=driver.mriGraphql;
    driver.mriGraphql=async(...args)=>{if(args[0]==='start-test-suite'){calls.push(args);return reply;}return original(...args);};
    await assert.rejects(startMri(driver,serial),e=>['MRI_START_UNCONFIRMED','MRI_REJECTED'].includes(e.code));
    assert.equal(calls.filter(call=>call[0]==='start-test-suite').length,1);
  }
  const {driver,calls}=fixture();const original=driver.mriGraphql;
  driver.mriGraphql=async(...args)=>{if(args[0]==='start-test-suite'){calls.push(args);throw new Error('Connection lost');}return original(...args);};
  await assert.rejects(startMri(driver,serial),e=>e.code==='MRI_START_UNCONFIRMED');
  assert.equal(calls.filter(call=>call[0]==='start-test-suite').length,1);
});

test('queue-enabled acknowledgements must identify the requested serial and queued run',()=>{
  const response={AddToQueue82:{dcSuiteSelectionMap:{'1797204943948':serial},QUEUE_DETAILS:{DC:[{command:'SUITE_QUEUED',suiteResultsKey:'1797204943948'}]}}};
  assert.equal(mriLaunchKey(response,serial,true),'1797204943948');
  assert.throws(()=>mriLaunchKey(response,'OTHER0001',true),e=>e.code==='MRI_START_UNCONFIRMED');
  response.AddToQueue82.QUEUE_DETAILS.DC=[];
  assert.throws(()=>mriLaunchKey(response,serial,true),e=>e.code==='MRI_START_UNCONFIRMED');
});

test('MRI GraphQL reads refresh authentication once; mutation failures never replay',async()=>{
  const session=new AppleSession({});let requests=0,refreshes=0;
  session.auth={accessToken:'owner',csrf:'fixture'};
  session.identity=async()=>{refreshes++;};
  session.page={evaluate:async(fn,args)=>{requests++;assert.equal(args.operationName,'CanStartTestSuite');return requests===1?{status:406}:{status:200,data:{data:{CanStartTestSuite32:{CanUpdate:true}}}};}};
  const result=await session.mriGraphql('can-start-test-suite','CanStartTestSuite','query',{});
  assert.equal(result.CanStartTestSuite32.CanUpdate,true);assert.equal(requests,2);assert.equal(refreshes,1);
  requests=0;refreshes=0;
  session.page.evaluate=async()=>{requests++;return {status:406};};
  await assert.rejects(session.mriGraphql('start-test-suite','StartTestSuite','query',{},false),e=>e.code==='SESSION_EXPIRED');
  assert.equal(requests,1);assert.equal(refreshes,0);
  session.page.evaluate=async()=>({status:200,data:{data:{},errors:[{message:'failure'}]}});
  await assert.rejects(session.mriGraphql('start-test-suite','StartTestSuite','query',{},false),e=>e.code==='APPLE_RESPONSE');
});

test('sessions owned by another technician or ODD are automatically taken over before launching MRI',async()=>{
  for(const initialOwner of ['another-owner',null]){
    const {driver,session,calls}=fixture();
    session.ownerPersonId=initialOwner;
    const takenOver={...session,sessionId:'session-taken-2',ownerPersonId:'owner',
      mostRecentSessionSuiteId:'1787100142722',mostRecentSessionSuiteInCurrentSession:false,mostRecentSessionSuiteState:'WARNING'};
    driver.post=async(...args)=>{
      calls.push(args);
      if(args[0]==='start-session-for-device')return session;
      if(args[0]==='take-ownership-of-session')return takenOver;
      assert.fail('Unexpected POST: '+args[0]);
    };
    const result=await startMri(driver,serial);
    assert.equal(result.status,'ready');
    assert.equal(result.sessionId,'session-taken-2');
    assert.equal(result.suiteId,'1797204943948');
    assert.deepEqual(calls[1],['take-ownership-of-session',{serialNumber:serial,sessionId:'session-1'},true,false]);
    const gqlCalls=calls.filter(call=>['get-testSuites-for-device','can-start-test-suite','start-test-suite'].includes(call[0]));
    assert.deepEqual(gqlCalls.map(call=>call[3].sessionId),['session-taken-2','session-taken-2','session-taken-2']);
  }
});

test('failed session takeover rejects with MRI_OWNERSHIP and updates CSRF token when post succeeds',async()=>{
  const {driver,session,calls}=fixture();
  session.ownerPersonId='another-owner';
  driver.post=async(...args)=>{
    calls.push(args);
    if(args[0]==='start-session-for-device')return session;
    throw new Error('Takeover denied');
  };
  await assert.rejects(startMri(driver,serial),e=>e.code==='MRI_OWNERSHIP');
  assert.equal(calls.some(call=>call[0]==='start-test-suite'),false);

  const apple=new AppleSession({});
  apple.auth={accessToken:'owner',csrf:'old-csrf'};
  apple.page={evaluate:async()=>({status:200,data:{success:true,body:{sessionId:'s2'},csrfToken:'fresh-csrf'}})};
  const body=await apple.post('take-ownership-of-session',{serialNumber:serial,sessionId:'s1'},true,false);
  assert.equal(body.sessionId,'s2');
  assert.equal(apple.auth.csrf,'fresh-csrf');
});
