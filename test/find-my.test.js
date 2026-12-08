import test from 'node:test';
import assert from 'node:assert/strict';
import Papa from 'papaparse';
import { findMyCsvFor, findMyFromEligibility } from '../src/find-my.js';
import { findMyDownload } from '../public/downloads.js';
import { checkFindMyBatch } from '../public/find-my-batch.js';

const checkedAt='2026-12-08T00:00:00.000Z';
const serials=['DEVICE0001','DEVICE0002','DEVICE0003'];
const result=(serial,findMyStatus)=>({serial,findMyStatus,checkedAt});

test('Find My CSV uses the requested GSX off label and distinguishes unavailable and failed checks',async()=>{
  const job=await checkFindMyBatch(serials,{lookup:async serial=>result(serial,['on','not_flagged','unavailable'][serials.indexOf(serial)])});
  const rows=[...job.results,{serial:'DEVICE0004',status:'error',message:'=unsafe, "quoted"'}];
  const {data,errors}=Papa.parse(findMyCsvFor(rows),{header:true});
  assert.deepEqual(errors,[]);
  assert.deepEqual(data.map(r=>r.find_my_status),['On','Confirmed OFF via GSX','Unavailable','Not checked']);
  assert.deepEqual(data.map(r=>r.lookup_status),['complete','complete','unavailable','error']);
  assert.equal(data[0].checked_at_utc,checkedAt);
  assert.equal(data[3].checked_at_utc,'');
  assert.equal(data[3].details,'\'=unsafe, "quoted"');
  assert.equal(Object.hasOwn(data[0],'report_date'),false);
  assert.equal(findMyDownload(rows).name,'Find My - Results.csv');
});

test('Find My batches preserve partial results and stop after expiry or cancellation',async()=>{
  let calls=0;
  const expired=await checkFindMyBatch(serials,{lookup:async serial=>{
    calls++;if(calls===1)return result(serial,'not_flagged');
    throw Object.assign(new Error('Reconnect GSX.'),{code:'SESSION_EXPIRED'});
  }});
  assert.equal(calls,2);
  assert.deepEqual(expired.results.map(r=>r.status),['complete','error','not_processed']);
  let cancelled=false;
  const stopped=await checkFindMyBatch(serials,{isCancelled:()=>cancelled,lookup:async serial=>{
    cancelled=true;return result(serial,'on');
  }});
  assert.deepEqual(stopped.results.map(r=>r.status),['complete','cancelled','cancelled']);
});

test('Find My batches reject mismatched serials, missing timestamps and unrecognised status values',async()=>{
  const invalid=[result('OTHER00000','not_flagged'),{serial:serials[1],findMyStatus:'not_flagged'},result(serials[2],false)];
  const job=await checkFindMyBatch(serials,{lookup:async serial=>invalid[serials.indexOf(serial)]});
  assert.deepEqual(job.results.map(r=>r.status),['error','error','error']);
  const {data}=Papa.parse(findMyCsvFor(job.results),{header:true});
  assert.ok(data.every(r=>r.find_my_status==='Not checked'));
});

test('recognised GSX responses without a Find My warning use the off label; incomplete responses remain unavailable',()=>{
  const actions={repairId:{create:true,update:false}};
  const description='Find My Device is active. Find My Device must be turned off for non-accessory repairs. See OP1395 for details.';
  assert.deepEqual(findMyFromEligibility({actions,messages:[{code:'WARNING',description,severity:'INFO'}]}),{findMyStatus:'on',message:description});
  assert.equal(findMyFromEligibility({actions}).findMyStatus,'not_flagged');
  assert.equal(findMyFromEligibility({actions,messages:[]}).message,'GSX returned no active Find My warning.');
  for(const body of [null,{}, {activationDetails:{unlocked:true}}, {actions,messages:'bad'},
    {actions,messages:[{description:'Find My status is unavailable',severity:'INFO'}]},
    {actions,errors:[{message:'No access'}]}, {actions,messages:[{description:'Lookup failed',severity:'ERROR'}]}])
    assert.equal(findMyFromEligibility(body).findMyStatus,'unavailable');
});
