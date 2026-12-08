import Papa from 'papaparse';

export const FIND_MY_LABELS = Object.freeze({on:'On',not_flagged:'Not flagged',unavailable:'Unavailable'});

export function findMyFromEligibility(body) {
  const unavailable={findMyStatus:'unavailable',message:'GSX did not return a recognised eligibility result. Find My status could not be determined.'};
  if (!body || body.errors || (body.messages!==undefined && !Array.isArray(body.messages))) return unavailable;
  const messages=body.messages || [];
  if (messages.some(m=>!m || typeof m.description!=='string')) return unavailable;
  // This exact warning was observed in GSX on 8 December 2026. Do not infer
  // status from carrier unlocked, repairModeEnabled, DEP or diagnostic results.
  const active=messages.find(m=>/^Find My Device is active\./i.test(m.description.trim()));
  if (active) return {findMyStatus:'on',message:active.description};
  if (messages.some(m=>/find\s*my|activation\s*lock/i.test(m.description) || m.severity==='ERROR')) return unavailable;
  const action=body.actions?.repairId;
  if (typeof action?.create!=='boolean' || typeof action?.update!=='boolean') return unavailable;
  return {findMyStatus:'not_flagged',message:'GSX returned no active Find My warning. This is not an explicit confirmation that Find My is off.'};
}

// Find My is independent of diagnostic pass/fail and carrier unlock status.
// A missing value must never become an Off result.
export function validateFindMyResult(result, serial) {
  if (!result || result.serial !== serial ||
      !Object.hasOwn(FIND_MY_LABELS, result.findMyStatus) ||
      typeof result.checkedAt !== 'string' || !Number.isFinite(Date.parse(result.checkedAt))) {
    throw new Error('The Find My response could not be matched to this device.');
  }
  return result;
}

export function findMyCsvFor(results) {
  const fields = ['serial_number','find_my_status','checked_at_utc','lookup_status','details'];
  const data = results.map(result => [
    result.serial,
    result.status === 'complete' ? FIND_MY_LABELS[result.findMyStatus] || 'Unavailable' : 'Not checked',
    result.checkedAt || '',
    result.status === 'complete' && result.findMyStatus === 'unavailable' ? 'unavailable' : result.status,
    result.message || ''
  ]);
  return '\uFEFF' + Papa.unparse({fields,data},{newline:'\r\n',escapeFormulae:true});
}
