/**
 * Lightweight test runner for the lmu_enduro_strategist ES modules.
 *
 * Runs in Node (no build step, no dependencies). The modules touch the DOM at
 * import time only through `state.js` (document.querySelector) and a few
 * element lookups, so we install a minimal DOM shim before importing them.
 *
 * Usage:  node tests/run-tests.mjs
 */

import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const JS_DIR = path.resolve(__dirname, '..', 'docs', 'js');

// ---------------------------------------------------------------------------
// Minimal DOM shim (enough for state.js / elements to evaluate)
// ---------------------------------------------------------------------------
function makeEl(id) {
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    dataset: {},
    children: [],
    appendChild(c) { this.children.push(c); return c; },
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return makeEl('q'); },
    querySelectorAll() { return []; },
    focus() {},
    remove() {},
    closest() { return null; },
    getContext() {
      return {
        scale() {}, clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {},
        lineTo() {}, stroke() {}, fillText() {}, setTransform() {},
        fillStyle: '', font: '', textAlign: '', textBaseline: '', globalAlpha: 1,
      };
    },
    parentElement: { clientWidth: 800 },
    clientWidth: 800,
    clientHeight: 340,
  };
}

const elCache = new Map();
globalThis.document = {
  querySelector(sel) {
    if (!elCache.has(sel)) elCache.set(sel, makeEl(sel));
    return elCache.get(sel);
  },
  getElementById(id) {
    if (!elCache.has('#' + id)) elCache.set('#' + id, makeEl(id));
    return elCache.get('#' + id);
  },
  createElement(tag) { return makeEl(tag); },
  createTextNode(t) { return { nodeValue: t }; },
  querySelectorAll() { return []; },
  body: makeEl('body'),
  addEventListener() {},
};
globalThis.window = {
  devicePixelRatio: 1,
  location: { href: 'http://localhost/' },
  setTimeout: (...a) => setTimeout(...a),
  clearTimeout: (...a) => clearTimeout(...a),
  addEventListener() {},
};
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);

// ---------------------------------------------------------------------------
// Tiny test harness
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const failures = [];
let currentGroup = '';

function group(name) { currentGroup = name; console.log(`\n\x1b[1m${name}\x1b[0m`); }
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    failures.push({ group: currentGroup, name, err });
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`      \x1b[31m${err.message}\x1b[0m`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertClose(actual, expected, msg, eps = 1e-6) {
  if (Math.abs(actual - expected) > eps) {
    throw new Error(msg || `expected ${expected}, got ${actual}`);
  }
}
function strictEqualish(a, b, msg) { if (a !== b) throw new Error(msg || `expected ${b}, got ${a}`); }

// ---------------------------------------------------------------------------
// Import modules under test
// ---------------------------------------------------------------------------
const imp = (name) => import(pathToFileURL(path.join(JS_DIR, name)).href);

const { DEFAULTS, VE_COLORS } = await imp('constants.js');
const { state, elements } = await imp('state.js');
const utils = await imp('utils.js');
const calc = await imp('calculations.js');
const core = await imp('strategy-core.js');
const gantt = await imp('gantt.js');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
function makeData(overrides = {}) {
  return {
    race_hours: 6,
    lap_time_s: 105.0,
    usage_mode: 've',
    usage_per_lap: 3.90,
    liters_per_ve_percent: 1.25,
    fuel_tank_size: 100,
    N_tires: 100,
    MAX_STINTS_PER_SET: 2,
    DT_TIME: 32,
    chaos_factor: 0,
    max_lap_save: 4,
    pace_value_full_push: 3.90,
    ...overrides,
  };
}

function makeResult(stopLaps = [50, 100], finalLaps = 25) {
  return { stop_laps: stopLaps, final_laps: finalLaps };
}

// Derived fields that validScenarioFor / the gantt read (normally set by
// calculate()/inputs in the browser).
function withDerived(d) {
  d.laps_fp = 25;
  d.fuel_l_per_lap = 4.0;
  for (let i = 1; i <= 4; i++) {
    d[`laps_fp${i}`] = 25 + i;
    d[`pace_value_fp${i}`] = 1 / (25 + i);
    d[`fuel_fp${i}`] = (1 / (25 + i)) * 100;
  }
  return d;
}

// ===========================================================================
// TESTS
// ===========================================================================
console.log('\x1b[1m\x1b[36mlmu_enduro_strategist — module tests\x1b[0m');

// --- utils.js ---------------------------------------------------------------
group('utils.js');
test('timeStringToHours parses hh:mm:ss', () => {
  assertClose(utils.timeStringToHours('1:30:00'), 1.5, '1:30:00 -> 1.5h');
  assertClose(utils.timeStringToHours('0:45:30'), 0.7583333, '0:45:30', 1e-4);
});
test('hoursToTimeString formats back to hh:mm:ss', () => {
  strictEqualish(utils.hoursToTimeString(1.5), '1:30:00');
});
test('lapTimeStringToSeconds round-trips', () => {
  const s = utils.lapTimeStringToSeconds('1:45.000');
  assertClose(s, 105.0, '1:45.000 -> 105s');
});
test('decimalToLapTimeString formats lap time', () => {
  const out = utils.decimalToLapTimeString(105.0);
  assert(typeof out === 'string' && out.includes(':'), `got ${out}`);
});
test('formatVePercent returns a 2-decimal string', () => {
  const out = utils.formatVePercent(3.9);
  strictEqualish(out, '3.90', 'formatVePercent(3.9)');
});
test('debounce defers the call', () => {
  let calls = 0;
  const d = utils.debounce(() => calls++, 5);
  d(); d(); d();
  strictEqualish(calls, 0, 'not called synchronously');
});

// --- strategy-core.js -------------------------------------------------------
group('strategy-core.js');
test('refuelTime(fuel, isTyreChange=false, d) uses DT_TIME only', () => {
  const d = makeData();
  // 10 L * 0.4 + 32 = 36
  assertClose(core.refuelTime(10, false, d), 36, 'no tyre change');
});
test('refuelTime(fuel, isTyreChange=true, d) adds 22s warm-up', () => {
  const d = makeData();
  // 10 L * 0.4 + 22 + 32 = 58
  assertClose(core.refuelTime(10, true, d), 58, 'tyre change');
});
test('refuelTime signature is (fuelAddedL, isTyreChange, d)', () => {
  // Guard against the regression: 3rd arg must be the data object.
  const d = makeData();
  const a = core.refuelTime(10, false, d);
  assert(Number.isFinite(a), 'finite with 3 args');
});
test('validScenarioFor returns a scenario for valid laps', () => {
  const d = makeData();
  // Derived fields that validScenarioFor reads (normally set by calculate()/inputs).
  d.laps_fp = 25;
  d.fuel_l_per_lap = 4.0;
  for (let i = 1; i <= 4; i++) {
    d[`laps_fp${i}`] = 25 + i;
    d[`pace_value_fp${i}`] = 1 / (25 + i);
    d[`fuel_fp${i}`] = (1 / (25 + i)) * 100;
  }
  const sc = core.validScenarioFor(25, d);
  assert(sc && typeof sc === 'object', 'scenario returned');
  assert(typeof sc.lt === 'number', 'scenario has lt');
});

// --- calculations.js --------------------------------------------------------
group('calculations.js');
test('calculateDerived populates laps_fp* and pace_value_fp*', () => {
  const d = makeData({ usage_fraction: 0.04 }); // 1/0.04 = 25 laps full push
  calc.calculateDerived(d);
  assert(typeof d.laps_fp === 'number' && d.laps_fp === 25, `laps_fp=${d.laps_fp}`);
  assert(typeof d.pace_value_fp1 === 'number', 'pace_value_fp1 is number');
  assert(typeof d.fuel_fp1 === 'number', 'fuel_fp1 is number');
});

// --- gantt.js ---------------------------------------------------------------
group('gantt.js');
test('computeStintSegments returns drive+pit segments', () => {
  const d = withDerived(makeData());
  const segs = gantt.computeStintSegments(makeResult([50, 100], 25), d);
  assert(Array.isArray(segs) && segs.length > 0, 'segments returned');
  const types = segs.map(s => s.type);
  assert(types.includes('drive'), 'has drive segment');
  assert(types.includes('pit'), 'has pit segment');
});
test('computeStintSegments does NOT throw on DT_TIME (regression test)', () => {
  // The bug: refuelTime(fuelAddedL, d) passed d as isTyreChange and undefined
  // as d -> "Cannot read properties of undefined (reading 'DT_TIME')".
  const d = withDerived(makeData());
  let threw = null;
  try {
    gantt.computeStintSegments(makeResult([50, 100], 25), d);
  } catch (e) { threw = e; }
  assert(threw === null, `threw: ${threw && threw.message}`);
});
test('computeStintSegments pit segment has fuel_s and tire_s numbers', () => {
  const d = withDerived(makeData());
  const segs = gantt.computeStintSegments(makeResult([50], 25), d);
  const pit = segs.find(s => s.type === 'pit');
  assert(pit, 'pit segment exists');
  assert(typeof pit.fuel_s === 'number' && Number.isFinite(pit.fuel_s), `fuel_s=${pit.fuel_s}`);
  assert(typeof pit.tire_s === 'number' && Number.isFinite(pit.tire_s), `tire_s=${pit.tire_s}`);
});
test('computeStintSegments fuel_percent decreases across stints', () => {
  const d = withDerived(makeData());
  const segs = gantt.computeStintSegments(makeResult([50, 100], 25), d);
  const drives = segs.filter(s => s.type === 'drive');
  assert(drives.length >= 2, 'multiple drive segments');
  assert(drives[0].fuel_percent >= drives[1].fuel_percent, 'fuel decreases');
});
test('pit segments expose pit_lap (regression: "Lap undefined" in modal)', () => {
  // creator.js renders `Lap ${segment.pit_lap}` for each pit segment.
  const d = withDerived(makeData());
  const segs = gantt.computeStintSegments(makeResult([50, 100], 25), d);
  const pits = segs.filter(s => s.type === 'pit');
  assert(pits.length === 2, 'two pit segments');
  strictEqualish(pits[0].pit_lap, 50, 'first pit_lap');
  strictEqualish(pits[1].pit_lap, 100, 'second pit_lap');
});
test('pit fuel_added_l matches the FOLLOWING stint fuel_used_l (regression: tooltip misalignment)', () => {
  // The pit stop adds the fuel required for the NEXT stint (tank filled to
  // full before departing), so "Fuel added" must equal the fuel the following
  // stint will burn — not the stint that just ended.
  const d = withDerived(makeData());
  const segs = gantt.computeStintSegments(makeResult([50, 100], 25), d);
  let nextDrive = null;
  for (const seg of segs) {
    if (seg.type === 'pit') {
      nextDrive = segs.find(s => s.type === 'drive' && s.stint_num === seg.stint_num + 1);
      assert(nextDrive, `drive segment after pit ${seg.pit_num} exists`);
      assertClose(seg.fuel_added_l, nextDrive.fuel_used_l, `pit ${seg.pit_num} fuel added`);
    }
  }
});

// --- constants.js -----------------------------------------------------------
group('constants.js');
test('DEFAULTS has required keys', () => {
  for (const k of ['race_hours', 'lap_time_s', 'usage_mode', 'DT_TIME', 'MAX_STINTS_PER_SET']) {
    assert(k in DEFAULTS, `DEFAULTS.${k} missing`);
  }
});
test('VE_COLORS is a non-empty object', () => {
  assert(VE_COLORS && typeof VE_COLORS === 'object', 'VE_COLORS object');
  assert(Object.keys(VE_COLORS).length > 0, 'VE_COLORS non-empty');
});

// --- state.js ---------------------------------------------------------------
group('state.js');
test('elements.veTableBody resolves', () => {
  assert(elements.veTableBody !== undefined, 'veTableBody defined');
});
test('state is an object', () => {
  assert(state && typeof state === 'object', 'state object');
});

// --- package version --------------------------------------------------------
group('package version');
test('generated app version matches package.json', () => {
  const rootDir = path.resolve(__dirname, '..');
  const packageJson = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const versionSource = readFileSync(path.join(JS_DIR, 'version.js'), 'utf8');
  const generatedVersion = JSON.parse(versionSource.match(/APP_VERSION\s*=\s*(.*);/)?.[1] || 'null');
  strictEqualish(generatedVersion, packageJson.version, 'generated APP_VERSION matches package.json');
});

// ===========================================================================
// Summary
// ===========================================================================
console.log(`\n\x1b[1m${passed} passed, ${failed} failed\x1b[0m`);
if (failed) {
  console.log('\n\x1b[31mFailures:\x1b[0m');
  for (const f of failures) {
    console.log(`  [${f.group}] ${f.name}\n    ${f.err.stack || f.err.message}`);
  }
  process.exitCode = 1;
}