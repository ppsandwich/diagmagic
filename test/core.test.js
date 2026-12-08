import test from 'node:test';
import assert from 'node:assert/strict';
import Papa from 'papaparse';
import { launchUrl, parseInput, csvFor, validateReport, filename } from '../src/core.js';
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
  assert.deepEqual(meta.fields.slice(0,6),['serial_number','report_date','Battery','Battery (2)','Software','Camera']);
  assert.equal(data.length,3);
  assert.equal(data[0].serial_number,serial);assert.equal(data[0].report_date,'2026-11-30');
  assert.equal(data[0].Battery,'PASS');assert.equal(data[0]['Battery (2)'],'FAIL');assert.equal(data[0].Software,'FAIL');assert.equal(data[0].Camera,'');
  assert.match(data[0].source_status,/Battery \(2\): ISSUES_FOUND/);
  assert.equal(data[0].details,'Software: =unsafe, "quoted"');
  assert.equal(data[1].Software,'PASS');assert.equal(data[1].Battery,'');assert.equal(data[1].Camera,'PASS');
  assert.equal(data[2].export_status,'no_report');assert.equal(data[2].report_date,'');assert.equal(data[2].Software,'');
  assert.equal(data[2].details,'\'=unsafe, "quoted"');
});
test('CSV keeps distinct columns when test names collide with metadata or numbered tests',()=>{
  const parts=['Battery','Battery','Battery (2)','serial_number'].map((name,i)=>({name,outcome:i===2?'FAIL':'PASS'}));
  const {data,meta}=Papa.parse(csvFor([{serial,status:'complete',date:'2026-11-30',parts}]),{header:true});
  assert.equal(new Set(meta.fields).size,meta.fields.length);
  assert.equal(data[0].serial_number,serial);
  assert.deepEqual(meta.fields.slice(2,6).map(name=>data[0][name]),['PASS','PASS','FAIL','PASS']);
});
test('schema mismatch never becomes a pass result',()=>{
  const body={deviceInfo:{serialNumber:serial},results:{date:1796016523273,categoryListWithNoIssues:['Battery'],categoryAndIssues:[]}};
  assert.equal(validateReport(body,serial),body);
  assert.throws(()=>validateReport(body,'OTHERDEVICE'));
  assert.throws(()=>validateReport({...body,results:{...body.results,date:null}},serial));
  assert.throws(()=>validateReport({...body,results:{...body.results,categoryAndIssues:null}},serial));
});
