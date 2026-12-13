import Papa from 'papaparse';

export const MAX_DEVICES = 100;
export class AppError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
export function launchUrl(value) {
  const text = String(value || '').trim();
  let token;
  if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(text)) token = text;
  else {
    let url;
    try { url = new URL(text); } catch { throw new AppError('INVALID_SESSION', 'Paste the Diagnostics link copied from GSX, or its session token.'); }
    if(url.origin==='https://diagnostics.apple.com'&&url.pathname==='/'&&!url.search)
      throw new AppError('INVALID_SESSION','The Diagnostics home address contains no session token. Use the copied-request option: open Diagnostics, open Developer Tools → Network, reload, then copy whoami as cURL (bash).');
    if (url.origin !== 'https://diagnostics.apple.com' || url.pathname !== '/dc/sync/clientlogin/GSX' || url.username || url.password)
      throw new AppError('INVALID_SESSION', 'Use the Diagnostics launch link from GSX, not a report link.');
    let id;
    try { id = JSON.parse(url.searchParams.get('id')); } catch { /* handled below */ }
    if (id?.app !== 'GSX') throw new AppError('INVALID_SESSION', 'This is not a GSX Diagnostics launch link.');
    token = id.token;
  }
  if (typeof token !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token))
    throw new AppError('INVALID_SESSION', 'The Diagnostics session token is not valid. Copy a fresh link from GSX.');
  const url = new URL('https://diagnostics.apple.com/dc/sync/clientlogin/GSX');
  url.searchParams.set('id', JSON.stringify({ app: 'GSX', token }));
  return url.href;
}

export function normaliseSerials(values) {
  const seen = new Set(), serials = [], invalid = [];
  let duplicates = 0;
  for (const value of values) {
    const serial = String(value).trim().toUpperCase();
    if (!serial) continue;
    if (!/^[A-Z0-9]{8,14}$/.test(serial)) { invalid.push(serial.slice(0,80)); continue; }
    if (seen.has(serial)) { duplicates++; continue; }
    seen.add(serial); serials.push(serial);
  }
  if (invalid.length) throw new AppError('INVALID_SERIAL', `Check these serial numbers: ${invalid.slice(0,5).join(', ')}. Use 8–14 letters or numbers.`);
  if (!serials.length) throw new AppError('EMPTY_INPUT', 'Enter at least one serial number.');
  if (serials.length > MAX_DEVICES) throw new AppError('BATCH_LIMIT', `Use up to ${MAX_DEVICES} unique serial numbers per batch.`);
  return { serials, duplicates };
}

export function parseInput({ text = '', format = 'paste', column }) {
  if (typeof text !== 'string' || text.length > 1_000_000) throw new AppError('INPUT_LIMIT', 'Use a file smaller than 1 MB.');
  if (format !== 'csv') return normaliseSerials(text.split(/[\s,;]+/));
  const parsed = Papa.parse(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' });
  if (parsed.errors.some(e => e.code !== 'UndetectableDelimiter')) throw new AppError('CSV_INVALID', 'The CSV could not be read. Check its quotes and separators.');
  const rows = parsed.data;
  if (!rows.length) throw new AppError('EMPTY_INPUT', 'The CSV is empty.');
  const headings = rows[0].map(String);
  const serialColumn = headings.findIndex(s => /^(serial(number|no)?|sn)$/.test(s.toLowerCase().replace(/[^a-z]/g,'')));
  let index = column == null ? serialColumn : Number(column);
  let hasHeader = true;
  if (index < 0 && rows.every(r => r.length === 1) && /^[a-z0-9]{8,14}$/i.test(headings[0].trim())) { index = 0; hasHeader = false; }
  if (index < 0) return { columns: headings, needsColumn: true };
  if (!Number.isInteger(index) || index < 0 || index >= headings.length) throw new AppError('CSV_COLUMN', 'Choose the column containing serial numbers.');
  const selected = rows.slice(hasHeader ? 1 : 0);
  if (selected.some(row => row[index] == null)) throw new AppError('CSV_INVALID', 'Some CSV rows do not contain the selected column.');
  return normaliseSerials(selected.map(row => row[index]));
}

export function reportDate(timestamp, timeZone = 'Australia/Melbourne') {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) throw new AppError('REPORT_SCHEMA', 'Apple returned a report without a valid date.', 502);
  const parts = new Intl.DateTimeFormat('en-AU', { timeZone, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(date);
  const part = name => parts.find(p => p.type === name).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function filename(serial, timestamp) { return `${serial} - Diagnostics - ${reportDate(timestamp)}.pdf`; }

export function validateReport(body, serial) {
  if (!body || body.deviceInfo?.serialNumber?.toUpperCase() !== serial) throw new AppError('REPORT_SCHEMA', 'Apple returned a report for a different device or an unsupported response.', 502);
  const r = body.results;
  if (!r || typeof r.date !== 'number' || !Number.isFinite(r.date) || r.date <= 0 ||
      !Array.isArray(r.categoryListWithNoIssues) || !Array.isArray(r.categoryAndIssues) ||
      r.categoryListWithNoIssues.some(x => typeof x !== 'string') ||
      r.categoryAndIssues.some(x => typeof x?.key !== 'string' || !Array.isArray(x.value)))
    throw new AppError('REPORT_SCHEMA', 'Apple’s Customer report format has changed. No results were inferred.', 502);
  if (!r.categoryListWithNoIssues.length && !r.categoryAndIssues.length) throw new AppError('REPORT_EMPTY', 'The Customer report has no category results.', 502);
  reportDate(r.date);
  return body;
}

export function diagnosticTotals(parts) {
  const totals = {passed:0,warnings:0,failed:0,categories:0};
  for (const part of parts) {
    const name = part.name.trim().replace(/\s+/g,' ').toLowerCase();
    if (name === 'power port' || name === 'software') continue;
    totals.categories++;
    if (part.outcome === 'PASS') totals.passed++;
    else if (part.outcome === 'WARN' || part.outcome === 'WARNING') totals.warnings++;
    else if (part.outcome === 'FAIL') totals.failed++;
  }
  return totals;
}

export function csvFor(results) {
  const metadata = ['report_timestamp_utc','source_status','details','session_suite_id','export_status'];
  const columns = new Map();
  const usedNames = new Set(['serial_number','Diagnostic results','Battery health','Cycle count','Diagnostic notes','report_date',...metadata]);
  const rows = results.map(result => {
    const tests = new Map();
    if (result.status !== 'complete') return { result, tests };
    const counts = new Map();
    for (const part of result.parts) {
      const occurrence = (counts.get(part.name) || 0) + 1; counts.set(part.name, occurrence);
      const key = JSON.stringify([part.name, occurrence]);
      if (!columns.has(key)) {
        let suffix = occurrence;
        let label = occurrence === 1 ? part.name : `${part.name} (${occurrence})`;
        while (usedNames.has(label)) label = `${part.name} (${++suffix})`;
        usedNames.add(label);
        columns.set(key, label);
      }
      tests.set(key, part);
    }
    return { result, tests };
  });
  const fields = ['serial_number','Diagnostic results','Battery health','Cycle count','Diagnostic notes','report_date',...columns.values(),...metadata];
  const data = rows.map(({result, tests}) => {
    const complete = result.status === 'complete';
    const describe = property => [...tests].filter(([,part]) => part[property])
      .map(([key,part]) => `${columns.get(key)}: ${part[property]}`).join('\n');
    const totals = diagnosticTotals(tests.values());
    const summary = complete ? `${totals.passed} passed, ${totals.warnings} warnings, ${totals.failed} failed` : '';
    return [result.serial,summary,complete ? result.batteryHealth ?? '' : '',complete ? result.cycleCount ?? '' : '',
      complete ? result.diagnosticNotes ?? '' : '',complete ? result.date : '',
      ...[...columns.keys()].map(key => tests.get(key)?.outcome || ''),
      complete ? result.timestamp : '',describe('sourceStatus'),
      complete ? describe('details') : result.message || result.status,
      complete ? result.suiteId : '',result.status];
  });
  return '\uFEFF' + Papa.unparse({ fields, data }, { newline:'\r\n', escapeFormulae: true });
}

export function publicError(error) {
  return error instanceof AppError ? { code: error.code, message: error.message } :
    { code:'UPSTREAM_ERROR', message:'The request could not finish. Check your connection, then reconnect to GSX and try again.' };
}
