export const DEFAULTS = {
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

export const INPUT_DEFINITIONS = [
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

export const VE_COLORS = {
  'Full Push': '#4c72b0',
  '+1 lap save': '#22c55e',
  '+2 laps save': '#eab308',
  '+3 laps save': '#f97316',
  '+4 laps save': '#ef4444',
};