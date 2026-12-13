import test from 'node:test';
import assert from 'node:assert/strict';
import { runMriBatch } from '../public/mri-batch.js';

const ready=serial=>({serial,sessionId:'session-'+serial,suiteId:'1797204943948',status:'ready',requestedAt:'2026-12-14T00:00:00Z'});

test('MRI submits each serial once and reports readiness without waiting for test completion',async()=>{
  const started=[],updates=[];
  const job=await runMriBatch(['DEVICE0001','DEVICE0002'],{
    start:async serial=>{started.push(serial);return ready(serial);},
    onProgress:job=>updates.push(structuredClone(job))
  });
  assert.deepEqual(started,['DEVICE0001','DEVICE0002']);
  assert.ok(updates.some(job=>job.status==='running'&&job.results[0].status==='ready'&&job.results[1].status==='pending'));
  assert.deepEqual(job.results.map(run=>run.status),['ready','ready']);
  assert.equal(job.finished,2);
});

test('MRI rejects mismatched or missing launch acknowledgements',async()=>{
  for(const change of [{serial:'OTHER0001'},{suiteId:null},{sessionId:''},{requestedAt:'invalid'},{status:'running'}]){
    const job=await runMriBatch(['DEVICE0001'],{start:async serial=>({...ready(serial),...change})});
    assert.equal(job.results[0].status,'error');
    assert.match(job.results[0].message,/could not be matched/);
  }
});

test('MRI never retries an uncertain launch and continues with the next device',async()=>{
  const started=[];
  const job=await runMriBatch(['DEVICE0001','DEVICE0002'],{
    start:async serial=>{started.push(serial);if(serial==='DEVICE0001')throw new Error('Connection lost after sending start.');return ready(serial);}
  });
  assert.deepEqual(started,['DEVICE0001','DEVICE0002']);
  assert.equal(job.results[0].status,'error');assert.equal(job.results[1].status,'ready');
});

test('MRI cancellation finishes the current submission and never starts remaining devices',async()=>{
  let cancelled=false;const started=[];
  const job=await runMriBatch(['DEVICE0001','DEVICE0002'],{
    start:async serial=>{started.push(serial);cancelled=true;return ready(serial);},isCancelled:()=>cancelled
  });
  assert.deepEqual(started,['DEVICE0001']);
  assert.equal(job.status,'cancelled');
  assert.deepEqual(job.results.map(run=>run.status),['ready','cancelled']);
});

test('MRI expiry and rate limiting stop remaining submissions',async()=>{
  for(const code of ['SESSION_EXPIRED','RATE_LIMIT']){
    let starts=0;
    const job=await runMriBatch(['DEVICE0001','DEVICE0002'],{
      start:async()=>{starts++;throw Object.assign(new Error('Reconnect or wait.'),{code});}
    });
    assert.equal(starts,1);
    assert.deepEqual(job.results.map(run=>run.status),['error','not_processed']);
  }
});
