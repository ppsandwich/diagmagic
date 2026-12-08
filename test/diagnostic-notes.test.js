import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnosticNotesFromDetails } from '../src/diagnostic-notes.js';

const serial='G044D639LC';
const strings={
  'test.prod{default}.3747.name':'Combined Battery Test',
  'test.prod{default}.5004.OsVersion.name':'Current OS Version',
  'test.prod{default}.2639.name':'Current Test',
  'test.prod{default}.100.name':'Generic Camera Test',
  'test.prod{5008|5010}.100.name':'Camera Test',
  'test.prod5008.200.name':'Fan Test',
  'test.prod5008.200.Left.name':'Left Fan Test',
  'diagnostic-details-page.input.audio-test-name.prod{default}.mic':'Microphone',
  'diagnostic-details-page.output.audio-test-name.prod5008.speaker':'Speaker'
};
const datum=(name,state,extra={})=>({instanceType:'SessionTestDatum',name,state,...extra});
const category=(name,data)=>({name:'category.'+name,data});
const details=categories=>({sessionSummary:{uutDevices:[{serialNumber:serial,device:{id:'5008'}}]},sessionSuiteDetailsCategories:categories});
const notes=categories=>diagnosticNotesFromDetails(details(categories),serial,strings);

test('notes list individual errors and warnings with readable product and identifier-specific labels',()=>{
  assert.equal(notes([category('camera',[datum('100','FAILED')]),category('fan',[datum('200','FAIL',{datumIdentifier:'Left'})]),
    category('batteryCondition',[datum('3747','WARNING')])]),'Error: Camera Test, Left Fan Test - Warning: Combined Battery Test');
});
test('Software and Power Port are excluded even when they contain failures or warnings',()=>{
  assert.equal(notes([category('software',[datum('5004.osVersion','WARNING')]),category('powerport',[datum('2639','FAILED')])]),'None');
  assert.equal(notes([category(' Software ',[datum('5004.osVersion','FAILED')]),category('POWER PORT',[datum('2639','WARNING')]),
    category('batteryCondition',[datum('3747','WARN')])]),'Error: None - Warning: Combined Battery Test');
});
test('passed, hidden and skipped tests produce None; one-sided issues retain both headings',()=>{
  assert.equal(notes([category('camera',[datum('100','PASSED'),datum('100','FAILED',{hidden:true}),datum('100','SKIPPED')])]),'None');
  assert.equal(notes([category('camera',[datum('100','FAILED'),datum('100','FAILED')])]),'Error: Camera Test - Warning: None');
});
test('audio components use their individual statuses and labels instead of a parent test name',()=>{
  assert.equal(notes([category('audio',[datum('audio','FAILED',{
    inputComponentStatus:[{key:'mic',value:'1'}],outputComponentStatus:[{key:'speaker',value:-1}]
  })])]),'Error: Microphone - Warning: Speaker');
});
test('unreadable details or unresolved issue names never silently become None',()=>{
  for(const categories of [null,[{name:'category.camera',data:null}],[category('camera',[datum('unknown','FAILED')])]])
    assert.throws(()=>notes(categories),{code:'NOTES_SCHEMA'});
});
test('localisation is case insensitive and falls back from an unknown identifier to the test name',()=>{
  assert.equal(notes([category('batteryCondition',[datum('3747','warning',{datumIdentifier:'Any'})])]),'Error: None - Warning: Combined Battery Test');
  const value=diagnosticNotesFromDetails(details([category('other',[datum('5004.osVersion','WARNING')])]),serial,strings);
  assert.equal(value,'Error: None - Warning: Current OS Version');
});
