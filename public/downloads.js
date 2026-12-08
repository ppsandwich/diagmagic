import { zipSync } from 'fflate';
import { csvFor } from '../src/core.js';
import { findMyCsvFor } from '../src/find-my.js';
export function reportDownload(results){
  const complete=results.filter(r=>r.status==='complete');
  if(!complete.length)return null;
  if(complete.length===1)return {data:complete[0].pdf,type:'application/pdf',name:complete[0].filename};
  return {data:zipSync(Object.fromEntries(complete.map(r=>[r.filename,r.pdf])),{level:0}),type:'application/zip',name:'Diagnostics - Reports.zip'};
}
export function csvDownload(results){return {data:csvFor(results),type:'text/csv;charset=utf-8',name:'Diagnostics - Results.csv'};}
export function findMyDownload(results){return {data:findMyCsvFor(results),type:'text/csv;charset=utf-8',name:'Find My - Results.csv'};}
