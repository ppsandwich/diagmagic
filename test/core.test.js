import test from 'node:test';
import assert from 'node:assert/strict';
import Papa from 'papaparse';
import { launchUrl, parseInput, csvFor, validateReport, filename, diagnosticTotals } from '../src/core.js';
const serial='G044D639LC';
const uuid='12345678-1234-1234-1234-123456789abc';

test('accepts a launch token but rejects arbitrary hosts and report links',()=>{
  assert.equal(new URL(launchUrl(uuid)).origin,'https://diagnostics.apple.com');
  const link=`https://diagnostics.apple.com/dc/sync/clientlogin/GSX?id=${encodeURIComponent(JSON.stringify({app:'GSX',token:uuid}))}`;
  assert.equal(launchUrl(link),launchUrl(uuid));
  for(const value of ['https://attacker.example/?token='+uuid,'https://diagnostics.apple.com/?serialNumber='+serial,'https://diagnostics.apple.com.attacker.example/dc/sync/clientlogin/GSX','https://user:pass@diagnostics.apple.com/dc/sync/clientlogin/GSX'])assert.throws(()=>launchUrl(value));
});
test('serial paste normalises, removes duplicates and rejects malformed values',()=>{
  assert.deepEqual(parseInput({text:`${serial.toLowerCase()}, ${serial}\nC02ABCDEFGHJ`}),{serials:[serial,'C02ABCDEFGHJ'],duplicates:1});
  assert.throws(()=>parseInput({text:'=HYPERLINK(1)'}));
  assert.throws(()=>parseInput({text:Array.from({length:101},(_,i)=>`A${String(i).padStart(9,'0')}`).join('\n')}));
});
test('CSV handles BOM, quoted commas, alternate headings, headerless files and column choice',()=>{
  assert.deepEqual(parseInput({text:`\uFEFFOwner,Serial Number\r\n"School, campus",${serial}`,format:'csv'}).serials,[serial]);
  assert.deepEqual(parseInput({text:`${serial}\nC02ABCDEFGHJ`,format:'csv'}).serials,[serial,'C02ABCDEFGHJ']);
  assert.equal(parseInput({text:`Asset,Device\n123,${serial}`,format:'csv'}).needsColumn,true);
  assert.deepEqual(parseInput({text:`Asset,Device\n123,${serial}`,format:'csv',column:1}).serials,[serial]);
  assert.throws(()=>parseInput({text:'Serial,Owner\n"unterminated,a',format:'csv'}));
});
test('filenames use Melbourne report date across UTC midnight and preserve required format',()=>{
  assert.equal(filename(serial,Date.parse('2026-11-30T16:00:00Z')),`${serial} - Diagnostics - 2026-12-01.pdf`);
});
test('CSV has one row per device, shared test columns and blank unreported results',()=>{
  const text=csvFor([{serial,status:'complete',date:'2026-11-30',timestamp:'2026-11-30T05:28:43.273Z',suiteId:'1796016638549',parts:[{name:'Battery',outcome:'PASS',sourceStatus:'NO_ISSUES'},{name:'Battery',outcome:'FAIL',sourceStatus:'ISSUES_FOUND'},{name:'Software',outcome:'FAIL',sourceStatus:'ISSUES_FOUND',details:'=unsafe, "quoted"'}]},
    {serial:'C02ABCDEFGHJ',status:'complete',date:'2026-12-01',parts:[{name:'Software',outcome:'PASS',sourceStatus:'NO_ISSUES'},{name:'Camera',outcome:'PASS',sourceStatus:'NO_ISSUES'}]},
    {serial:'MISSING000',status:'no_report',message:'=unsafe, "quoted"'}]);
  const {data,meta,errors}=Papa.parse(text,{header:true});
  assert.deepEqual(errors,[]);
  assert.deepEqual(meta.fields.slice(0,10),['serial_number','Diagnostic results','Battery health','Cycle count','Diagnostic notes','report_date','Battery','Battery (2)','Software','Camera']);
  assert.equal(data.length,3);
  assert.equal(data[0].serial_number,serial);assert.equal(data[0].report_date,'2026-11-30');
  assert.equal(data[0]['Diagnostic results'],'1 passed, 0 warnings, 1 failed');
  assert.equal(data[1]['Diagnostic results'],'1 passed, 0 warnings, 0 failed');
  assert.equal(data[2]['Diagnostic results'],'');
  assert.equal(data[0].Battery,'PASS');assert.equal(data[0]['Battery (2)'],'FAIL');assert.equal(data[0].Software,'FAIL');assert.equal(data[0].Camera,'');
  assert.match(data[0].source_status,/Battery \(2\): ISSUES_FOUND/);
  assert.equal(data[0].details,'Software: =unsafe, "quoted"');
  assert.equal(data[1].Software,'PASS');assert.equal(data[1].Battery,'');assert.equal(data[1].Camera,'PASS');
  assert.equal(data[2].export_status,'no_report');assert.equal(data[2].report_date,'');assert.equal(data[2].Software,'');
  assert.equal(data[2].details,'\'=unsafe, "quoted"');
});
test('CSV keeps distinct columns when test names collide with metadata or numbered tests',()=>{
  const parts=['Battery','Battery','Battery (2)','serial_number','Diagnostic results','Battery health','Cycle count','Diagnostic notes'].map((name,i)=>({name,outcome:i===2?'FAIL':'PASS'}));
  const {data,meta}=Papa.parse(csvFor([{serial,status:'complete',date:'2026-11-30',parts}]),{header:true});
  assert.equal(new Set(meta.fields).size,meta.fields.length);
  assert.equal(data[0].serial_number,serial);
  assert.deepEqual(meta.fields.slice(6,14).map(name=>data[0][name]),['PASS','PASS','FAIL','PASS','PASS','PASS','PASS','PASS']);
  assert.equal(data[0]['Diagnostic results'],'7 passed, 0 warnings, 1 failed');
});
test('CSV preserves sub-test notes and None, leaving failed exports blank',()=>{
  const results=[
    {serial,status:'complete',parts:[],diagnosticNotes:'Error: Camera, Fan - Warning: Combined Battery Test'},
    {serial,status:'complete',parts:[],diagnosticNotes:'None'},
    ...['error','no_report','cancelled'].map(status=>({serial,status,diagnosticNotes:'None'}))
  ];
  const {data,errors}=Papa.parse(csvFor(results),{header:true});
  assert.deepEqual(errors,[]);
  assert.deepEqual(data.map(row=>row['Diagnostic notes']),['Error: Camera, Fan - Warning: Combined Battery Test','None','','','']);
});
test('CSV exports battery readings, preserves zero and leaves missing or unsuccessful readings blank',()=>{
  const results=[
    {serial,status:'complete',parts:[],batteryHealth:'85%',cycleCount:140},
    {serial,status:'complete',parts:[],batteryHealth:'100%',cycleCount:0},
    {serial,status:'complete',parts:[]},
    ...['error','no_report','cancelled','not_processed'].map(status=>({serial,status,batteryHealth:'85%',cycleCount:140}))
  ];
  const {data,errors}=Papa.parse(csvFor(results),{header:true});
  assert.deepEqual(errors,[]);
  assert.deepEqual(data.map(row=>[row['Battery health'],row['Cycle count']]),[['85%','140'],['100%','0'],['',''],['',''],['',''],['',''],['','']]);
});
test('CSV summary counts repeated results and explicit warnings, excluding Power Port and Software only',()=>{
  const parts=[
    {name:'Battery',outcome:'PASS'},{name:'Battery',outcome:'FAIL'},
    {name:'Camera',outcome:'WARNING'},{name:'Display',outcome:'WARN'},
    ...['Power Port','Software','  POWER   PORT  ',' software '].flatMap(name=>['PASS','WARNING','FAIL'].map(outcome=>({name,outcome}))),
    {name:'Power',outcome:'PASS'}
  ];
  const {data,errors}=Papa.parse(csvFor([{serial,status:'complete',parts}]),{header:true});
  assert.deepEqual(errors,[]);
  assert.equal(data[0]['Diagnostic results'],'2 passed, 2 warnings, 1 failed');
  assert.deepEqual(diagnosticTotals(parts),{passed:2,warnings:2,failed:1,categories:5});
  assert.equal(data[0]['Power Port'],'PASS');assert.equal(data[0]['Power Port (2)'],'WARNING');
  assert.equal(data[0]['Software (3)'],'FAIL');
});
test('CSV summary leaves unsuccessful devices blank and shows zero counts for excluded-only reports',()=>{
  const results=['no_report','error','cancelled','not_processed'].map(status=>({serial,status}));
  results.push({serial,status:'complete',parts:[{name:'Software',outcome:'FAIL'},{name:'Power Port',outcome:'PASS'}]});
  const {data}=Papa.parse(csvFor(results),{header:true});
  assert.deepEqual(data.map(row=>row['Diagnostic results']),['','','','','0 passed, 0 warnings, 0 failed']);
  assert.deepEqual(diagnosticTotals(results.at(-1).parts),{passed:0,warnings:0,failed:0,categories:0});
});
test('schema mismatch never becomes a pass result',()=>{
  const body={deviceInfo:{serialNumber:serial},results:{date:1796016523273,categoryListWithNoIssues:['Battery'],categoryAndIssues:[]}};
  assert.equal(validateReport(body,serial),body);
  assert.throws(()=>validateReport(body,'OTHERDEVICE'));
  assert.throws(()=>validateReport({...body,results:{...body.results,date:null}},serial));
  assert.throws(()=>validateReport({...body,results:{...body.results,categoryAndIssues:null}},serial));
});
