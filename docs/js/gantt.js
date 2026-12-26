import { VE_COLORS } from './constants.js';
import { state, elements } from './state.js';
import { validScenarioFor, refuelTime } from './strategy-core.js';
import { formatVePercent } from './utils.js';

export function computeStintSegments(result, d) {
  const stintLapCounts = [];
  let previousStopLap = 0;
  result.stop_laps.forEach(stopLap => {
    stintLapCounts.push({ start: previousStopLap, laps: stopLap - previousStopLap });
    previousStopLap = stopLap;
  });
  stintLapCounts.push({ start: previousStopLap, laps: result.final_laps });

  const segments = [];
  stintLapCounts.forEach((stint, index) => {
    const scenario = validScenarioFor(stint.laps, d);
    const lapTime = scenario ? scenario.lt : d.lap_time_s;
    const driveS = stint.laps * lapTime * (1 + d.chaos_factor);
    const fuelPerLap = scenario ? scenario.fuel_l_per_lap : 0;
    const fuelUsed = stint.laps * fuelPerLap;
    segments.push({
      type: 'drive', stint_num: index + 1, pit_num: null,
      start_lap: stint.start, end_lap: stint.start + stint.laps,
      laps: stint.laps, drive_s: driveS, fuel_used_l: fuelUsed,
      fuel_percent: scenario ? scenario.paceValue * 100 : 0,
      label: scenario ? scenario.label : 'Unavailable',
    });
    if (index < result.stop_laps.length) {
      const stopLap = result.stop_laps[index];
      const isTireChange = index + 1 > d.MAX_STINTS_PER_SET;
      // The pit stop adds the fuel required for the NEXT stint (the tank is
      // filled to full before departing), so use the following stint's laps ×
      // its scenario's fuel rate — not the stint that just ended.
      const nextStint = stintLapCounts[index + 1];
      const nextScenario = validScenarioFor(nextStint.laps, d);
      const fuelAddedL = nextScenario ? nextStint.laps * nextScenario.fuel_l_per_lap : 0;
      const fuelS = refuelTime(fuelAddedL, isTireChange, d);
      const tireS = isTireChange ? d.DT_TIME : 0;
      segments.push({
        type: 'pit', stint_num: index + 1, pit_num: index + 1,
        start_lap: stopLap, end_lap: stopLap, laps: 0,
        pit_lap: stopLap,
        drive_s: 0, fuel_used_l: 0, fuel_added_l: fuelAddedL,
        fuel_percent: 0, label: isTireChange ? 'Pit + Tires' : 'Pit',
        is_tyre_change: isTireChange, fuel_s: fuelS, tire_s: tireS,
      });
    }
  });
  return segments;
}

export function drawGanttChart() {
  const canvas = elements.ganttCanvas;
  if (!canvas) return;

  // Bug fix 2: if the canvas has zero client dimensions (the comparison panel
  // is still hidden), defer drawing until switchTab('comparisonPanel') flushes
  // the dirty flag. Without this guard the chart would be measured at 0px wide
  // and every bar would collapse into a sliver at the left edge.
  if (canvas.clientWidth === 0 || canvas.clientHeight === 0) {
    state.ganttDirty = true;
    return;
  }
  state.ganttDirty = false;

  if (!state.data || !state.planA || !state.planB || !state.planC) return;

  const dpr = window.devicePixelRatio || 1;
  // Measure the CSS-sized box (styles.css sets width:100%), not the canvas
  // attribute box — otherwise the chart shrinks by 2px on every redraw.
  const cssW = Math.max(1, Math.round(canvas.getBoundingClientRect().width));
  const cssH = Math.max(1, Math.round(canvas.getBoundingClientRect().height));
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const d = state.data;
  const plans = [
    { key: 'planA', label: 'Plan A — Full Push', result: state.planA },
    { key: 'planB', label: 'Plan B — Best GA', result: state.planB },
    { key: 'planC', label: 'Plan C — 1 Fewer Stop', result: state.planC },
  ];

  const allSegments = plans.map(p => computeStintSegments(p.result, d));

  // Time-based axis (matches the original chart): total race seconds per plan.
  const planTotals = allSegments.map(segs => segs.reduce((s, seg) => s + seg.drive_s + (seg.type === 'pit' ? seg.fuel_s + seg.tire_s : 0), 0));
  const maxTime = Math.max(...planTotals, 1);

  const labelW = 140;
  const chartX = labelW;
  const chartW = cssW - labelW - 20;
  const topPad = 30;
  const legendH = 56;
  const rowAreaH = cssH - topPad - legendH;
  const rowGap = 12;
  const rowH = (rowAreaH - 2 * rowGap) / 3;
  const barH = Math.min(rowH, 44);

  ctx.font = '11px Inter, sans-serif';
  ctx.textBaseline = 'top';

  // Minute gridlines across the full race duration.
  const totalMinutes = maxTime / 60;
  const minuteStep = Math.max(15, Math.ceil(totalMinutes / 12 / 15) * 15);
  for (let min = 0; min <= totalMinutes; min += minuteStep) {
    const x = chartX + (min * 60 / maxTime) * chartW;
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, topPad);
    ctx.lineTo(x, topPad + rowAreaH);
    ctx.stroke();
    ctx.fillStyle = '#6b7280';
    ctx.textAlign = 'center';
    ctx.fillText(min + ' min', x, 4);
  }

  const ganttSegments = [];

  plans.forEach((plan, pi) => {
    const y = topPad + pi * (rowH + rowGap);
    const barY = y + (rowH - barH) / 2;
    ctx.fillStyle = '#e5e7eb';
    ctx.textAlign = 'right';
    ctx.font = 'bold 12px Inter, sans-serif';
    ctx.fillText(plan.label, labelW - 10, barY + barH / 2 - 6);

    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fillRect(chartX, barY, chartW, barH);

    const segs = allSegments[pi];
    let clock = 0;
    segs.forEach(seg => {
      const segS = seg.type === 'pit' ? seg.fuel_s + seg.tire_s : seg.drive_s;
      const x1 = chartX + (clock / maxTime) * chartW;
      const w = Math.max((segS / maxTime) * chartW, 2);
      clock += segS;

      if (seg.type === 'drive') {
        const color = VE_COLORS[seg.label] || '#6b7280';
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x1, barY, w, barH);
        ctx.globalAlpha = 1;

        if (w > 40) {
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.font = 'bold 11px Inter, sans-serif';
          ctx.fillText(seg.label, x1 + w / 2, barY + barH / 2 - 14);
          ctx.font = '10px Inter, sans-serif';
          ctx.fillText(seg.laps.toFixed(1) + ' laps', x1 + w / 2, barY + barH / 2 + 2);
        }

        ganttSegments.push({
          x: x1, y: barY, w, h: barH,
          type: 'drive', label: seg.label, laps: seg.laps,
          drive_s: seg.drive_s, fuel_used_l: seg.fuel_used_l,
          fuel_percent: seg.fuel_percent, stint_num: seg.stint_num,
          pit_num: null, start_lap: seg.start_lap, end_lap: seg.end_lap,
        });
      } else {
        ctx.fillStyle = '#f59e0b';
        ctx.globalAlpha = 0.9;
        ctx.fillRect(x1, barY, w, barH);
        ctx.globalAlpha = 1;

        if (w > 20) {
          ctx.fillStyle = '#fbbf24';
          ctx.textAlign = 'center';
          ctx.font = '9px Inter, sans-serif';
          ctx.fillText(seg.is_tyre_change ? 'P+T' : 'P', x1 + w / 2, barY + barH - 14);
        }

        ganttSegments.push({
          x: x1, y: barY, w, h: barH,
          type: 'pit', label: seg.label, laps: 0,
          drive_s: 0, fuel_used_l: 0, fuel_added_l: seg.fuel_added_l,
          fuel_percent: 0, stint_num: seg.stint_num, pit_num: seg.pit_num,
          start_lap: seg.start_lap, end_lap: seg.end_lap,
          is_tyre_change: seg.is_tyre_change,
        });
      }
    });
  });

  // Bottom legend: one swatch per VE scenario plus a pit-stop entry.
  const legendKeys = Object.keys(VE_COLORS);
  legendKeys.push('Pit stop');
  ctx.textBaseline = 'middle';
  legendKeys.forEach((key, index) => {
    const x = chartX + (index % 3) * 148;
    const y = cssH - 30 - Math.floor(index / 3) * 22;
    ctx.fillStyle = key === 'Pit stop' ? '#f59e0b' : VE_COLORS[key];
    ctx.fillRect(x, y - 5, 32, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.font = '11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(key, x + 40, y);
  });

  state.ganttSegments = ganttSegments;
}

export function showGanttTooltip(canvasX, canvasY, viewportX, viewportY) {
  const tooltip = document.getElementById('ganttTooltip');
  if (!tooltip || !state.ganttSegments) return;

  let hit = null;
  for (const seg of state.ganttSegments) {
    if (canvasX >= seg.x && canvasX <= seg.x + seg.w &&
        canvasY >= seg.y && canvasY <= seg.y + seg.h) {
      hit = seg;
      break;
    }
  }

  if (!hit) {
    tooltip.style.display = 'none';
    return;
  }

  const d = state.data;
  let html = '';
  if (hit.type === 'drive') {
    html = `<strong>Stint ${hit.stint_num} — ${hit.label}</strong><br>`
      + `Laps: ${hit.laps.toFixed(1)}<br>`
      + `Drive time: ${(hit.drive_s/60).toFixed(0)} min<br>`
      + `Fuel used: ${hit.fuel_used_l.toFixed(1)} L<br>`
      + `VE/lap: ${formatVePercent(hit.fuel_percent)}`;
  } else {
    html = `<strong>Pit Stop ${hit.pit_num}</strong><br>`
      + `Lap: ${hit.start_lap}<br>`
      + `Fuel added: ${hit.fuel_added_l.toFixed(1)} L<br>`
      + `Tires: ${hit.is_tyre_change ? 'Yes' : 'No'}`;
  }

  tooltip.innerHTML = html;
  tooltip.style.display = 'block';
  tooltip.style.left = (viewportX + 12) + 'px';
  tooltip.style.top = (viewportY - 10) + 'px';
}

export function hideGanttTooltip() {
  const tooltip = document.getElementById('ganttTooltip');
  if (tooltip) tooltip.style.display = 'none';
}