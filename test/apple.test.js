import test from 'node:test';
import assert from 'node:assert/strict';
import { AppleSession } from '../src/apple.js';
const serial='G044D639LC';
const report=date=>({deviceInfo:{serialNumber:serial},results:{date,categoryListWithNoIssues:['Battery'],categoryAndIssues:[]}});

test('latest compares actual report dates rather than history order or suite timestamps',async()=>{
  const session=new AppleSession(null);session.identity=async()=>{};
  session.history=async()=>[{sessionSuiteId:'new-suite',sessionSuiteState:'PASSED',timeCreated:200},{sessionSuiteId:'older-suite',sessionSuiteState:'WARNING',timeCreated:100},...['RUNNING','ACTIVE','REBOOTING','ERRORED','EXPIRED','SKIPPED'].map(state=>({sessionSuiteId:state,sessionSuiteState:state,timeCreated:300}))];
  session.post=async(_,body)=>{assert.ok(['new-suite','older-suite'].includes(body.sessionSuiteId));return report(body.sessionSuiteId==='new-suite'?1000:2000);};
  session.render=async(_,selected)=>selected;
  assert.equal((await session.latest(serial)).suite.sessionSuiteId,'older-suite');
});
test('pagination reads all pages and rejects non-advancing cursors',async()=>{
  const session=new AppleSession(null);let calls=0;
  session.post=async()=>({sessionSuiteStatusSummaries:[{sessionSuiteId:String(++calls),timeCreated:300-calls*100}],canLoadMore:calls===1});
  assert.equal((await session.history(serial)).length,2);
  session.post=async()=>({sessionSuiteStatusSummaries:[{sessionSuiteId:'same',timeCreated:100}],canLoadMore:true});
  await assert.rejects(session.history(serial),/fully read/);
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
