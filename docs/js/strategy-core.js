// Pure strategy math shared by the main thread (calculations.js) and the
// GA solver worker (ga-worker.js).
//
// IMPORTANT: this module must stay DOM-free — it is imported inside a Web
// Worker, and calculations.js (which imports state.js and touches `document`
// at module load) cannot be imported from worker scope.

// Calculate fallback lap time from the configured base lap time
// Uses 0.5% degradation per extra lap saved
export function calculateFallbackLapTime(baseLapTime, lapsSaved) {
  return baseLapTime * (1 + 0.005 * lapsSaved);
}

export function isPaceValueSupported(paceValue, fullPushPaceValue) {
  return true;
}

export function lapTimeForUsage(paceValue, d, lapsSaved) {
  const editedLapTime = d.ve_lap_times?.[lapsSaved];
  if (Number.isFinite(editedLapTime) && editedLapTime > 0) return editedLapTime;
  return calculateFallbackLapTime(d.lap_time_s, lapsSaved);
}

export function validScenarioFor(stintLaps, d) {
  const maxFp = d.laps_fp;
  if (stintLaps <= maxFp) {
    if (!isPaceValueSupported(d.pace_value_full_push, d.pace_value_full_push)) return null;
    const lt = lapTimeForUsage(d.pace_value_full_push, d, 0);
    return { label: 'Full Push', paceValue: d.pace_value_full_push, fuel_l_per_lap: d.fuel_l_per_lap, lt, maxLaps: maxFp };
  }
  const table = [
    { label: '+1 lap save', paceValue: d.pace_value_fp1, fuel_l_per_lap: d.fuel_fp1, maxLaps: d.laps_fp1 },
    { label: '+2 laps save', paceValue: d.pace_value_fp2, fuel_l_per_lap: d.fuel_fp2, maxLaps: d.laps_fp2 },
    { label: '+3 laps save', paceValue: d.pace_value_fp3, fuel_l_per_lap: d.fuel_fp3, maxLaps: d.laps_fp3 },
    { label: '+4 laps save', paceValue: d.pace_value_fp4, fuel_l_per_lap: d.fuel_fp4, maxLaps: d.laps_fp4 },
  ];
  const scenario = table
    .filter(item => item.maxLaps <= d.laps_fp + d.max_lap_save)
    .find(item => stintLaps <= item.maxLaps && isPaceValueSupported(item.paceValue, d.pace_value_full_push));
  if (!scenario) return null;
  scenario.lt = lapTimeForUsage(scenario.paceValue, d, scenario.maxLaps - maxFp);
  return scenario;
}

export function refuelTime(fuelAddedL, isTyreChange, d) {
  if (isTyreChange) {
    return fuelAddedL * 0.4 + 22.0 + d.DT_TIME;
  }
  return fuelAddedL * 0.4 + d.DT_TIME;
}

export function evaluateStrategy(stopLaps, d) {
  let totalPit = 0;
  let elapsedDrive = 0;
  let prev = 0;
  let nTireStints = 0;
  for (const stop of stopLaps) {
    const stintLaps = stop - prev;
    nTireStints += 1;
    const isTyreChange = nTireStints > d.MAX_STINTS_PER_SET;
    const scenario = validScenarioFor(stintLaps, d);
    if (!scenario) return null;
    if (stintLaps < (d.tank_capacity_l / d.fuel_l_per_lap) * 0.7 || stintLaps * scenario.fuel_l_per_lap > d.stint_fuel_limit_l) return null;
    const fuelL = stintLaps * scenario.fuel_l_per_lap;
    totalPit += refuelTime(fuelL, isTyreChange, d);
    elapsedDrive += stintLaps * scenario.lt * (1 + d.chaos_factor);
    prev = stop;
  }
  if (!isPaceValueSupported(d.pace_value_full_push, d.pace_value_full_push)) return null;
  const finalLapTime = lapTimeForUsage(d.pace_value_full_push, d, 0);
  const targetTime = d.race_time_s + finalLapTime * (1 + d.chaos_factor);
  const remaining = targetTime - elapsedDrive - totalPit;
  if (remaining <= 0) return null;
  const finalLaps = remaining / (finalLapTime * (1 + d.chaos_factor));
  // Final stint only needs the upper bound (can't exceed one tank); no minimum
  // because there's no pit stop after it, so any positive length is valid.
  if (finalLaps <= 0 || finalLaps * d.fuel_l_per_lap > d.stint_fuel_limit_l) return null;
  const totalLaps = (stopLaps.length ? stopLaps[stopLaps.length - 1] : 0) + finalLaps;
  const finalFuelL = Math.ceil(finalLaps * d.fuel_l_per_lap);
  return {
    stop_laps: stopLaps,
    n_stops: stopLaps.length,
    total_pit_time: totalPit,
    final_laps: finalLaps,
    total_laps: totalLaps,
    final_fuel_l: finalFuelL,
  };
}

export function computePlanA(d) {
  const lapsFp = d.laps_fp;
  if (!isPaceValueSupported(d.pace_value_full_push, d.pace_value_full_push)) return null;
  const lt = lapTimeForUsage(d.pace_value_full_push, d, 0);
  const chaos = d.chaos_factor;
  const targetTime = d.race_time_s + lt * (1 + chaos);
  const fuelPerStint = lapsFp * d.fuel_l_per_lap;
  const stopLaps = [];
  let totalDrive = 0;
  let totalPit = 0;
  let currentLap = 0;
  let nTireStints = 0;
  while (true) {
    nTireStints += 1;
    const isTyreChange = nTireStints > d.MAX_STINTS_PER_SET;
    const stintDrive = lapsFp * lt * (1 + chaos);
    const pit = refuelTime(fuelPerStint, isTyreChange, d);
    if (totalDrive + stintDrive + totalPit + pit >= targetTime) break;
    totalDrive += stintDrive;
    totalPit += pit;
    currentLap += lapsFp;
    stopLaps.push(currentLap);
  }
  const remaining = targetTime - totalDrive - totalPit;
  if (remaining <= 0) return null;
  const finalLaps = remaining / (lt * (1 + chaos));
  const totalLaps = currentLap + finalLaps;
  const finalFuelL = Math.ceil(finalLaps * d.fuel_l_per_lap);
  return {
    stop_laps: stopLaps,
    n_stops: stopLaps.length,
    total_pit_time: totalPit,
    final_laps: finalLaps,
    total_laps: totalLaps,
    final_fuel_l: finalFuelL,
  };
}