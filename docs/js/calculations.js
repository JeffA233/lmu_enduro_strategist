import { state } from './state.js';
import { elements } from './state.js';
import { hoursToTimeString, decimalToLapTimeString, lapTimeStringToSeconds } from './utils.js';
import { validateUsageInputs, getInputs } from './inputs.js';
import { clearSolver } from './solver.js';
import { renderComparison } from './solver.js';

export function calculate() {
  if (!validateUsageInputs()) return;
  const inputs = getInputs();
  inputs.ve_lap_times = Array.from({ length: 5 }, (_, lapsSaved) => {
    if (!state.veLapTimeOverrides.has(lapsSaved)) return null;
    return lapTimeStringToSeconds(state.veLapTimeOverrides.get(lapsSaved));
  });
  state.data = inputs;
  calculateDerived(inputs);
  renderSummary(inputs);
  renderVeTable(inputs);
  clearSolver();
  renderComparison();
}

// Calculate fallback lap time from the configured base lap time
// Uses 0.5% degradation per extra lap saved
export function calculateFallbackLapTime(baseLapTime, lapsSaved) {
  return baseLapTime * (1 + 0.005 * lapsSaved);
}

export function isPaceValueSupported(paceValue, fullPushPaceValue) {
  if (state.data && state.data.usage_mode === 'fuel') return true;
  return true;
}

export function lapTimeForUsage(paceValue, d, lapsSaved) {
  const editedLapTime = d.ve_lap_times?.[lapsSaved];
  if (Number.isFinite(editedLapTime) && editedLapTime > 0) return editedLapTime;
  return calculateFallbackLapTime(d.lap_time_s, lapsSaved);
}

export function calculateDerived(d) {
  const lapsFp = Math.floor(1 / d.usage_fraction);
  const lapsFp1 = lapsFp + 1;
  const lapsFp2 = lapsFp1 + 1;
  const lapsFp3 = lapsFp2 + 1;
  const lapsFp4 = lapsFp3 + 1;
  // const lapsWet = d.WET_RACE ? Math.floor(1 / d.wet_ve) : lapsFp1;
  d.laps_fp = lapsFp;
  d.laps_fp1 = lapsFp1;
  d.laps_fp2 = lapsFp2;
  d.laps_fp3 = lapsFp3;
  d.laps_fp4 = lapsFp4;
  // d.laps_wet = lapsWet;
  d.usage_rate_fp1 = 1 / lapsFp1;
  d.usage_rate_fp2 = 1 / lapsFp2;
  d.usage_rate_fp3 = 1 / lapsFp3;
  d.usage_rate_fp4 = 1 / lapsFp4;
  d.pace_value_fp1 = d.usage_rate_fp1;
  d.pace_value_fp2 = d.usage_rate_fp2;
  d.pace_value_fp3 = d.usage_rate_fp3;
  d.pace_value_fp4 = d.usage_rate_fp4;
  d.fuel_fp = d.fuel_l_per_lap;
  d.fuel_fp1 = d.usage_rate_fp1 * d.tank_capacity_l;
  d.fuel_fp2 = d.usage_rate_fp2 * d.tank_capacity_l;
  d.fuel_fp3 = d.usage_rate_fp3 * d.tank_capacity_l;
  d.fuel_fp4 = d.usage_rate_fp4 * d.tank_capacity_l;
}

export function renderSummary(d) {
  elements.statRaceTime.textContent = hoursToTimeString(d.race_hours);
  elements.statLaps.textContent = `${d.laps_approx.toFixed(1)}`;
  elements.statVe.textContent = d.usage_mode === 've'
    ? `${(d.usage_per_lap).toFixed(2)}%`
    : `${d.fuel_l_per_lap.toFixed(2)} L`;
  // elements.statWetVe.textContent = `${(d.wet_ve * 100).toFixed(2)}%`;
}

export function renderVeTable(d) {
  elements.veTableBody.innerHTML = '';
  const rows = [
    { label: 'Full Push', paceValue: d.pace_value_full_push, fuel: d.fuel_fp, laps: d.laps_fp, usage: d.usage_fraction, lapsSaved: 0 },
    { label: '+1 lap save', paceValue: d.pace_value_fp1, fuel: d.fuel_fp1, laps: d.laps_fp1, usage: d.usage_rate_fp1, lapsSaved: 1 },
    { label: '+2 laps save', paceValue: d.pace_value_fp2, fuel: d.fuel_fp2, laps: d.laps_fp2, usage: d.usage_rate_fp2, lapsSaved: 2 },
    { label: '+3 laps save', paceValue: d.pace_value_fp3, fuel: d.fuel_fp3, laps: d.laps_fp3, usage: d.usage_rate_fp3, lapsSaved: 3 },
    { label: '+4 laps save', paceValue: d.pace_value_fp4, fuel: d.fuel_fp4, laps: d.laps_fp4, usage: d.usage_rate_fp4, lapsSaved: 4 },
    // { label: 'Wet', ve: d.wet_ve*100, laps: d.laps_wet, ve_val: d.wet_ve, fuel: null },
  ];
  rows.filter(row => row.lapsSaved <= d.max_lap_save)
    .filter(row => isPaceValueSupported(row.paceValue, d.pace_value_full_push)).forEach(row => {
    const lt = lapTimeForUsage(row.paceValue, d, row.lapsSaved);
    const tr = document.createElement('tr');
    const usage = d.usage_mode === 've' ? `${(row.paceValue * 100).toFixed(2)}%` : `${row.fuel.toFixed(2)} L`;
    tr.innerHTML = `<td>${row.label}</td><td>${usage}</td><td>${row.laps}</td><td></td><td>${row.fuel.toFixed(2)}</td>`;
    tr.cells[4].hidden = d.usage_mode === 'fuel';
    const lapTimeInput = document.createElement('input');
    lapTimeInput.type = 'text';
    lapTimeInput.className = 've-lap-time-input';
    lapTimeInput.inputMode = 'decimal';
    lapTimeInput.setAttribute('aria-label', `Lap time for ${row.label}`);
    lapTimeInput.value = state.veLapTimeOverrides.get(row.lapsSaved) ?? decimalToLapTimeString(lt);
    lapTimeInput.addEventListener('input', () => {
      const lapTime = lapTimeStringToSeconds(lapTimeInput.value);
      state.veLapTimeOverrides.set(row.lapsSaved, lapTimeInput.value);
      if (state.data) state.data.ve_lap_times[row.lapsSaved] = lapTime;
    });
    tr.cells[3].appendChild(lapTimeInput);
    elements.veTableBody.appendChild(tr);
  });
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