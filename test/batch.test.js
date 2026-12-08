import test from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';
import { collectBatch } from '../public/batch.js';
import { reportDownload, csvDownload } from '../public/downloads.js';
function report(serial){return {serial,date:'2026-11-30',timestamp:'2026-11-30T05:28:43.273Z',suiteId:'suite',filename:`${serial} - Diagnostics - 2026-11-30.pdf`,parts:[{name:'Battery',outcome:'PASS',sourceStatus:'NO_ISSUES'}],pdfBase64:Buffer.from('%PDF-1.4 '+serial).toString('base64')};}
test('client batch keeps partial results and produces correct ZIP and CSV downloads',async()=>{
  const job=await collectBatch(['G044D639LC','MISSING000','C02ABCDEFGHJ'],{getReport:async serial=>{if(serial==='MISSING000'){const error=new Error('No report');error.code='NO_REPORT';throw error;}return report(serial);}});
  assert.deepEqual(job.results.map(r=>r.status),['complete','no_report','complete']);
  const zip=reportDownload(job.results);assert.equal(zip.type,'application/zip');
  assert.deepEqual(Object.keys(unzipSync(zip.data)),['G044D639LC - Diagnostics - 2026-11-30.pdf','C02ABCDEFGHJ - Diagnostics - 2026-11-30.pdf']);
  assert.match(csvDownload(job.results).data,/MISSING000/);assert.match(csvDownload(job.results).data,/no_report/);
  assert.equal(reportDownload([job.results[0]]).type,'application/pdf');
});
test('cancel finishes the current device and never starts the next one',async()=>{
  let cancelled=false,calls=0;
  const job=await collectBatch(['G044D639LC','C02ABCDEFGHJ'],{isCancelled:()=>cancelled,getReport:async serial=>{calls++;cancelled=true;return report(serial);}});
  assert.equal(calls,1);assert.deepEqual(job.results.map(r=>r.status),['complete','cancelled']);
});
test('expiry stops further requests; memory limits preserve completed downloads',async()=>{
  let calls=0;
  const job=await collectBatch(['G044D639LC','C02ABCDEFGHJ'],{getReport:async()=>{calls++;const e=new Error('Expired');e.code='SESSION_EXPIRED';throw e;}});
  assert.equal(calls,1);assert.equal(job.results[1].status,'not_processed');
  const limited=await collectBatch(['G044D639LC','C02ABCDEFGHJ','THIRD00000'],{getReport:async serial=>report(serial),maxBytes:25});
  assert.deepEqual(limited.results.map(r=>r.status),['complete','error','not_processed']);assert.equal(limited.results[1].code,'BATCH_MEMORY');
});
