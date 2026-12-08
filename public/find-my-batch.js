import { validateFindMyResult } from '../src/find-my.js';

export async function checkFindMyBatch(serials,{lookup,onProgress=()=>{},isCancelled=()=>false}) {
  const job={total:serials.length,finished:0,current:null,status:'running',cancelled:false,results:[]};
  let stopReason;
  onProgress(job);
  for (const serial of serials) {
    job.cancelled=isCancelled();
    if (job.cancelled || stopReason) {
      job.results.push({serial,status:job.cancelled?'cancelled':'not_processed',
        code:stopReason?.code,message:job.cancelled?'Not checked because the batch was cancelled.':stopReason.message});
    } else {
      job.current=serial;onProgress(job);
      try {
        const result=validateFindMyResult(await lookup(serial),serial);
        job.results.push({...result,status:'complete'});
      } catch (error) {
        job.results.push({serial,status:'error',code:error.code,message:error.message});
        if (['SESSION_EXPIRED','RATE_LIMIT','GSX_ACCESS'].includes(error.code))
          stopReason={code:error.code,message:error.message};
      }
    }
    job.finished=job.results.length;onProgress(job);
  }
  job.current=null;job.cancelled=isCancelled();job.status=job.cancelled?'cancelled':'finished';
  onProgress(job);return job;
}
