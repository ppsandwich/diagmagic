import { parseInput, diagnosticTotals } from '../src/core.js';
import { collectBatch } from './batch.js';
import { reportDownload, csvDownload, findMyDownload } from './downloads.js';
import { checkFindMyBatch } from './find-my-batch.js';
import { FIND_MY_LABELS } from '../src/find-my.js';
import { runMriBatch } from './mri-batch.js';
const $=id=>document.getElementById(id);
let connected=false,busy=false,format='paste',csvText='',parsed=null,parseVersion=0;
let sessionToken=null,expiresAt=0,cancelled=false;
let gsxConnected=false,gsxSessionToken=null,gsxExpiresAt=0,findMyCancelled=false;
let mriCancelled=false;
const objectUrls=new Map();
function fileUrl(key,file){if(!objectUrls.has(key))objectUrls.set(key,URL.createObjectURL(new Blob([file.data],{type:file.type})));return objectUrls.get(key);}
async function api(path,options={}) {
  const response=await fetch(path,{...options,headers:{'Content-Type':'application/json','X-Diagnostics-Request':'diagnostics-desk',...options.headers}});
  let data;try{data=await response.json();}catch{throw new Error('The server could not finish this request. Try the device again separately.');}
  if(!response.ok) {const error=new Error(data.error?.message||'The request could not finish.');error.code=data.error?.code;throw error;}
  return data;
}
function notice(message=''){$('notice').textContent=message;$('notice').hidden=!message;}
function controls(){
  $('run').disabled=!connected||busy||!parsed?.serials?.length;
  $('mri-run').disabled=!connected||busy||!parsed?.serials?.length;
  $('connect').disabled=busy;
  $('credential').disabled=busy;
  $('disconnect').disabled=busy;
  $('serials').disabled=busy;$('csv-file').disabled=busy;$('csv-column').disabled=busy;
  $('paste-tab').disabled=busy;$('csv-tab').disabled=busy;
  $('session-state').textContent=connected?'Diagnostics connected':'Diagnostics not connected';
  $('session-state').classList.toggle('connected',connected);
  $('connect-form').hidden=connected&&gsxConnected;$('disconnect').hidden=!connected&&!gsxConnected;
  $('find-my-run').disabled=!gsxConnected||busy||!parsed?.serials?.length;
  $('diagnostics-connect').disabled=busy;$('diagnostics-credential').disabled=busy;
  $('gsx-session-state').textContent=gsxConnected?'GSX connected':'GSX not connected';
  $('gsx-session-state').classList.toggle('connected',gsxConnected);
  $('diagnostics-fallback').hidden=connected;
}
function setTab(next){
  format=next;
  for(const [name,value] of [['paste','paste'],['csv','csv']]){
    const selected=value===next;$(`${name}-tab`).setAttribute('aria-selected',String(selected));$(`${name}-tab`).tabIndex=selected?0:-1;$(`${name}-panel`).hidden=!selected;
  }
  void parse();
}
for(const [tab,next] of [['paste-tab','paste'],['csv-tab','csv']]) {
  $(tab).addEventListener('click',()=>setTab(next));
  $(tab).addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const target=event.key==='Home'?'paste':event.key==='End'?'csv':next==='paste'?'csv':'paste';setTab(target);$(`${target}-tab`).focus();}});
}
async function parse(){
  const version=++parseVersion;parsed=null;controls();
  const text=format==='csv'?csvText:$('serials').value;
  if(!text.trim()){$('input-feedback').textContent='';return;}
  try{
    const column=format==='csv'&&!$('column-wrap').hidden?Number($('csv-column').value):undefined;
    const result=parseInput({text,format,column});
    if(version!==parseVersion)return;
    if(result.needsColumn){
      const placeholder=new Option('Choose a column…','',true,true);placeholder.disabled=true;
      $('csv-column').replaceChildren(placeholder,...result.columns.map((label,i)=>new Option(label||`Column ${i+1}`,String(i))));
      $('column-wrap').hidden=false;$('input-feedback').textContent='Choose the serial number column.';return;
    }
    parsed=result;
    $('input-feedback').textContent=`${result.serials.length} unique device${result.serials.length===1?'':'s'}${result.duplicates?` · ${result.duplicates} duplicate${result.duplicates===1?'':'s'} removed`:''}`;
  }catch(error){if(version===parseVersion)$('input-feedback').textContent=error.message;}
  controls();
}
let debounce;
$('serials').addEventListener('input',()=>{clearTimeout(debounce);parseVersion++;parsed=null;controls();debounce=setTimeout(parse,250);});
$('csv-file').addEventListener('change',async()=>{
  const file=$('csv-file').files[0];csvText='';parsed=null;$('column-wrap').hidden=true;controls();
  if(!file)return;
  if(file.size>1_000_000){notice('Choose a CSV file smaller than 1 MB.');return;}
  try {csvText=await file.text();$('file-name').textContent=file.name;notice();await parse();}
  catch {notice('The file could not be read. Choose it again.');}
});
$('csv-column').addEventListener('change',parse);
$('connect-form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;
  notice();busy=true;controls();$('connect').textContent='Connecting services…';
  const credential=$('credential').value;$('credential').value='';
  // A new GSX account must never inherit a previous Diagnostics session.
  connected=false;sessionToken=null;expiresAt=0;
  gsxConnected=false;gsxSessionToken=null;gsxExpiresAt=0;controls();
  try{
    const sessions=await api('/api/connect-all',{method:'POST',body:JSON.stringify({credential})});
    gsxSessionToken=sessions.gsx.sessionToken;gsxExpiresAt=sessions.gsx.expiresAt;gsxConnected=true;
    if(sessions.diagnostics.connected){
      sessionToken=sessions.diagnostics.sessionToken;expiresAt=sessions.diagnostics.expiresAt;connected=true;
      $('diagnostics-fallback').open=false;
    }else{
      $('diagnostics-fallback').open=true;notice(sessions.diagnostics.error.message);
    }
  }
  catch(error){notice(error.message);}
  finally{busy=false;$('connect').textContent='Connect services';controls();}
});
$('disconnect').addEventListener('click',()=>{
  connected=false;sessionToken=null;expiresAt=0;
  gsxConnected=false;gsxSessionToken=null;gsxExpiresAt=0;
  $('credential').value='';$('diagnostics-credential').value='';$('diagnostics-fallback').open=false;
  resetResults();resetFindMy();resetMri();notice();controls();
});
function resetResults(){
  for(const [key,url] of objectUrls){if(key==='find-my-csv')continue;URL.revokeObjectURL(url);objectUrls.delete(key);}
  $('results-body').replaceChildren();$('table-wrap').hidden=true;$('empty-state').hidden=false;
  for(const name of ['download-csv','download-pdfs','progress-wrap','cancel','export-note'])$(name).hidden=true;
  for(const name of ['download-csv','download-pdfs'])$(name).removeAttribute('href');
}
$('run').addEventListener('click',async()=>{
  if(!parsed?.serials?.length||busy)return;
  if(!sessionToken||Date.now()>=expiresAt){connected=false;sessionToken=null;notice('Your session expired. Connect again before collecting reports.');controls();return;}
  notice();busy=true;cancelled=false;controls();resetResults();$('run').textContent='Collecting…';
  try{
    await collectBatch([...parsed.serials],{
      getReport:async serial=>{
        const data=await api('/api/report',{method:'POST',body:JSON.stringify({serial,sessionToken})});
        sessionToken=data.sessionToken;expiresAt=data.expiresAt;return data.report;
      },
      onProgress:renderJob,isCancelled:()=>cancelled
    });
  }catch(error){notice(error.message);}
  finally{busy=false;$('run').textContent='Collect reports';controls();}
});
$('cancel').addEventListener('click',()=>{
  cancelled=true;$('cancel').disabled=true;$('cancel').textContent='Finishing current device…';
});
window.addEventListener('pagehide',()=>{sessionToken=null;connected=false;gsxSessionToken=null;gsxConnected=false;});
window.addEventListener('pageshow',()=>controls());
function cell(text,className){const td=document.createElement('td');td.textContent=text;if(className)td.className=className;return td;}
// Batch results are final when added. Keep existing rows (and keyboard focus)
// intact while appending each newly completed device.
function appendResults(id,results,renderRow){
  const body=$(id);
  for(const result of results.slice(body.children.length))body.append(renderRow(result));
}
function renderJob(job){
  busy=job.status==='running';controls();$('run').textContent=busy?'Collecting…':'Collect reports';
  $('empty-state').hidden=true;$('progress-wrap').hidden=false;$('table-wrap').hidden=!job.results.length;
  $('progress').max=job.total;$('progress').value=job.finished;$('progress-count').textContent=`${job.finished} / ${job.total}`;
  const completed=job.results.filter(r=>r.status==='complete');
  $('progress-label').textContent=busy?(job.current?`Collecting ${job.current}…`:'Starting batch…'):`${completed.length} report${completed.length===1?'':'s'} ready${job.cancelled?' · batch cancelled':''}${job.results.length>completed.length?` · ${job.results.length-completed.length} not exported`:''}`;
  $('cancel').hidden=!busy;$('cancel').disabled=job.cancelled;$('cancel').textContent=job.cancelled?'Finishing current device…':'Cancel remaining';
  appendResults('results-body',job.results,result=>{
    const tr=document.createElement('tr');tr.append(cell(result.serial,'serial-cell'),cell(result.date||'—'));
    const outcome=cell(''),badge=document.createElement('span');badge.className='badge';
    if(result.status==='complete'){
      const totals=diagnosticTotals(result.parts),issues=totals.failed+totals.warnings;
      badge.textContent=issues?`${issues} categor${issues===1?'y':'ies'} with issues`:'No issues found';if(issues)badge.classList.add('issue');
      outcome.append(badge);const detail=document.createElement('span');detail.className='result-detail';detail.textContent=`${totals.passed} passed · ${totals.categories} categories`;outcome.append(detail);
    }else{badge.classList.add('error');badge.textContent=({no_report:'No report',cancelled:'Cancelled',not_processed:'Not processed',error:'Could not export'})[result.status]||result.status;outcome.append(badge);const detail=document.createElement('span');detail.className='result-detail';detail.textContent=result.message;outcome.append(detail);}
    tr.append(outcome);const download=cell('');
    if(result.status==='complete'){const a=document.createElement('a');a.href=fileUrl(result.serial,{data:result.pdf,type:'application/pdf'});a.className='pdf-link';a.textContent='Download PDF';a.download=result.filename;download.append(a);}else download.textContent='—';
    tr.append(download);return tr;
  });
  $('download-csv').hidden=busy||!job.results.length;
  if(!busy&&job.results.length){const file=csvDownload(job.results);$('download-csv').href=fileUrl('csv',file);$('download-csv').download=file.name;}
  $('download-pdfs').hidden=busy||!completed.length;
  if(!busy&&completed.length){const file=reportDownload(job.results);$('download-pdfs').href=fileUrl('reports',file);$('download-pdfs').download=file.name;}
  $('download-pdfs').textContent=completed.length>1?`Download ${completed.length} PDFs (ZIP)`:'Download PDF';
  $('export-note').hidden=busy||!job.results.length;
  if(!busy&&job.results.some(r=>r.code==='SESSION_EXPIRED')){connected=false;notice('Your Apple session expired. Download any completed results, then sign in again and copy a fresh Diagnostics request.');controls();}
}
function resetFindMy(){
  const url=objectUrls.get('find-my-csv');if(url)URL.revokeObjectURL(url);objectUrls.delete('find-my-csv');
  $('find-my-body').replaceChildren();$('find-my-empty').hidden=false;
  for(const id of ['find-my-table-wrap','find-my-progress-wrap','find-my-cancel','find-my-download'])$(id).hidden=true;
  $('find-my-download').removeAttribute('href');
}
$('diagnostics-connect-form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;
  notice();busy=true;controls();$('diagnostics-connect').textContent='Connecting…';
  const credential=$('diagnostics-credential').value;$('diagnostics-credential').value='';
  try{
    const session=await api('/api/connect',{method:'POST',body:JSON.stringify({credential})});
    sessionToken=session.sessionToken;expiresAt=session.expiresAt;connected=true;$('diagnostics-fallback').open=false;
  }catch(error){notice(error.message);}
  finally{busy=false;$('diagnostics-connect').textContent='Connect Diagnostics';controls();}
});
$('find-my-run').addEventListener('click',async()=>{
  if(!parsed?.serials?.length||busy)return;
  if(!gsxSessionToken||Date.now()>=gsxExpiresAt){gsxConnected=false;gsxSessionToken=null;notice('Your GSX session expired. Connect services again before checking Find My.');controls();return;}
  notice();busy=true;findMyCancelled=false;controls();resetFindMy();$('find-my-run').textContent='Checking…';
  try{
    await checkFindMyBatch([...parsed.serials],{
      lookup:async serial=>{
        const data=await api('/api/find-my',{method:'POST',body:JSON.stringify({serial,sessionToken:gsxSessionToken})});
        gsxSessionToken=data.sessionToken;gsxExpiresAt=data.expiresAt;return data.result;
      },onProgress:renderFindMy,isCancelled:()=>findMyCancelled
    });
  }catch(error){notice(error.message);}
  finally{busy=false;$('find-my-run').textContent='Check Find My';controls();}
});
$('find-my-cancel').addEventListener('click',()=>{
  findMyCancelled=true;$('find-my-cancel').disabled=true;$('find-my-cancel').textContent='Finishing current device…';
});
const checkedDate=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',dateStyle:'medium',timeStyle:'short'});
function renderFindMy(job){
  const running=job.status==='running';busy=running;controls();
  $('find-my-run').textContent=running?'Checking…':'Check Find My';
  $('find-my-empty').hidden=true;$('find-my-progress-wrap').hidden=false;$('find-my-table-wrap').hidden=!job.results.length;
  $('find-my-progress').max=job.total;$('find-my-progress').value=job.finished;
  $('find-my-progress-count').textContent=`${job.finished} / ${job.total}`;
  const confirmed=job.results.filter(r=>r.status==='complete'&&r.findMyStatus!=='unavailable').length;
  $('find-my-progress-label').textContent=running?(job.current?`Checking ${job.current}…`:'Starting checks…'):
    `${confirmed} check${confirmed===1?'':'s'} returned a result${job.results.length>confirmed?` · ${job.results.length-confirmed} unavailable or not checked`:''}${job.cancelled?' · batch cancelled':''}`;
  $('find-my-cancel').hidden=!running;$('find-my-cancel').disabled=findMyCancelled;
  $('find-my-cancel').textContent=findMyCancelled?'Finishing current device…':'Cancel remaining';
  appendResults('find-my-body',job.results,result=>{
    const tr=document.createElement('tr'),status=cell(''),badge=document.createElement('span');
    badge.className='badge';badge.textContent=result.status==='complete'?FIND_MY_LABELS[result.findMyStatus]:'Not checked';
    badge.classList.add(result.status!=='complete'?'error':result.findMyStatus==='on'?'issue':'neutral');status.append(badge);
    const detail=result.status==='complete'?result.message:({cancelled:'Cancelled. ',not_processed:'Not processed. ',error:'Check failed. '}[result.status]||'')+(result.message||'');
    tr.append(cell(result.serial,'serial-cell'),status,cell(result.checkedAt?checkedDate.format(new Date(result.checkedAt)):'—'),cell(detail));return tr;
  });
  $('find-my-download').hidden=running||!job.results.length;
  if(!running&&job.results.length){const file=findMyDownload(job.results);$('find-my-download').href=fileUrl('find-my-csv',file);$('find-my-download').download=file.name;}
  if(!running&&job.results.some(r=>r.code==='SESSION_EXPIRED')){
    gsxConnected=false;gsxSessionToken=null;notice('Your GSX session expired. Download the Find My results, then connect services again to check the remaining devices.');controls();
  }
}
function resetMri(){
  $('mri-body').replaceChildren();$('mri-empty').hidden=false;
  for(const id of ['mri-table-wrap','mri-progress-wrap','mri-cancel'])$(id).hidden=true;
}
$('mri-run').addEventListener('click',async()=>{
  if(!parsed?.serials?.length||busy)return;
  if(!sessionToken||Date.now()>=expiresAt){connected=false;sessionToken=null;notice('Your Diagnostics session expired. Connect again before running MRI.');controls();return;}
  notice();busy=true;mriCancelled=false;resetMri();controls();
  try{
    const request=async(path,body)=>{
      try{
        const data=await api(path,{method:'POST',body:JSON.stringify({...body,sessionToken})});
        sessionToken=data.sessionToken;expiresAt=data.expiresAt;return data.run;
      }catch(error){
        if(!error.code)error.message='The MRI request could not be confirmed. Check AST before submitting this serial again.';
        throw error;
      }
    };
    await runMriBatch([...parsed.serials],{
      start:serial=>request('/api/mri-start',{serial}),
      onProgress:renderMri,isCancelled:()=>mriCancelled
    });
  }catch(error){notice(error.message);}
  finally{busy=false;$('mri-run').textContent='Run MRI';controls();}
});
$('mri-cancel').addEventListener('click',()=>{
  mriCancelled=true;$('mri-cancel').disabled=true;$('mri-cancel').textContent='Finishing current request…';
});
function renderMri(job){
  const running=job.status==='running';busy=running;controls();
  $('mri-run').textContent=running?'Submitting MRI…':'Run MRI';
  $('mri-empty').hidden=true;$('mri-progress-wrap').hidden=false;$('mri-table-wrap').hidden=false;
  $('mri-progress').max=job.total;$('mri-progress').value=job.finished;
  $('mri-progress-count').textContent=`${job.finished} / ${job.total}`;
  const ready=job.results.filter(result=>result.status==='ready').length;
  $('mri-progress-label').textContent=running?(job.current?`${ready} MRI ready · submitting ${job.current}…`:'Starting MRI batch…'):
    `${ready} of ${job.total} MRI sessions ready${job.cancelled?' · batch cancelled':''}`;
  $('mri-cancel').hidden=!running;$('mri-cancel').disabled=mriCancelled;
  $('mri-cancel').textContent=mriCancelled?'Finishing current request…':'Cancel remaining';
  const labels={pending:'Waiting',starting:'Submitting MRI',ready:'MRI ready',
    error:'Check AST',cancelled:'Not submitted',not_processed:'Not submitted'};
  job.results.forEach((result,index)=>{
    let row=$('mri-body').children[index];
    if(!row){row=document.createElement('tr');row.append(cell(result.serial,'serial-cell'),cell(''),cell(''),cell(''));$('mri-body').append(row);}
    const badge=document.createElement('span');badge.className='badge';badge.textContent=labels[result.status];
    if(result.status==='error')badge.classList.add('error');
    else if(result.status!=='ready')badge.classList.add('neutral');
    row.children[1].replaceChildren(badge);
    row.children[2].textContent=result.requestedAt?checkedDate.format(new Date(result.requestedAt)):'—';
    row.children[3].textContent=result.message||'';
  });
  if(!running&&job.results.some(result=>result.code==='SESSION_EXPIRED')){
    connected=false;sessionToken=null;notice('Your Diagnostics session expired. Submitted MRI sessions remain in AST. Reconnect to submit the remaining devices.');controls();
  }
}
controls();
