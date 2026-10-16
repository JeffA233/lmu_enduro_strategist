const DEFAULTS = {
  race_hours: 6,
  lap_time_s: 105,
  ve_full_push: 3.9,
  N_tires: 100,
  MAX_STINTS_PER_SET: 2,
  DT_TIME: 32,
  chaos_factor: 0.01,
  // WET_RACE: false,
  // wet_ve: 0.043,
  fuel_to_ve: 1.25,
  n_simulations: 1000000,
  random_seed: 42,
};

const INPUT_DEFINITIONS = [
  { label: 'Race duration (hh:mm:ss)', key: 'race_hours', type: 'text' },
  { label: 'Lap time (s)', key: 'lap_time_s', type: 'number' },
  { label: 'Full-push VE/lap (%)', key: 've_full_push', type: 'number' },
  { label: 'Tyre sets available', key: 'N_tires', type: 'number' },
  { label: 'Max stints per tyre set', key: 'MAX_STINTS_PER_SET', type: 'number' },
  { label: 'Drive-through penalty (s)', key: 'DT_TIME', type: 'number' },
  { label: 'Chaos factor', key: 'chaos_factor', type: 'number' },
  // { label: 'Wet race', key: 'WET_RACE', type: 'checkbox' },
  // { label: 'Wet VE/lap', key: 'wet_ve', type: 'number' },
  { label: 'Fuel → VE conversion', key: 'fuel_to_ve', type: 'number' },
  { label: 'GA evaluation budget', key: 'n_simulations', type: 'number' },
  // { label: 'Random seed', key: 'random_seed', type: 'number' },
];

const VE_COLORS = {
  'Full Push': '#4c72b0',
  '+1 lap save': '#22c55e',
  '+2 laps save': '#eab308',
  '+3 laps save': '#f97316',
  '+4 laps save': '#ef4444',
};
const MIN_LAPS_PER_VE_POINT = 3;
const MAX_VE_LAPTIME_SLOWDOWN = 0.10;

// ============================================================================
// Linear Interpolator (port from scipy.interp1d)
// ============================================================================
class LinearInterpolator {
  constructor(xArray, yArray) {
    this.x = Array.from(xArray).sort((a, b) => a - b);
    const indices = this.x.map((val, idx) => [val, idx]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    this.y = indices.map(i => yArray[i]);
    if (this.x.length < 2) {
      throw new Error('LinearInterpolator requires at least 2 points');
    }
  }

  interpolate(x) {
    if (x <= this.x[0]) {
      return this.y[0];
    }
    if (x >= this.x[this.x.length - 1]) {
      return this.y[this.y.length - 1];
    }
    let i = 0;
    while (i < this.x.length - 1 && this.x[i + 1] < x) {
      i++;
    }
    const x0 = this.x[i];
    const x1 = this.x[i + 1];
    const y0 = this.y[i];
    const y1 = this.y[i + 1];
    return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }

  supports(ve) {
    const roundedVe = Math.round(ve * 10000) / 10000;
    return roundedVe >= this.x[0] && roundedVe <= this.x[this.x.length - 1];
  }
}

// ============================================================================
// XML Parsing Functions
// ============================================================================
function parseXMLFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const xmlText = e.target.result;
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlText, 'text/xml');
        if (xmlDoc.getElementsByTagName('parsererror').length > 0) {
          throw new Error('Invalid XML format');
        }
        const laps = extractLapsFromXML(xmlDoc);
        resolve(laps);
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

function extractLapsFromXML(xmlDoc) {
  const laps = [];
  const trackVenue = xmlDoc.querySelector('TrackVenue')?.textContent || 'Unknown';
  const trackCourse = xmlDoc.querySelector('TrackCourse')?.textContent || '';
  const track = `${trackVenue}${trackCourse ? `(${trackCourse})` : ''}`;

  const sessionTypes = ['Practice', 'Practice1', 'Practice2', 'Qualify', 'Qualify1', 'Qualify2', 'Race', 'Warmup', 'Test'];
  
  for (const sessionTag of sessionTypes) {
    const sessionElems = xmlDoc.getElementsByTagName(sessionTag);
    for (const session of sessionElems) {
      const drivers = session.getElementsByTagName('Driver');
      for (const driverElem of drivers) {
        const driverName = driverElem.querySelector('Name')?.textContent || 'Unknown';
        const carType = driverElem.querySelector('CarType')?.textContent || 'Unknown';
        const teamName = driverElem.querySelector('TeamName')?.textContent || '';
        const carNumber = driverElem.querySelector('CarNumber')?.textContent || '';
        const lapElems = driverElem.getElementsByTagName('Lap');
        for (const lapElem of lapElems) {
          const lapTimeStr = lapElem.textContent?.trim();
          const veUsedStr = lapElem.getAttribute('veUsed') || lapElem.getAttribute('ve_used');
          
          if (!lapTimeStr || lapTimeStr === '--.----') continue;
          
          const lapTime = parseFloat(lapTimeStr);
          const veUsed = parseFloat(veUsedStr);
          
          if (isNaN(lapTime) || isNaN(veUsed) || veUsed < 0) continue;
          
          laps.push({
            driver: driverName,
            car_type: carType,
            team_name: teamName,
            car_number: carNumber,
            lap_time: lapTime,
            ve_used: veUsed,
            track_venue: trackVenue,
            track_course: trackCourse,
            track: track,
            session_type: sessionTag,
          });
        }
      }
    }
  }
  
  return laps;
}

// ============================================================================
// Data Aggregation Functions
// ============================================================================
function extractUniqueTracks(lapRecords) {
  const trackSet = new Set();
  lapRecords.forEach(lap => {
    trackSet.add(lap.track);
  });
  return Array.from(trackSet).sort();
}

function extractDriversForTrack(lapRecords, track) {
  const driverMap = new Map();
  lapRecords
    .filter(lap => lap.track === track)
    .forEach(lap => {
      if (!driverMap.has(lap.driver)) {
        driverMap.set(lap.driver, 0);
      }
      driverMap.set(lap.driver, driverMap.get(lap.driver) + 1);
    });
  return Array.from(driverMap.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([driver, count]) => ({ driver, count }));
}

function extractCarTypesForTrack(lapRecords, track) {
  return Array.from(new Set(
    lapRecords
      .filter(lap => lap.track === track)
      .map(lap => lap.car_type)
  )).sort();
}

function extractDriversForTrackAndCarType(lapRecords, track, carType) {
  const matchingLaps = lapRecords.filter(lap => lap.track === track && lap.car_type === carType);
  return extractDriversForTrack(matchingLaps, track);
}

function extractTeamLaps(lapRecords, track, drivers, carType) {
  const driverSet = new Set(drivers);
  return lapRecords
    .filter(lap => lap.track === track && lap.car_type === carType && driverSet.has(lap.driver))
    .map(lap => ({ ve_used: lap.ve_used, lap_time: lap.lap_time }));
}

function extractVeLaptimeRelationship(laps, minValidLaps = MIN_LAPS_PER_VE_POINT) {
  const groups = new Map();
  laps.forEach(lap => {
    const veRounded = Math.round(lap.ve_used * 10000) / 10000;
    if (!groups.has(veRounded)) {
      groups.set(veRounded, []);
    }
    groups.get(veRounded).push(lap.lap_time);
  });

  // Log diagnostic info
  console.log(`Total laps: ${laps.length}, Unique VE values: ${groups.size}`);
  const groupSizes = Array.from(groups.values()).map(v => v.length);
  console.log(`Group sizes: ${groupSizes.join(', ')}`);

  const aggregated = [];
  for (const [ve, laptimes] of groups.entries()) {
    if (laptimes.length >= minValidLaps) {
      const mean = laptimes.reduce((a, b) => a + b, 0) / laptimes.length;
      const std = Math.sqrt(
        laptimes.reduce((sq, val) => sq + Math.pow(val - mean, 2), 0) / laptimes.length
      );
      aggregated.push({ ve_used: ve, mean_laptime: mean, count: laptimes.length, std });
    }
  }

  if (aggregated.length >= 2) {
    console.log(`Aggregated data created with ${aggregated.length} groups (minimum ${minValidLaps} laps per VE value)`);
    return aggregated.sort((a, b) => a.ve_used - b.ve_used);
  }

  console.error(`Failed to aggregate data: fewer than 2 VE values have at least ${minValidLaps} laps each`);
  return null;
}

function createInterpolatorFromData(aggregatedData) {
  if (!aggregatedData || aggregatedData.length < 2) {
    return null;
  }
  const ve_array = aggregatedData.map(d => d.ve_used);
  const laptime_array = aggregatedData.map(d => d.mean_laptime);
  return new LinearInterpolator(ve_array, laptime_array);
}

const elements = {
  inputGrid: document.getElementById('inputGrid'),
  calculateButton: document.getElementById('calculateButton'),
  solverButton: document.getElementById('solverButton'),
  resetButton: document.getElementById('resetButton'),
  progressLabel: document.getElementById('progressLabel'),
  progressFill: document.getElementById('progressFill'),
  progressLabelTeamData: document.getElementById('progressLabelTeamData'),
  progressFillTeamData: document.getElementById('progressFillTeamData'),
  statRaceTime: document.getElementById('statRaceTime'),
  statLaps: document.getElementById('statLaps'),
  statVe: document.getElementById('statVe'),
  veTableBody: document.querySelector('#veTable tbody'),
  gridTableBody: document.querySelector('#gridTable tbody'),
  solverLog: document.getElementById('solverLog'),
  solverTableBody: document.querySelector('#solverTable tbody'),
  comparisonTableBody: document.querySelector('#comparisonTable tbody'),
  ganttCanvas: document.getElementById('ganttCanvas'),
  // Data tab elements
  xmlFileInput: document.getElementById('xmlFileInput'),
  dataStatusLabel: document.getElementById('dataStatusLabel'),
  trackDropdown: document.getElementById('trackDropdown'),
  carTypeDropdown: document.getElementById('carTypeDropdown'),
  driverSelect: document.getElementById('driverSelect'),
  selectedDriversList: document.getElementById('selectedDriversList'),
  driverCarInfo: document.getElementById('driverCarInfo'),
  buildInterpolatorBtn: document.getElementById('buildInterpolatorBtn'),
  clearInterpolatorBtn: document.getElementById('clearInterpolatorBtn'),
  clearAllDataBtn: document.getElementById('clearAllDataBtn'),
  modeIndicator: document.getElementById('modeIndicator'),
  raceTrackDropdown: document.getElementById('raceTrackDropdown'),
  runGASolverTeamBtn: document.getElementById('runGASolverTeamBtn'),
};

const state = {
  inputs: {},
  data: null,
  planA: null,
  planB: null,
  planC: null,
  worker: null,
  // Team data state
  xmlData: [],
  selectedTrack: null,
  selectedCarType: null,
  selectedDrivers: [],
  interpolatorMode: 'hardcoded',
  currentInterpolator: null,
  teamInfo: null,
  ganttSegments: [], // For hover detection on Gantt chart
  teamModeActive: false, // Track whether team interpolator mode UI is active
};

// Create default hardcoded interpolator
// VE values are absolute decimals (e.g. 0.039 = 3.9%) to match internal representation
const HARDCODED_VE = [0.04, 0.039, 0.038, 0.037, 0.036];
const HARDCODED_LAPTIME = [74, 74.2, 74.5, 75, 75.5];
try {
  state.currentInterpolator = new LinearInterpolator(HARDCODED_VE, HARDCODED_LAPTIME);
} catch (e) {
  console.error('Failed to create hardcoded interpolator:', e);
}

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

function lapTimeStringToDecimal(timeStr) {
  // Parse "m:ss.sss" or "mm:ss.sss" format and convert to decimal seconds
  // Also accepts plain decimal number strings for backwards compatibility
  if (!timeStr || typeof timeStr !== 'string') return NaN;
  const trimmed = timeStr.trim();
  if (trimmed.indexOf(':') === -1) {
    // Plain decimal fallback
    return parseFloat(trimmed);
  }
  const parts = trimmed.split(':');
  if (parts.length !== 2) return NaN;
  const minutes = parseInt(parts[0], 10);
  const seconds = parseFloat(parts[1]);
  if (isNaN(minutes) || isNaN(seconds)) return NaN;
  if (minutes < 0 || seconds < 0 || seconds >= 60) return NaN;
  return minutes * 60 + seconds;
}

function decimalToLapTimeString(seconds) {
  // Convert decimal seconds to "m:ss.sss" format
  if (isNaN(seconds) || seconds < 0) return '0:00.000';
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}:${String(secs.toFixed(3)).padStart(6, '0')}`;
}

function initInputs() {
  INPUT_DEFINITIONS.forEach(({ label, key, type }) => {
    const labelEl = document.createElement('label');
    labelEl.textContent = label;
    const input = document.createElement('input');
    input.type = type === 'checkbox' ? 'checkbox' : 'text';
    input.dataset.key = key;
    if (type === 'checkbox') {
      input.checked = DEFAULTS[key];
    } else {
      const value = DEFAULTS[key];
      if (key === 'race_hours') {
        input.value = hoursToTimeString(value);
      } else if (key === 'lap_time_s') {
        input.value = decimalToLapTimeString(value);
      } else {
        input.value = value;
      }
      input.inputMode = 'decimal';
    }
    input.addEventListener('input', debounce(calculate, 280));
    labelEl.appendChild(input);
    elements.inputGrid.appendChild(labelEl);
    state.inputs[key] = input;
  });
}

function getInputValue(key) {
  const input = state.inputs[key];
  if (!input) return null;
  if (input.type === 'checkbox') {
    return input.checked;
  }
  const value = input.value.trim();
  if (value === '') return null;
  if (key === 'race_hours') {
    const hours = timeStringToHours(value);
    return isNaN(hours) ? null : hours;
  }
  if (key === 'lap_time_s') {
    const seconds = lapTimeStringToDecimal(value);
    return isNaN(seconds) ? null : seconds;
  }
  const numValue = Number(value);
  // Convert VE from percent to decimal
  return key === 've_full_push' ? numValue / 100 : numValue;
}

function getInputs() {
  const values = {};
  INPUT_DEFINITIONS.forEach(({ key, type }) => {
    let value = getInputValue(key);
    if (value === null || Number.isNaN(value)) {
      if (type === 'checkbox') {
        value = DEFAULTS[key];
      } else {
        // For VE, DEFAULTS is in percentage; convert to decimal for calculations
        value = key === 've_full_push' ? DEFAULTS[key] / 100 : DEFAULTS[key];
      }
    }
    if (key === 'n_simulations' || key === 'random_seed' || key === 'N_tires' || key === 'MAX_STINTS_PER_SET') {
      value = Math.floor(value);
    }
    values[key] = value;
  });
  values.race_time_s = values.race_hours * 3600;
  values.laps_approx = values.race_time_s / values.lap_time_s;
  return values;
}

function calculate() {
  const inputs = getInputs();
  state.data = inputs;
  calculateDerived(inputs);
  renderSummary(inputs);
  renderVeTable(inputs);
  renderGridTable(inputs);
  clearSolver();
  renderComparison();
}

// Calculate fallback lap time when no interpolator is available
// Uses 0.5% degradation per extra lap saved
function calculateFallbackLapTime(baseLapTime, lapsSaved) {
  return baseLapTime * (1 + 0.005 * lapsSaved);
}

function isVeSupported(ve, fullPushVe) {
  if (state.interpolatorMode !== 'team-data' || !state.currentInterpolator) return true;
  if (!state.currentInterpolator.supports(ve) || !state.currentInterpolator.supports(fullPushVe)) return false;
  const fullPushLapTime = state.currentInterpolator.interpolate(fullPushVe);
  return state.currentInterpolator.interpolate(ve) <= fullPushLapTime * (1 + MAX_VE_LAPTIME_SLOWDOWN);
}

function calculateDerived(d) {
  const lapsFp = Math.floor(1 / d.ve_full_push);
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
  d.ve_fp1 = 1 / lapsFp1;
  d.ve_fp2 = 1 / lapsFp2;
  d.ve_fp3 = 1 / lapsFp3;
  d.ve_fp4 = 1 / lapsFp4;
  d.fuel_fp = (d.ve_full_push / d.fuel_to_ve) * 100;
  d.fuel_fp1 = (d.ve_fp1 / d.fuel_to_ve) * 100;
  d.fuel_fp2 = (d.ve_fp2 / d.fuel_to_ve) * 100;
  d.fuel_fp3 = (d.ve_fp3 / d.fuel_to_ve) * 100;
  d.fuel_fp4 = (d.ve_fp4 / d.fuel_to_ve) * 100;
}

function renderSummary(d) {
  elements.statRaceTime.textContent = hoursToTimeString(d.race_hours);
  elements.statLaps.textContent = `${d.laps_approx.toFixed(1)}`;
  elements.statVe.textContent = `${(d.ve_full_push * 100).toFixed(2)}%`;
  // elements.statWetVe.textContent = `${(d.wet_ve * 100).toFixed(2)}%`;
}

function renderVeTable(d) {
  elements.veTableBody.innerHTML = '';
  const rows = [
    { label: 'Full Push', ve: d.ve_full_push*100, laps: d.laps_fp, ve_val: d.ve_full_push, fuel: d.fuel_fp, lapsSaved: 0 },
    { label: '+1 lap save', ve: d.ve_fp1*100, laps: d.laps_fp1, ve_val: d.ve_fp1, fuel: d.fuel_fp1, lapsSaved: 1 },
    { label: '+2 laps save', ve: d.ve_fp2*100, laps: d.laps_fp2, ve_val: d.ve_fp2, fuel: d.fuel_fp2, lapsSaved: 2 },
    { label: '+3 laps save', ve: d.ve_fp3*100, laps: d.laps_fp3, ve_val: d.ve_fp3, fuel: d.fuel_fp3, lapsSaved: 3 },
    { label: '+4 laps save', ve: d.ve_fp4*100, laps: d.laps_fp4, ve_val: d.ve_fp4, fuel: d.fuel_fp4, lapsSaved: 4 },
    // { label: 'Wet', ve: d.wet_ve*100, laps: d.laps_wet, ve_val: d.wet_ve, fuel: null },
  ];
  rows.filter(row => isVeSupported(row.ve_val, d.ve_full_push)).forEach(row => {
    let lt;
    if (state.interpolatorMode === 'team-data' && state.currentInterpolator) {
      lt = state.currentInterpolator.interpolate(row.ve_val);
    } else {
      lt = calculateFallbackLapTime(d.lap_time_s, row.lapsSaved);
    }
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${row.label}</td><td>${row.ve.toFixed(2)}%</td><td>${row.laps}</td><td>${decimalToLapTimeString(lt)}</td><td>${row.fuel === null ? '—' : row.fuel.toFixed(2)}</td>`;
    elements.veTableBody.appendChild(tr);
  });
}

function renderGridTable(d) {
  elements.gridTableBody.innerHTML = '';
  const modes = [
    { ve: d.ve_full_push },
    { ve: d.ve_fp1 },
    { ve: d.ve_fp2 },
    { ve: d.ve_fp3 },
    { ve: d.ve_fp4 },
  ];
  elements.gridTableBody.closest('table').querySelectorAll('th[data-ve-mode]').forEach((header, index) => {
    header.hidden = !isVeSupported(modes[index].ve, d.ve_full_push);
  });
  const lapsOnPlan = Math.ceil(d.laps_approx);
  const scenarios = [
    { name: 'Negative 2', laps: lapsOnPlan - 2 },
    { name: 'Negative 1', laps: lapsOnPlan - 1 },
    { name: 'On Plan', laps: lapsOnPlan },
    { name: 'Positive 1', laps: lapsOnPlan + 1 },
    { name: 'Positive 2', laps: lapsOnPlan + 2 },
  ];
  scenarios.forEach(item => {
    const tr = document.createElement('tr');
    const stintCounts = modes
      .map((mode, index) => isVeSupported(mode.ve, d.ve_full_push) ? `<td>${(item.laps / [d.laps_fp, d.laps_fp1, d.laps_fp2, d.laps_fp3, d.laps_fp4][index]).toFixed(3)}</td>` : '')
      .join('');
    tr.innerHTML = `<td>${item.name}</td><td>${item.laps}</td>${stintCounts}`;
    elements.gridTableBody.appendChild(tr);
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
  if (state.teamModeActive) {
    elements.progressFillTeamData.style.width = `${percent}%`;
    elements.progressLabelTeamData.textContent = label;
  } else {
    elements.progressFill.style.width = `${percent}%`;
    elements.progressLabel.textContent = label;
  }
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

// ============================================================================
// Outlier Detection
// ============================================================================
function detectOutliers(laps, zThreshold = 2.5) {
  if (laps.length < 4) return { clean: laps, outliers: [] };
  const times = laps.map(l => l.lap_time);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const std = Math.sqrt(times.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / times.length);
  if (std === 0) return { clean: laps, outliers: [] };
  const outliers = [];
  const clean = [];
  laps.forEach(lap => {
    const z = Math.abs(lap.lap_time - mean) / std;
    if (z > zThreshold) {
      outliers.push({ ...lap, z_score: z, mean, std });
    } else {
      clean.push(lap);
    }
  });
  return { clean, outliers, mean, std };
}

function showOutlierModal(allLaps, outliers, onConfirm) {
  // Remove any existing modal
  document.getElementById('outlierModal')?.remove();

  const overlay = document.createElement('div');
  overlay.id = 'outlierModal';
  overlay.style.cssText = `
    position: fixed; inset: 0; z-index: 9999;
    background: rgba(0,0,0,0.72); backdrop-filter: blur(4px);
    display: flex; align-items: center; justify-content: center; padding: 24px;
  `;

  const modal = document.createElement('div');
  modal.style.cssText = `
    background: #1a1b2e; border: 1px solid rgba(255,255,255,0.15);
    border-radius: 16px; padding: 28px; max-width: 680px; width: 100%;
    max-height: 80vh; display: flex; flex-direction: column; gap: 16px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.6);
  `;

  const header = document.createElement('div');
  header.innerHTML = `
    <h2 style="margin: 0 0 6px; font-size: 1.15rem; color: #f0f0f0;">⚠️ Outlier Laps Detected</h2>
    <p style="margin: 0; color: rgba(255,255,255,0.55); font-size: 0.9rem;">
      ${outliers.length} lap${outliers.length > 1 ? 's' : ''} out of ${allLaps.length} total are statistical outliers
      (z-score &gt; 2.5σ from the mean of ${outliers[0].mean.toFixed(2)}s).
      These may be in/out laps, safety car laps, or errors.
      Choose which to discard before building the interpolator.
    </p>
  `;
  modal.appendChild(header);

  const tableWrap = document.createElement('div');
  tableWrap.style.cssText = 'overflow-y: auto; flex: 1; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1);';

  const table = document.createElement('table');
  table.style.cssText = 'width: 100%; border-collapse: collapse; font-size: 0.88rem;';
  table.innerHTML = `
    <thead>
      <tr style="background: rgba(255,255,255,0.07); position: sticky; top: 0;">
        <th style="padding: 10px 12px; text-align: left; color: rgba(255,255,255,0.5); font-weight: 500;">Discard?</th>
        <th style="padding: 10px 12px; text-align: left; color: rgba(255,255,255,0.5); font-weight: 500;">Driver</th>
        <th style="padding: 10px 12px; text-align: right; color: rgba(255,255,255,0.5); font-weight: 500;">Lap Time (s)</th>
        <th style="padding: 10px 12px; text-align: right; color: rgba(255,255,255,0.5); font-weight: 500;">VE</th>
        <th style="padding: 10px 12px; text-align: right; color: rgba(255,255,255,0.5); font-weight: 500;">Z-Score</th>
        <th style="padding: 10px 12px; text-align: left; color: rgba(255,255,255,0.5); font-weight: 500;">Session</th>
      </tr>
    </thead>
  `;
  const tbody = document.createElement('tbody');
  const checkboxes = [];
  outliers.forEach((lap, i) => {
    const tr = document.createElement('tr');
    tr.style.cssText = `border-top: 1px solid rgba(255,255,255,0.07); ${i % 2 === 0 ? 'background: rgba(255,255,255,0.02);' : ''}`;
    const isSlow = lap.lap_time > lap.mean;
    const color = isSlow ? '#f97316' : '#60a5fa';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = true; // default: discard outliers
    cb.style.cssText = 'cursor: pointer; width: 16px; height: 16px;';
    checkboxes.push({ cb, lap });
    const td0 = document.createElement('td');
    td0.style.cssText = 'padding: 9px 12px; text-align: center;';
    td0.appendChild(cb);
    tr.appendChild(td0);
    tr.innerHTML += `
      <td style="padding: 9px 12px; color: #e2e2e2;">${lap.driver}</td>
      <td style="padding: 9px 12px; text-align: right; color: ${color}; font-variant-numeric: tabular-nums;">${lap.lap_time.toFixed(3)}</td>
      <td style="padding: 9px 12px; text-align: right; color: rgba(255,255,255,0.6); font-variant-numeric: tabular-nums;">${(lap.ve_used * 100).toFixed(3)}%</td>
      <td style="padding: 9px 12px; text-align: right; color: ${color}; font-variant-numeric: tabular-nums;">${lap.z_score.toFixed(2)}σ</td>
      <td style="padding: 9px 12px; color: rgba(255,255,255,0.45);">${lap.session_type}</td>
    `;
    // Re-insert the checkbox (innerHTML overwrite removed it)
    tr.cells[0].innerHTML = '';
    tr.cells[0].appendChild(cb);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  modal.appendChild(tableWrap);

  const footer = document.createElement('div');
  footer.style.cssText = 'display: flex; gap: 12px; justify-content: flex-end; align-items: center;';

  const keepAllBtn = document.createElement('button');
  keepAllBtn.className = 'btn btn-ghost';
  keepAllBtn.textContent = 'Keep All';
  keepAllBtn.onclick = () => {
    overlay.remove();
    onConfirm(allLaps);
  };

  const confirmBtn = document.createElement('button');
  confirmBtn.className = 'btn btn-primary';
  confirmBtn.textContent = 'Discard Checked & Continue';
  confirmBtn.onclick = () => {
    const toDiscard = new Set(checkboxes.filter(({ cb }) => cb.checked).map(({ lap }) => lap));
    const kept = allLaps.filter(l => !toDiscard.has(l));
    overlay.remove();
    onConfirm(kept);
  };

  const countLabel = document.createElement('span');
  countLabel.style.cssText = 'color: rgba(255,255,255,0.45); font-size: 0.85rem; flex: 1;';
  const updateCount = () => {
    const n = checkboxes.filter(({ cb }) => cb.checked).length;
    countLabel.textContent = `${n} lap${n !== 1 ? 's' : ''} will be discarded`;
  };
  checkboxes.forEach(({ cb }) => cb.addEventListener('change', updateCount));
  updateCount();

  footer.appendChild(countLabel);
  footer.appendChild(keepAllBtn);
  footer.appendChild(confirmBtn);
  modal.appendChild(footer);
  overlay.appendChild(modal);
  document.body.appendChild(overlay);
}

// ============================================================================
// Team Data Event Handlers
// ============================================================================
async function handleXMLUpload(event) {
  const files = Array.from(event.target.files);
  if (files.length === 0) return;

  try {
    let newLaps = [];
    for (const file of files) {
      const laps = await parseXMLFile(file);
      newLaps = newLaps.concat(laps);
    }

    // Bug fix 3: detect outliers and let user review before committing
    const { clean, outliers } = detectOutliers(newLaps);
    if (outliers.length > 0) {
      showOutlierModal(newLaps, outliers, (keptLaps) => {
        state.xmlData = state.xmlData.concat(keptLaps);
        const discarded = newLaps.length - keptLaps.length;
        updateDataStatus(discarded > 0 ? `(${discarded} outlier lap${discarded > 1 ? 's' : ''} discarded)` : '');
        updateTrackDropdowns();
      });
    } else {
      state.xmlData = state.xmlData.concat(newLaps);
      updateDataStatus();
      updateTrackDropdowns();
    }
  } catch (error) {
    alert(`Error loading XML: ${error.message}`);
  }
}

function updateDataStatus(suffix = '') {
  if (state.xmlData.length === 0) {
    elements.dataStatusLabel.textContent = 'No data loaded';
    elements.buildInterpolatorBtn.disabled = true;
    elements.trackDropdown.disabled = true;
    return;
  }
  const base = `Loaded: ${state.xmlData.length} laps from ${new Set(state.xmlData.map(l => l.track)).size} tracks`;
  elements.dataStatusLabel.textContent = suffix ? `${base} ${suffix}` : base;
  elements.trackDropdown.disabled = false;
}

function updateTrackDropdowns() {
  const tracks = extractUniqueTracks(state.xmlData);

  if (tracks.length > 0 && state.selectedTrack && !tracks.includes(state.selectedTrack)) {
    state.selectedTrack = tracks[0];
    if (state.interpolatorMode === 'team-data' && state.teamInfo?.track !== state.selectedTrack) {
      clearTeamInterpolator();
    }
  }
  
  // Update data tab track dropdown
  elements.trackDropdown.innerHTML = tracks.map(t => `<option value="${t}">${t}</option>`).join('');
  if (tracks.length > 0 && !state.selectedTrack) {
    state.selectedTrack = tracks[0];
  }
  if (state.selectedTrack) elements.trackDropdown.value = state.selectedTrack;
  
  // Update race parameters track dropdown
  const currentTracks = [{ label: 'Hardcoded (no data)', value: null }, ...tracks.map(t => ({ label: t, value: t }))];
  const currentValue = elements.raceTrackDropdown.value;
  elements.raceTrackDropdown.innerHTML = currentTracks.map(t => `<option value="${t.value || ''}">${t.label}</option>`).join('');
  
  if (state.selectedTrack) {
    elements.raceTrackDropdown.value = state.selectedTrack;
  }

  updateCarTypeDropdown();
  updateDriverDropdown();
}

function updateCarTypeDropdown() {
  const carTypes = state.selectedTrack
    ? extractCarTypesForTrack(state.xmlData, state.selectedTrack)
    : [];
  elements.carTypeDropdown.innerHTML = carTypes
    .map(carType => `<option value="${carType}">${carType}</option>`)
    .join('');

  if (carTypes.length > 0) {
    if (!carTypes.includes(state.selectedCarType)) {
      state.selectedCarType = carTypes[0];
    }
    elements.carTypeDropdown.value = state.selectedCarType;
    elements.carTypeDropdown.disabled = false;
  } else {
    state.selectedCarType = null;
    elements.carTypeDropdown.innerHTML = '<option>No car types available</option>';
    elements.carTypeDropdown.disabled = true;
  }
}

function updateDriverDropdown() {
  if (!state.selectedTrack || !state.selectedCarType) {
    elements.driverSelect.innerHTML = '<option>No track selected</option>';
    elements.driverSelect.disabled = true;
    return;
  }

  const drivers = extractDriversForTrackAndCarType(state.xmlData, state.selectedTrack, state.selectedCarType);
  elements.driverSelect.innerHTML = drivers
    .map(d => `<option value="${d.driver}">${d.driver} (${d.count} laps)</option>`)
    .join('');
  elements.driverSelect.disabled = drivers.length === 0;
}

function handleTrackChange(event) {
  state.selectedTrack = event.target.value;
  elements.raceTrackDropdown.value = state.selectedTrack || '';
  state.selectedCarType = null;
  state.selectedDrivers = [];
  updateCarTypeDropdown();
  updateDriverDropdown();
  updateSelectedDriversList();
  elements.buildInterpolatorBtn.disabled = true;
}

function handleRaceTrackChange(event) {
  const newTrack = event.target.value || null;
  if (newTrack !== state.selectedTrack) {
    state.selectedTrack = newTrack;
    if (state.interpolatorMode === 'team-data' && (!newTrack || state.teamInfo?.track !== newTrack)) {
      clearTeamInterpolator();
    }
    elements.raceTrackDropdown.value = newTrack || '';
    elements.trackDropdown.value = newTrack || '';
    state.selectedCarType = null;
    state.selectedDrivers = [];
    updateCarTypeDropdown();
    updateDriverDropdown();
    updateSelectedDriversList();
    elements.buildInterpolatorBtn.disabled = true;
  }
}

function handleCarTypeChange(event) {
  state.selectedCarType = event.target.value || null;
  state.selectedDrivers = [];
  updateDriverDropdown();
  updateSelectedDriversList();
  elements.buildInterpolatorBtn.disabled = true;
}

function handleDriverSelection(event) {
  const selected = Array.from(event.target.selectedOptions).map(o => o.value);
  
  // Enforce max 6 drivers
  if (selected.length > 6) {
    alert('Maximum 6 drivers allowed per team');
    event.target.value = Array.from(event.target.options)
      .filter(o => state.selectedDrivers.includes(o.value))
      .map(o => o.value);
    return;
  }
  
  state.selectedDrivers = selected;
  updateSelectedDriversList();
  elements.buildInterpolatorBtn.disabled = selected.length === 0;
}

function updateSelectedDriversList() {
  if (state.selectedDrivers.length === 0) {
    elements.selectedDriversList.innerHTML = '<p style="margin: 0; color: var(--text-muted);">No drivers selected</p>';
    elements.driverCarInfo.innerHTML = '';
    return;
  }

  const teamLaps = extractTeamLaps(state.xmlData, state.selectedTrack, state.selectedDrivers, state.selectedCarType);
  const veRange = teamLaps.length > 0 
    ? `${Math.min(...teamLaps.map(l => l.ve_used)).toFixed(4)} - ${Math.max(...teamLaps.map(l => l.ve_used)).toFixed(4)}`
    : 'N/A';

  let html = `<div style="margin-bottom: 8px;"><strong>Team:</strong> ${state.selectedDrivers.join(', ')}</div>`;
  html += `<div style="margin-bottom: 8px;"><strong>Total laps:</strong> ${teamLaps.length}</div>`;
  html += `<div><strong>VE range:</strong> ${veRange}</div>`;
  
  elements.selectedDriversList.innerHTML = html;

  // Display car information for each selected driver
  let carInfoHtml = '<div style="border-top: 1px solid rgba(255,255,255,0.1); padding-top: 12px; margin-top: 12px;">';
  carInfoHtml += '<strong>Driver Cars:</strong><br>';
  const driverCars = new Map();
  state.xmlData.forEach(lap => {
    if (lap.track === state.selectedTrack && lap.car_type === state.selectedCarType && state.selectedDrivers.includes(lap.driver) && !driverCars.has(lap.driver)) {
      driverCars.set(lap.driver, { car_type: lap.car_type, team_name: lap.team_name, car_number: lap.car_number });
    }
  });
  driverCars.forEach((carInfo, driver) => {
    const carDisplay = carInfo.car_number ? `#${carInfo.car_number} ${carInfo.car_type}` : carInfo.car_type;
    const teamDisplay = carInfo.team_name ? ` (${carInfo.team_name})` : '';
    carInfoHtml += `<div style="margin: 6px 0; font-size: 0.9rem; color: rgba(255,255,255,0.8);">${driver}: ${carDisplay}${teamDisplay}</div>`;
  });
  carInfoHtml += '</div>';
  elements.driverCarInfo.innerHTML = carInfoHtml;
}

function buildTeamInterpolator() {
  if (state.selectedDrivers.length === 0) {
    alert('Select at least one driver');
    return;
  }

  // Check that all selected drivers use the same car
  const driverCars = new Map();
  state.xmlData.forEach(lap => {
    if (lap.track === state.selectedTrack && lap.car_type === state.selectedCarType && state.selectedDrivers.includes(lap.driver) && !driverCars.has(lap.driver)) {
      driverCars.set(lap.driver, lap.car_type);
    }
  });
  
  const carTypes = Array.from(driverCars.values());
  const uniqueCarTypes = new Set(carTypes);
  if (uniqueCarTypes.size > 1) {
    alert(`Cannot build team interpolator: selected drivers use different cars.\n\n${Array.from(driverCars.entries()).map(([driver, car]) => `${driver}: ${car}`).join('\n')}`);
    return;
  }

  const teamLaps = extractTeamLaps(state.xmlData, state.selectedTrack, state.selectedDrivers, state.selectedCarType);
  if (teamLaps.length < 10) {
    alert(`Insufficient data: ${teamLaps.length} laps (need at least 10)`);
    return;
  }

  const aggregatedData = extractVeLaptimeRelationship(teamLaps);
  if (!aggregatedData) {
    alert(
      `Unable to build interpolator: at least two VE values need ${MIN_LAPS_PER_VE_POINT} or more laps each. ` +
      `Check the browser console for diagnostic details.`
    );
    return;
  }

  const newInterpolator = createInterpolatorFromData(aggregatedData);
  if (!newInterpolator) {
    alert('Failed to create interpolator from team data');
    return;
  }

  state.currentInterpolator = newInterpolator;
  state.interpolatorMode = 'team-data';
  state.teamInfo = {
    track: state.selectedTrack,
    drivers: state.selectedDrivers,
    lapCount: teamLaps.length,
    aggregatedData: aggregatedData,
  };

  // Bug fix 1: Auto-update Full Push lap time and VE from data
  // Find the min-VE (full push) point in the aggregated data — that's the baseline
  const fullPushPoint = aggregatedData.reduce((a, b) => a.ve_used > b.ve_used ? a : b);
  if (state.inputs['lap_time_s']) {
    state.inputs['lap_time_s'].value = decimalToLapTimeString(fullPushPoint.mean_laptime);
  }
  if (state.inputs['ve_full_push']) {
    // Convert from absolute value (0.039) to percentage (3.9) to match input field expectations
    state.inputs['ve_full_push'].value = (fullPushPoint.ve_used * 100).toFixed(6);
  }

  saveToLocalStorage();
  updateModeIndicator();
  updateInterpolatorButtonVisibility();
  activateTeamModeUI();
  calculate();
}

function clearTeamInterpolator() {
  state.currentInterpolator = new LinearInterpolator(HARDCODED_VE, HARDCODED_LAPTIME);
  state.interpolatorMode = 'hardcoded';
  state.teamInfo = null;
  elements.raceTrackDropdown.querySelector('option[data-cached-interpolator]')?.remove();
  elements.raceTrackDropdown.value = '';
  
  updateModeIndicator();
  updateInterpolatorButtonVisibility();
  deactivateTeamModeUI();
  clearLocalStorage();
  calculate();
}

function clearAllData() {
  state.xmlData = [];
  state.selectedTrack = null;
  state.selectedCarType = null;
  state.selectedDrivers = [];
  state.currentInterpolator = new LinearInterpolator(HARDCODED_VE, HARDCODED_LAPTIME);
  state.interpolatorMode = 'hardcoded';
  state.teamInfo = null;
  
  elements.xmlFileInput.value = '';
  elements.trackDropdown.innerHTML = '<option>No data loaded</option>';
  elements.trackDropdown.disabled = true;
  elements.carTypeDropdown.innerHTML = '<option>No car types available</option>';
  elements.carTypeDropdown.disabled = true;
  elements.driverSelect.innerHTML = '<option>No drivers available</option>';
  elements.driverSelect.disabled = true;
  elements.selectedDriversList.innerHTML = '<p style="margin: 0; color: var(--text-muted);">No drivers selected</p>';
  elements.buildInterpolatorBtn.disabled = true;
  elements.raceTrackDropdown.innerHTML = '<option value="">Hardcoded (no data)</option>';
  
  updateDataStatus();
  updateModeIndicator();
  updateInterpolatorButtonVisibility();
  deactivateTeamModeUI();
  clearLocalStorage();
  calculate();
}

function updateModeIndicator() {
  if (state.interpolatorMode === 'hardcoded') {
    elements.modeIndicator.textContent = '📊 Using: Hardcoded defaults';
    elements.modeIndicator.style.color = 'var(--text-muted)';
  } else {
    const drivers = state.teamInfo.drivers.slice(0, 2).join(', ') + (state.teamInfo.drivers.length > 2 ? ` +${state.teamInfo.drivers.length - 2}` : '');
    elements.modeIndicator.textContent = `📊 Using: Team Data (${drivers})`;
    elements.modeIndicator.style.color = '#22c55e';
  }
}

function updateInterpolatorButtonVisibility() {
  const hasTeamInterpolator = state.interpolatorMode === 'team-data' && state.currentInterpolator !== null;
  elements.runGASolverTeamBtn.style.display = hasTeamInterpolator ? 'inline-block' : 'none';
}

function activateTeamModeUI() {
  state.teamModeActive = true;
  const actionsCard = document.getElementById('actionsCard');
  const raceSummaryPinned = document.querySelector('.race-summary-pinned');
  
  if (raceSummaryPinned) {
    raceSummaryPinned.style.display = 'none';
  }
  
  if (actionsCard) {
    // Replace actions content with race summary
    actionsCard.innerHTML = raceSummaryPinned ? raceSummaryPinned.innerHTML : '';
    actionsCard.style.display = '';
  }
  
  const actionGroupTeam = document.getElementById('actionGroupTeam');
  if (actionGroupTeam) actionGroupTeam.style.display = 'none';
  const progressShellTeam = document.getElementById('progressShellTeam');
  if (progressShellTeam) progressShellTeam.style.display = 'none';
  const progressShellTeamData = document.getElementById('progressShellTeamData');
  if (progressShellTeamData) progressShellTeamData.style.display = 'flex';
  updateModeIndicator();
}

function deactivateTeamModeUI() {
  state.teamModeActive = false;
  const raceSummaryPinned = document.querySelector('.race-summary-pinned');
  const actionsCard = document.getElementById('actionsCard');
  
  if (raceSummaryPinned) {
    raceSummaryPinned.style.display = '';
  }
  
  if (actionsCard) {
    // Restore original actions content
    actionsCard.innerHTML = `
      <h2>Actions</h2>
      <div class="action-group">
        <button id="calculateButton" class="btn btn-primary">Calculate (click first)</button>
        <button id="solverButton" class="btn btn-primary">Run GA Solver</button>
        <button id="resetButton" class="btn btn-secondary">Reset Defaults</button>
      </div>
      <div class="progress-shell">
        <div class="progress-label"><span id="progressLabel">Idle</span></div>
        <div class="progress-bar"><div id="progressFill"></div></div>
      </div>
    `;
    actionsCard.style.display = '';
    // Re-attach event listeners since we recreated the buttons
    elements.calculateButton = document.getElementById('calculateButton');
    elements.solverButton = document.getElementById('solverButton');
    elements.resetButton = document.getElementById('resetButton');
    elements.progressLabel = document.getElementById('progressLabel');
    elements.progressFill = document.getElementById('progressFill');
    attachEventHandlers();
  }
  
  const actionGroupTeam = document.getElementById('actionGroupTeam');
  if (actionGroupTeam) actionGroupTeam.style.display = 'none';
  const progressShellTeam = document.getElementById('progressShellTeam');
  if (progressShellTeam) progressShellTeam.style.display = 'none';
  const progressShellTeamData = document.getElementById('progressShellTeamData');
  if (progressShellTeamData) progressShellTeamData.style.display = 'none';
  const progressFill = document.getElementById('progressFill');
  if (progressFill) progressFill.style.width = '0%';
  const progressFillTeamData = document.getElementById('progressFillTeamData');
  if (progressFillTeamData) progressFillTeamData.style.width = '0%';
  updateModeIndicator();
}

function saveToLocalStorage() {
  if (state.teamInfo) {
    const data = {
      mode: 'team-data',
      track: state.teamInfo.track,
      drivers: state.teamInfo.drivers,
      ve_array: state.teamInfo.aggregatedData.map(d => d.ve_used),
      laptime_array: state.teamInfo.aggregatedData.map(d => d.mean_laptime),
      count_array: state.teamInfo.aggregatedData.map(d => d.count),
      timestamp: new Date().toISOString(),
    };
    localStorage.setItem('lmu_team_interpolator', JSON.stringify(data));
  }
}

function loadFromLocalStorage() {
  try {
    const stored = localStorage.getItem('lmu_team_interpolator');
    if (!stored) return;

    const data = JSON.parse(stored);
    if (data.mode !== 'team-data' || !data.ve_array || !data.laptime_array || !data.count_array) {
      localStorage.removeItem('lmu_team_interpolator');
      return;
    }

    const reliablePoints = data.ve_array
      .map((ve, i) => ({ ve_used: ve, mean_laptime: data.laptime_array[i], count: data.count_array[i] }))
      .filter(point => point.count >= MIN_LAPS_PER_VE_POINT);
    if (reliablePoints.length < 2) {
      localStorage.removeItem('lmu_team_interpolator');
      return;
    }

    const interp = createInterpolatorFromData(reliablePoints);
    state.currentInterpolator = interp;
    state.interpolatorMode = 'team-data';
    state.teamInfo = {
      track: data.track,
      drivers: data.drivers,
      lapCount: reliablePoints.reduce((total, point) => total + point.count, 0),
      aggregatedData: reliablePoints,
    };
    state.selectedTrack = data.track || null;
    if (data.track) {
      const cachedOption = document.createElement('option');
      cachedOption.value = data.track;
      cachedOption.textContent = `Saved team data: ${data.track}`;
      cachedOption.dataset.cachedInterpolator = 'true';
      elements.raceTrackDropdown.appendChild(cachedOption);
      elements.raceTrackDropdown.value = data.track;
    }
    updateModeIndicator();
  } catch (error) {
    console.warn('Failed to load stored interpolator:', error);
  }
}

function clearLocalStorage() {
  localStorage.removeItem('lmu_team_interpolator');
}

function validScenarioFor(stintLaps, d) {
  const maxFp = d.laps_fp;
  if (stintLaps <= maxFp) {
    if (!isVeSupported(d.ve_full_push, d.ve_full_push)) return null;
    const lt = state.currentInterpolator ? state.currentInterpolator.interpolate(d.ve_full_push) : d.lap_time_s;
    return { label: 'Full Push', ve: d.ve_full_push, lt: lt, maxLaps: maxFp };
  }
  const table = [
    { label: '+1 lap save', ve: d.ve_fp1, maxLaps: d.laps_fp1 },
    { label: '+2 laps save', ve: d.ve_fp2, maxLaps: d.laps_fp2 },
    { label: '+3 laps save', ve: d.ve_fp3, maxLaps: d.laps_fp3 },
    { label: '+4 laps save', ve: d.ve_fp4, maxLaps: d.laps_fp4 },
  ];
  const scenario = table.find(item => stintLaps <= item.maxLaps && isVeSupported(item.ve, d.ve_full_push));
  if (!scenario) return null;
  scenario.lt = state.currentInterpolator
    ? state.currentInterpolator.interpolate(scenario.ve)
    : d.lap_time_s * (1 + 0.01 * (scenario.maxLaps - maxFp));
  return scenario;
}

function refuelTime(veRefill, isTyreChange, d) {
  if (isTyreChange) {
    return veRefill * 0.4 + 22.0 + d.DT_TIME;
  }
  return veRefill * 0.4 + d.DT_TIME;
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
    if (stintLaps < (1 / d.ve_full_push) * 0.7 || stintLaps * scenario.ve > 1.02) return null;
    const fuelL = stintLaps * scenario.ve * 100;
    totalPit += refuelTime(fuelL, isTyreChange, d);
    elapsedDrive += stintLaps * scenario.lt * (1 + d.chaos_factor);
    prev = stop;
  }
  const remaining = d.race_time_s - elapsedDrive - totalPit;
  if (remaining <= 0) return null;
  if (!isVeSupported(d.ve_full_push, d.ve_full_push)) return null;
  const finalLapTime = state.currentInterpolator ? state.currentInterpolator.interpolate(d.ve_full_push) : d.lap_time_s;
  const finalLaps = remaining / (finalLapTime * (1 + d.chaos_factor));
  // Final stint only needs the upper bound (can't exceed one tank); no minimum
  // because there's no pit stop after it, so any positive length is valid.
  if (finalLaps <= 0 || finalLaps * d.ve_full_push > 1.02) return null;
  const totalLaps = (stopLaps.length ? stopLaps[stopLaps.length - 1] : 0) + finalLaps;
  const finalFuelL = Math.ceil(Math.ceil(finalLaps) * d.ve_full_push * 100);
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
  if (!isVeSupported(d.ve_full_push, d.ve_full_push)) return null;
  const lt = state.currentInterpolator ? state.currentInterpolator.interpolate(d.ve_full_push) : d.lap_time_s;
  const ve = d.ve_full_push;
  const chaos = d.chaos_factor;
  const raceTime = d.race_time_s;
  const fuelPerStint = lapsFp * ve * 100;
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
    if (totalDrive + stintDrive + totalPit + pit >= raceTime) break;
    totalDrive += stintDrive;
    totalPit += pit;
    currentLap += lapsFp;
    stopLaps.push(currentLap);
  }
  const remaining = raceTime - totalDrive - totalPit;
  if (remaining <= 0) return null;
  const finalLaps = remaining / (lt * (1 + chaos));
  const totalLaps = currentLap + finalLaps;
  const finalFuelL = Math.ceil(Math.ceil(finalLaps) * ve * 100);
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
  elements.calculateButton.disabled = !enabled;
}

function runSolver() {
  if (state.worker) {
    state.worker.terminate();
    URL.revokeObjectURL(state.worker._blobUrl);
  }
  setSolverButtons(false);
  elements.solverTableBody.innerHTML = '';
  elements.solverLog.textContent = '';
  setProgress(0, 'Starting solver…');
  const data = state.data || getInputs();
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
  
  // Prepare payload with interpolator data if available
  const payload = { type: 'run', payload: data };
  if (state.currentInterpolator && state.teamInfo && state.teamInfo.aggregatedData) {
    payload.ve_array = state.teamInfo.aggregatedData.map(d => d.ve_used);
    payload.laptime_array = state.teamInfo.aggregatedData.map(d => d.mean_laptime);
  }
  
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
    { label: 'Final Stint Fuel (%)', get: r => (r ? `${r.final_fuel_l}` : 'N/A') },
  ];
  metrics.forEach(metric => {
    const tr = document.createElement('tr');
    const values = plans.map(plan => metric.get(plan.result));
    tr.innerHTML = `<td>${metric.label}</td><td>${values[0]}</td><td>${values[1]}</td><td>${values[2]}</td>`;
    elements.comparisonTableBody.appendChild(tr);
  });
  drawGanttChart();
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
    const fuelAdded = stintLaps * scenario.ve * 100;
    const pitS = refuelTime(fuelAdded, isTyreChange, d);
    segments.push({ type: 'stint', start_s: clock, end_s: clock + driveS, ve_label: scenario.label, stint_num: i + 1 });
    clock += driveS;
    segments.push({ 
      type: 'pit', 
      start_s: clock, 
      end_s: clock + pitS, 
      pit_lap: stopLap,
      ve_refueled: fuelAdded,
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
    const veLabel = (data.ve_refueled || 0).toFixed(1);
    const tyreText = data.is_tyre_change ? 'Yes' : 'No';
    
    tooltip.innerHTML = `
      <div style="font-weight: 600; margin-bottom: 4px;">Pit ${data.pit_num}</div>
      <div>Lap: ${data.pit_lap}</div>
      <div>VE Added: ${veLabel}%</div>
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

function debounce(fn, delay) {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = window.setTimeout(() => fn(...args), delay);
  };
}

function attachEventHandlers() {
  document.querySelectorAll('.tab-button').forEach(button => {
    button.addEventListener('click', () => switchTab(button.dataset.panel));
  });
  elements.calculateButton.addEventListener('click', calculate);
  elements.solverButton.addEventListener('click', runSolver);
  elements.resetButton.addEventListener('click', () => {
    INPUT_DEFINITIONS.forEach(({ key, type }) => {
      const input = state.inputs[key];
      if (type === 'checkbox') {
        input.checked = DEFAULTS[key];
      } else {
        input.value = key === 'race_hours' ? hoursToTimeString(DEFAULTS[key]) : DEFAULTS[key];
      }
    });
    calculate();
  });

  // Team mode duplicate buttons
  const calculateButtonTeam = document.getElementById('calculateButtonTeam');
  const solverButtonTeam = document.getElementById('solverButtonTeam');
  const resetButtonTeam = document.getElementById('resetButtonTeam');
  if (calculateButtonTeam) calculateButtonTeam.addEventListener('click', calculate);
  if (solverButtonTeam) solverButtonTeam.addEventListener('click', runSolver);
  if (resetButtonTeam) resetButtonTeam.addEventListener('click', () => {
    INPUT_DEFINITIONS.forEach(({ key, type }) => {
      const input = state.inputs[key];
      if (type === 'checkbox') {
        input.checked = DEFAULTS[key];
      } else {
        input.value = key === 'race_hours' ? hoursToTimeString(DEFAULTS[key]) : DEFAULTS[key];
      }
    });
    calculate();
  });
  
  // XML file upload handler
  elements.xmlFileInput.addEventListener('change', handleXMLUpload);
  
  // Track dropdown handlers
  elements.trackDropdown.addEventListener('change', handleTrackChange);
  elements.raceTrackDropdown.addEventListener('change', handleRaceTrackChange);
  elements.carTypeDropdown.addEventListener('change', handleCarTypeChange);
  
  // Driver select handler
  elements.driverSelect.addEventListener('change', handleDriverSelection);
  
  // Build interpolator button
  elements.buildInterpolatorBtn.addEventListener('click', buildTeamInterpolator);
  
  // Clear interpolator button
  elements.clearInterpolatorBtn.addEventListener('click', clearTeamInterpolator);
  
  // Clear all data button
  elements.clearAllDataBtn.addEventListener('click', clearAllData);
  
  // Run GA Solver with team interpolator button
  elements.runGASolverTeamBtn.addEventListener('click', () => {
    // Switch to Strat Solver tab and run solver
    const tabButton = document.querySelector('[data-panel="solverPanel"]');
    if (tabButton) {
      tabButton.click();
    }
    // Trigger solver with current inputs
    runSolver();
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
  loadFromLocalStorage();
  attachEventHandlers();
  calculate();
}

init();
