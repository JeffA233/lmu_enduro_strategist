import { state } from './state.js';
import { elements } from './state.js';
import { hoursToTimeString, decimalToLapTimeString, lapTimeStringToSeconds } from './utils.js';
import { validateUsageInputs, getInputs } from './inputs.js';
import { clearSolver } from './solver.js';
import { renderComparison } from './solver.js';
// Pure strategy math lives in strategy-core.js (shared with the GA worker);
// only the functions used below are imported here.
import { isPaceValueSupported, lapTimeForUsage } from './strategy-core.js';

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

export function calculateDerived(d) {
  const lapsFp = Math.floor(1 / d.usage_fraction);
  const lapCounts = [lapsFp, lapsFp + 1, lapsFp + 2, lapsFp + 3, lapsFp + 4];
  lapCounts.forEach((laps, i) => {
    d[`laps_fp${i}`] = laps;
    d[`usage_rate_fp${i}`] = 1 / laps;
    d[`pace_value_fp${i}`] = d[`usage_rate_fp${i}`];
    d[`fuel_fp${i}`] = d[`usage_rate_fp${i}`] * d.tank_capacity_l;
  });
  // The Full Push row is read as `laps_fp` / `fuel_fp` (no suffix)
  // everywhere else, so alias it here like the other suffix-less field.
  d.laps_fp = lapsFp;
  d.fuel_fp = d.fuel_l_per_lap;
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

