import { DEFAULTS, INPUT_DEFINITIONS } from './constants.js';
import { elements, state } from './state.js';
import { debounce, hoursToTimeString } from './utils.js';
import { initInputs, setLapTimeControls, updateUsageModeFields } from './inputs.js';
import { calculate } from './calculations.js';
import { runSolver, switchTab } from './solver.js';
import { showComputedStrategyModal, openStrategyCreator } from './creator.js';
import { drawGanttChart, showGanttTooltip, hideGanttTooltip } from './gantt.js';
import { openReadmeModal } from './readme.js';
import { APP_VERSION } from './version.js';

export function attachEventHandlers() {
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

export function init() {
  elements.appVersion.textContent = `v${APP_VERSION}`;
  initInputs();
  attachEventHandlers();
  calculate();
}

init();