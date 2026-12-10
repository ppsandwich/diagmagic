import { AppError } from './core.js';

// Matches the read query used by Diagnostics' External results tab. The legacy
// REST history endpoint only returns service-provider results.
export const EXTERNAL_HISTORY_QUERY = `query GetSessionSuiteStatusSummariesForDevice(
  $serialNumber: String, $pageSize: Int, $startTime: String, $filterValues: [String]
) {
  Batch100 {
    GetSuiteSummaries301(serialNumber: $serialNumber, pageSize: $pageSize,
      startTime: $startTime, filterType: "INCLUDE", filterKey: "channel", filterValues: $filterValues) {
      suiteSummaries {
        suiteResultsKey
        devices { serialNumber diagEventEndResult }
        consoleDetails { sessionID channelID }
        others { timeCreated timeModified }
      }
    }
  }
}`;

const states = {
  SUCCESS:'PASSED',FAILURE:'FAILED',WARNING:'WARNING',COMPLETED:'COMPLETED',
  CANCEL:'CANCELED',SUITE_IN_PROGRESS:'RUNNING',SUITE_QUEUED:'QUEUED',
  PENDING:'PENDING',ERRORED:'ERRORED',SKIPPED:'SKIPPED',UNKNOWN:'NONE'
};
const schemaError=()=>new AppError('HISTORY_SCHEMA','Apple’s external diagnostic history could not be verified. The latest report was not assumed.',502);

export function externalHistoryPage(data,serial) {
  const rows=data?.Batch100?.GetSuiteSummaries301?.suiteSummaries;
  if(!Array.isArray(rows) || rows.length>51)throw schemaError();
  const summaries=rows.map(row=>{
    const device=Array.isArray(row?.devices) && row.devices.find(d=>d?.serialNumber===serial);
    const sessionId=row?.consoleDetails?.sessionID;
    const sessionSuiteId=row?.suiteResultsKey;
    const rawDate=row?.others?.timeCreated;
    const timeCreated=typeof rawDate==='number' || (typeof rawDate==='string' && /^\d+$/.test(rawDate)) ? Number(rawDate) : NaN;
    if(!device || !Object.hasOwn(states,device.diagEventEndResult) ||
        typeof sessionId!=='string' || !sessionId || typeof sessionSuiteId!=='string' || !sessionSuiteId ||
        !Number.isSafeInteger(timeCreated) || timeCreated<=0)throw schemaError();
    return {sessionId,sessionSuiteId,suiteResultsKey:sessionSuiteId,
      sessionSuiteState:states[device.diagEventEndResult],timeCreated,channelID:row.consoleDetails.channelID};
  });
  // Fetch one extra record to detect another page. Never skip records tied at
  // the timestamp boundary, or silently trust an unexpectedly ordered page.
  if(summaries.some((row,i)=>i>0 && row.timeCreated>summaries[i-1].timeCreated))throw schemaError();
  if(summaries.length===51 && summaries[49].timeCreated===summaries[50].timeCreated)
    throw new AppError('HISTORY_INCOMPLETE','External diagnostic sessions share a pagination boundary. The latest report could not be safely confirmed.',502);
  return {rows:summaries.slice(0,50),canLoadMore:summaries.length===51};
}
