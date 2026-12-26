import { DEFAULTS } from './constants.js';
import { state } from './state.js';
import { formatVePercent, hoursToTimeString, decimalToLapTimeString, lapTimeStringToSeconds } from './utils.js';
import { getInputs, setLapTimeControls, updateUsageModeFields, validateUsageInputs } from './inputs.js';
import { calculate } from './calculations.js';
import { calculateFallbackLapTime, validScenarioFor } from './strategy-core.js';
import { computeStintSegments } from './gantt.js';

export function prewarmStrategyModalScroll(modal) {
  void modal.offsetHeight;
  requestAnimationFrame(() => {
    const previousTop = modal.scrollTop;
    modal.scrollTop = previousTop === 0 ? 1 : previousTop;
    modal.scrollTop = previousTop;
  });
}

export function showComputedStrategyModal(planKey) {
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

export function defaultCreatorStop() {
  return { fuelMode: 'usage', fueling: 'auto', manualTarget: 100, tires: '0', overrideTireTimes: false, pitLoss: 0, warmupLoss: 0 };
}

export function createCreatorModel(d) {
  return {
    globalVeTarget: d.usage_per_lap,
    fuelAddedPerSecond: DEFAULTS.fuel_added_per_second,
    tireTimes: { twoPit: 5, twoWarmup: 5, fourPit: 12, fourWarmup: 10 },
    stints: [{ laps: Math.max(1, d.laps_fp), veOverride: null, lapTimeOverride: null, stopAfter: null }],
  };
}

export function creatorModelFromComputedPlan(result, d) {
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

export function renderCreatorModalBody(modal, model) {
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

export function readCreatorModel(modal) {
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

export function syncCreatorControls(modal) {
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

export function creatorLapsForLapTime(lapTimeSeconds, d) {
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

export function estimateCreatorLapTime(vePercent, d) {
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

export function creatorStintFuelPercent(stint, model, d) {
  const usageTarget = stint.veOverride ?? model.globalVeTarget;
  const fuelPerLap = d.usage_mode === 've'
    ? usageTarget * d.liters_per_ve_percent
    : usageTarget;
  const tankCapacityL = d.usage_mode === 've'
    ? d.liters_per_ve_percent * 100
    : d.tank_capacity_l;
  return Number(stint.laps) * fuelPerLap / tankCapacityL * 100;
}

export function creatorRequiredFuelRatio(stint, model, d) {
  const usageTarget = stint.veOverride ?? model.globalVeTarget;
  const fuelPerLap = d.usage_mode === 've'
    ? usageTarget * d.liters_per_ve_percent
    : usageTarget;
  return Number(stint.laps) * fuelPerLap / 100;
}

export function evaluateCreatorStrategy(model, d) {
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

export function creatorStrategyCoversEvent(result, d) {
  const finalStint = result.stints[result.stints.length - 1];
  if (!finalStint || !Number.isFinite(result.elapsedS)) return true;
  const finalLapTime = Number.isFinite(finalStint.lapTime) ? finalStint.lapTime : d.lap_time_s;
  const eventFinishTime = d.race_time_s + finalLapTime * (1 + d.chaos_factor);
  return result.elapsedS >= eventFinishTime;
}

export function updateCreatorSummary(modal) {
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

export function exportCreatorStrategy(modal) {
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

export function parseCreatorMarkdown(markdown, d, currentModel) {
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

export function openStrategyCreator(initialModel = null, loadStatus = '') {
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

export function showCreatorStrategyView(creatorModal) {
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