"use strict";

const HALF = 2; // Masks are read at every second pixel, about 66 m apart.
const monthDay = date => (Date.parse(`2001${date.slice(4).replace("02-29", "02-28")}`) - Date.parse("2001-01-01")) / 864e5;
const seasonGap = (a, b) => {
  const days = Math.abs(monthDay(a) - monthDay(b));
  return Math.min(days, 365 - days);
};
const decimalYear = date => Number(date.slice(0, 4)) + monthDay(date) / 365;

function pixels(area, city, step = 1) {
  const [w, s, e, n] = city.box, size = city.size / step;
  const at = (v, lo, hi, round) => Math.min(size, Math.max(0, round((v - lo) / (hi - lo) * size)));
  const x0 = at(area.w, w, e, Math.floor), y0 = size - at(area.n, s, n, Math.ceil);
  return { x0, y0, x1: Math.max(x0 + 1, at(area.e, w, e, Math.ceil)), y1: Math.max(y0 + 1, size - at(area.s, s, n, Math.floor)), size };
}
function cellKm2(city, step = 1) {
  const [w, s, e, n] = city.box, side = city.size / step;
  return (e - w) / side * 111.32 * Math.cos((s + n) / 2 * Math.PI / 180) * (n - s) / side * 110.6;
}

// Year each pixel was first built on. 0 means never. 2016 buildings outside the older map have no known start.
const UNDATED = 1;
function firstBuilt(settled, half) {
  if (settled) return 1984 + settled;
  if (half > 1) return 2016 + half / 2;
  return half ? UNDATED : 0;
}

// Settled area at each year for the area, from one pass over the pixels.
function settledHistory(area, city, built) {
  const { x0, y0, x1, y1, size } = pixels(area, city);
  const added = new Map();
  let undated = 0;
  for (let y = y0; y < y1; y++) {
    for (let i = y * size + x0; i < y * size + x1; i++) {
      const year = built[i];
      if (year === UNDATED) undated++;
      else if (year) added.set(year, (added.get(year) || 0) + 1);
    }
  }
  const unit = cellKm2(city);
  let total = 0;
  const points = [];
  for (let year = 1985; year <= 2026; year += year < 2016 ? 1 : .5) {
    total += (added.get(year) || 0) * unit;
    points.push([year, total]);
  }
  return { points, undated: undated * unit, area: (x1 - x0) * (y1 - y0) * unit };
}
const valueAt = (points, year) => (points.findLast(p => p[0] <= year) || points[0])[1];

// Share of the area in one class, using only pixels clear on both dates when a second mask is given.
function cover(area, city, mask, other) {
  const { x0, y0, x1, y1, size } = pixels(area, city, HALF);
  const count = [0, 0, 0, 0];
  for (let y = y0; y < y1; y++) {
    for (let i = y * size + x0; i < y * size + x1; i++) if (mask[i] !== 3 && other?.[i] !== 3) count[mask[i]]++;
  }
  const clear = count[0] + count[1] + count[2], unit = cellKm2(city, HALF);
  return { green: count[1] * unit, water: count[2] * unit, clear: clear / ((x1 - x0) * (y1 - y0)), area: clear * unit };
}

// Mean of the coarse cells whose centre is inside the area, or of the nearest cell when none is.
function coarse(area, grid) {
  const inside = [];
  let nearest, best = Infinity;
  const lat = (area.s + area.n) / 2, lon = (area.w + area.e) / 2;
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const y = grid.north - r * grid.step, x = grid.west + c * grid.step, i = r * grid.cols + c;
      if (x >= area.w && x <= area.e && y >= area.s && y <= area.n) inside.push(i);
      const d = (x - lon) ** 2 + (y - lat) ** 2;
      if (d < best) [best, nearest] = [d, i];
    }
  }
  const cells = inside.length ? inside : [nearest];
  return Object.entries(grid.years).map(([year, v]) => [Number(year), cells.reduce((t, i) => t + v[i], 0) / cells.length]);
}

// Neighbourhoods ranked by the share of land within 1 km first built on between two dates.
function fastest(city, built, places, from, to) {
  const reach = .009, ranked = [];
  for (const [name, lon, lat, type] of places) {
    if (!["suburb", "town", "village"].includes(type)) continue;
    const area = { w: lon - reach, e: lon + reach, s: lat - reach, n: lat + reach };
    if (area.w < city.box[0] || area.e > city.box[2] || area.s < city.box[1] || area.n > city.box[3]) continue;
    const { x0, y0, x1, y1, size } = pixels(area, city);
    let fresh = 0;
    for (let y = y0; y < y1; y++) {
      for (let i = y * size + x0; i < y * size + x1; i++) if (built[i] > from && built[i] <= to) fresh++;
    }
    ranked.push({ name, lon, lat, share: fresh / ((x1 - x0) * (y1 - y0)) });
  }
  ranked.sort((a, b) => b.share - a.share);
  const top = [];
  for (const p of ranked) {
    if (top.length === 5 || !p.share) break;
    if (top.every(q => Math.hypot(p.lon - q.lon, p.lat - q.lat) > .03)) top.push(p);
  }
  return top;
}

/* Air */

// Haze thickness is dust multiplied by how strongly it scatters light and how deep the hazy layer is. Treating those
// two as constant leaves one factor, fitted where both records exist: dust = k x haze.
const VOLCANIC = [1982, 1983, 1984, 1985, 1991, 1992, 1993, 1994]; // El Chichon and Pinatubo put haze far above the city.
function backcast(dust, haze) {
  const both = dust.filter(([y]) => haze[y]);
  const k = both.reduce((t, [y, v]) => t + v * haze[y], 0) / both.reduce((t, [y]) => t + haze[y] ** 2, 0);
  return Object.entries(haze).map(([y, v]) => [Number(y), v * k]).filter(([y]) => y < dust[0][0] && !VOLCANIC.includes(y));
}
const SPREAD = 6; // Twice the 2.9 µg/m³ error when 1998-2003 was hidden and predicted from later years.

// India's index is linear between these points. The feed gives the index, so walk it back to a concentration.
const PM25 = [[0, 0], [50, 30], [100, 60], [200, 90], [300, 120], [400, 250], [500, 380]];
function fromIndex(index) {
  const i = Math.max(1, PM25.findIndex(p => p[0] >= index)), [a, b] = [PM25[i - 1], PM25[i]];
  return a[1] + (index - a[0]) / (b[0] - a[0]) * (b[1] - a[1]);
}

/* Water */

const middle = list => {
  const s = [...list].sort((a, b) => a - b), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const within = (area, lat, lon) => lon >= area.w && lon <= area.e && lat >= area.s && lat <= area.n;
const km = (area, lat, lon) => Math.hypot((lon - (area.w + area.e) / 2) * 108.5, (lat - (area.s + area.n) / 2) * 110.6);

// New wells are often deeper than old ones, so compare only wells measured in both periods.
function wellChange(area, wells, from, to) {
  const early = Math.max(1993, Math.min(2016, from)), late = Math.min(2025, to) - 4;
  if (late < early + 5) return null;
  const during = (years, start) => {
    const v = Object.entries(years).filter(([y]) => y >= start && y <= start + 4).map(e => e[1]);
    return v.length >= 3 ? v.reduce((a, b) => a + b) / v.length : null;
  };
  const known = Object.entries(wells).map(([id, [lat, lon, years]]) => ({ id, lat, lon, years, before: during(years, early), after: during(years, late) }))
    .filter(w => w.before !== null && w.after !== null);
  let used = known.filter(w => within(area, w.lat, w.lon)), away = 0;
  if (!used.length) {
    used = known.map(w => ({ ...w, away: km(area, w.lat, w.lon) })).filter(w => w.away < 10).sort((a, b) => a.away - b.away).slice(0, 1);
    if (!used.length) return null;
    away = used[0].away;
  }
  const points = [];
  for (let y = early; y <= late + 4; y++) {
    const v = used.map(w => w.years[y]).filter(d => d !== undefined);
    if (v.length >= used.length * .7) points.push([y, middle(v)]);
  }
  return {
    early, late, away, points, count: used.length, deeper: used.filter(w => w.after > w.before).length,
    before: middle(used.map(w => w.before)), after: middle(used.map(w => w.after)),
  };
}

/* Trees */

const GROVES = [2000, 2005, 2010, 2015, 2020];
const groveBit = year => 1 << Math.max(0, GROVES.findLastIndex(y => y <= year));
function groveChange(area, city, groves, built, from, to) {
  const { x0, y0, x1, y1, size } = pixels(area, city), a = groveBit(from), b = groveBit(to);
  let before = 0, after = 0, lost = 0, gained = 0, paved = 0;
  for (let y = y0; y < y1; y++) {
    for (let i = y * size + x0; i < y * size + x1; i++) {
      const had = groves[i] & a, has = groves[i] & b;
      if (had) before++;
      if (has) after++;
      if (had && !has) { lost++; if (built[i]) paved++; }
      if (has && !had) gained++;
    }
  }
  const unit = cellKm2(city);
  return { before: before * unit, after: after * unit, lost: lost * unit, gained: gained * unit, paved: lost ? paved / lost : 0 };
}
function canopyCover(area, city, canopy) {
  const { x0, y0, x1, y1, size } = pixels(area, city, HALF);
  let total = 0;
  for (let y = y0; y < y1; y++) for (let i = y * size + x0; i < y * size + x1; i++) total += canopy[i];
  const share = total / 100 / ((x1 - x0) * (y1 - y0));
  return { share, area: total / 100 * cellKm2(city, HALF) };
}
