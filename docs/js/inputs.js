import { DEFAULTS, INPUT_DEFINITIONS } from './constants.js';
import { elements, state } from './state.js';
import { timeStringToHours, hoursToTimeString, formatVePercent, lapTimeStringToSeconds, debounce } from './utils.js';
import { calculate } from './calculations.js';

export function createLapTimeControls(seconds) {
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

export function setLapTimeControls(seconds) {
  const totalTenths = Math.round(seconds * 10);
  const controls = state.inputs.lap_time_s;
  controls.minutes.value = String(Math.floor(totalTenths / 600));
  controls.seconds.value = String(Math.floor(totalTenths / 10) % 60);
  controls.tenths.value = ((totalTenths % 10) / 10).toFixed(1);
}

export function initInputs() {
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

export function updateUsageModeFields() {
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

export function handleUsageModeChange() {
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

export function getInputValue(key) {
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

export function getInputs() {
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

export function validateUsageInputs() {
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