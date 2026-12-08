export async function collectBatch(serials,{getReport,onProgress=()=>{},isCancelled=()=>false,maxBytes=64*1024*1024}){
  const job={total:serials.length,finished:0,current:null,status:'running',cancelled:false,results:[]};
  let bytes=0,stopReason;
  onProgress(job);
  for(const serial of serials){
    job.cancelled=isCancelled();
    if(job.cancelled||stopReason){
      job.results.push({serial,status:job.cancelled?'cancelled':'not_processed',code:stopReason?.code,message:job.cancelled?'Not exported because the batch was cancelled.':stopReason.message});
    }else{
      job.current=serial;onProgress(job);
      try{
        const report=await getReport(serial);
        if(report.serial!==serial||typeof report.pdfBase64!=='string')throw new Error('The report response did not match this device.');
        const pdf=Uint8Array.from(atob(report.pdfBase64),c=>c.charCodeAt(0));
        if(new TextDecoder().decode(pdf.subarray(0,5))!=='%PDF-')throw new Error('The report did not contain a valid PDF.');
        if(bytes+pdf.length>maxBytes){const error=new Error('This batch reached the browser download limit. Download completed reports and run the remaining devices as a new batch.');error.code='BATCH_MEMORY';throw error;}
        bytes+=pdf.length;
        const {pdfBase64,...rest}=report;job.results.push({...rest,pdf,status:'complete'});
      }catch(error){
        job.results.push({serial,status:error.code==='NO_REPORT'?'no_report':'error',code:error.code,message:error.message});
        if(['SESSION_EXPIRED','RATE_LIMIT','BATCH_MEMORY'].includes(error.code))stopReason={code:error.code,message:error.message};
      }
    }
    job.finished=job.results.length;onProgress(job);
  }
  job.current=null;job.cancelled=isCancelled();job.status=job.cancelled?'cancelled':'finished';onProgress(job);return job;
}
