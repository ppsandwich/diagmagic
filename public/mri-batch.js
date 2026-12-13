function validateRun(run,serial) {
  if (!run || run.serial !== serial || run.status !== 'ready' ||
      typeof run.sessionId !== 'string' || !run.sessionId ||
      typeof run.suiteId !== 'string' || !run.suiteId ||
      !Number.isFinite(Date.parse(run.requestedAt)))
    throw new Error('AST’s acknowledgement could not be matched to this device. Check AST before starting another MRI.');
  return run;
}

// MRI ready means AST accepted the launch, not that the test has completed.
// Never retry a start request automatically or wait for the device to connect.
export async function runMriBatch(serials,{start,onProgress=()=>{},isCancelled=()=>false}) {
  const job={total:serials.length,finished:0,current:null,status:'running',cancelled:false,
    results:serials.map(serial=>({serial,status:'pending',message:'Waiting to submit MRI.'}))};
  let stopReason;
  onProgress(job);
  for (let index=0;index<serials.length;index++) {
    const serial=serials[index];
    job.cancelled=isCancelled();
    if (job.cancelled || stopReason) {
      job.results[index]={serial,status:job.cancelled?'cancelled':'not_processed',code:stopReason?.code,
        message:job.cancelled?'MRI was not submitted because the batch was cancelled.':stopReason.message};
    } else {
      job.current=serial;
      job.results[index]={serial,status:'starting',message:'Submitting MRI to AST…'};onProgress(job);
      try {
        job.results[index]=validateRun(await start(serial),serial);
      } catch (error) {
        job.results[index]={serial,status:'error',code:error.code,message:error.message};
        if (['SESSION_EXPIRED','RATE_LIMIT'].includes(error.code))stopReason={code:error.code,message:error.message};
      }
    }
    job.finished++;onProgress(job);
  }
  job.current=null;job.cancelled=isCancelled();job.status=job.cancelled?'cancelled':'finished';
  onProgress(job);return job;
}
