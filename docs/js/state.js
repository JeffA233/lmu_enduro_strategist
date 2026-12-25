import { DEFAULTS } from './constants.js';

export const elements = {
  appVersion: document.getElementById('appVersion'),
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

export const state = {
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