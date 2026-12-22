const DEFAULTS = {
  race_hours: 6,
  lap_time_s: 105,
  usage_mode: 've',
  usage_per_lap: 3.9,
  liters_per_ve_percent: 1.25,
  fuel_tank_size: 100,
  fuel_added_per_second: 0.4,
  N_tires: 100,
  MAX_STINTS_PER_SET: 2,
  DT_TIME: 32,
  chaos_factor: 0.01,
  max_lap_save: 4,
  // WET_RACE: false,
  // wet_ve: 0.043,
  n_simulations: 1000000,
  random_seed: 42,
};

const INPUT_DEFINITIONS = [
  { label: 'Race duration (hh:mm:ss)', key: 'race_hours', type: 'text' },
  { label: 'Lap time (s)', key: 'lap_time_s', type: 'lap-time' },
  { label: 'Usage mode', key: 'usage_mode', type: 'toggle' },
  { label: 'Full-push VE/lap (%)', key: 'usage_per_lap', type: 'number' },
  { label: 'Fuel ratio (L per % VE)', key: 'liters_per_ve_percent', type: 'number', veOnly: true },
  { label: 'Fuel tank size (L)', key: 'fuel_tank_size', type: 'number', fuelOnly: true },
  { label: 'Tyre sets available', key: 'N_tires', type: 'number' },
  { label: 'Max stints per tyre set', key: 'MAX_STINTS_PER_SET', type: 'number' },
  { label: 'Drive-through penalty (s)', key: 'DT_TIME', type: 'number' },
  { label: 'Chaos factor', key: 'chaos_factor', type: 'number', advanced: true },
  // { label: 'Wet race', key: 'WET_RACE', type: 'checkbox' },
  // { label: 'Wet VE/lap', key: 'wet_ve', type: 'number' },
  { label: 'GA evaluation budget', key: 'n_simulations', type: 'number', advanced: true },
  // { label: 'Random seed', key: 'random_seed', type: 'number' },
];

const VE_COLORS = {
  'Full Push': '#4c72b0',
  '+1 lap save': '#22c55e',
  '+2 laps save': '#eab308',
  '+3 laps save': '#f97316',
  '+4 laps save': '#ef4444',
};
const elements = {
  inputGrid: document.getElementById('inputGrid'),
  advancedInputGrid: document.getElementById('advancedInputGrid'),
  solverButton: document.getElementById('solverButton'),
  resetButton: document.getElementById('resetButton'),
  progressLabel: document.getElementById('progressLabel'),
  progressFill: document.getElementById('progressFill'),
  statRaceTime: document.getElementById('statRaceTime'),
  statLaps: document.getElementById('statLaps'),
  statVe: document.getElementById('statVe'),
  veTableBody: document.querySelector('#veTable tbody'),
  lapSaveLimit: document.getElementById('lapSaveLimit'),
  solverLog: document.getElementById('solverLog'),
  solverTableBody: document.querySelector('#solverTable tbody'),
  comparisonTableBody: document.querySelector('#comparisonTable tbody'),
  ganttCanvas: document.getElementById('ganttCanvas'),
  computedStrategyStatus: document.getElementById('computedStrategyStatus'),
  computedPlanButtons: Array.from(document.querySelectorAll('[data-computed-plan]')),
  openStrategyCreator: document.getElementById('openStrategyCreator'),
  openReadme: document.getElementById('openReadme'),
};

const state = {
  inputs: {},
  usageMode: DEFAULTS.usage_mode,
  data: null,
  planA: null,
  planB: null,
  planC: null,
  worker: null,
  veLapTimeOverrides: new Map(),
  ganttSegments: [], // For hover detection on Gantt chart
};

function timeStringToHours(timeStr) {
  // Parse "h:mm:ss" or "hh:mm:ss" format and convert to decimal hours
  // Also accepts plain decimal number strings for backwards compatibility
  if (!timeStr || typeof timeStr !== 'string') return NaN;
  const trimmed = timeStr.trim();
  if (trimmed.indexOf(':') === -1) {
    // Plain decimal fallback
    return parseFloat(trimmed);
  }
  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return NaN;
  const hours = parseInt(parts[0], 10);
  const minutes = parseInt(parts[1], 10);
  const seconds = parts.length === 3 ? parseFloat(parts[2]) : 0;
  if (isNaN(hours) || isNaN(minutes) || isNaN(seconds)) return NaN;
  if (minutes < 0 || minutes > 59 || seconds < 0 || seconds >= 60) return NaN;
  return hours + minutes / 60 + seconds / 3600;
}

function hoursToTimeString(hours) {
  // Convert decimal hours to "h:mm:ss" format
  if (isNaN(hours) || hours < 0) return '0:00:00';
  const totalSeconds = Math.round(hours * 3600);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function decimalToLapTimeString(seconds) {
  // Convert decimal seconds to "m:ss.sss" format
  if (isNaN(seconds) || seconds < 0) return '0:00.000';
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}:${String(secs.toFixed(3)).padStart(6, '0')}`;
}

function lapTimeStringToSeconds(value) {
  const trimmed = String(value).trim();
  if (!trimmed) return NaN;
  if (!trimmed.includes(':')) return Number(trimmed);
  const parts = trimmed.split(':');
  if (parts.length !== 2) return NaN;
  const minutes = Number(parts[0]);
  const seconds = Number(parts[1]);
  if (!Number.isInteger(minutes) || minutes < 0 || !Number.isFinite(seconds) || seconds < 0 || seconds >= 60) return NaN;
  return minutes * 60 + seconds;
}

function formatVePercent(value) {
  return Number(value).toFixed(2);
}

function createLapTimeControls(seconds) {
  const totalTenths = Math.round(seconds * 10);
  const minutesValue = Math.floor(totalTenths / 600);
  const secondsValue = Math.floor(totalTenths / 10) % 60;
  const tenthsValue = (totalTenths % 10) / 10;
  const container = document.createElement('div');
  container.className = 'lap-time-inputs';
  const controls = {};
  [
    { key: 'minutes', label: 'Minutes', values: Array.from({ length: 10 }, (_, index) => String(index)), selected: String(minutesValue), unit: 'min' },
    { key: 'seconds', label: 'Seconds', values: Array.from({ length: 60 }, (_, index) => String(index)), selected: String(secondsValue), unit: 'sec' },
    { key: 'tenths', label: 'Tenths of a second', values: Array.from({ length: 10 }, (_, index) => (index / 10).toFixed(1)), selected: tenthsValue.toFixed(1), unit: '0.1 s' },
  ].forEach(part => {
    const wrapper = document.createElement('div');
    wrapper.className = 'lap-time-part';
    const select = document.createElement('select');
    select.setAttribute('aria-label', part.label);
    part.values.forEach((value, index) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = part.key === 'seconds' ? String(index).padStart(2, '0') : value;
      select.appendChild(option);
    });
    select.value = part.selected;
    select.addEventListener('change', debounce(calculate, 280));
    const unit = document.createElement('span');
    unit.textContent = part.unit;
    wrapper.append(select, unit);
    container.appendChild(wrapper);
    controls[part.key] = select;
  });
  return { ...controls, container };
}

function setLapTimeControls(seconds) {
  const totalTenths = Math.round(seconds * 10);
  const controls = state.inputs.lap_time_s;
  controls.minutes.value = String(Math.floor(totalTenths / 600));
  controls.seconds.value = String(Math.floor(totalTenths / 10) % 60);
  controls.tenths.value = ((totalTenths % 10) / 10).toFixed(1);
}

function initInputs() {
  INPUT_DEFINITIONS.forEach(({ label, key, type, options, advanced, veOnly, fuelOnly }) => {
    const labelEl = document.createElement('label');
    labelEl.textContent = label;
    if (type === 'lap-time') {
      const controls = createLapTimeControls(DEFAULTS[key]);
      labelEl.appendChild(controls.container);
      (advanced ? elements.advancedInputGrid : elements.inputGrid).appendChild(labelEl);
      state.inputs[key] = controls;
      return;
    }
    const input = type === 'select' ? document.createElement('select') : document.createElement('input');
    input.type = type === 'checkbox' || type === 'toggle' ? 'checkbox' : type === 'number' ? 'number' : 'text';
    input.dataset.key = key;
    if (type === 'toggle') labelEl.classList.add('usage-mode-field');
    let modeLabel = null;
    if (key === 'usage_per_lap' || key === 'liters_per_ve_percent' || key === 'fuel_tank_size') {
      input.min = '0.01';
      input.step = '0.01';
      if (key === 'usage_per_lap' && DEFAULTS.usage_mode === 've') input.max = '100';
    }
    if (type === 'toggle') {
      input.checked = DEFAULTS[key] === 'fuel';
      modeLabel = document.createElement('span');
      modeLabel.className = 'usage-mode-value';
      modeLabel.textContent = 'VE';
    } else if (type === 'select') {
      options.forEach(option => {
        const optionEl = document.createElement('option');
        optionEl.value = option.value;
        optionEl.textContent = option.label;
        input.appendChild(optionEl);
      });
      input.value = DEFAULTS[key];
    } else if (type === 'checkbox') {
      input.checked = DEFAULTS[key];
    } else {
      const value = DEFAULTS[key];
      if (key === 'race_hours') {
        input.value = hoursToTimeString(value);
      } else if (key === 'usage_per_lap') {
        input.value = formatVePercent(value);
      } else {
        input.value = value;
      }
      input.inputMode = 'decimal';
    }
    if (type === 'toggle') {
      input.addEventListener('change', handleUsageModeChange);
    } else {
      input.addEventListener('input', debounce(calculate, 280));
    }
    labelEl.appendChild(input);
    if (modeLabel) labelEl.appendChild(modeLabel);
    if (veOnly) labelEl.dataset.veOnly = 'true';
    if (fuelOnly) labelEl.dataset.fuelOnly = 'true';
    (advanced ? elements.advancedInputGrid : elements.inputGrid).appendChild(labelEl);
    state.inputs[key] = input;
  });
  updateUsageModeFields();
}

function updateUsageModeFields() {
  const fuelOnly = state.usageMode === 'fuel';
  document.querySelectorAll('.usage-mode-value').forEach(label => {
    label.textContent = fuelOnly ? 'Fuel Only' : 'VE';
  });
  const usageLabel = state.inputs.usage_per_lap.parentElement.firstChild;
  usageLabel.textContent = fuelOnly ? 'Full-push fuel/lap (L)' : 'Full-push VE/lap (%)';
  state.inputs.liters_per_ve_percent.parentElement.hidden = fuelOnly;
  document.querySelectorAll('[data-usage-label]').forEach(label => {
    label.textContent = fuelOnly ? 'Fuel/lap (L)' : 'VE/lap';
  });
  document.querySelectorAll('[data-fuel-only]').forEach(field => {
    field.hidden = !fuelOnly;
  });
  document.querySelectorAll('[data-fuel-column]').forEach(column => {
    column.hidden = fuelOnly;
  });
  document.getElementById('usageModeHint').hidden = !fuelOnly;
  document.querySelectorAll('#statVe').forEach(value => {
    value.previousElementSibling.textContent = fuelOnly ? 'Full Push Fuel/lap' : 'Full Push VE';
  });
  document.getElementById('usageTabButton').textContent = fuelOnly ? 'Fuel Usage' : 'VE & Fuel';
}

function handleUsageModeChange() {
  const nextMode = state.inputs.usage_mode.checked ? 'fuel' : 've';
  const usageInput = state.inputs.usage_per_lap;
  const currentValue = Number(usageInput.value);
  const litersPerVePercent = Number(state.inputs.liters_per_ve_percent.value);
  const ratioInput = state.inputs.liters_per_ve_percent;
  ratioInput.setCustomValidity('');
  if (!(litersPerVePercent > 0) || !ratioInput.checkValidity()) {
    ratioInput.setCustomValidity('Enter a fuel ratio greater than zero before changing usage mode.');
    ratioInput.reportValidity();
    state.inputs.usage_mode.checked = state.usageMode === 'fuel';
    return;
  }
  ratioInput.setCustomValidity('');
  if (Number.isFinite(currentValue) && currentValue > 0) {
    usageInput.value = (state.usageMode === 've'
      ? currentValue * litersPerVePercent
      : currentValue / litersPerVePercent).toFixed(2);
  }
  state.usageMode = nextMode;
  updateUsageModeFields();
  calculate();
}

function getInputValue(key) {
  const input = state.inputs[key];
  if (!input) return null;
  if (key === 'lap_time_s') {
    return Number(input.minutes.value) * 60 + Number(input.seconds.value) + Number(input.tenths.value);
  }
  if (input.type === 'checkbox') return key === 'usage_mode' ? (input.checked ? 'fuel' : 've') : input.checked;
  const value = input.value.trim();
  if (value === '') return null;
  if (input.tagName === 'SELECT') return value;
  if (key === 'race_hours') {
    const hours = timeStringToHours(value);
    return isNaN(hours) ? null : hours;
  }
  const numValue = Number(value);
  return numValue;
}

function getInputs() {
  const values = {};
  INPUT_DEFINITIONS.forEach(({ key, type }) => {
    let value = getInputValue(key);
    if (value === null || (typeof value === 'number' && Number.isNaN(value))) {
      if (type === 'checkbox') {
        value = DEFAULTS[key];
      } else {
        value = DEFAULTS[key];
      }
    }
    if (type === 'select') {
      values[key] = value;
      return;
    }
    if (key === 'n_simulations' || key === 'random_seed' || key === 'N_tires' || key === 'MAX_STINTS_PER_SET') {
      value = Math.floor(value);
    }
    values[key] = value;
  });
  values.fuel_l_per_lap = values.usage_mode === 've'
    ? values.usage_per_lap * values.liters_per_ve_percent
    : values.usage_per_lap;
  values.tank_capacity_l = values.usage_mode === 'fuel'
    ? values.fuel_tank_size
    : values.liters_per_ve_percent * 100;
  values.stint_fuel_limit_l = values.tank_capacity_l;
  values.max_lap_save = Math.min(4, Math.max(1, Math.floor(Number(elements.lapSaveLimit?.value) || DEFAULTS.max_lap_save)));
  values.usage_fraction = values.usage_mode === 've'
    ? values.usage_per_lap / 100
    : values.fuel_l_per_lap / values.tank_capacity_l;
  values.pace_value_full_push = values.usage_mode === 've'
    ? values.usage_per_lap / 100
    : values.usage_fraction;
  values.race_time_s = values.race_hours * 3600;
  values.laps_approx = values.race_time_s / values.lap_time_s;
  return values;
}

function validateUsageInputs() {
  const usageInput = state.inputs.usage_per_lap;
  const ratioInput = state.inputs.liters_per_ve_percent;
  const tankSizeInput = state.inputs.fuel_tank_size;
  usageInput.setCustomValidity('');
  ratioInput.setCustomValidity('');
  tankSizeInput.setCustomValidity('');
  const usageIsValid = Number(usageInput.value) > 0 && usageInput.checkValidity();
  const ratioIsValid = Number(ratioInput.value) > 0 && ratioInput.checkValidity();
  const tankSizeIsValid = Number(tankSizeInput.value) > 0 && tankSizeInput.checkValidity();
  const valid = usageIsValid
    && (state.usageMode === 'fuel' ? tankSizeIsValid : ratioIsValid);
  if (!valid) {
    const invalidInput = !usageIsValid
      ? usageInput
      : state.usageMode === 'fuel'
        ? tankSizeInput
        : ratioInput;
    invalidInput.setCustomValidity(
      invalidInput === usageInput
        ? 'Enter a positive usage value within the input limits.'
        : invalidInput === tankSizeInput
          ? 'Enter a fuel tank size greater than zero.'
          : 'Enter a fuel ratio greater than zero.'
    );
    invalidInput.reportValidity();
  }
  return valid;
}

function calculate() {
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
function calculateFallbackLapTime(baseLapTime, lapsSaved) {
  return baseLapTime * (1 + 0.005 * lapsSaved);
}

function isPaceValueSupported(paceValue, fullPushPaceValue) {
  if (state.data && state.data.usage_mode === 'fuel') return true;
  return true;
}

function lapTimeForUsage(paceValue, d, lapsSaved) {
  const editedLapTime = d.ve_lap_times?.[lapsSaved];
  if (Number.isFinite(editedLapTime) && editedLapTime > 0) return editedLapTime;
  return calculateFallbackLapTime(d.lap_time_s, lapsSaved);
}

function calculateDerived(d) {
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

function renderSummary(d) {
  elements.statRaceTime.textContent = hoursToTimeString(d.race_hours);
  elements.statLaps.textContent = `${d.laps_approx.toFixed(1)}`;
  elements.statVe.textContent = d.usage_mode === 've'
    ? `${(d.usage_per_lap).toFixed(2)}%`
    : `${d.fuel_l_per_lap.toFixed(2)} L`;
  // elements.statWetVe.textContent = `${(d.wet_ve * 100).toFixed(2)}%`;
}

function renderVeTable(d) {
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

function clearSolver() {
  elements.solverLog.textContent = 'Solver output will appear here once you run the GA.';
  elements.solverTableBody.innerHTML = '';
  elements.comparisonTableBody.innerHTML = '';
  setProgress(0, 'Idle');
  state.planA = null;
  state.planB = null;
  state.planC = null;
  drawGanttChart();
}

function setProgress(percent, label) {
  elements.progressFill.style.width = `${percent}%`;
  elements.progressLabel.textContent = label;
}

function appendSolverLog(text) {
  const line = document.createElement('div');
  line.textContent = text;
  elements.solverLog.appendChild(line);
  elements.solverLog.scrollTop = elements.solverLog.scrollHeight;
}

function switchTab(panelId) {
  document.querySelectorAll('.tab-button').forEach(button => {
    button.classList.toggle('active', button.dataset.panel === panelId);
  });
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === panelId);
  });
  // Bug fix 2: flush deferred Gantt draw when comparison tab becomes visible
  if (panelId === 'comparisonPanel' && state.ganttDirty) {
    drawGanttChart();
  }
}

function validScenarioFor(stintLaps, d) {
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

function refuelTime(fuelAddedL, isTyreChange, d) {
  if (isTyreChange) {
    return fuelAddedL * 0.4 + 22.0 + d.DT_TIME;
  }
  return fuelAddedL * 0.4 + d.DT_TIME;
}

function evaluateStrategy(stopLaps, d) {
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

function computePlanA(d) {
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

function createWorker() {
  if (typeof Worker === 'undefined') {
    throw new Error('Web Workers are not supported in this browser.');
  }
  const source = document.getElementById('ga-worker').textContent;
  if (!source) {
    throw new Error('Worker source not found.');
  }
  const blob = new Blob([source], { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  const worker = new Worker(url);
  worker._blobUrl = url;
  return worker;
}

function setSolverButtons(enabled) {
  elements.solverButton.disabled = !enabled;
}

function runSolver() {
  if (!validateUsageInputs()) return;
  const editedLapTimes = Array.from({ length: 5 }, (_, lapsSaved) => {
    if (!state.veLapTimeOverrides.has(lapsSaved)) return null;
    return lapTimeStringToSeconds(state.veLapTimeOverrides.get(lapsSaved));
  });
  if (editedLapTimes.some(lapTime => lapTime !== null && (!Number.isFinite(lapTime) || lapTime <= 0))) {
    elements.solverLog.textContent = '';
    appendSolverLog('Enter a valid positive lap time for each edited VE & Fuel row before running the solver.');
    return;
  }
  if (state.worker) {
    state.worker.terminate();
    URL.revokeObjectURL(state.worker._blobUrl);
  }
  setSolverButtons(false);
  elements.solverTableBody.innerHTML = '';
  elements.solverLog.textContent = '';
  setProgress(0, 'Starting solver…');
  const data = { ...(state.data || getInputs()), ve_lap_times: editedLapTimes };
  let worker;
  try {
    worker = createWorker();
  } catch (error) {
    appendSolverLog(`Worker failed to start: ${error.message}`);
    appendSolverLog('Worker support may be blocked in this browser or environment.');
    setProgress(0, 'Worker unavailable');
    setSolverButtons(true);
    return;
  }
  state.worker = worker;
  appendSolverLog('Solver worker created. Running in background thread.');
  worker.addEventListener('message', event => {
    const payload = event.data;
    if (!payload) return;
    if (payload.type === 'log') {
      appendSolverLog(payload.msg);
    }
    if (payload.type === 'progress') {
      setProgress(Math.round((payload.gen / payload.total) * 100), `Plan ${payload.planLabel}: ${payload.gen}/${payload.total}, best ${payload.best}`);
    }
    if (payload.type === 'result') {
      appendSolverLog('Solver finished. Rendering results.');
      state.planA = payload.planA;
      state.planB = payload.planB;
      state.planC = payload.planC;
      renderSolverResult(payload.planA, 'Plan A — Full Push Benchmark');
      if (payload.planB) renderSolverResult(payload.planB, 'Plan B — Best GA');
      if (payload.planC) renderSolverResult(payload.planC, 'Plan C — One Fewer Stop GA');
      renderComparison();
      switchTab('comparisonPanel');
      setProgress(100, 'Solver complete');
      setSolverButtons(true);
      worker.terminate();
      URL.revokeObjectURL(worker._blobUrl);
      state.worker = null;
    }
    if (payload.type === 'error') {
      appendSolverLog(`Error: ${payload.msg}`);
      setProgress(0, 'Solver error');
      setSolverButtons(true);
      worker.terminate();
      URL.revokeObjectURL(worker._blobUrl);
      state.worker = null;
    }
  });
  worker.onerror = event => {
    appendSolverLog(`Worker error: ${event.message} (${event.filename}:${event.lineno})`);
    setProgress(0, 'Worker error');
    setSolverButtons(true);
    worker.terminate();
    URL.revokeObjectURL(worker._blobUrl);
    state.worker = null;
  };
  worker.onmessageerror = event => {
    appendSolverLog('Worker message error.');
    setProgress(0, 'Worker message error');
    setSolverButtons(true);
    worker.terminate();
    URL.revokeObjectURL(worker._blobUrl);
    state.worker = null;
  };
  
  const payload = { type: 'run', payload: data };
  
  worker.postMessage(payload);
}

function renderSolverResult(result, label) {
  if (!result) return;
  const tr = document.createElement('tr');
  tr.innerHTML = `<td>${label}</td><td>${result.n_stops}</td><td>${result.total_laps.toFixed(2)}</td><td>${result.total_pit_time.toFixed(0)}s</td><td>${result.final_fuel_l}%</td>`;
  elements.solverTableBody.appendChild(tr);
  const detailTr = document.createElement('tr');
  detailTr.className = 'solver-table-details';
  const detailTd = document.createElement('td');
  detailTd.colSpan = 5;
  detailTd.textContent = `Stops: [${result.stop_laps.join(', ')}], final stint ~${result.final_laps.toFixed(1)} laps.`;
  detailTr.appendChild(detailTd);
  elements.solverTableBody.appendChild(detailTr);
}

function renderComparison() {
  elements.comparisonTableBody.innerHTML = '';
  const plans = [
    { label: 'Plan A', result: state.planA },
    { label: 'Plan B', result: state.planB },
    { label: 'Plan C', result: state.planC },
  ];
  const metrics = [
    { label: 'Stops', get: r => (r ? r.n_stops : 'N/A') },
    { label: 'Total Laps', get: r => (r ? r.total_laps.toFixed(2) : 'N/A') },
    { label: 'Total Pit Time (s)', get: r => (r ? `${r.total_pit_time.toFixed(0)}` : 'N/A') },
    { label: 'Final Stint Fuel (L)', get: r => (r ? `${r.final_fuel_l}` : 'N/A') },
  ];
  metrics.forEach(metric => {
    const tr = document.createElement('tr');
    const values = plans.map(plan => metric.get(plan.result));
    tr.innerHTML = `<td>${metric.label}</td><td>${values[0]}</td><td>${values[1]}</td><td>${values[2]}</td>`;
    elements.comparisonTableBody.appendChild(tr);
  });
  renderComputedStrategies();
  drawGanttChart();
}

function renderComputedStrategies() {
  const plans = { planA: state.planA, planB: state.planB, planC: state.planC };
  let available = 0;
  elements.computedPlanButtons.forEach(button => {
    const result = plans[button.dataset.computedPlan];
    button.disabled = !result;
    if (result) available += 1;
  });
  elements.computedStrategyStatus.textContent = available
    ? `${available} computed strateg${available === 1 ? 'y is' : 'ies are'} ready to open.`
    : 'Run the solver to generate strategies.';
}

function prewarmStrategyModalScroll(modal) {
  void modal.offsetHeight;
  requestAnimationFrame(() => {
    const previousTop = modal.scrollTop;
    modal.scrollTop = previousTop === 0 ? 1 : previousTop;
    modal.scrollTop = previousTop;
  });
}

function showComputedStrategyModal(planKey) {
  const plans = {
    planA: { label: 'Plan A — Full Push Benchmark', result: state.planA },
    planB: { label: 'Plan B — Best GA', result: state.planB },
    planC: { label: 'Plan C — One Fewer Stop GA', result: state.planC },
  };
  const plan = plans[planKey];
  if (!plan || !plan.result || !state.data) return;

  document.getElementById('computedStrategyModal')?.remove();
  const result = plan.result;
  const d = state.data;
  const stintLapCounts = [];
  let previousStopLap = 0;
  result.stop_laps.forEach(stopLap => {
    stintLapCounts.push(stopLap - previousStopLap);
    previousStopLap = stopLap;
  });
  stintLapCounts.push(result.final_laps);
  const stintRows = stintLapCounts.map((laps, index) => {
    const scenario = validScenarioFor(laps, d);
    const lapTime = scenario ? scenario.lt : d.lap_time_s;
    const veLabel = scenario ? scenario.label : 'Unavailable';
    return `<tr><td>Stint ${index + 1}</td><td>${laps.toFixed(1)} laps</td><td>${(laps * lapTime * (1 + d.chaos_factor)).toFixed(0)} s · ${veLabel}</td></tr>`;
  }).join('');
  const segments = computeStintSegments(result, d);
  const stopRows = segments.filter(segment => segment.type === 'pit').map(segment => `
    <tr><td>Stop ${segment.pit_num}</td><td>Lap ${segment.pit_lap}</td><td>${formatVePercent(segment.fuel_added_l)} L fuel · ${segment.is_tyre_change ? 'Tire change' : 'No tire change'}</td></tr>
  `).join('');

  const overlay = document.createElement('div');
  overlay.id = 'computedStrategyModal';
  overlay.className = 'strategy-modal-overlay';
  overlay.innerHTML = `
    <section class="strategy-modal computed-modal" role="dialog" aria-modal="true" aria-labelledby="computedModalTitle">
      <header class="strategy-modal-header">
        <div><p class="eyebrow">COMPUTED STRATEGY</p><h2 id="computedModalTitle">${plan.label}</h2></div>
        <button class="btn btn-ghost modal-close" type="button" aria-label="Close">Close</button>
      </header>
      <div class="creator-summary-stats">
        <div><span>Race duration</span><strong>${hoursToTimeString(d.race_hours)}</strong></div>
        <div><span>Total laps</span><strong>${result.total_laps.toFixed(2)}</strong></div>
        <div><span>Pit stops</span><strong>${result.n_stops}</strong></div>
        <div><span>Total pit time</span><strong>${result.total_pit_time.toFixed(0)} s</strong></div>
        <div><span>Final stint fuel</span><strong>${result.final_fuel_l} L</strong></div>
      </div>
      <div class="computed-detail-grid">
        <div><h3>Stints</h3><div class="table-shell"><table><thead><tr><th>Segment</th><th>Laps</th><th>Drive time / usage mode</th></tr></thead><tbody>${stintRows || '<tr><td colspan="3">No stint details available.</td></tr>'}</tbody></table></div></div>
        <div><h3>Pit stops</h3><div class="table-shell"><table><thead><tr><th>Stop</th><th>Lap</th><th>Details</th></tr></thead><tbody>${stopRows || '<tr><td colspan="3">No pit stops.</td></tr>'}</tbody></table></div></div>
      </div>
      <footer class="strategy-modal-footer">
        <button type="button" class="btn btn-primary" data-open-in-creator>Open Strategy Editor</button>
      </footer>
    </section>`;
  const previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.appendChild(overlay);
  prewarmStrategyModalScroll(overlay.querySelector('.strategy-modal'));
  const close = () => {
    overlay.remove();
    document.body.style.overflow = previousBodyOverflow;
  };
  overlay.querySelector('[data-open-in-creator]').addEventListener('click', () => {
    const model = creatorModelFromComputedPlan(result, d);
    openStrategyCreator(model, `Loaded ${plan.label}. Stints and stops are editable.`);
  });
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  overlay.querySelector('.modal-close').focus();
}

function defaultCreatorStop() {
  return { fuelMode: 'usage', fueling: 'auto', manualTarget: 100, tires: '0', overrideTireTimes: false, pitLoss: 0, warmupLoss: 0 };
}

function createCreatorModel(d) {
  return {
    globalVeTarget: d.usage_per_lap,
    fuelAddedPerSecond: DEFAULTS.fuel_added_per_second,
    tireTimes: { twoPit: 5, twoWarmup: 5, fourPit: 12, fourWarmup: 10 },
    stints: [{ laps: Math.max(1, d.laps_fp), veOverride: null, lapTimeOverride: null, stopAfter: null }],
  };
}

function creatorModelFromComputedPlan(result, d) {
  const model = createCreatorModel(d);
  model.stints = [];
  let previousStopLap = 0;
  result.stop_laps.forEach((stopLap, index) => {
    const stintLaps = stopLap - previousStopLap;
    const scenario = validScenarioFor(stintLaps, d);
    const stop = defaultCreatorStop();
    stop.tires = index + 1 > d.MAX_STINTS_PER_SET ? '4' : '0';
    model.stints.push({
      laps: stintLaps,
      lapTimeOverride: null,
      veOverride: scenario
        ? (d.usage_mode === 've' ? scenario.paceValue * 100 : scenario.fuel_l_per_lap)
        : d.usage_per_lap,
      stopAfter: stop,
    });
    previousStopLap = stopLap;
  });
  const finalLaps = Math.max(1, Math.ceil(result.final_laps));
  const finalScenario = validScenarioFor(finalLaps, d);
  model.stints.push({
    laps: finalLaps,
    lapTimeOverride: null,
    veOverride: finalScenario
      ? (d.usage_mode === 've' ? finalScenario.paceValue * 100 : finalScenario.fuel_l_per_lap)
      : d.usage_per_lap,
    stopAfter: null,
  });
  return model;
}

function renderCreatorModalBody(modal, model) {
  const d = state.data || getInputs();
  const builder = modal.querySelector('.creator-builder-body');
  modal.__creatorVirtual = modal.__creatorVirtual || { start: 0, rowHeight: 330 };
  modal.__creatorVirtual.model = model;
  const start = Math.min(modal.__creatorVirtual.start, Math.max(0, model.stints.length - 12));
  modal.__creatorVirtual.start = start;
  const end = Math.min(model.stints.length, start + 12);
  const topHeight = start * modal.__creatorVirtual.rowHeight;
  const bottomHeight = Math.max(0, (model.stints.length - end) * modal.__creatorVirtual.rowHeight);
  builder.innerHTML = `<div class="creator-virtual-spacer" style="height:${topHeight}px"></div>`
    + model.stints.slice(start, end).map((stint, offset) => {
    const index = start + offset;
    const stop = stint.stopAfter || defaultCreatorStop();
    const hasNextStint = index < model.stints.length - 1;
    const veTarget = stint.veOverride ?? model.globalVeTarget;
    const collapsed = Boolean(stint.collapsed);
    return `
      <div class="creator-sequence-item${collapsed ? ' is-collapsed' : ''}">
        <section class="creator-stint${collapsed ? ' is-collapsed' : ''}" data-stint-index="${index}">
          <div class="creator-section-heading"><div class="creator-stint-title"><button type="button" class="btn btn-ghost creator-collapse-toggle" data-action="toggle-stint" data-index="${index}" aria-expanded="${!collapsed}" aria-label="${collapsed ? 'Expand' : 'Collapse'} stint ${index + 1}">${collapsed ? '+' : '-'}</button><h3>Stint ${index + 1}</h3></div><div class="creator-reorder">
            <button type="button" class="btn btn-ghost" data-action="move-up" data-index="${index}" aria-label="Move stint ${index + 1} up" ${index === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="btn btn-ghost" data-action="move-down" data-index="${index}" aria-label="Move stint ${index + 1} down" ${index === model.stints.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="btn btn-ghost" data-action="remove-stint" data-index="${index}" aria-label="Remove stint ${index + 1}" ${model.stints.length === 1 ? 'disabled' : ''}>Remove</button>
          </div></div>
          <div class="creator-fields creator-stint-fields${collapsed ? ' is-hidden' : ''}">
            <label>Laps<input type="number" min="1" step="1" value="${stint.laps}" data-stint-field="laps"></label>
            <label class="creator-override-label"><input type="checkbox" data-stint-field="override-enabled" ${stint.veOverride !== null ? 'checked' : ''}> Override usage target</label>
            <label>${d.usage_mode === 've' ? 'VE usage target (%)' : 'Fuel usage target (L/lap)'}<input type="number" min="0.01" ${d.usage_mode === 've' ? 'max="100"' : ''} step="0.01" value="${formatVePercent(veTarget)}" data-precise-value="${veTarget}" data-stint-field="ve-target" ${stint.veOverride === null ? 'disabled' : ''}></label>
            <label class="creator-override-label"><input type="checkbox" data-stint-field="lap-time-override-enabled" ${stint.lapTimeOverride !== null ? 'checked' : ''}> Override lap time target</label>
            <label>Lap time target<input type="text" inputmode="decimal" value="${stint.lapTimeOverride ? decimalToLapTimeString(stint.lapTimeOverride) : decimalToLapTimeString(estimateCreatorLapTime(veTarget, d) || d.lap_time_s)}" data-stint-field="lap-time-target" ${stint.lapTimeOverride === null ? 'disabled' : ''}></label>
          </div>
        </section>
        ${hasNextStint ? `<section class="creator-stop" data-stop-index="${index}">
          <h4>Stop after stint ${index + 1}</h4>
          <div class="creator-fields">
            <label>Refuel target mode<select data-stop-field="fuel-mode"><option value="usage" ${stop.fuelMode === 'usage' ? 'selected' : ''}>${d.usage_mode === 've' ? 'Required VE' : 'Required fuel rate'}</option><option value="ratio" ${stop.fuelMode === 'ratio' ? 'selected' : ''}>Required fuel ratio</option></select></label>
            <label>Fueling<select data-stop-field="fueling" ${stop.fuelMode === 'ratio' ? 'disabled' : ''}><option value="auto" ${stop.fueling === 'auto' || stop.fuelMode === 'ratio' ? 'selected' : ''}>Automatic</option><option value="manual" ${stop.fueling === 'manual' && stop.fuelMode !== 'ratio' ? 'selected' : ''}>Manual</option></select></label>
            <label data-manual-target-label>${stop.fuelMode === 'ratio' ? 'Desired fuel ratio' : 'Desired exit fuel (%)'}<input type="number" min="0.01" step="0.01" value="${formatVePercent(stop.manualTarget)}" data-stop-field="manual-target" ${stop.fueling === 'auto' ? 'disabled' : ''}></label>
            <label>Tires<select data-stop-field="tires"><option value="0" ${stop.tires === '0' ? 'selected' : ''}>None</option><option value="2" ${stop.tires === '2' ? 'selected' : ''}>2 tires</option><option value="4" ${stop.tires === '4' ? 'selected' : ''}>4 tires</option></select></label>
            <label class="creator-override-label"><input type="checkbox" data-stop-field="override-times" ${stop.overrideTireTimes ? 'checked' : ''}> Override tire times</label>
            <label>Pit loss (s)<input type="number" min="0" step="0.1" value="${stop.pitLoss}" data-stop-field="pit-loss" ${stop.overrideTireTimes ? '' : 'disabled'}></label>
            <label>Warm-up loss (s)<input type="number" min="0" step="0.1" value="${stop.warmupLoss}" data-stop-field="warmup-loss" ${stop.overrideTireTimes ? '' : 'disabled'}></label>
          </div>
          <p class="creator-stop-hint" data-stop-hint></p>
        </section>` : ''}
      </div>`;
  }).join('')
    + `<div class="creator-virtual-spacer" style="height:${bottomHeight}px"></div>`;
  syncCreatorControls(modal);
  if (!modal.__creatorScrollListener) {
    modal.__creatorScrollListener = true;
    let frame = 0;
    modal.addEventListener('scroll', () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const virtual = modal.__creatorVirtual;
        if (!virtual) return;
        const builder = modal.querySelector('.creator-builder-body');
        const viewportOffset = Math.max(0, modal.scrollTop - builder.offsetTop);
        const nextStart = Math.max(0, Math.floor(viewportOffset / virtual.rowHeight) - 2);
        if (nextStart !== virtual.start) {
          virtual.start = nextStart;
          renderCreatorModalBody(modal, virtual.model);
        }
      });
    }, { passive: true });
  }
}

function readCreatorModel(modal) {
  const number = (selector, fallback = 0) => {
    const value = Number(modal.querySelector(selector)?.value);
    return Number.isFinite(value) ? value : fallback;
  };
  const cached = modal.__creatorVirtual?.model;
  const model = {
    globalVeTarget: number('#creatorGlobalVeTarget'),
    fuelAddedPerSecond: number('#creatorFuelAddedPerSecond', DEFAULTS.fuel_added_per_second),
    tireTimes: {
      twoPit: number('#creatorTwoPit'), twoWarmup: number('#creatorTwoWarmup'),
      fourPit: number('#creatorFourPit'), fourWarmup: number('#creatorFourWarmup'),
    },
    stints: cached
      ? cached.stints.map(stint => ({ ...stint, stopAfter: stint.stopAfter ? { ...stint.stopAfter } : null }))
      : [],
  };
  modal.querySelectorAll('[data-stint-index]').forEach(section => {
    const index = Number(section.dataset.stintIndex);
    const get = field => section.querySelector(`[data-stint-field="${field}"]`);
    const targetInput = get('ve-target');
    const target = Number(targetInput.dataset.preciseValue ?? targetInput.value);
    const lapTimeOverrideInput = get('lap-time-target');
    const lapTimeOverrideSeconds = lapTimeStringToSeconds(lapTimeOverrideInput.value);
    model.stints[index] = {
      laps: Number(get('laps').value),
      veOverride: get('override-enabled').checked && Number.isFinite(target) ? target : null,
      lapTimeOverride: get('lap-time-override-enabled').checked && Number.isFinite(lapTimeOverrideSeconds) && lapTimeOverrideSeconds > 0
        ? lapTimeOverrideSeconds
        : null,
      collapsed: section.classList.contains('is-collapsed'),
      stopAfter: model.stints[index]?.stopAfter || null,
    };
  });
  modal.querySelectorAll('[data-stop-index]').forEach(section => {
    const index = Number(section.dataset.stopIndex);
    const get = field => section.querySelector(`[data-stop-field="${field}"]`);
    const target = Number(get('manual-target').value);
    model.stints[index].stopAfter = {
      fuelMode: get('fuel-mode').value,
      fueling: get('fuel-mode').value === 'ratio' ? 'auto' : get('fueling').value,
      manualTarget: Number.isFinite(target) ? target : 0,
      tires: get('tires').value,
      overrideTireTimes: get('override-times').checked,
      pitLoss: Number(get('pit-loss').value) || 0,
      warmupLoss: Number(get('warmup-loss').value) || 0,
    };
  });
  if (modal.__creatorVirtual) modal.__creatorVirtual.model = model;
  return model;
}

function syncCreatorControls(modal) {
  const model = readCreatorModel(modal);
  const d = state.data || getInputs();
  modal.querySelectorAll('[data-stint-index]').forEach(section => {
    const enabled = section.querySelector('[data-stint-field="override-enabled"]').checked;
    section.querySelector('[data-stint-field="ve-target"]').disabled = !enabled;
    const lapTimeEnabled = section.querySelector('[data-stint-field="lap-time-override-enabled"]').checked;
    const lapTimeInput = section.querySelector('[data-stint-field="lap-time-target"]');
    lapTimeInput.disabled = !lapTimeEnabled;
    if (!lapTimeEnabled) {
      const targetInput = section.querySelector('[data-stint-field="ve-target"]');
      const veTarget = Number(targetInput.dataset.preciseValue ?? targetInput.value);
      const d = state.data || getInputs();
      const targetTime = estimateCreatorLapTime(veTarget, d);
      if (Number.isFinite(targetTime) && targetTime > 0) lapTimeInput.value = decimalToLapTimeString(targetTime);
    }
  });
  modal.querySelectorAll('[data-stop-index]').forEach(section => {
    const index = Number(section.dataset.stopIndex);
    const fuelingInput = section.querySelector('[data-stop-field="fueling"]');
    const mode = section.querySelector('[data-stop-field="fuel-mode"]').value;
    if (mode === 'ratio') fuelingInput.value = 'auto';
    fuelingInput.disabled = mode === 'ratio';
    const autoFueling = fuelingInput.value === 'auto';
    const manualInput = section.querySelector('[data-stop-field="manual-target"]');
    const isFinalStop = index === model.stints.length - 2;
    const nextStint = model.stints[index + 1];
    manualInput.disabled = autoFueling;
    const targetLabel = section.querySelector('[data-manual-target-label]');
    if (mode === 'ratio' && nextStint) {
      const requiredFuelRatio = creatorRequiredFuelRatio(nextStint, model, d);
      if (Number.isFinite(requiredFuelRatio)) manualInput.value = requiredFuelRatio.toFixed(2);
      targetLabel.firstChild.textContent = 'Estimated fuel ratio';
    } else if (autoFueling && nextStint && (mode === 'usage' || isFinalStop)) {
      const requiredFuelPercent = creatorStintFuelPercent(nextStint, model, d);
      if (Number.isFinite(requiredFuelPercent)) {
        const estimatedFuel = d.usage_mode === 'fuel'
          ? requiredFuelPercent * d.tank_capacity_l / 100
          : requiredFuelPercent;
        manualInput.value = estimatedFuel.toFixed(2);
      }
      const unit = d.usage_mode === 'fuel' ? 'L' : '%';
      targetLabel.firstChild.textContent = isFinalStop
        ? `Estimated final stint fuel (${unit})`
        : `Estimated exit fuel (${unit})`;
    } else {
      if (autoFueling) manualInput.value = '100.00';
      targetLabel.firstChild.textContent = mode === 'ratio' ? 'Desired fuel ratio (L per fuel %)' : 'Desired exit fuel (%)';
    }
    const override = section.querySelector('[data-stop-field="override-times"]').checked;
    section.querySelector('[data-stop-field="pit-loss"]').disabled = !override;
    section.querySelector('[data-stop-field="warmup-loss"]').disabled = !override;
    const tires = section.querySelector('[data-stop-field="tires"]').value;
    const hint = section.querySelector('[data-stop-hint]');
    const overrideCheckbox = section.querySelector('[data-stop-field="override-times"]');
    if (tires === '0') overrideCheckbox.checked = false;
    overrideCheckbox.disabled = tires === '0';
    const overrideEnabled = overrideCheckbox.checked && tires !== '0';
    section.querySelector('[data-stop-field="pit-loss"]').disabled = !overrideEnabled;
    section.querySelector('[data-stop-field="warmup-loss"]').disabled = !overrideEnabled;
    const pitLoss = Number(modal.querySelector(tires === '2' ? '#creatorTwoPit' : '#creatorFourPit')?.value) || 0;
    const warmupLoss = Number(modal.querySelector(tires === '2' ? '#creatorTwoWarmup' : '#creatorFourWarmup')?.value) || 0;
    const timing = tires === '0' ? 'No tire time' : `${pitLoss} s pit + ${warmupLoss} s warm-up`;
    hint.textContent = autoFueling
      ? `${isFinalStop ? 'Automatic fueling estimates the fuel required for the final stint.' : 'Automatic fueling calculates the target from the following stint.'} ${timing} before overrides.`
      : timing;
  });
}

function creatorLapsForLapTime(lapTimeSeconds, d) {
  if (!Number.isFinite(lapTimeSeconds) || lapTimeSeconds <= 0) return null;
  const lapsOptions = [d.laps_fp, d.laps_fp1, d.laps_fp2, d.laps_fp3, d.laps_fp4];
  const lapTimes = lapsOptions.map((laps, lapsSaved) => {
    const edited = d.ve_lap_times?.[lapsSaved];
    return Number.isFinite(edited) && edited > 0
      ? edited
      : calculateFallbackLapTime(d.lap_time_s, lapsSaved);
  });
  let nearestIndex = 0;
  lapTimes.forEach((lapTime, index) => {
    if (Math.abs(lapTime - lapTimeSeconds) < Math.abs(lapTimes[nearestIndex] - lapTimeSeconds)) nearestIndex = index;
  });
  return lapsOptions[nearestIndex];
}

function estimateCreatorLapTime(vePercent, d) {
  const usageRate = d.usage_mode === 've'
    ? vePercent / 100
    : vePercent / d.tank_capacity_l;
  if (!Number.isFinite(usageRate) || usageRate <= 0) return null;
  const lapsSaved = Math.max(0, (1 / usageRate) - (1 / d.usage_fraction));
  const nearestTableIndex = Math.round(lapsSaved);
  const tableLapTime = d.ve_lap_times?.[nearestTableIndex];
  if (nearestTableIndex >= 0 && nearestTableIndex <= 4 && Number.isFinite(tableLapTime) && tableLapTime > 0) {
    return tableLapTime;
  }
  return calculateFallbackLapTime(d.lap_time_s, lapsSaved);
}

function creatorStintFuelPercent(stint, model, d) {
  const usageTarget = stint.veOverride ?? model.globalVeTarget;
  const fuelPerLap = d.usage_mode === 've'
    ? usageTarget * d.liters_per_ve_percent
    : usageTarget;
  const tankCapacityL = d.usage_mode === 've'
    ? d.liters_per_ve_percent * 100
    : d.tank_capacity_l;
  return Number(stint.laps) * fuelPerLap / tankCapacityL * 100;
}

function creatorRequiredFuelRatio(stint, model, d) {
  const usageTarget = stint.veOverride ?? model.globalVeTarget;
  const fuelPerLap = d.usage_mode === 've'
    ? usageTarget * d.liters_per_ve_percent
    : usageTarget;
  return Number(stint.laps) * fuelPerLap / 100;
}

function evaluateCreatorStrategy(model, d) {
  const errors = [];
  if (!model.stints.length) errors.push('Add at least one stint.');
  if (!(model.globalVeTarget > 0)) errors.push('Global usage target must be greater than zero.');
  if (d.usage_mode === 've' && !(d.liters_per_ve_percent > 0)) errors.push('Fuel ratio must be greater than zero.');
  if (d.usage_mode === 'fuel' && (!(model.fuelAddedPerSecond > 0) || !Number.isFinite(model.fuelAddedPerSecond))) {
    errors.push('Fuel added per second must be greater than zero.');
  }
  Object.values(model.tireTimes).forEach(value => {
    if (!Number.isFinite(value) || value < 0) errors.push('Tire pit and warm-up losses must be zero or greater.');
  });
  const tankCapacityL = d.usage_mode === 've'
    ? d.liters_per_ve_percent * 100
    : d.tank_capacity_l;
  const stints = model.stints.map((stint, index) => {
    const laps = Number(stint.laps);
    const vePercent = stint.veOverride ?? model.globalVeTarget;
    const lapTime = stint.lapTimeOverride ?? estimateCreatorLapTime(vePercent, d);
    const fuelPerLap = d.usage_mode === 've'
      ? vePercent * d.liters_per_ve_percent
      : vePercent;
    if (!Number.isInteger(laps) || laps < 1) errors.push(`Stint ${index + 1} needs a positive whole number of laps.`);
    if (!(vePercent > 0)) errors.push(`Stint ${index + 1} needs a usage target greater than zero.`);
    const totalFuelL = laps * fuelPerLap;
    const totalFuelPercent = totalFuelL / tankCapacityL * 100;
    return { ...stint, laps, vePercent, fuelPerLap, lapTime, totalFuelL, totalFuelPercent };
  });

  let elapsedS = 0;
  let totalPitS = 0;
  let totalWarmupS = 0;
  let fuelRemaining = 100;
  let fuelRatio = 1;
  let raceLaps = 0;
  let raceClock = 0;
  let raceFinished = false;
  const stops = [];
  for (let index = 0; index < stints.length; index += 1) {
    const stint = stints[index];
    if (!Number.isFinite(stint.lapTime) || !Number.isFinite(stint.totalFuelL)) continue;
    if (index > 0) {
      const stop = stints[index - 1].stopAfter || defaultCreatorStop();
      const isFinalStop = index === stints.length - 1;
      let exitFuel;
      if (stop.fueling === 'auto' && isFinalStop && stop.fuelMode !== 'ratio') {
        fuelRatio = 1;
        exitFuel = stint.totalFuelPercent;
      } else if (stop.fuelMode === 'ratio') {
        fuelRatio = stint.totalFuelL / 100;
        exitFuel = 100;
        if (!(fuelRatio > 0)) {
          errors.push(`Stop ${index} fuel ratio must be greater than zero.`);
          fuelRatio = 1;
        }
      } else {
        fuelRatio = 1;
        exitFuel = stop.fueling === 'auto' ? stint.totalFuelPercent : stop.manualTarget;
      }
      if (exitFuel > 100) errors.push(`Stop ${index} requires more than a full tank for Stint ${index + 1}.`);
      if (!(exitFuel > 0)) errors.push(`Stop ${index} exit fuel target must be greater than zero.`);
      const refill = Math.max(0, exitFuel - fuelRemaining);
      const tireTimes = stop.tires === '2'
        ? { pit: model.tireTimes.twoPit, warmup: model.tireTimes.twoWarmup }
        : stop.tires === '4'
          ? { pit: model.tireTimes.fourPit, warmup: model.tireTimes.fourWarmup }
          : { pit: 0, warmup: 0 };
      const pitLoss = stop.tires === '0' ? 0 : stop.overrideTireTimes ? stop.pitLoss : tireTimes.pit;
      const warmupLoss = stop.tires === '0' ? 0 : stop.overrideTireTimes ? stop.warmupLoss : tireTimes.warmup;
      if (pitLoss < 0 || warmupLoss < 0) errors.push(`Stop ${index} tire losses must be zero or greater.`);
      const refillL = refill * tankCapacityL / 100;
      const fuelTimeS = d.usage_mode === 'fuel'
        ? (Number.isFinite(model.fuelAddedPerSecond) && model.fuelAddedPerSecond > 0
          ? refillL / model.fuelAddedPerSecond
          : 0)
        : refill * 0.4;
      const pitS = fuelTimeS + d.DT_TIME + pitLoss;
      fuelRemaining += refill;
      elapsedS += pitS + warmupLoss;
      totalPitS += pitS;
      totalWarmupS += warmupLoss;
      if (raceClock < d.race_time_s) raceClock += pitS + warmupLoss;
      stops.push({
        index,
        mode: stop.fueling === 'auto' && isFinalStop && stop.fuelMode !== 'ratio' ? 'usage' : stop.fuelMode,
        fueling: stop.fueling,
        exitFuel,
        ratio: fuelRatio,
        refill,
        pitS,
        warmupLoss,
        tires: stop.tires,
        pitLoss,
      });
    }
    const fuelUsed = stint.totalFuelPercent / fuelRatio;
    const fuelAvailabilityTolerance = d.usage_mode === 've' ? 2.5 : 0.001;
    if (fuelUsed > fuelRemaining + fuelAvailabilityTolerance) errors.push(`Stint ${index + 1} needs ${fuelUsed.toFixed(1)}% fuel but only ${fuelRemaining.toFixed(1)}% is available.`);
    fuelRemaining = Math.max(0, fuelRemaining - fuelUsed);
    stint.fuelUsed = fuelUsed;
    stint.fuelAfter = fuelRemaining;
    stint.fuelRatio = fuelRatio;
    const driveS = stint.laps * stint.lapTime * (1 + d.chaos_factor);
    elapsedS += driveS;
    if (!raceFinished) {
      const timeLeft = d.race_time_s - raceClock;
      if (driveS <= timeLeft) {
        raceLaps += stint.laps;
        raceClock += driveS;
      } else {
        raceLaps += Math.max(0, Math.floor(timeLeft / (stint.lapTime * (1 + d.chaos_factor))));
        raceClock = d.race_time_s;
        raceFinished = true;
      }
    }
  }
  return {
    errors: Array.from(new Set(errors)), elapsedS, totalPitS, totalWarmupS,
    totalLaps: stints.reduce((sum, stint) => sum + (Number.isFinite(stint.laps) ? stint.laps : 0), 0),
    raceLaps, fuelRemaining, stints, stops,
  };
}

function creatorStrategyCoversEvent(result, d) {
  const finalStint = result.stints[result.stints.length - 1];
  if (!finalStint || !Number.isFinite(result.elapsedS)) return true;
  const finalLapTime = Number.isFinite(finalStint.lapTime) ? finalStint.lapTime : d.lap_time_s;
  const eventFinishTime = d.race_time_s + finalLapTime * (1 + d.chaos_factor);
  return result.elapsedS >= eventFinishTime;
}

function updateCreatorSummary(modal) {
  const model = readCreatorModel(modal);
  const d = state.data || getInputs();
  const result = evaluateCreatorStrategy(model, d);
  const coversEvent = creatorStrategyCoversEvent(result, d);
  const coverageWarning = coversEvent
    ? ''
    : '<p class="creator-coverage-warning">Warning: This strategy does not cover all event laps; its total time is less than the event time plus one lap.</p>';
  const summary = modal.querySelector('.creator-summary');
  const errors = result.errors.length
    ? `<ul class="creator-errors">${result.errors.map(error => `<li>${error}</li>`).join('')}</ul>`
    : coversEvent
      ? '<p class="creator-validity">Fuel and timing targets are feasible.</p>'
      : '';
  summary.innerHTML = `
    <div class="creator-summary-stats">
      <div><span>Strategy time</span><strong class="${coversEvent ? '' : 'creator-time-warning'}">${hoursToTimeString(result.elapsedS / 3600)}</strong></div>
      <div><span>Laps covered</span><strong>${result.raceLaps}</strong></div>
      <div><span>Fuel remaining</span><strong>${result.fuelRemaining.toFixed(1)}%</strong></div>
      <div><span>Pit time</span><strong>${result.totalPitS.toFixed(1)} s</strong></div>
      <div><span>Tire warm-up</span><strong>${result.totalWarmupS.toFixed(1)} s</strong></div>
    </div>${coverageWarning}${errors}`;
  return { model, result };
}

function exportCreatorStrategy(modal) {
  const { model, result } = updateCreatorSummary(modal);
  if (result.errors.length) return;
  const d = state.data || getInputs();
  const lapTimeTable = Array.from({ length: 5 }, (_, lapsSaved) => {
    const lapTime = state.veLapTimeOverrides.has(lapsSaved)
      ? lapTimeStringToSeconds(state.veLapTimeOverrides.get(lapsSaved))
      : calculateFallbackLapTime(d.lap_time_s, lapsSaved);
    return lapTime;
  }).map((lapTime, lapsSaved) => decimalToLapTimeString(lapTime));
  const tableLabels = ['Full Push', '+1 lap save', '+2 laps save', '+3 laps save', '+4 laps save'];
  const usageTable = tableLabels.map((label, lapsSaved) => {
    let usage;
    if (d.usage_mode === 've') {
      const paceValue = lapsSaved === 0 ? d.pace_value_full_push
        : lapsSaved === 1 ? d.pace_value_fp1
          : lapsSaved === 2 ? d.pace_value_fp2
            : lapsSaved === 3 ? d.pace_value_fp3
              : d.pace_value_fp4;
      usage = `${(paceValue * 100).toFixed(2)}% VE/lap`;
    } else {
      const fuelPerLap = lapsSaved === 0 ? d.fuel_l_per_lap
        : lapsSaved === 1 ? d.fuel_fp1
          : lapsSaved === 2 ? d.fuel_fp2
            : lapsSaved === 3 ? d.fuel_fp3
              : d.fuel_fp4;
      usage = `${fuelPerLap.toFixed(2)} L/lap`;
    }
    return `- **${label}:** ${usage}; ${lapTimeTable[lapsSaved]} lap time`;
  });
  const lines = [
    '# LMU Endurance Strategy',
    '',
    `**Race duration:** ${hoursToTimeString(d.race_hours)}`,
    `**Usage mode:** ${d.usage_mode === 've' ? 'VE' : 'Fuel'}`,
    d.usage_mode === 've'
      ? `**Fuel ratio:** ${d.liters_per_ve_percent.toFixed(2)} L per 1% VE`
      : `**Fuel tank size:** ${d.tank_capacity_l.toFixed(2)} L`,
    ...(d.usage_mode === 'fuel' ? [`**Fuel added per second:** ${model.fuelAddedPerSecond.toFixed(2)} L/s`] : []),
    `**Base lap time:** ${decimalToLapTimeString(d.lap_time_s)}`,
    `**Default usage target:** ${d.usage_per_lap.toFixed(2)}${d.usage_mode === 've' ? '% VE/lap' : ' L/lap'}`,
    `**Strategy time:** ${hoursToTimeString(result.elapsedS / 3600)}`,
    `**Laps covered:** ${result.raceLaps}`,
    `**Pit time:** ${result.totalPitS.toFixed(1)} s`,
    `**Tire warm-up:** ${result.totalWarmupS.toFixed(1)} s`,
    '',
    '## Session Usage and Lap Times',
    ...usageTable,
    '',
    '## Stints and Stops',
  ];
  result.stints.forEach((stint, index) => {
    const targetLabel = d.usage_mode === 've'
      ? `${stint.vePercent.toFixed(2)}% VE/lap`
      : `${stint.vePercent.toFixed(2)} L/lap`;
    const lapTimeTarget = stint.lapTimeOverride
      ? `; lap time target ${decimalToLapTimeString(stint.lapTimeOverride)} override`
      : '';
    lines.push(`- **Stint ${index + 1}:** ${stint.laps} laps at ${targetLabel}; ${stint.fuelAfter.toFixed(1)}% fuel remaining${lapTimeTarget}`);
    if (index < result.stints.length - 1) {
      const stop = result.stops[index];
      const tireLabel = stop.tires === '0' ? 'No tire change' : `${stop.tires} tires`;
      lines.push(`  - **Stop ${index + 1}:** ${stop.mode === 'ratio' ? `fuel ratio ${stop.ratio.toFixed(2)}` : `exit fuel ${stop.exitFuel.toFixed(1)}%`}; ${stop.fueling} fuel; ${tireLabel}; ${stop.pitLoss.toFixed(1)} s pit + ${stop.warmupLoss.toFixed(1)} s warm-up`);
    }
  });
  const blob = new Blob([`${lines.join('\n')}\n`], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'lmu-endurance-strategy.md';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  const exportStatus = modal.querySelector('.creator-export-status');
  if (exportStatus) exportStatus.textContent = 'Markdown file generated.';
}

function parseCreatorMarkdown(markdown, d, currentModel) {
  if (typeof markdown !== 'string' || !markdown.trim()) throw new Error('The selected file is empty.');
  const model = {
    globalVeTarget: currentModel.globalVeTarget,
    fuelAddedPerSecond: currentModel.fuelAddedPerSecond ?? DEFAULTS.fuel_added_per_second,
    tireTimes: { ...currentModel.tireTimes },
    stints: [],
  };
  const stintMatches = Array.from(markdown.matchAll(/^-\s+\*\*Stint\s+(\d+):\*\*\s+(\d+(?:\.\d+)?)\s+laps\s+at\s+([\d.]+)([^\r\n]*lap time target ([\d:.]+) override)?/gim));
  if (!stintMatches.length) throw new Error('No stints found. Use a Markdown file exported from Strategy Editor.');

  const stopMatches = Array.from(markdown.matchAll(/^\s*-\s+\*\*Stop\s+(\d+):\*\*\s+(.+)$/gm));
  const stopsByIndex = new Map();
  stopMatches.forEach(match => {
    const stopIndex = Number(match[1]);
    const detail = match[2];
    const ratioMatch = detail.match(/fuel ratio ([\d.]+)/i);
    const exitMatch = detail.match(/exit fuel ([\d.]+)%/i);
    const fuelingMatch = detail.match(/; (auto|manual) fuel;/i);
    const tiresMatch = detail.match(/; (\d+) tires;/i);
    const timingMatch = detail.match(/([\d.]+) s pit \+ ([\d.]+) s warm-up/i);
    if (!ratioMatch && !exitMatch) throw new Error(`Stop ${stopIndex} is missing a valid fuel target.`);

    stopsByIndex.set(stopIndex - 1, {
      fuelMode: ratioMatch ? 'ratio' : 'usage',
      fueling: 'manual',
      manualTarget: Number(ratioMatch ? ratioMatch[1] : exitMatch[1]),
      tires: tiresMatch ? tiresMatch[1] : '0',
      overrideTireTimes: Boolean(timingMatch && tiresMatch && tiresMatch[1] !== '0'),
      pitLoss: timingMatch ? Number(timingMatch[1]) : 0,
      warmupLoss: timingMatch ? Number(timingMatch[2]) : 0,
    });
  });

  const raceDurationMatch = markdown.match(/\*\*Race duration:\*\*\s+([^\r\n]+)/i);
  const usageModeMatch = markdown.match(/\*\*Usage mode:\*\*\s+(VE|Fuel)/i);
  const fuelRatioMatch = markdown.match(/\*\*Fuel ratio:\*\*\s+([\d.]+)/i);
  const fuelTankSizeMatch = markdown.match(/\*\*Fuel tank size:\*\*\s+([\d.]+)\s*L/i);
  const fuelAddedPerSecondMatch = markdown.match(/\*\*Fuel added per second:\*\*\s+([\d.]+)\s*L\/s/i);
  const baseLapTimeMatch = markdown.match(/\*\*Base lap time:\*\*\s+([^\r\n]+)/i);
  const defaultTargetMatch = markdown.match(/\*\*Default usage target:\*\*\s+([\d.]+)/i);
  if (raceDurationMatch) state.inputs.race_hours.value = raceDurationMatch[1].trim();
  if (usageModeMatch) {
    const mode = usageModeMatch[1].toLowerCase() === 'fuel' ? 'fuel' : 've';
    state.usageMode = mode;
    state.inputs.usage_mode.checked = mode === 'fuel';
  }
  if (fuelRatioMatch) state.inputs.liters_per_ve_percent.value = Number(fuelRatioMatch[1]).toFixed(2);
  if (fuelTankSizeMatch) state.inputs.fuel_tank_size.value = Number(fuelTankSizeMatch[1]).toFixed(2);
  if (fuelAddedPerSecondMatch) model.fuelAddedPerSecond = Number(fuelAddedPerSecondMatch[1]);
  if (baseLapTimeMatch) {
    const baseLapTime = lapTimeStringToSeconds(baseLapTimeMatch[1].trim());
    if (Number.isFinite(baseLapTime) && baseLapTime > 0) setLapTimeControls(baseLapTime);
  }
  if (defaultTargetMatch) state.inputs.usage_per_lap.value = Number(defaultTargetMatch[1]).toFixed(2);

  const usageRows = Array.from(markdown.matchAll(/^-\s+\*\*(?:Full Push|(\+(\d+) lap(?:s)? save)):\*\*\s+[^;]+;\s+(\d+:\d{2}(?:\.\d+)?)\s+lap time/gim));
  state.veLapTimeOverrides.clear();
  usageRows.forEach((match) => {
    const lapsSaved = match[2] ? Number(match[2]) : 0;
    const lapTime = lapTimeStringToSeconds(match[3]);
    if (Number.isFinite(lapTime) && lapTime > 0) {
      state.veLapTimeOverrides.set(lapsSaved, decimalToLapTimeString(lapTime));
    }
  });
  updateUsageModeFields();
  calculate();

  let firstTarget = null;
  stintMatches.forEach((match, index) => {
    const laps = Number(match[2]);
    const target = Number(match[3]);
    if (!Number.isInteger(laps) || laps < 1) throw new Error(`Stint ${index + 1} needs a positive whole number of laps.`);
    if (!Number.isFinite(target) || target <= 0) throw new Error(`Stint ${index + 1} needs a valid usage target.`);
    if (firstTarget === null) firstTarget = target;
    const lapTimeOverride = match[5] ? lapTimeStringToSeconds(match[5]) : null;
    model.stints.push({
      laps,
      veOverride: target,
      lapTimeOverride: Number.isFinite(lapTimeOverride) && lapTimeOverride > 0 ? lapTimeOverride : null,
      collapsed: false,
      stopAfter: stopsByIndex.get(index) || null,
    });
  });
  model.stints[model.stints.length - 1].stopAfter = null;
  model.globalVeTarget = firstTarget;
  return model;
}

function openStrategyCreator(initialModel = null, loadStatus = '') {
  if (!validateUsageInputs()) return;
  document.getElementById('strategyCreatorModal')?.remove();
  const d = state.data || getInputs();
  const model = initialModel || createCreatorModel(d);
  const overlay = document.createElement('div');
  overlay.id = 'strategyCreatorModal';
  overlay.className = 'strategy-modal-overlay';
  overlay.innerHTML = `
    <section class="strategy-modal creator-modal" role="dialog" aria-modal="true" aria-labelledby="creatorModalTitle">
      <header class="strategy-modal-header">
        <div><p class="eyebrow">CUSTOM RACE PLAN</p><h2 id="creatorModalTitle">Strategy Editor</h2></div>
        <button class="btn btn-ghost modal-close" type="button" aria-label="Close">Close</button>
      </header>
      <section class="creator-load-computed" aria-label="Load a strategy">
        <label>Computed strategy<select id="creatorComputedPlanSelect"><option value="">Choose a computed strategy</option><option value="planA">Plan A — Full Push Benchmark</option><option value="planB">Plan B — Best GA</option><option value="planC">Plan C — One Fewer Stop GA</option></select></label>
        <button type="button" class="btn btn-secondary" data-action="load-computed" disabled>Load into editor</button>
        <div class="creator-markdown-load"><input id="creatorMarkdownFile" type="file" accept=".md,text/markdown" hidden><button type="button" class="btn btn-secondary" data-action="import-markdown">Import strategy (.md)</button></div>
        <span class="creator-load-status" aria-live="polite"></span>
      </section>
      <section class="creator-global-settings" aria-label="Strategy defaults">
            <label>${d.usage_mode === 've' ? 'Default VE usage target (%)' : 'Default fuel usage target (L/lap)'}<input id="creatorGlobalVeTarget" type="number" min="0.01" ${d.usage_mode === 've' ? 'max="100"' : ''} step="0.01" value="${formatVePercent(model.globalVeTarget)}"></label>
        ${d.usage_mode === 'fuel' ? `<label>Fuel added per second (L/s)<input id="creatorFuelAddedPerSecond" type="number" min="0.01" step="0.01" value="${model.fuelAddedPerSecond}"></label>` : ''}
        <fieldset><legend>2 tires</legend><label>Pit loss (s)<input id="creatorTwoPit" type="number" min="0" step="0.1" value="${model.tireTimes.twoPit}"></label><label>Warm-up (s)<input id="creatorTwoWarmup" type="number" min="0" step="0.1" value="${model.tireTimes.twoWarmup}"></label></fieldset>
        <fieldset><legend>4 tires</legend><label>Pit loss (s)<input id="creatorFourPit" type="number" min="0" step="0.1" value="${model.tireTimes.fourPit}"></label><label>Warm-up (s)<input id="creatorFourWarmup" type="number" min="0" step="0.1" value="${model.tireTimes.fourWarmup}"></label></fieldset>
      </section>
      <div class="creator-toolbar"><span>Stints and stops</span><button type="button" class="btn btn-secondary" data-action="add-stint">Add stint</button></div>
      <div class="creator-builder-body"></div>
      <div class="creator-summary" aria-live="polite"></div>
      <footer class="strategy-modal-footer"><span class="creator-export-status" aria-live="polite"></span><button type="button" class="btn btn-secondary" data-action="view">View strategy</button><button type="button" class="btn btn-primary" data-action="export">Export strategy (.md)</button><button type="button" class="btn btn-secondary modal-close">Close</button></footer>
    </section>`;
  const previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.appendChild(overlay);
  const modal = overlay.querySelector('.strategy-modal');
  prewarmStrategyModalScroll(modal);
  modal.querySelectorAll('#creatorComputedPlanSelect option[value^="plan"]').forEach(option => {
    option.disabled = !state[option.value];
  });
  renderCreatorModalBody(modal, model);
  updateCreatorSummary(modal);
  modal.querySelector('.creator-load-status').textContent = loadStatus;
  const close = () => {
    overlay.remove();
    document.body.style.overflow = previousBodyOverflow;
  };
  overlay.querySelectorAll('.modal-close').forEach(button => button.addEventListener('click', close));
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  overlay.addEventListener('input', event => {
    if (event.target.matches('[data-stint-field="lap-time-target"]')) {
      const lapTime = lapTimeStringToSeconds(event.target.value);
      const laps = creatorLapsForLapTime(lapTime, d);
      if (laps !== null) {
        const section = event.target.closest('[data-stint-index]');
        section.querySelector('[data-stint-field="laps"]').value = laps;
      }
    }
    if (event.target.matches('[data-stint-field="ve-target"]')) {
      event.target.dataset.preciseValue = event.target.value;
    }
    syncCreatorControls(modal);
    updateCreatorSummary(modal);
  });
  overlay.addEventListener('change', event => {
    if (event.target.id === 'creatorMarkdownFile') {
      const file = event.target.files?.[0];
      if (!file) return;
      file.text().then(text => {
        try {
          const imported = parseCreatorMarkdown(text, d, readCreatorModel(modal));
          if (d.usage_mode === 'fuel') {
            modal.querySelector('#creatorFuelAddedPerSecond').value = imported.fuelAddedPerSecond;
          }
          renderCreatorModalBody(modal, imported);
          updateCreatorSummary(modal);
          modal.querySelector('.creator-load-status').textContent = `Imported ${file.name}: ${imported.stints.length} stints.`;
        } catch (error) {
          modal.querySelector('.creator-load-status').textContent = error instanceof Error ? error.message : 'Could not import Markdown strategy.';
        }
        event.target.value = '';
      }).catch(() => {
        modal.querySelector('.creator-load-status').textContent = 'Could not read the selected file.';
        event.target.value = '';
      });
      return;
    }
    if (event.target.matches('[data-stint-field="ve-target"]')) {
      const preciseValue = Number(event.target.dataset.preciseValue);
      if (Number.isFinite(preciseValue)) event.target.value = formatVePercent(preciseValue);
    }
    if (event.target.id === 'creatorGlobalVeTarget') {
      const veTarget = Number(event.target.value);
      if (Number.isFinite(veTarget)) event.target.value = formatVePercent(veTarget);
    }
      if (event.target.matches('#creatorComputedPlanSelect')) {
      modal.querySelector('[data-action="load-computed"]').disabled = !state[event.target.value];
    }
    if (event.target.matches('[data-stop-field="fuel-mode"]')) {
      const target = event.target.closest('[data-stop-index]').querySelector('[data-stop-field="manual-target"]');
      if (event.target.value === 'ratio' && Number(target.value) >= 10) target.value = '1.00';
      if (event.target.value === 'usage' && Number(target.value) < 10) target.value = '100';
    }
    if (event.target.matches('[data-stop-field="override-times"]') && event.target.checked) {
      const section = event.target.closest('[data-stop-index]');
      const tireCount = section.querySelector('[data-stop-field="tires"]').value;
      const pitSelector = tireCount === '2' ? '#creatorTwoPit' : '#creatorFourPit';
      const warmupSelector = tireCount === '2' ? '#creatorTwoWarmup' : '#creatorFourWarmup';
      section.querySelector('[data-stop-field="pit-loss"]').value = modal.querySelector(pitSelector).value;
      section.querySelector('[data-stop-field="warmup-loss"]').value = modal.querySelector(warmupSelector).value;
    }
    syncCreatorControls(modal);
    updateCreatorSummary(modal);
  });
  overlay.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'import-markdown') {
      modal.querySelector('#creatorMarkdownFile')?.click();
      return;
    }
    if (action === 'export') {
      exportCreatorStrategy(modal);
      return;
    }
    if (action === 'view') {
      showCreatorStrategyView(modal);
      return;
    }
    if (action === 'load-computed') {
      const current = readCreatorModel(modal);
      const planKey = modal.querySelector('#creatorComputedPlanSelect').value;
      if (!state[planKey]) return;
      const imported = creatorModelFromComputedPlan(state[planKey], d);
      imported.globalVeTarget = current.globalVeTarget;
      imported.tireTimes = current.tireTimes;
      renderCreatorModalBody(modal, imported);
      updateCreatorSummary(modal);
      modal.querySelector('.creator-load-status').textContent = `Loaded ${planKey.replace('plan', 'Plan ')}. Stints and stops are editable.`;
      return;
    }
    const current = readCreatorModel(modal);
    const index = Number(button.dataset.index);
    if (action === 'toggle-stint') {
      current.stints[index].collapsed = !current.stints[index].collapsed;
      renderCreatorModalBody(modal, current);
      updateCreatorSummary(modal);
      return;
    }
    if (action === 'add-stint') {
      current.stints[current.stints.length - 1].stopAfter = defaultCreatorStop();
      current.stints.push({ laps: Math.max(1, d.laps_fp), veOverride: null, stopAfter: null });
    } else if (action === 'remove-stint' && current.stints.length > 1) {
      current.stints.splice(index, 1);
      current.stints[current.stints.length - 1].stopAfter = null;
    } else if (action === 'move-up' && index > 0) {
      [current.stints[index - 1], current.stints[index]] = [current.stints[index], current.stints[index - 1]];
    } else if (action === 'move-down' && index < current.stints.length - 1) {
      [current.stints[index + 1], current.stints[index]] = [current.stints[index], current.stints[index + 1]];
    }
    if (current.stints.length > 1 && !current.stints[current.stints.length - 2].stopAfter) {
      current.stints[current.stints.length - 2].stopAfter = defaultCreatorStop();
    }
    current.stints[current.stints.length - 1].stopAfter = null;
    renderCreatorModalBody(modal, current);
    updateCreatorSummary(modal);
  });
  overlay.querySelector('.modal-close').focus({ preventScroll: true });
}

function showCreatorStrategyView(creatorModal) {
  const { result } = updateCreatorSummary(creatorModal);
  if (result.errors.length) return;
  document.getElementById('creatorStrategyViewModal')?.remove();
  const d = state.data || getInputs();
  const coversEvent = creatorStrategyCoversEvent(result, d);
  const coverageWarning = coversEvent
    ? ''
    : '<p class="creator-coverage-warning">Warning: This strategy does not cover all event laps; its total time is less than the event time plus one lap.</p>';
  const stintRows = result.stints.map((stint, index) => {
    const driveTime = stint.laps * stint.lapTime * (1 + d.chaos_factor);
    const target = d.usage_mode === 've' ? `${stint.vePercent.toFixed(2)}%` : `${stint.vePercent.toFixed(2)} L`;
    return `<tr><td>Stint ${index + 1}</td><td>${stint.laps} laps</td><td>${target}</td><td>${hoursToTimeString(driveTime / 3600)}</td><td>${stint.fuelAfter.toFixed(1)}%</td></tr>`;
  }).join('');
  const stopRows = result.stops.map((stop, index) => {
    const tireLabel = stop.tires === '0' ? 'None' : `${stop.tires} tires`;
    return `<tr><td>Stop ${index + 1}</td><td>${stop.mode === 'ratio' ? `Ratio ${stop.ratio.toFixed(2)}` : `Exit fuel ${stop.exitFuel.toFixed(1)}%`}</td><td>${stop.refill.toFixed(1)}%</td><td>${tireLabel}</td><td>${stop.pitS.toFixed(1)} s + ${stop.warmupLoss.toFixed(1)} s warm-up</td></tr>`;
  }).join('');
  const overlay = document.createElement('div');
  overlay.id = 'creatorStrategyViewModal';
  overlay.className = 'strategy-modal-overlay strategy-view-overlay';
  overlay.innerHTML = `
    <section class="strategy-modal computed-modal" role="dialog" aria-modal="true" aria-labelledby="creatorViewTitle">
      <header class="strategy-modal-header"><div><p class="eyebrow">CURRENT STRATEGY</p><h2 id="creatorViewTitle">Strategy View</h2></div><button class="btn btn-ghost modal-close" type="button" aria-label="Close">Close</button></header>
      <div class="creator-summary-stats">
        <div><span>Strategy time</span><strong class="${coversEvent ? '' : 'creator-time-warning'}">${hoursToTimeString(result.elapsedS / 3600)}</strong></div>
        <div><span>Laps covered</span><strong>${result.raceLaps}</strong></div>
        <div><span>Race duration</span><strong>${hoursToTimeString(d.race_hours)}</strong></div>
        <div><span>Fuel remaining</span><strong>${result.fuelRemaining.toFixed(1)}%</strong></div>
        <div><span>Total pit time</span><strong>${(result.totalPitS + result.totalWarmupS).toFixed(1)} s</strong></div>
      </div>
      ${coverageWarning}
      <div class="computed-detail-grid">
        <div><h3>Stints</h3><div class="table-shell"><table><thead><tr><th>Stint</th><th>Laps</th><th>Usage target</th><th>Drive time</th><th>Fuel left</th></tr></thead><tbody>${stintRows}</tbody></table></div></div>
        <div><h3>Pit stops</h3><div class="table-shell"><table><thead><tr><th>Stop</th><th>Fuel mode</th><th>Added</th><th>Tires</th><th>Losses</th></tr></thead><tbody>${stopRows || '<tr><td colspan="5">No pit stops.</td></tr>'}</tbody></table></div></div>
      </div>
      <footer class="strategy-modal-footer"><button type="button" class="btn btn-primary" data-export-view>Export strategy (.md)</button><button type="button" class="btn btn-secondary modal-close">Close</button></footer>
    </section>`;
  const previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.appendChild(overlay);
  prewarmStrategyModalScroll(overlay.querySelector('.strategy-modal'));
  const close = () => {
    overlay.remove();
    document.body.style.overflow = previousBodyOverflow;
  };
  overlay.querySelectorAll('.modal-close').forEach(button => button.addEventListener('click', close));
  overlay.querySelector('[data-export-view]').addEventListener('click', () => exportCreatorStrategy(creatorModal));
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  overlay.querySelector('.modal-close').focus({ preventScroll: true });
}

function computeStintSegments(result, d) {
  const segments = [];
  let clock = 0;
  let prev = 0;
  let nTireStints = 0;
  for (let i = 0; i < result.stop_laps.length; i += 1) {
    const stopLap = result.stop_laps[i];
    const stintLaps = stopLap - prev;
    nTireStints += 1;
    const isTyreChange = nTireStints > d.MAX_STINTS_PER_SET;
    const scenario = validScenarioFor(stintLaps, d);
    if (!scenario) break;
    const driveS = stintLaps * scenario.lt * (1 + d.chaos_factor);
    const fuelAdded = stintLaps * scenario.fuel_l_per_lap;
    const pitS = refuelTime(fuelAdded, isTyreChange, d);
    segments.push({ type: 'stint', start_s: clock, end_s: clock + driveS, ve_label: scenario.label, stint_num: i + 1 });
    clock += driveS;
    segments.push({ 
      type: 'pit', 
      start_s: clock, 
      end_s: clock + pitS, 
      pit_lap: stopLap,
      fuel_added_l: fuelAdded,
      is_tyre_change: isTyreChange,
      pit_num: i + 1
    });
    clock += pitS;
    prev = stopLap;
  }
  const finalLaps = result.final_laps;
  const scenario = validScenarioFor(finalLaps, d);
  if (scenario) {
    const driveS = finalLaps * scenario.lt * (1 + d.chaos_factor);
    segments.push({ type: 'stint', start_s: clock, end_s: clock + driveS, ve_label: scenario.label, stint_num: result.stop_laps.length + 1 });
  }
  return segments;
}

function drawGanttChart() {
  const canvas = elements.ganttCanvas;
  const ctx = canvas.getContext('2d');
  const d = state.data;
  // Bug fix 2: if the canvas has zero client dimensions (panel is hidden), defer drawing
  // until the comparison tab becomes active.
  if (canvas.clientWidth === 0 || canvas.clientHeight === 0) {
    state.ganttDirty = true;
    return;
  }
  state.ganttDirty = false;
  const width = canvas.clientWidth * window.devicePixelRatio;
  const height = canvas.clientHeight * window.devicePixelRatio;
  canvas.width = width;
  canvas.height = height;
  ctx.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fillRect(0, 0, cw, ch);
  if (!d) return;
  const plans = [
    { label: 'Plan A', result: state.planA },
    { label: 'Plan B', result: state.planB },
    { label: 'Plan C', result: state.planC },
  ];
  const marginLeft = 96;
  const marginRight = 24;
  const marginTop = 36;
  const chartHeight = ch - marginTop - 60;
  const rowHeight = (chartHeight - 20) / plans.length;
  const raceMinutes = d.race_time_s / 60;
  // Store segment data for hover detection
  state.ganttSegments = [];
  ctx.font = '13px Inter, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText('Race timeline (minutes)', marginLeft, 18);
  const contentWidth = cw - marginLeft - marginRight;
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= raceMinutes; x += 30) {
    const xpos = marginLeft + (x / raceMinutes) * contentWidth;
    ctx.beginPath();
    ctx.moveTo(xpos, marginTop);
    ctx.lineTo(xpos, marginTop + chartHeight);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillText(`${x}`, xpos + 2, marginTop + chartHeight + 18);
  }
  plans.forEach((plan, index) => {
    const y = marginTop + index * rowHeight + 10;
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillText(plan.label, 12, y + rowHeight / 2 + 3);
    if (!plan.result) {
      ctx.fillStyle = 'rgba(204,204,204,0.35)';
      ctx.fillRect(marginLeft, y, contentWidth, rowHeight * 0.5);
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.fillText('N/A', marginLeft + contentWidth / 2 - 12, y + rowHeight / 2 + 4);
      return;
    }
    const segments = computeStintSegments(plan.result, d);
    segments.forEach(seg => {
      const segX = marginLeft + (seg.start_s / 60 / raceMinutes) * contentWidth;
      const segW = ((seg.end_s - seg.start_s) / 60 / raceMinutes) * contentWidth;
      if (seg.type === 'pit') {
        ctx.fillStyle = '#374151';
        ctx.fillRect(segX, y + rowHeight * 0.38, segW, rowHeight * 0.24);
        // Store pit segment bounds for hover detection - match visual pit position with padding
        state.ganttSegments.push({
          type: 'pit',
          x: segX,
          y: y + rowHeight * 0.35,  // Start slightly above the pit
          w: segW,
          h: rowHeight * 0.3,  // Cover the pit with slight padding above and below
          data: seg
        });
      } else {
        ctx.fillStyle = VE_COLORS[seg.ve_label] || '#888';
        ctx.fillRect(segX, y, segW, rowHeight * 0.6);
        if (segW > 48) {
          ctx.fillStyle = '#ffffff';
          ctx.font = '600 11px Inter, sans-serif';
          ctx.fillText(`${seg.stint_num}`, segX + segW / 2 - 6, y + rowHeight * 0.36 + 3);
        }
      }
    });
  });
  const legendKeys = Object.keys(VE_COLORS);
  legendKeys.push('Pit stop');
  legendKeys.forEach((key, index) => {
    const x = marginLeft + (index % 3) * 148;
    const y = ch - 26 - Math.floor(index / 3) * 22;
    ctx.fillStyle = key === 'Pit stop' ? '#374151' : VE_COLORS[key];
    ctx.fillRect(x, y - 10, 32, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillText(key, x + 40, y - 1);
  });
}

// Show tooltip on Gantt chart pit stop hover
function showGanttTooltip(canvasX, canvasY, viewportX, viewportY) {
  if (!state.ganttSegments) return;
  
  const hovered = state.ganttSegments.find(seg => 
    canvasX >= seg.x && canvasX <= seg.x + seg.w &&
    canvasY >= seg.y && canvasY <= seg.y + seg.h
  );
  
  const tooltip = document.getElementById('ganttTooltip');
  
  if (hovered && hovered.data) {
    const data = hovered.data;
    const fuelLabel = formatVePercent(data.fuel_added_l || 0);
    const tyreText = data.is_tyre_change ? 'Yes' : 'No';
    
    tooltip.innerHTML = `
      <div style="font-weight: 600; margin-bottom: 4px;">Pit ${data.pit_num}</div>
      <div>Lap: ${data.pit_lap}</div>
      <div>Fuel Added: ${fuelLabel} L</div>
      <div>Tyres: ${tyreText}</div>
    `;
    tooltip.style.display = 'block';
    tooltip.style.left = (viewportX + 10) + 'px';
    tooltip.style.top = (viewportY + 10) + 'px';
  } else {
    tooltip.style.display = 'none';
  }
}

function hideGanttTooltip() {
  const tooltip = document.getElementById('ganttTooltip');
  if (tooltip) {
    tooltip.style.display = 'none';
  }
}

function appendMarkdownInline(parent, text) {
  const tokenPattern = /\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g;
  let lastIndex = 0;
  let match;
  while ((match = tokenPattern.exec(text))) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    if (match[1]) {
      let url;
      try {
        url = new URL(match[2], window.location.href);
      } catch {
        url = null;
      }
      if (url && ['http:', 'https:'].includes(url.protocol)) {
        const link = document.createElement('a');
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = match[1];
        parent.appendChild(link);
      } else {
        parent.appendChild(document.createTextNode(match[0]));
      }
    } else if (match[3]) {
      const strong = document.createElement('strong');
      strong.textContent = match[3];
      parent.appendChild(strong);
    } else if (match[4]) {
      const emphasis = document.createElement('em');
      emphasis.textContent = match[4];
      parent.appendChild(emphasis);
    } else {
      const code = document.createElement('code');
      code.textContent = match[5];
      parent.appendChild(code);
    }
    lastIndex = tokenPattern.lastIndex;
  }
  parent.appendChild(document.createTextNode(text.slice(lastIndex)));
}

function renderReadme(markdown, container) {
  const lines = markdown.replace(/\r/g, '').split('\n');
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const heading = document.createElement(`h${headingMatch[1].length}`);
      appendMarkdownInline(heading, headingMatch[2]);
      container.appendChild(heading);
      index += 1;
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const list = document.createElement('ol');
      while (index < lines.length && /^\s*\d+\.\s+/.test(lines[index])) {
        const itemMatch = lines[index].match(/^\s*\d+\.\s+(.+)$/);
        const item = document.createElement('li');
        appendMarkdownInline(item, itemMatch[1]);
        list.appendChild(item);
        index += 1;

        while (index < lines.length) {
          if (/^\s{2,}\S/.test(lines[index])) {
            const continuation = document.createElement('p');
            appendMarkdownInline(continuation, lines[index].trim());
            item.appendChild(continuation);
            index += 1;
            continue;
          }
          if (lines[index].trim()) break;

          let nextContent = index + 1;
          while (nextContent < lines.length && !lines[nextContent].trim()) nextContent += 1;
          if (nextContent < lines.length && /^\s{2,}\S/.test(lines[nextContent])) {
            index = nextContent;
            continue;
          }
          index = nextContent;
          break;
        }
      }
      container.appendChild(list);
      continue;
    }

    const paragraphLines = [line.trim()];
    index += 1;
    while (index < lines.length && lines[index].trim()
      && !/^#{1,6}\s+/.test(lines[index])
      && !/^\s*\d+\.\s+/.test(lines[index])) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    const paragraph = document.createElement('p');
    appendMarkdownInline(paragraph, paragraphLines.join(' '));
    container.appendChild(paragraph);
  }
}

async function openReadmeModal() {
  if (document.getElementById('readmeModal')) return;
  const overlay = document.createElement('div');
  overlay.id = 'readmeModal';
  overlay.className = 'strategy-modal-overlay';
  overlay.innerHTML = `
    <section class="strategy-modal readme-modal" role="dialog" aria-modal="true" aria-labelledby="readmeModalTitle">
      <header class="strategy-modal-header">
        <div><p class="eyebrow">PROJECT GUIDE</p><h2 id="readmeModalTitle">README</h2></div>
        <button class="btn btn-ghost modal-close" type="button" aria-label="Close README">Close</button>
      </header>
      <article class="readme-content" aria-live="polite">Loading README...</article>
    </section>`;
  const previousBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  document.body.appendChild(overlay);

  const close = () => {
    overlay.remove();
    document.body.style.overflow = previousBodyOverflow;
    elements.openReadme.focus();
  };
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  overlay.querySelector('.modal-close').focus();

  const content = overlay.querySelector('.readme-content');
  try {
    const response = await fetch('https://raw.githubusercontent.com/nitin95/lmu_enduro_strategist/main/README.md', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    const markdown = await response.text();
    content.replaceChildren();
    renderReadme(markdown, content);
  } catch (error) {
    content.textContent = `Unable to load README: ${error.message}`;
  }
}

function debounce(fn, delay) {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = window.setTimeout(() => fn(...args), delay);
  };
}

function attachEventHandlers() {
  elements.openReadme.addEventListener('click', event => {
    event.preventDefault();
    openReadmeModal();
  });
  document.querySelectorAll('.tab-button').forEach(button => {
    button.addEventListener('click', () => switchTab(button.dataset.panel));
  });
  elements.computedPlanButtons.forEach(button => {
    button.addEventListener('click', () => showComputedStrategyModal(button.dataset.computedPlan));
  });
  elements.openStrategyCreator.addEventListener('click', () => openStrategyCreator());
  elements.lapSaveLimit.addEventListener('change', calculate);
  elements.solverButton.addEventListener('click', runSolver);
  elements.resetButton.addEventListener('click', () => {
    INPUT_DEFINITIONS.forEach(({ key, type }) => {
      const input = state.inputs[key];
      if (key === 'lap_time_s') {
        setLapTimeControls(DEFAULTS[key]);
      } else if (type === 'checkbox') {
        input.checked = DEFAULTS[key];
      } else if (type === 'toggle') {
        input.checked = DEFAULTS[key] === 'fuel';
      } else {
        input.value = key === 'race_hours' ? hoursToTimeString(DEFAULTS[key]) : DEFAULTS[key];
      }
    });
    state.usageMode = DEFAULTS.usage_mode;
    elements.lapSaveLimit.value = String(DEFAULTS.max_lap_save);
    updateUsageModeFields();
    calculate();
  });

  // Gantt chart hover listener for pit stop tooltips
  if (elements.ganttCanvas) {
    elements.ganttCanvas.addEventListener('mousemove', (e) => {
      const rect = elements.ganttCanvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      showGanttTooltip(x, y, e.clientX, e.clientY);
    });
    elements.ganttCanvas.addEventListener('mouseleave', hideGanttTooltip);
  }
  
  window.addEventListener('resize', debounce(drawGanttChart, 200));
}

function init() {
  initInputs();
  attachEventHandlers();
  calculate();
}

init();
