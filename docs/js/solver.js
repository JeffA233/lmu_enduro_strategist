import { state } from './state.js';
import { elements } from './state.js';
import { lapTimeStringToSeconds } from './utils.js';
import { validateUsageInputs, getInputs } from './inputs.js';
import { drawGanttChart } from './gantt.js';

export function clearSolver() {
  elements.solverLog.textContent = 'Solver output will appear here once you run the GA.';
  elements.solverTableBody.innerHTML = '';
  elements.comparisonTableBody.innerHTML = '';
  setProgress(0, 'Idle');
  state.planA = null;
  state.planB = null;
  state.planC = null;
  drawGanttChart();
}

export function setProgress(percent, label) {
  elements.progressFill.style.width = `${percent}%`;
  elements.progressLabel.textContent = label;
}

export function appendSolverLog(text) {
  const line = document.createElement('div');
  line.textContent = text;
  elements.solverLog.appendChild(line);
  elements.solverLog.scrollTop = elements.solverLog.scrollHeight;
}

export function switchTab(panelId) {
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

export function createWorker() {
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

export function setSolverButtons(enabled) {
  elements.solverButton.disabled = !enabled;
}

export function runSolver() {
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
      switchTab('comparisonPanel');
      renderComparison();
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

export function renderSolverResult(result, label) {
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

export function renderComparison() {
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

export function renderComputedStrategies() {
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