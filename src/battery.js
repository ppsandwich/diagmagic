import { AppError } from './core.js';

export function batteryFromDetails(details, serial, suite) {
  const summary = details?.sessionSummary;
  if (!suite.sessionId || summary?.sessionId !== suite.sessionId ||
      String(details?.sessionSuiteStatus?.sessionSuiteSummary?.sessionSuiteId) !== String(suite.sessionSuiteId) ||
      !Array.isArray(summary?.uutDevices) || !summary.uutDevices.some(device => device?.serialNumber === serial) ||
      !Array.isArray(details.sessionSuiteDetailsCategories))
    throw new AppError('BATTERY_SCHEMA','Apple’s Battery Condition details could not be matched to this report.',502);

  const categories = details.sessionSuiteDetailsCategories.filter(category => category.name === 'category.batteryCondition');
  if (categories.some(category => !Array.isArray(category.data)))
    throw new AppError('BATTERY_SCHEMA','Apple’s Battery Condition details have an unsupported format.',502);
  const batteries = categories.flatMap(category => category.data)
    .filter(datum => datum.instanceType === 'SessionBatteryHealthDatum' && !datum.hidden && !datum.dataError);
  if (batteries.length > 1)
    throw new AppError('BATTERY_SCHEMA','Apple returned multiple Battery Condition readings for this report.',502);
  const battery = batteries[0];
  if (!battery || String(battery.batteryChartState).toLowerCase() === 'unknown') return {batteryHealth:'',cycleCount:''};

  // Apple's Battery Condition view accepts a percentage or a fractional value,
  // rounds to a whole percentage and caps the display at 100%.
  const number = value => typeof value === 'number' ? value :
    typeof value === 'string' && value.trim() ? Number(value) : NaN;
  let health = number(battery.fullChargeCapacityPercentage);
  if (Number.isFinite(health) && !Number.isInteger(health)) health *= 100;
  const cycles = number(battery.cycleCount);
  return {
    batteryHealth:Number.isFinite(health) && health >= 0 ? `${Math.min(Math.round(health),100)}%` : '',
    cycleCount:Number.isSafeInteger(cycles) && cycles >= 0 ? cycles : ''
  };
}
