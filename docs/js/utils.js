export function timeStringToHours(timeStr) {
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

export function hoursToTimeString(hours) {
  // Convert decimal hours to "h:mm:ss" format
  if (isNaN(hours) || hours < 0) return '0:00:00';
  const totalSeconds = Math.round(hours * 3600);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function decimalToLapTimeString(seconds) {
  // Convert decimal seconds to "m:ss.sss" format
  if (isNaN(seconds) || seconds < 0) return '0:00.000';
  const minutes = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${minutes}:${String(secs.toFixed(3)).padStart(6, '0')}`;
}

export function lapTimeStringToSeconds(value) {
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

export function formatVePercent(value) {
  return Number(value).toFixed(2);
}

export function debounce(fn, delay) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}