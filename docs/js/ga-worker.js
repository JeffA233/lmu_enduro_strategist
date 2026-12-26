// GA solver worker (module worker — see createWorker() in solver.js).
//
// The pure strategy math (validScenarioFor, refuelTime, evaluateStrategy,
// computePlanA, lapTimeForUsage) is shared with the main thread via
// strategy-core.js, which is DOM-free so it can be imported here.

import {
  lapTimeForUsage,
  validScenarioFor,
  evaluateStrategy,
  computePlanA,
} from './strategy-core.js';

class SeededRNG {
  constructor(seed) {
    this.state = seed >>> 0;
  }
  next() {
    const t = this.state += 0x6D2B79F5;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }
  random() {
    return this.next();
  }
  randint(min, max) {
    return min + Math.floor(this.next() * (max - min + 1));
  }
  randrange(n) {
    return Math.floor(this.next() * n);
  }
  sample(arr, k) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0 && k > 0; i -= 1) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy.slice(0, k);
  }
}

function sampleStopLaps(rng, nStops, lo, hi, gap) {
  nStops = Math.floor(nStops);
  if (nStops === 0) {
    return [];
  }
  const available = Math.floor(hi - lo - (nStops - 1) * gap);
  if (available <= 0) {
    return null;
  }
  const raw = [];
  for (let i = 0; i < nStops; i += 1) {
    raw.push(rng.randint(0, available));
  }
  raw.sort((a, b) => a - b);
  const result = [];
  for (let j = 0; j < nStops; j += 1) {
    result.push(lo + raw[j] + j * gap);
  }
  return result;
}

function runSolver(params) {
  const d = params;
  const rng = new SeededRNG(d.random_seed);
  const minStint = Math.floor((d.tank_capacity_l / d.fuel_l_per_lap) * 0.8);
  const fullPushLapTime = lapTimeForUsage(d.pace_value_full_push, d, 0);
  const targetTime = d.race_time_s + fullPushLapTime * (1 + d.chaos_factor);
  const hardCeil = Math.floor(targetTime / (fullPushLapTime * (1 + d.chaos_factor)));
  const planA = computePlanA(d);
  if (!planA) {
    self.postMessage({ type: 'error', msg: 'Could not compute Plan A with the current parameters.' });
    return;
  }
  self.postMessage({ type: 'log', msg: 'Plan A computed: ' + planA.n_stops + ' stops → ' + planA.total_laps.toFixed(2) + ' laps' });
  const POP_SIZE = 100;
  const N_GEN = Math.max(20, Math.floor(d.n_simulations / POP_SIZE));
  const ELITE_N = Math.max(2, Math.floor(POP_SIZE / 10));
  const TOURNAMENT_K = 5;
  const CROSSOVER_RATE = 0.7;
  const MUTATION_RATE = 0.4;

  function makeBalancedIndividual(nStops, randomize) {
    const result = [];
    let previousStop = 0;
    const jitter = randomize ? Math.max(1, Math.floor(minStint / 4)) : 0;
    const stopOffset = randomize ? rng.randint(-jitter, jitter) : 0;
    const targetTotalLaps = planA.total_laps + (randomize ? rng.randint(-jitter, jitter) : 0);
    for (let i = 0; i < nStops; i += 1) {
      const minStop = previousStop + minStint;
      const maxStop = hardCeil - minStint * (nStops - i);
      if (maxStop < minStop) {
        return null;
      }
      const targetStop = Math.round(targetTotalLaps * (i + 1) / (nStops + 1));
      let stop = targetStop + stopOffset;
      stop = Math.max(minStop, Math.min(maxStop, stop));
      result.push(stop);
      previousStop = stop;
    }
    return result;
  }

  function makeIndividual() {
    const n = rng.randint(Math.max(1, planA.n_stops - 2), planA.n_stops);
    return makeBalancedIndividual(n, true);
  }

  function crossover(p1, p2) {
    const combined = Array.from(new Set(p1.concat(p2))).sort((a, b) => a - b);
    if (!combined.length) {
      return p1.slice();
    }
    let size = rng.randint(Math.min(p1.length, p2.length), Math.max(p1.length, p2.length));
    size = Math.max(1, Math.min(size, combined.length, planA.n_stops));
    const sample = [];
    while (sample.length < size) {
      const candidate = combined[rng.randrange(combined.length)];
      if (sample.indexOf(candidate) === -1) {
        sample.push(candidate);
      }
    }
    return sample.sort((a, b) => a - b);
  }

  function mutate(ind) {
    const candidate = ind.slice();
    const op = rng.random();
    if (op < 0.33 && candidate.length > 1) {
      candidate.splice(rng.randrange(candidate.length), 1);
    } else if (op < 0.66 && candidate.length < planA.n_stops) {
      const newStop = rng.randint(minStint, Math.max(minStint, hardCeil - minStint));
      if (candidate.indexOf(newStop) === -1) {
        candidate.push(newStop);
      }
    } else if (candidate.length) {
      const idx = rng.randrange(candidate.length);
      const delta = rng.randint(-minStint, minStint);
      const shifted = Math.max(minStint, Math.min(Math.max(minStint, hardCeil - minStint), candidate[idx] + delta));
      candidate[idx] = shifted;
    }
    let result = Array.from(new Set(candidate)).sort((a, b) => a - b);
    if (!result.length) {
      result = [rng.randint(minStint, Math.max(minStint, hardCeil - minStint))];
    }
    return result;
  }

  function tournament(popFit) {
    const pool = [];
    for (let i = 0; i < TOURNAMENT_K; i += 1) {
      pool.push(popFit[rng.randrange(popFit.length)]);
    }
    const valid = pool.filter(item => item[1] !== null);
    if (valid.length) {
      valid.sort((a, b) => b[1].total_laps - a[1].total_laps);
      return valid[0][0];
    }
    return pool[0][0];
  }

  self.postMessage({ type: 'log', msg: 'Initializing Plan B population (' + POP_SIZE + ' individuals)...' });
  let population = [];
  let populationAttempts = 0;
  const maxAttempts = POP_SIZE * 50;
  const planABaseline = evaluateStrategy(planA.stop_laps, d);
  if (planABaseline) {
    population.push(planA.stop_laps.slice());
  }
  const balancedIndividual = makeBalancedIndividual(planA.n_stops, false);
  if (balancedIndividual && evaluateStrategy(balancedIndividual, d) !== null) {
    population.push(balancedIndividual);
  }
  while (population.length < POP_SIZE && populationAttempts < maxAttempts) {
    const individual = makeIndividual();
    if (individual && evaluateStrategy(individual, d) !== null) {
      population.push(individual);
    }
    populationAttempts += 1;
  }

  let planB = null;
  if (population.length === 0) {
    self.postMessage({ type: 'log', msg: 'Plan B is not feasible with the current parameters (0 valid individuals found after ' + maxAttempts + ' attempts).' });
  } else {
    if (population.length < POP_SIZE) {
      self.postMessage({ type: 'log', msg: 'Plan B population initialized with ' + population.length + ' valid individuals in ' + populationAttempts + ' attempts. Padding to ' + POP_SIZE + ' via duplication.' });
      while (population.length < POP_SIZE) {
        population.push(population[rng.randrange(population.length)].slice());
      }
    }

    let bestResult = null;
    self.postMessage({ type: 'log', msg: 'Starting GA for Plan B with ' + POP_SIZE + ' individuals and ' + N_GEN + ' generations.' });
    for (let gen = 0; gen < N_GEN; gen += 1) {
      const popFit = population.map(ind => [ind, evaluateStrategy(ind, d)]);
      const validSet = popFit.filter(entry => entry[1] !== null);
      if (validSet.length) {
        const genBest = validSet.reduce((a, b) => (b[1].total_laps > a[1].total_laps ? b : a))[1];
        if (!bestResult || genBest.total_laps > bestResult.total_laps) {
          bestResult = genBest;
        }
      }
      if (gen % Math.max(1, Math.floor(N_GEN / 10)) === 0) {
        self.postMessage({ type: 'progress', planLabel: 'B', gen: gen + 1, total: N_GEN, best: bestResult ? bestResult.total_laps.toFixed(2) : '—' });
      }
      const nextPop = [];
      if (validSet.length) {
        validSet.sort((a, b) => b[1].total_laps - a[1].total_laps);
        const eliteCount = Math.min(ELITE_N, validSet.length);
        for (let e = 0; e < eliteCount; e += 1) {
          nextPop.push(validSet[e][0].slice());
        }
      }
      while (nextPop.length < POP_SIZE) {
        const p1 = tournament(popFit);
        let child = p1 ? p1.slice() : [];
        if (rng.random() < CROSSOVER_RATE) {
          const p2 = tournament(popFit);
          child = crossover(p1, p2);
        }
        if (rng.random() < MUTATION_RATE) {
          child = mutate(child);
        }
        nextPop.push(child);
      }
      population = nextPop;
    }
    self.postMessage({ type: 'log', msg: 'GA complete for Plan B.' });

    planB = bestResult;
    if (!planB) {
      self.postMessage({ type: 'log', msg: 'No valid Plan B found.' });
    }
  }

  const targetC = planA.n_stops - 1;
  let planC = null;
  if (targetC >= 1) {
    self.postMessage({ type: 'log', msg: 'Starting GA for Plan C with exactly ' + targetC + ' stops.' });
    function makeIndividualC() {
      return makeBalancedIndividual(targetC, true);
    }
    function crossoverC(p1, p2) {
      const combined = Array.from(new Set(p1.concat(p2))).sort((a, b) => a - b);
      if (combined.length < targetC) {
        return p1.length >= p2.length ? p1.slice() : p2.slice();
      }
      const result = [];
      while (result.length < targetC) {
        const candidate = combined[rng.randrange(combined.length)];
        if (result.indexOf(candidate) === -1) {
          result.push(candidate);
        }
      }
      return result.sort((a, b) => a - b);
    }
    function mutateC(ind) {
      const candidate = ind.slice();
      const idx = rng.randrange(candidate.length);
      const delta = rng.randint(-minStint, minStint);
      candidate[idx] = Math.max(minStint, Math.min(Math.max(minStint, hardCeil - minStint), candidate[idx] + delta));
      let result = Array.from(new Set(candidate)).sort((a, b) => a - b);
      while (result.length < targetC) {
        const extra = rng.randint(minStint, Math.max(minStint, hardCeil - minStint));
        if (result.indexOf(extra) === -1) {
          result.push(extra);
        }
      }
      return result;
    }
    function tournamentC(popFitC) {
      const pool = [];
      for (let i = 0; i < TOURNAMENT_K; i += 1) {
        pool.push(popFitC[rng.randrange(popFitC.length)]);
      }
      const valid = pool.filter(entry => entry[1] !== null);
      if (valid.length) {
        valid.sort((a, b) => b[1].total_laps - a[1].total_laps);
        return valid[0][0];
      }
      return pool[0][0];
    }
    self.postMessage({ type: 'log', msg: 'Initializing Plan C population (' + POP_SIZE + ' individuals, exactly ' + targetC + ' stops)...' });
    let populationC = [];
    let attempts = 0;
    const maxAttemptsPhase1 = POP_SIZE * 50;  // 5000
    const maxAttemptsPhase2 = 50000;

    // Phase 1: Initial attempt budget
    const balancedIndividualC = makeBalancedIndividual(targetC, false);
    if (balancedIndividualC && evaluateStrategy(balancedIndividualC, d) !== null) {
      populationC.push(balancedIndividualC);
    }
    while (populationC.length < POP_SIZE && attempts < maxAttemptsPhase1) {
      const candidate = makeIndividualC();
      if (candidate && evaluateStrategy(candidate, d) !== null) {
        populationC.push(candidate);
      }
      attempts += 1;
    }

    // Phase 2: If Phase 1 found nothing, expand budget
    if (populationC.length === 0) {
      self.postMessage({ type: 'log', msg: 'Phase 1 found no valid individuals in ' + maxAttemptsPhase1 + ' attempts. Expanding search to ' + maxAttemptsPhase2 + ' attempts...' });
      while (populationC.length < POP_SIZE && attempts < maxAttemptsPhase2) {
        const candidate = makeIndividualC();
        if (candidate && evaluateStrategy(candidate, d) !== null) {
          populationC.push(candidate);
        }
        // Log progress every 5000 attempts during Phase 2
        if (attempts > maxAttemptsPhase1 && attempts % 5000 === 0) {
          self.postMessage({ type: 'log', msg: 'Extended search: ' + attempts + '/' + maxAttemptsPhase2 + ' attempts, ' + populationC.length + ' valid individuals found so far.' });
        }
        attempts += 1;
      }
    }

    if (!populationC.length) {
      self.postMessage({ type: 'log', msg: 'Plan C not feasible with the chosen parameters (0 valid individuals found after ' + attempts + ' attempts).' });
    } else {
      self.postMessage({ type: 'log', msg: 'Plan C population initialized with ' + populationC.length + ' valid individuals in ' + attempts + ' attempts. Padding to ' + POP_SIZE + ' via duplication.' });
      while (populationC.length < POP_SIZE) {
        populationC.push(populationC[rng.randrange(populationC.length)].slice());
      }
      let bestC = null;
      for (let genC = 0; genC < N_GEN; genC += 1) {
        const popFitC = populationC.map(ind => [ind, evaluateStrategy(ind, d)]);
        const validC = popFitC.filter(entry => entry[1] !== null);
        if (validC.length) {
          const genBestC = validC.reduce((a, b) => (b[1].total_laps > a[1].total_laps ? b : a))[1];
          if (!bestC || genBestC.total_laps > bestC.total_laps) {
            bestC = genBestC;
          }
        }
        if (genC % Math.max(1, Math.floor(N_GEN / 10)) === 0) {
          self.postMessage({ type: 'progress', planLabel: 'C', gen: genC + 1, total: N_GEN, best: bestC ? bestC.total_laps.toFixed(2) : '—' });
        }
        const nextC = [];
        if (validC.length) {
          validC.sort((a, b) => b[1].total_laps - a[1].total_laps);
          const eliteCountC = Math.min(ELITE_N, validC.length);
          for (let e2 = 0; e2 < eliteCountC; e2 += 1) {
            nextC.push(validC[e2][0].slice());
          }
        }
        while (nextC.length < POP_SIZE) {
          const pc1 = tournamentC(popFitC);
          let childC = pc1 ? pc1.slice() : [];
          if (rng.random() < CROSSOVER_RATE) {
            const pc2 = tournamentC(popFitC);
            childC = crossoverC(pc1, pc2);
          }
          if (rng.random() < MUTATION_RATE) {
            childC = mutateC(childC);
          }
          nextC.push(childC);
        }
        populationC = nextC;
      }
      if (bestC) self.postMessage({ type: 'log', msg: 'GA complete for Plan C.' });
      planC = bestC;
    }
  } else {
    self.postMessage({ type: 'log', msg: 'Plan C not applicable — Plan A already has minimum stops.' });
  }

  self.postMessage({ type: 'result', planA, planB, planC });
}

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'run') {
    self.postMessage({ type: 'log', msg: 'Worker thread received start request.' });
    runSolver(event.data.payload);
  }
});