import test from 'node:test';
import assert from 'node:assert/strict';
import { batteryFromDetails } from '../src/battery.js';

const serial='G044D639LC',suite={sessionId:'session',sessionSuiteId:'suite'};
// Structure verified against Apple's historical Battery Condition response.
const fixture=(values={})=>({
  sessionSummary:{sessionId:suite.sessionId,uutDevices:[{serialNumber:serial}]},
  sessionSuiteStatus:{sessionSuiteSummary:{sessionSuiteId:suite.sessionSuiteId}},
  sessionSuiteDetailsCategories:[
    {name:'category.other',data:[{instanceType:'SessionBatteryHealthDatum',cycleCount:999}]},
    {name:'category.batteryCondition',data:[
      {instanceType:'SessionTestDatum',state:'PASSED',testType:'Battery'},
      {instanceType:'SessionBatteryHealthDatum',state:'PASSED',type:'BATTERY_HEALTH_MAC',
        fullChargeCapacityPercentage:85,cycleCount:117,batteryChartState:'NORMAL',...values}
    ]}
  ]
});
const extract=details=>batteryFromDetails(details,serial,suite);

test('uses Full Charge Capacity and Cycle Count from Battery Condition only',()=>{
  assert.deepEqual(extract(fixture()),{batteryHealth:'85%',cycleCount:117});
  assert.deepEqual(extract(fixture({cycleCount:140})),{batteryHealth:'85%',cycleCount:140});
  assert.deepEqual(extract(fixture({fullChargeCapacityPercentage:0.854,cycleCount:'0'})),{batteryHealth:'85%',cycleCount:0});
  assert.deepEqual(extract(fixture({fullChargeCapacityPercentage:101})),{batteryHealth:'100%',cycleCount:117});
  assert.deepEqual(extract(fixture({fullChargeCapacityPercentage:0})),{batteryHealth:'0%',cycleCount:117});
});
test('unreported, unknown and invalid battery readings stay blank without inventing zero',()=>{
  const empty={batteryHealth:'',cycleCount:''};
  const details=fixture();details.sessionSuiteDetailsCategories=[];
  assert.deepEqual(extract(details),empty);
  for(const value of [null,undefined,'',-1,'unavailable',Infinity])
    assert.deepEqual(extract(fixture({fullChargeCapacityPercentage:value,cycleCount:value})),empty);
  for(const values of [{batteryChartState:'UNKNOWN'},{batteryChartState:'unknown'},{hidden:true},{dataError:'missing'}])
    assert.deepEqual(extract(fixture(values)),empty);
  assert.deepEqual(extract(fixture({cycleCount:1.5})),{batteryHealth:'85%',cycleCount:''});
  assert.deepEqual(extract(fixture({fullChargeCapacityPercentage:null})),{batteryHealth:'',cycleCount:117});
});
test('mismatched sessions, devices and ambiguous battery details cannot be exported',()=>{
  for(const change of [
    details=>details.sessionSummary.sessionId='other',
    details=>details.sessionSuiteStatus.sessionSuiteSummary.sessionSuiteId='other',
    details=>details.sessionSummary.uutDevices=[{serialNumber:'OTHER0000'}],
    details=>details.sessionSummary.uutDevices={},
    details=>details.sessionSuiteDetailsCategories=null,
    details=>details.sessionSuiteDetailsCategories[1].data=null,
    details=>details.sessionSuiteDetailsCategories.push(details.sessionSuiteDetailsCategories[1])
  ]){
    const details=fixture();change(details);
    assert.throws(()=>extract(details),{code:'BATTERY_SCHEMA'});
  }
});
