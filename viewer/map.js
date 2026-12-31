"use strict";

const $ = id => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c !== null && c !== undefined));
  return node;
};
const monthName = month => new Date(`${month}-01`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const longDate = date => new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

let city, frames, places, built, canopy, groves, map, layers, releases = [];
let view = "satellite", mode = "swipe", split = .5, lens = null, area = null, player = null, ticket = 0;
const pick = { then: 0, now: 0 };
const frame = side => frames[pick[side]];
const year = side => Number(frame(side).date.slice(0, 4));

/* Pictures */

async function rgba(source) {
  const blob = source instanceof Blob ? source : await (await get(new URL(source, location))).blob();
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}
const masks = new Map();
async function mask(date, step = 1) {
  const key = `${date}/${step}`;
  if (masks.has(key)) return masks.get(key);
  const data = await rgba(`data/${date}.png`), side = city.size / step, out = new Uint8Array(side * side);
  for (let y = 0, i = 0; y < side; y++) {
    for (let x = 0; x < side; x++) out[i++] = data[(y * step * city.size + x * step) * 4];
  }
  if (step > 1) masks.set(key, out);
  return out;
}

// Satellites of the 1970s had no blue band, so every year is coloured from near infrared, red and green alone.
const tone = new Uint8ClampedArray(1024).map((_, i) => 255 * clamp((i / 1023 * .6 - .035) / .25, 0, 1) ** .72);
const root = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2 * 1023);
const linear = Float32Array.from({ length: 256 }, (_, i) => i / 255 * 1023);

function shade(nir, red, green, grey) {
  const r = tone[red | 0], g = tone[Math.min(1023, green * .86 + nir * .1) | 0], b = tone[green * .92 | 0];
  if (grey) {
    const v = (r * .3 + g * .5 + b * .2) * .5 + 14 | 0;
    return (0xff000000 | (v + 4) << 16 | (v + 4) << 8 | v) >>> 0;
  }
  const mid = (r + g + b) / 3; // Bare soil turns too pink without a true blue band.
  return (0xff000000 | (b * .72 + mid * .28) << 16 | (g * .8 + mid * .2) << 8 | (r * .72 + mid * .28)) >>> 0;
}

const painted = new Map();
async function paint(item, colour) {
  const key = `${item.date}/${item.live || ""}/${colour.key}`;
  if (painted.has(key)) return painted.get(key);
  const [bands, cover] = await Promise.all([item.live ? item.image().then(rgba) : rgba(`data/${item.date}.webp`), item.live ? null : mask(item.date)]);
  const canvas = new OffscreenCanvas(city.size, city.size), context = canvas.getContext("2d");
  const picture = context.createImageData(city.size, city.size), out = new Uint32Array(picture.data.buffer);
  const level = item.live ? linear : root;
  let hidden = 0;
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const nir = level[bands[p]], red = level[bands[p + 1]], green = level[bands[p + 2]];
    if (cover?.[i] === 3) {
      hidden++;
      if (Math.min(nir, red, green) < 12) continue; // Outside the pass, not cloud: leave the gap visible.
    }
    out[i] = colour.at?.(i, cover) || shade(nir, red, green, !!colour.at);
  }
  item.partial = hidden > out.length * .3;
  context.putImageData(picture, 0, 0);
  if (painted.size > 7) painted.delete(painted.keys().next().value);
  painted.set(key, canvas);
  return canvas;
}

// Colours are written as ABGR.
const OLD = 0xff9fc3dd, NEW = 0xff2b6bff, GREEN = 0xff5fbf4a, WATER = 0xffffb04a, LOST = 0xff4a5cff, GAINED = 0xff9cf0d0;
function colouring(side) {
  if (view === "trees") {
    const a = groveBit(year("then")), b = groveBit(year("now"));
    if (side === "then") return { key: `${view}/${a}`, at: i => groves[i] & a && GREEN };
    return { key: `${view}/${a}/${b}`, at: i => groves[i] & b ? (groves[i] & a ? GREEN : GAINED) : groves[i] & a && LOST };
  }
  if (view === "water") return { key: view, at: (i, cover) => cover[i] === 2 && WATER };
  if (view === "construction") {
    const from = Math.max(1985, decimalYear(frame("then").date)), to = decimalYear(frame(side).date);
    return {
      key: `${view}/${from}/${to}`,
      at: i => built[i] > 1 && built[i] <= Math.max(to, 1985) && (built[i] <= from ? OLD : NEW),
    };
  }
  return { key: "satellite" };
}

// Lakes change with the season, so that layer uses the scene nearest to the same time of year.
function matched(side) {
  const chosen = frame(side);
  if (side === "then" || view !== "water") return chosen;
  return seasonMatch();
}
function seasonMatch() {
  const from = frame("then"), to = frame("now");
  const sameYear = frames.filter(f => !f.live && f.date.slice(0, 4) === to.date.slice(0, 4));
  return (sameYear.length ? sameYear : [to]).reduce((a, b) => seasonGap(a.date, from.date) <= seasonGap(b.date, from.date) ? a : b);
}

/* Map */

function place() {
  const { x, y } = map.getSize(), cut = Math.round(x * split);
  const a = map.containerPointToLayerPoint([0, 0]), b = map.containerPointToLayerPoint([x, y]), c = a.x + cut;
  const box = (l, r) => `polygon(${l}px ${a.y}px, ${r}px ${a.y}px, ${r}px ${b.y}px, ${l}px ${b.y}px)`;
  if (mode === "lens") {
    const [lx, ly] = lens || [x / 2, y / 2], size = Math.min(150, x * .3);
    map.getPane("then").style.clipPath = `circle(${size}px at ${a.x + lx}px ${a.y + ly}px)`;
    map.getPane("now").style.clipPath = box(a.x, b.x);
    Object.assign($("ring").style, { width: `${size * 2}px`, height: `${size * 2}px`, transform: `translate(${lx - size}px, ${ly - size}px)` });
    $("ring-year").textContent = $("then-year").textContent;
    $("stage").dataset.side = "both";
    $("jump").textContent = "Jump";
    return;
  }
  map.getPane("then").style.clipPath = box(a.x, c);
  map.getPane("now").style.clipPath = box(c, b.x);
  $("divider").style.left = `${cut}px`;
  $("divider").setAttribute("aria-valuenow", Math.round(split * 100));
  $("stage").dataset.side = split > .97 ? "then" : split < .03 ? "now" : "both";
  $("jump").textContent = `Jump to ${$(split > .5 ? "now-year" : "then-year").textContent}`;
}
function setMode(next) {
  mode = next;
  $("stage").dataset.mode = mode;
  for (const button of document.querySelectorAll("[data-mode-button]")) button.setAttribute("aria-pressed", button.dataset.modeButton === mode);
  place();
}
function setView(next, redraw = true) {
  view = next;
  for (const other of document.querySelectorAll("[data-view]")) other.setAttribute("aria-pressed", other.dataset.view === view);
  if (redraw) draw();
}
let sliding = 0;
function slide(to, long = 220) {
  const mine = ++sliding;
  const from = split, start = performance.now();
  if (reduced) { split = to; return place(); }
  const step = now => {
    if (mine !== sliding) return;
    const t = Math.min(1, (now - start) / long);
    split = from + (to - from) * (1 - (1 - t) ** 3);
    place();
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function closeUp(side) {
  const layer = layers[side], date = frame(side).date;
  const wanted = view === "satellite" && map.getZoom() >= 14 && releases.length && date >= releases[0].date.slice(0, 4);
  const release = wanted ? releases.findLast(r => r.date <= date) || releases[0] : null;
  if (layer.release !== release) {
    layer.tiles?.remove();
    layer.tiles = release && L.tileLayer(release.tiles, {
      pane: side, zIndex: 200, minZoom: 13,  maxNativeZoom: 18, maxZoom: 18, attribution: "Close-up: Esri, Maxar, Earthstar Geographics",
    }).addTo(map);
    layer.release = release;
  }
  return release;
}
async function stamp(side) {
  await caption(side);
  place();
}
async function caption(side) {
  const item = matched(side), release = closeUp(side), note = $(`${side}-note`), away = outsideCity(), y = year(side);
  if (away && !release) {
    const tiles = farAway() || map.getZoom() >= 13, shown = tiles ? worldYear(y) : regionYear(y);
    if (view === "construction") {
      const mapped = clamp(y, 1985, 2015);
      $(`${side}-year`).textContent = mapped;
      note.textContent = y > 2015 ? "Construction is mapped to 2015 outside the city" : mapped === 1985 ? "Earliest construction map" : "Construction map";
      return;
    }
    $(`${side}-year`).textContent = shown;
    note.textContent = view !== "satellite" ? "Trees and water are only measured inside the city"
      : tiles ? (shown < 2010 ? `Landsat, around ${shown}` : `Sentinel-2, clear days of ${shown}`)
        : `${monthName(city.region.periods[shown][0].slice(0, 7))} to ${monthName(city.region.periods[shown][1].slice(0, 7))}`;
    return;
  }
  if (view === "construction") {
    const early = item.date < "1985", late = item.date > "2026-01";
    $(`${side}-year`).textContent = early ? "1985" : item.date.slice(0, 4);
    note.textContent = early ? "Earliest construction map" : late ? "Mapped to January 2026" : "Construction map";
    return;
  }
  $(`${side}-year`).textContent = item.date.slice(0, 4);
  if (view === "trees") {
    const bit = groveBit(year(side)), shown = GROVES[Math.log2(bit)];
    $(`${side}-year`).textContent = shown;
    note.textContent = year(side) < 2000 ? "Earliest tree map" : year(side) > 2020 ? "Latest tree map" : "Tree map";
    return;
  }
  const plain = `${longDate(item.date)} · ${item.sensor}`;
  if (!release) { note.textContent = view === "water" && item.date === MUDDY ? `${plain}, lakes not detected` : item.partial ? `${plain}, missed the east side` : item.live ? `${plain}, newest ${item.cloudy ? "" : "clear "}pass` : plain; return; }
  note.textContent = `Close-up published ${longDate(release.date)}`;
  const centre = map.getCenter(), zoom = map.getZoom();
  try {
    const taken = await photographed(release, centre, zoom);
    if (taken && layers[side].release === release && map.getCenter().equals(centre)) note.textContent = `Close-up photographed ${longDate(taken)}`;
  } catch (error) {
    console.warn("No capture date", error);
  }
}

function notice(text) {
  $("notice").hidden = !text;
  $("notice").textContent = text || "";
}
function legend() {
  const from = year("then"), keys = {
    construction: from < 1985
      ? [["old", "Settled by 1985, the earliest map"], ["new", "Built on since"]]
      : [["old", `Settled by ${from}`], ["new", "Built on since"]],
    trees: groveBit(from) === groveBit(year("now")) ? [["green", "Tree groves"]] : [["green", "Tree groves"], ["lost", "Lost"], ["gained", "New"]],
    water: [["water", "Open water"], ["well", "Well, depth to water"]],
  }[view];
  $("legend").hidden = !keys;
  $("legend").replaceChildren(...(keys || []).map(([kind, text]) => make("span", { className: kind }, text)));
}

async function draw() {
  const mine = ++ticket;
  legend();
  wellMarks();
  const jobs = ["then", "now"].map(async side => {
    const canvas = await paint(matched(side), colouring(side));
    if (mine !== ticket) return;
    const context = layers[side].canvas.getContext("2d");
    context.clearRect(0, 0, city.size, city.size);
    context.drawImage(canvas, 0, 0);
    stamp(side);
  });
  place();
  timeline();
  surround();
  if (sky.on) { sky.goal = Math.min(2026, decimalYear(frame("now").date)); groundSky(); }
  try {
    await Promise.all(jobs);
  } catch (error) {
    console.error(error);
    notice("One of the images did not load. Try another year.");
  }
  if (mine === ticket && !player) {
    panel();
    if (!area.whole && patch) card(facts(area, patch, skylineCells));
  }
}

// Latest depth to water in each official well, shown with the water layer.
function wellMarks() {
  layers.wells ??= L.layerGroup();
  if (view !== "water") return layers.wells.remove();
  layers.wells.clearLayers();
  for (const [id, [lat, lon, month, depth]] of Object.entries(city.water.latest.wells)) {
    const past = Object.entries(city.water.wells[id]?.[2] || {})[0];
    const text = make("div", {}, make("b", {}, `${depth} m down`), ` in ${monthName(month)}`,
      past && past[0] < 2015 ? make("div", {}, `${past[1]} m in ${past[0]}`) : null);
    L.circleMarker([lat, lon], { radius: 6, weight: 2, color: "#fff", fillColor: "#1565b8", fillOpacity: 1, bubblingMouseEvents: false }).bindTooltip(text).addTo(layers.wells);
  }
  layers.wells.addTo(map);
}

function labels() {
  const canvas = layers.names, { x, y } = map.getSize(), ratio = devicePixelRatio || 1;
  canvas.width = x * ratio;
  canvas.height = y * ratio;
  L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
  Object.assign(canvas.style, { width: `${x}px`, height: `${y}px` });
  const pen = canvas.getContext("2d"), taken = [], zoom = map.getZoom();
  pen.scale(ratio, ratio);
  Object.assign(pen, { textAlign: "center", textBaseline: "middle", lineJoin: "round", lineWidth: 3.5, strokeStyle: "#0c1512cc", fillStyle: "#fbfaf2" });
  pen.font = "500 13px system-ui, sans-serif";
  const kinds = zoom >= 13 ? ["suburb", "town", "village", "hamlet"] : zoom >= 12 ? ["suburb", "town", "village"] : ["suburb", "town"];
  for (const [name, lon, lat, type] of places) {
    if (!kinds.includes(type)) continue;
    const short = name.replace(/,.*/, ""), p = map.latLngToContainerPoint([lat, lon]), w = pen.measureText(short).width + 30;
    if (p.x < w / 2 || p.y < 24 || p.x > x - w / 2 || p.y > y - 24) continue;
    if (p.y < 116 && (p.x - w / 2 < 290 || p.x + w / 2 > x - 290)) continue;
    if (taken.some(t => Math.abs(t.x - p.x) < (t.w + w) / 2 && Math.abs(t.y - p.y) < 34)) continue;
    taken.push({ x: p.x, y: p.y, w });
    pen.strokeText(short, p.x, p.y);
    pen.fillText(short, p.x, p.y);
  }
}

/* Area */

const whole = () => ({ w: city.box[0], s: city.box[1], e: city.box[2], n: city.box[3], name: "Greater Bengaluru", whole: true });
function choose(next, move = true) {
  area = next;
  $("draw").textContent = area.whole ? "Select an area" : "Clear selection";
  if (move) {
    // Centre the square on the divider, so then and now meet inside it, and leave room for the card.
    const side = innerWidth > 860 && !area.whole ? Math.min(330, map.getSize().x * .32) : 40;
    if (!area.whole && mode === "swipe") slide(.5);
    map.flyToBounds([[area.s, area.w], [area.n, area.e]], { animate: !reduced, duration: 1.4, padding: [side, 80], maxZoom: 14 });
  }
  showArea();
  panel();
}
// Slide a square that straddles the edge of the detailed map inwards, so every figure is available.
function around(name, lon, lat, reach = .018, move = true) {
  const [w, s, e, n] = city.box, inside = lon > w && lon < e && lat > s && lat < n && reach * 2 < e - w;
  const x = inside ? clamp(lon, w + reach, e - reach) : lon, y = inside ? clamp(lat, s + reach, n - reach) : lat;
  choose({ name, w: x - reach, e: x + reach, s: y - reach, n: y + reach }, move);
}
function selecting(on) {
  $("draw").setAttribute("aria-pressed", on);
  $("stage").classList.toggle("drawing", on);
  map.dragging[on ? "disable" : "enable"]();
  if (on) $("draw").textContent = "Drag a box on the map";
}
function drawing() {
  const element = map.getContainer();
  let start = null;
  const shape = event => {
    const a = map.mouseEventToLatLng(start), b = map.mouseEventToLatLng(event);
    return { w: Math.min(a.lng, b.lng), e: Math.max(a.lng, b.lng), s: Math.min(a.lat, b.lat), n: Math.max(a.lat, b.lat), name: "Selected area" };
  };
  element.addEventListener("pointerdown", event => {
    if (!$("stage").classList.contains("drawing") || !event.isPrimary) return;
    start = event;
    element.setPointerCapture(event.pointerId);
  });
  element.addEventListener("pointermove", event => {
    if (!start) return;
    const s = shape(event);
    layers.outline.setBounds([[s.s, s.w], [s.n, s.e]]);
    layers.outline.setStyle({ opacity: 1 });
  });
  const finish = event => {
    if (!start) return;
    const s = shape(event), far = Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 12;
    start = null;
    drewAt = Date.now();
    selecting(false);
    choose(far && s.e - s.w > .002 && s.n - s.s > .002 ? s : area, false);
  };
  element.addEventListener("pointerup", finish);
  element.addEventListener("pointercancel", () => { start = null; selecting(false); choose(area, false); });
  // One click anywhere looks at the square around it. Wait briefly, in case it is a double click to zoom.
  let waiting, drewAt = 0;
  map.on("click", event => {
    if ($("stage").classList.contains("drawing") || Date.now() - drewAt < 400) return;
    clearTimeout(waiting);
    waiting = setTimeout(() => {
      const p = map.latLngToContainerPoint(event.latlng), reach = Math.abs(map.containerPointToLatLng([p.x + 55, p.y]).lng - event.latlng.lng);
      const near = places.filter(q => ["suburb", "town", "village"].includes(q[3])).map(q => [Math.hypot(q[1] - event.latlng.lng, q[2] - event.latlng.lat), q[0]]).sort((a, b) => a[0] - b[0])[0];
      around(near && near[0] < .02 ? `Around ${near[1].replace(/,.*/, "")}` : "Selected area", event.latlng.lng, event.latlng.lat, clamp(reach, .009, 3), false);
    }, 240);
  });
  map.on("dblclick", () => clearTimeout(waiting));
}

/* Years */

const FIRST = 1972, LAST = 2027;
const along = date => (decimalYear(date) - FIRST) / (LAST - FIRST) * 100;
function timeline() {
  for (const side of ["then", "now"]) {
    const handle = $(side), item = frame(side);
    handle.style.left = `${along(item.date)}%`;
    handle.textContent = year(side);
    handle.setAttribute("aria-valuemin", 0);
    handle.setAttribute("aria-valuemax", frames.length - 1);
    handle.setAttribute("aria-valuenow", pick[side]);
    handle.setAttribute("aria-valuetext", longDate(item.date));
  }
  $("span").style.left = `${along(frame("then").date)}%`;
  $("span").style.right = `${100 - along(frame("now").date)}%`;
  latest();
}
function ticks() {
  const marks = frames.map(f => {
    const mark = make("i", { title: longDate(f.date) });
    mark.style.left = `${along(f.date)}%`;
    return mark;
  });
  for (let y = 1975; y < LAST; y += 10) {
    const mark = make("b", {}, String(y));
    mark.style.left = `${along(`${y}-01-01`)}%`;
    marks.push(mark);
  }
  $("ticks").replaceChildren(...marks);
}
function setYear(side, index) {
  const next = side === "then" ? clamp(index, 0, pick.now - 1) : clamp(index, pick.then + 1, frames.length - 1);
  if (next === pick[side]) return;
  pick[side] = next;
  draw();
}
function pause() {
  clearTimeout(player);
  player = null;
  $("play").setAttribute("aria-label", "Play the years");
  $("play").querySelector("path").setAttribute("d", "M7 4v16l13-8Z");
}
async function play() {
  if (sky.on) return skyFrom(1985);
  if (player) { pause(); return panel(); }
  if (split > .9) slide(.5);
  $("play").setAttribute("aria-label", "Pause");
  $("play").querySelector("path").setAttribute("d", "M6 4h4v16H6zM14 4h4v16h-4z");
  const end = frames.findLastIndex(f => !f.cloudy);
  if (pick.then >= end) return pause();
  pick.now = pick.then;
  const step = async () => {
    pick.now++;
    const started = performance.now(), run = player;
    await draw();
    if (player !== run) return;
    if (pick.now >= end) { pause(); return panel(); }
    player = setTimeout(step, Math.max(0, 650 - (performance.now() - started)));
  };
  player = setTimeout(step, 0);
}
function scrubbing() {
  const track = $("track");
  const nearest = event => {
    const box = track.getBoundingClientRect(), at = (event.clientX - box.left) / box.width * 100;
    return frames.reduce((best, f, i) => Math.abs(along(f.date) - at) < Math.abs(along(frames[best].date) - at) ? i : best, 0);
  };
  let side = null;
  track.addEventListener("pointerdown", event => {
    if (event.button) return;
    if (player) pause();
    const index = nearest(event);
    side = event.target.id === "then" || event.target.id === "now" ? event.target.id
      : Math.abs(index - pick.then) < Math.abs(index - pick.now) ? "then" : "now";
    track.setPointerCapture(event.pointerId);
    if (event.target.id !== side) setYear(side, index);
  });
  track.addEventListener("pointermove", event => side && setYear(side, nearest(event)));
  track.addEventListener("pointerup", () => { side = null; });
  track.addEventListener("pointercancel", () => { side = null; });
  for (const id of ["then", "now"]) {
    $(id).onkeydown = event => {
      const move = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -99, End: 99 }[event.key];
      if (!move) return;
      event.preventDefault();
      if (player) pause();
      setYear(id, pick[id] + move);
    };
  }
}

/* Panel */

const whole1 = n => Math.round(n).toLocaleString("en-IN");
const amount = n => n >= 100 ? whole1(n) : n >= 10 ? n.toFixed(1) : n.toFixed(2);
const people = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 1e4 ? `${whole1(n / 1e3)}k` : whole1(n);

function chart(points, { bars = false, unit = "", tall = 64, format = amount, guess = [] }) {
  const W = 320, from = 1972, to = 2027, top = Math.max(...points.map(p => p[1]), ...guess.map(p => p[1])) || 1;
  const x = v => (v - from) / (to - from) * W, y = v => tall - v / top * (tall - 6);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${tall + 1}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${points[0][0] | 0}: ${format(points[0][1])}${unit}. ${points.at(-1)[0] | 0}: ${format(points.at(-1)[1])}${unit}.`);
  const add = (tag, props) => {
    const node = document.createElementNS(svg.namespaceURI, tag);
    for (const [k, v] of Object.entries(props)) node.setAttribute(k, v);
    svg.append(node);
    return node;
  };
  add("line", { class: "base", x1: 0, x2: W, y1: tall, y2: tall });
  for (const side of ["then", "now"]) {
    const at = x(decimalYear(frame(side).date));
    add("line", { class: side, x1: at, x2: at, y1: 0, y2: tall });
  }
  if (bars) for (const [t, v] of points) add("rect", { class: "bar", x: x(t) - 2, width: 4, y: y(v), height: Math.max(.5, tall - y(v)) });
  else {
    const line = points.map(([t, v], i) => `${i ? "L" : "M"}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    add("path", { class: "fill", d: `${line}L${x(points.at(-1)[0])} ${tall}L${x(points[0][0])} ${tall}Z` });
    add("path", { class: "line", d: line, pathLength: 1 });
  }
  for (const [t, v] of guess) add("circle", { class: "guess", cx: x(t), cy: y(v), r: 2 });
  const dot = add("circle", { r: 3.5, class: "dot", visibility: "hidden" });
  const plain = `${points[0][0] | 0} to ${points.at(-1)[0] | 0} · highest ${format(top)}${unit}`, read = make("figcaption", {}, plain);
  svg.onpointermove = event => {
    const box = svg.getBoundingClientRect(), at = from + (event.clientX - box.left) / box.width * (to - from);
    const all = [...guess, ...points], [t, v] = all.reduce((a, b) => Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a);
    dot.setAttribute("cx", x(t)); dot.setAttribute("cy", y(v)); dot.setAttribute("visibility", "visible");
    read.textContent = `${t | 0} · ${format(v)}${unit}${guess.some(p => p[0] === t) ? ", estimated" : ""}`;
  };
  svg.onpointerleave = () => { dot.setAttribute("visibility", "hidden"); read.textContent = plain; };
  return make("figure", {}, svg, read);
}
function pairOf(a, b, unit) {
  return make("p", { className: "pair" }, make("b", { className: "then" }, a), " → ", make("b", { className: "now" }, b), make("span", {}, ` ${unit}`));
}
const section = (title, ...body) => make("section", {}, make("h3", {}, title), ...body);
const note = text => make("p", { className: "note" }, text);

let panelTicket = 0;
async function panel(top = true) {
  const mine = ++panelTicket, here = area, a = frame("then"), b = seasonMatch();
  if (!insideCity(here)) return awayPanel(here, top, () => mine === panelTicket);
  const from = decimalYear(a.date), to = decimalYear(frame("now").date);
  const land = settledHistory(here, city, built);
  const start = Math.max(1985, from), end = Math.max(1985, Math.min(2026, to));
  const before = valueAt(land.points, start), after = valueAt(land.points, end), gained = after - before;

  const head = make("div", { className: "head" },
    make("h2", {}, here.name), make("p", {}, `${amount(land.area)} km² · ${year("then")} to ${year("now")}`));
  const times = before > .05 ? after / before : null;
  const growth = make("section", { className: "lead" },
    make("h3", {}, "Built-up land"),
    make("p", { className: "big" }, end <= start ? "No map this early" : times && times >= 1.05 ? `${times.toFixed(1)}× larger` : gained > .01 ? `+${amount(gained)} km²` : "Hardly changed"),
    end > start ? pairOf(amount(before), amount(after), `km², ${Math.round(after / land.area * 100)}% of this area`) : null,
    chart(land.points, { unit: " km²", tall: 96 }),
    end > start && gained > .01 ? make("p", {}, `${amount(gained)} km² was built on, about ${amount(gained * 100 / ((end - start) * 12))} hectares every month.`) : null,
    from < 1985 ? note(`Construction maps begin in 1985, so growth is counted from there, not from ${year("then")}.`) : null,
    to > 2016 ? note(`After 2015 this counts only new buildings outside the older footprint, so recent growth is a minimum. The map ends in January 2026.${land.undated > land.area * .01 ? ` Another ${amount(land.undated)} km² of buildings already stood in 2016 but are missing from the older map, so they are left out.` : ""}`) : null);

  const slots = { cover: make("div"), live: make("div") };
  const air = coarse(here, city.air), local = city.people.local, cell = (local.step * 111.32) ** 2 * Math.cos(13 * Math.PI / 180);
  const total = here.whole ? Object.entries(city.people.city).map(([y, v]) => [Number(y), v]) : coarse(here, local).map(([y, v]) => [y, v / cell * land.area]);
  const parts = [head, growth, slots.live];
  parts.push(dust(air), treesNow(here), ...waterBelow(here), slots.cover);
  parts.push(section("People",
    pairOf(people(total[0][1]), people(total.at(-1)[1]), `${total[0][0]} to ${total.at(-1)[0]}`),
    chart(total, { format: people }),
    note(here.whole ? "Modelled from census counts up to 2011, so later years are projections."
      : "Modelled from building locations and projected from older census counts. This source gives a lower total for the whole city than the figure shown for Greater Bengaluru.")));
  const years = Object.entries(city.climate).map(([y, v]) => [Number(y), ...v]);
  const mean = (list, i) => list.reduce((t, v) => t + v[i], 0) / list.length;
  const early = years.filter(v => v[0] < 1992), late = years.filter(v => v[0] > 2005);
  parts.push(section("Rain",
    pairOf(whole1(mean(early, 1)), whole1(mean(late, 1)), "mm a year, 1972–91 to 2006–25"),
    chart(years.map(v => [v[0], v[1]]), { bars: true, unit: " mm", format: whole1 }),
    make("p", {}, `Average daily high: ${mean(early, 2).toFixed(1)} °C then, ${mean(late, 2).toFixed(1)} °C now.`),
    note("Weather model reanalysis for the city as a whole, not a rain gauge.")));
  if (here.whole && end > start) {
    const quick = fastest(city, built, places, start, end);
    parts.splice(2, 0, section("Where it grew most", make("ol", {}, ...quick.map(p => {
      const go = make("button", {}, make("span", {}, p.name.replace(/,.*/, "")), make("small", {}, `${Math.round(p.share * 100)}% newly built`));
      go.onclick = () => around(p.name.replace(/,.*/, ""), p.lon, p.lat);
      return make("li", {}, go);
    }))));
  }
  const events = historyStops.filter(s => s.year >= year("then") && s.year <= year("now")
    && s.lon > here.w && s.lon < here.e && s.lat > here.s && s.lat < here.n);
  if (events.length) {
    parts.push(section("What happened in between", make("ul", { className: "events" }, ...events.map(s => make("li", {},
      make("b", {}, String(s.year)), make("a", { href: s.source, target: "_blank", rel: "noopener" }, s.title), make("small", {}, s.place))))));
  }
  parts.push(sources());
  $("panel").replaceChildren(...parts);
  if (top) $("panel").scrollTop = 0;
  live(here, slots.live, () => mine === panelTicket);
  lakes(here, a, b, slots.cover, () => mine === panelTicket);
}

// Outside the detailed square: construction to 2015, live weather and rain, all fetched for that spot.
async function awayPanel(here, top, current) {
  const slot = make("div"), rain = make("div"), head = make("div", { className: "head" }, make("h2", {}, here.name), make("p", {}, "Outside the detailed city map"));
  const growth = make("div", {}, make("section", {}, make("h3", {}, "Built-up land"), make("p", {}, "Loading the construction map")));
  $("panel").replaceChildren(head, growth, slot, rain, sources());
  if (top) $("panel").scrollTop = 0;
  live(here, slot, current);
  if (patch?.end === 2015) {
    const points = [];
    for (let y = 1985; y <= 2015; y++) points.push([y, builtBy(patch, y)]);
    const from = clamp(Math.floor(decimalYear(frame("then").date)), 1985, 2014), to = clamp(Math.floor(decimalYear(frame("now").date)), from + 1, 2015);
    const x = valueAt(points, from), y = valueAt(points, to);
    growth.replaceChildren(make("section", { className: "lead" }, make("h3", {}, "Built-up land"),
      make("p", { className: "big" }, x > patch.area * .002 ? `${(y / x).toFixed(1)}× larger` : `+${amount(y - x)} km²`),
      pairOf(amount(x), amount(y), `km², ${from} to ${to}, ${percent(y / patch.area)} of this area`), chart(points, { unit: " km²", tall: 96 }),
      note("The worldwide construction map runs from 1985 to 2015.")));
  }
  try {
    const lat = (here.s + here.n) / 2, lon = (here.w + here.e) / 2;
    const { daily } = await readJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(1)}&longitude=${lon.toFixed(1)}&start_date=1972-01-01&end_date=2025-12-31&daily=precipitation_sum&models=era5&timezone=auto`, 600);
    if (!current()) return;
    const sums = new Map();
    daily.time.forEach((t, i) => sums.set(t.slice(0, 4), (sums.get(t.slice(0, 4)) || 0) + daily.precipitation_sum[i]));
    const years = [...sums].map(([y, v]) => [Number(y), v]), mean = list => list.reduce((t, v) => t + v[1], 0) / list.length;
    rain.replaceChildren(section("Rain", pairOf(whole1(mean(years.slice(0, 20))), whole1(mean(years.slice(-20))), "mm a year, 1972–91 to 2006–25"),
      chart(years, { bars: true, unit: " mm", format: whole1 }), note("Weather model reanalysis for this place, not a rain gauge.")));
  } catch (error) {
    console.warn("No rain history", error);
  }
}

function dust(air) {
  const old = backcast(air, city.haze), then = year("then"), last = air.at(-1);
  const pick = then >= air[0][0] ? air.findLast(p => p[0] <= then) : old.reduce((a, b) => Math.abs(b[0] - then) < Math.abs(a[0] - then) ? b : a);
  const guessed = pick[0] < air[0][0], index = v => Math.round(v * 50 / 30);
  return section("Fine dust in the air, PM2.5",
    pairOf(`${guessed ? "about " : ""}${pick[1].toFixed(0)}`, last[1].toFixed(0), `µg/m³, ${pick[0]} to ${last[0]}`),
    chart(air, { unit: " µg/m³", format: v => v.toFixed(1), guess: old }),
    guessed ? make("p", {}, `${pick[0]} was probably between ${Math.max(0, pick[1] - SPREAD).toFixed(0)} and ${(pick[1] + SPREAD).toFixed(0)}. On India's index an average day would score near ${index(pick[1])}, against ${index(last[1])} in ${last[0]}.`) : null,
    make("p", {}, `The World Health Organization guideline is 5. The ${last[0]} level was ${(last[1] / 5).toFixed(1)} times that.`),
    note("Line: yearly average from satellites and ground monitors, from 1998. Dots: worked out from NASA's haze record, using the ratio of dust to haze in the years that have both. Volcanic years are left out."));
}

function treesNow(here) {
  const cover = canopyCover(here, city, canopy), from = year("then"), to = year("now");
  const change = groveBit(from) === groveBit(to) ? null : groveChange(here, city, groves, built, from, to);
  const a = GROVES[Math.log2(groveBit(from))], b = GROVES[Math.log2(groveBit(to))];
  const link = (text, href) => make("a", { href, target: "_blank", rel: "noopener" }, text);
  return section("Trees",
    make("p", { className: "big" }, `${(cover.share * 100).toFixed(1)}% tree cover`),
    make("p", {}, `${amount(cover.area)} km² of canopy taller than 3 m, measured from 1 m imagery of 2018 to 2020. Crops and grass are not counted.`),
    change && change.before > .005 ? pairOf(amount(change.before), amount(change.after), `km² of dense groves, ${a} to ${b}`) : null,
    change && change.lost > .01 ? make("p", {}, `${amount(change.lost)} km² disappeared and ${amount(change.gained)} km² appeared. The construction map shows buildings on ${Math.round(change.paved * 100)}% of the lost land.`) : null,
    note("Groves are 30 m squares that are mostly trees. They miss scattered street trees, so use them for change and the canopy figure for the total."),
    here.whole ? make("ul", { className: "records" },
      make("li", {}, make("b", {}, "9,51,396"), " trees counted by 14 Dec 2026 on city-owned land, with the census still running. ", link("Bangalore Mirror", "https://bangaloremirror.indiatimes.com/bangalore/cover-story/tree-two-one-its-almost-done/articleshow/136706482.cms")),
      make("li", {}, make("b", {}, "284 km²"), " of forest cover in Bengaluru Urban district, 12.95% of it, in the 2023 government survey. ", link("Forest Survey of India", "https://livingatlasindia.maps.arcgis.com/home/item.html?id=c09b713170564b3c8f11f8311e0b649c")),
      make("li", {}, make("b", {}, "466 to 166 km²"), " of vegetation inside the city, 1973 to 2012, all plants included. ", link("IISc", "https://wgbis.ces.iisc.ac.in/energy/water/paper/Green_Space_in_Bengaluru/results.html"))) : null);
}

function waterBelow(here) {
  const { wells, krs, latest } = city.water, change = wellChange(here, wells, year("then"), year("now"));
  const lastYear = `${Number(latest.krs.date.slice(0, 4)) - 1}${latest.krs.date.slice(4, 7)}`;
  const now = Object.values(latest.wells).filter(([lat, lon, month]) => within(here, lat, lon) && month >= lastYear), out = [];
  if (!change && !now.length) {
    const [lat, lon, month, depth] = Object.values(latest.wells).reduce((a, b) => km(here, a[0], a[1]) <= km(here, b[0], b[1]) ? a : b);
    out.push(section("Water underground", make("p", { className: "big" }, `${depth.toFixed(1)} m down`),
      make("p", {}, `At the nearest official well, ${km(here, lat, lon).toFixed(1)} km away, in ${monthName(month)}.`)));
  } else {
    const months = now.map(w => w[2]).sort(), typical = months[months.length >> 1];
    out.push(section("Water underground",
      change ? pairOf(change.before.toFixed(1), change.after.toFixed(1), `m down to water, ${change.early}–${String(change.early + 4).slice(2)} to ${change.late}–${String(change.late + 4).slice(2)}`)
        : make("p", { className: "big" }, `${middle(now.map(w => w[3])).toFixed(1)} m down`),
      change ? make("p", {}, change.count === 1
        ? `One official well${change.away ? `, ${change.away.toFixed(1)} km from the centre of this area` : ""}. The water is ${change.after > change.before ? "deeper" : "closer to the surface"} than it was.`
        : `Water is deeper in ${change.deeper} of the ${change.count} official wells measured in both periods.`) : null,
      change && change.points.length > 3 ? chart(change.points, { unit: " m down", format: v => v.toFixed(1) }) : null,
      now.length ? make("p", {}, now.length === 1 ? `Latest reading here: ${now[0][3].toFixed(1)} m in ${monthName(typical)}.`
        : `Latest readings: ${middle(now.map(w => w[3])).toFixed(1)} m, the middle of all ${now.length} wells here, most of them read in ${monthName(typical)}. That includes newer, often deeper wells.`) : null,
      note("A higher line means the water is further down. Wells differ a lot, even next to each other.")));
  }
  const day = latest.krs.date, start = Date.parse(krs.start);
  const same = [];
  for (let y = 1990; y <= Number(day.slice(0, 4)); y++) {
    const v = krs.tmc[Math.round((Date.parse(`${y}${day.slice(4).replace("02-29", "02-28")}`) - start) / 864e5)];
    if (v) same.push([y, v / krs.full * 100]);
  }
  const full = latest.krs.tmc / krs.full * 100, usual = middle(same.map(p => p[1]));
  out.push(section("KRS reservoir",
    make("p", { className: "big" }, `${full.toFixed(0)}% full`),
    make("p", {}, `On ${longDate(day)}, against a usual ${usual.toFixed(0)}% on that date. The city's Cauvery water depends on it.`),
    chart(same, { bars: true, unit: "%", format: v => v.toFixed(0) }),
    note(`${latest.krs.tmc.toFixed(1)} of ${krs.full} TMC, including water below the outlets. Each bar is the same day of the year.`)));
  return out;
}

const aqiWord = v => v <= 50 ? "Good" : v <= 100 ? "Satisfactory" : v <= 200 ? "Moderate" : v <= 300 ? "Poor" : v <= 400 ? "Very poor" : "Severe";
async function live(here, slot, current) {
  const lat = (here.s + here.n) / 2, lon = (here.w + here.e) / 2;
  const box = make("section", { className: "live" }, make("h3", {}, "Right now"), make("p", {}, "Loading live readings"));
  slot.append(box);
  const [street, sky] = await Promise.all([monitors(), weather(lat, lon)].map(p => p.catch(error => { console.warn(error); return null; })));
  const reachable = street?.some(s => km(here, s.lat, s.lon) < 40) ? street : null;
  const air = reachable || await modelAir(lat, lon).catch(error => { console.warn(error); return null; });
  if (!current()) return;
  if (!air && !sky) {
    const again = make("button", { className: "plain" }, "Try again");
    again.onclick = () => { box.remove(); live(here, slot, current); };
    return box.replaceChildren(make("h3", {}, "Right now"), make("p", {}, "Live readings are not available."), again);
  }
  const fact = (label, value) => make("div", {}, make("dt", {}, label), make("dd", {}, value));
  const outside = sky ? [fact("Temperature", `${sky.temperature_2m} °C`), fact("Humidity", `${sky.relative_humidity_2m}%`)] : [];
  if (!reachable) {
    return box.replaceChildren(make("h3", {}, "Right now"), make("dl", {}, ...outside, air ? fact("PM2.5, modelled", `${air.pm2_5} µg/m³`) : null),
      note(street ? "Air quality here is modelled, because the street monitors used are all in Bengaluru." : "The street monitors did not answer. Modelled dust can be far below what they read."));
  }
  const inside = street.filter(s => within(here, s.lat, s.lon));
  const used = inside.length ? inside : [street.reduce((a, b) => km(here, a.lat, a.lon) <= km(here, b.lat, b.lon) ? a : b)];
  const index = Math.round(middle(used.map(s => s.aqi))), fine = used.filter(s => s.parts["PM2.5"] !== undefined).map(s => fromIndex(s.parts["PM2.5"]));
  const time = used.map(s => s.at).sort().at(-1);
  box.replaceChildren(...[make("h3", {}, "Right now"),
    make("p", { className: "big" }, `AQI ${index}`),
    make("p", {}, `${aqiWord(index)}. ${used.length > 1 ? `The middle of ${used.length} street monitors` : `From the ${used[0].name} monitor${inside.length ? "" : `, ${km(here, used[0].lat, used[0].lon).toFixed(1)} km away`}`}.`),
    make("dl", {}, fine.length ? fact("PM2.5", `${middle(fine).toFixed(0)} µg/m³`) : null, ...outside),
    used.length > 1 ? make("details", {}, make("summary", {}, "Every monitor"), make("ul", { className: "monitors" },
      ...[...used].sort((a, b) => b.aqi - a.aqi).map(s => make("li", {}, make("span", {}, s.name), make("b", {}, String(s.aqi)))))) : null,
    note(`Central Pollution Control Board, ${longDate(time)} at ${time.slice(11, 16)}. The index covers the last 24 hours on India's scale.`)].filter(Boolean));
}

const MUDDY = "1981-10-14";
async function lakes(here, a, b, slot, current) {
  const gap = seasonGap(a.date, b.date);
  const [m, n] = await Promise.all([mask(a.date, HALF), mask(b.date, HALF)]);
  if (!current()) return;
  const before = cover(here, city, m, n), after = cover(here, city, n, m);
  if (a.date === MUDDY) {
    slot.replaceChildren(section("Lakes and tanks", make("p", {}, "Lakes cannot be measured in the 1981 image: large reservoirs visible in it are not picked up as water. Try 1973 or 1977.")));
    return;
  }
  if (before.clear < .2) {
    slot.replaceChildren(section("Lakes and tanks", make("p", {}, `The ${year("then")} pass did not see enough of this area. Try 1973 or 1977.`)));
    return;
  }
  // Compare years only with others from the same season.
  const same = frames.filter(f => !f.live && f.date !== MUDDY && seasonGap(f.date, a.date) <= 45);
  const size = c => c.water / c.clear, holder = make("div");
  slot.append(section("Lakes and tanks", pairOf(amount(size(before)), amount(size(after)), "km² of open water"), holder,
    before.clear < .9 ? note(`Only ${Math.round(before.clear * 100)}% of this area was visible on both dates, and these figures cover that part.`) : null,
    gap > 45 ? note("No scene from the same season exists for these years, so part of this change is seasonal.") : null,
    note(`${longDate(a.date)} against ${longDate(b.date)}. They fill and dry up, so look at the whole run of years. This is surface area. Lake depth is not published.`)));
  const seen = [];
  for (const f of same) {
    const c = cover(here, city, await mask(f.date, HALF));
    if (!current()) return;
    if (c.clear >= .8) seen.push([decimalYear(f.date), c]);
  }
  if (seen.length < 3) return;
  holder.append(chart(seen.map(([t, c]) => [t, size(c)]), { bars: true, unit: " km²" }));
}

function sources() {
  const link = (text, href) => make("a", { href, target: "_blank", rel: "noopener" }, text);
  return make("details", {}, make("summary", {}, "Sources"), make("ul", {},
    make("li", {}, "Satellite: ", link("Landsat", "https://www.usgs.gov/landsat-missions"), " (USGS and NASA) and ", link("Copernicus Sentinel-2", "https://dataspace.copernicus.eu/"), ", through ", link("Planetary Computer", "https://planetarycomputer.microsoft.com/")),
    make("li", {}, "Construction: ", link("World Settlement Footprint", "https://geoservice.dlr.de/web/maps/eoc:wsfevolution"), " Evolution and Tracker, © DLR"),
    make("li", {}, "Fine dust: ", link("SatPM2.5 V6.GL.02.02", "https://sites.wustl.edu/acag/datasets/surface-pm2-5/"), ", Washington University"),
    make("li", {}, "Dust before 1998: worked out from ", link("NASA MERRA-2", "https://gmao.gsfc.nasa.gov/reanalysis/MERRA-2/"), " haze"),
    make("li", {}, "Street monitors: ", link("Central Pollution Control Board", "https://airquality.cpcb.gov.in/AQI_India/")),
    make("li", {}, "Trees: ", link("Meta and WRI canopy height", "https://registry.opendata.aws/dataforgood-fb-forests/"), " and ", link("GLAD land cover", "https://glad.umd.edu/dataset/GLCLUC2020"), ", University of Maryland"),
    make("li", {}, "Building heights: ", link("Google Open Buildings", "https://sites.research.google/gr/open-buildings/temporal/")),
    make("li", {}, "Beyond the city: ", link("NASA GIBS", "https://www.earthdata.nasa.gov/gibs"), " and ", link("Sentinel-2 cloudless by EOX", "https://s2maps.eu"), ", modified Copernicus data"),
    make("li", {}, "Wells and KRS: ", link("National Water Data Portal", "https://nwdp.nwic.gov.in/"), ", Government of India"),
    make("li", {}, "People: ", link("WorldPop", "https://www.worldpop.org/"), ", 1 km, UN adjusted"),
    make("li", {}, "Live weather, rain history: ", link("Open-Meteo", "https://open-meteo.com/"), ", with Copernicus data"),
    make("li", {}, "Close-ups: ", link("Esri World Imagery Wayback", "https://livingatlas.arcgis.com/wayback/")),
    make("li", {}, "Place names: © ", link("OpenStreetMap contributors", "https://www.openstreetmap.org/copyright")),
    make("li", {}, "Image colours are approximate. Satellites of the 1970s had no blue band, so every year is drawn from near infrared, red and green.")));
}

/* Search */

function searching() {
  const box = $("search"), list = $("results"), plain = t => t.toLowerCase().replace(/[^\p{L}\p{M}\d]/gu, "");
  let at = 0, found = [];
  const close = () => { list.hidden = true; box.setAttribute("aria-expanded", "false"); box.removeAttribute("aria-activedescendant"); };
  const mark = i => {
    at = i;
    [...list.children].forEach((row, j) => row.setAttribute("aria-selected", j === i));
    if (found.length) box.setAttribute("aria-activedescendant", `place-${i}`);
  };
  const go = p => {
    box.value = ""; close(); box.blur(); closeSky();
    if (p[5]) return around(p[0], p[1], p[2], p[5]);
    around(p[0].replace(/,.*/, ""), p[1], p[2]);
  };
  let typing;
  box.oninput = () => {
    const term = plain(box.value);
    if (!term) return close();
    found = places.filter(p => p[3] !== "road" && (plain(p[0]).includes(term) || plain(p[4]).includes(term)))
      .sort((a, b) => plain(b[0]).startsWith(term) - plain(a[0]).startsWith(term) || (b[3] === "suburb") - (a[3] === "suburb")).slice(0, 7);
    const show = () => list.replaceChildren(...found.map((p, i) => {
      const row = make("button", { id: `place-${i}`, tabIndex: -1, onclick: () => go(p) }, make("span", {}, p[0]), make("small", {}, p[3]));
      row.setAttribute("role", "option");
      return row;
    }));
    show();
    list.hidden = !found.length;
    box.setAttribute("aria-expanded", String(!!found.length));
    mark(0);
    clearTimeout(typing);
    if (term.length > 2) typing = setTimeout(async () => {
      const text = box.value;
      const world = await searchWorld(text).catch(error => { console.warn("No world search", error); return []; });
      if (box.value !== text) return;
      const [w, s, e, n] = city.box;
      found = [...found.slice(0, 5), ...world.filter(p => !(p.lon > w && p.lon < e && p.lat > s && p.lat < n)).map(p => [p.name, p.lon, p.lat, p.where, "", .12])];
      show();
      list.hidden = false;
      box.setAttribute("aria-expanded", "true");
      if (!found.length) list.textContent = "No place by that name";
      mark(0);
    }, 350);
  };
  box.onkeydown = event => {
    if (event.key === "Escape" || event.key === "Tab") return close();
    if (list.hidden || !found.length) return;
    if (event.key === "Enter") go(found[at]);
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move) { event.preventDefault(); mark(clamp(at + move, 0, found.length - 1)); }
  };
  document.addEventListener("pointerdown", event => { if (!$("finder").contains(event.target)) close(); });
}

/* Start */

async function start() {
  if (location.protocol === "file:") throw new Error("Open this page through a local server. The README has the command.");
  [city, places] = await Promise.all(["data/city.json", "data/places.json"].map(async u => (await get(new URL(u, location))).json()));
  places.sort((a, b) => (b[3] === "town") - (a[3] === "town") || (b[3] === "suburb") - (a[3] === "suburb"));
  frames = city.frames;
  const [codes, shade, bits] = await Promise.all(["built", "canopy", "groves"].map(n => rgba(`data/${n}.png`)));
  canopy = Uint8Array.from({ length: shade.length / 4 }, (_, i) => shade[i * 4]);
  groves = Uint8Array.from({ length: bits.length / 4 }, (_, i) => bits[i * 4]);
  built = new Float32Array(city.size ** 2);
  for (let i = 0; i < built.length; i++) built[i] = firstBuilt(codes[i * 4], codes[i * 4 + 1]);

  const [w, s, e, n] = city.box, bounds = L.latLngBounds([[s, w], [n, e]]);
  map = L.map("map", { zoomControl: false, zoomSnap: .25, minZoom: 2, maxZoom: 18, worldCopyJump: true });
  map.attributionControl.setPrefix(false).addAttribution("Landsat, Sentinel-2 · © OpenStreetMap");
  L.control.zoom({ position: "bottomright" }).addTo(map);
  layers = {};
  for (const side of ["then", "now"]) {
    map.createPane(side).style.zIndex = 210;
    const canvas = make("canvas", { width: city.size, height: city.size });
    layers[side] = { canvas, overlay: L.svgOverlay(canvas, bounds, { pane: side }).addTo(map) };
  }
  layers.names = make("canvas", { className: "names" });
  map.createPane("names").style.zIndex = 450;
  map.getPane("names").append(layers.names);
  map.createPane("grow").style.zIndex = 420;
  map.createPane("handles").style.zIndex = 620;
  layers.outline = L.rectangle(bounds, { color: "#fff", weight: 2, fill: false, opacity: 0, interactive: false }).addTo(map);
  area = whole();
  const home = L.latLngBounds([[12.83, 77.45], [13.11, 77.77]]);
  const arrive = !reduced && !sessionStorage.getItem("arrived");
  sessionStorage.setItem("arrived", "yes");
  arrive ? map.setView([12.975, 77.7], 8.75) : map.fitBounds(home);

  pick.then = frames.findIndex(f => f.date.startsWith("1973"));
  pick.now = frames.length - 1;
  ticks();
  map.on("move zoom resize", place);
  map.on("zoomstart", () => { layers.names.style.visibility = "hidden"; });
  map.on("moveend resize", () => { layers.names.style.visibility = ""; labels(); stamp("then"); stamp("now"); surround(); settle(); });
  map.on("move zoom", settle);
  labels();
  handles();
  skyControls();
  scrubbing();
  drawing();
  searching();

  const divider = $("divider");
  divider.onpointerdown = event => { divider.setPointerCapture(event.pointerId); divider.classList.add("held"); };
  divider.onpointermove = event => {
    if (!divider.classList.contains("held")) return;
    const box = $("stage").getBoundingClientRect();
    split = clamp((event.clientX - box.left) / box.width, 0, 1);
    place();
  };
  divider.onpointerup = divider.onpointercancel = () => divider.classList.remove("held");
  divider.ondblclick = () => slide(.5);
  divider.onkeydown = event => {
    const move = { ArrowLeft: -.05, ArrowRight: .05, Home: -1, End: 1 }[event.key];
    if (move) { event.preventDefault(); split = clamp(split + move, 0, 1); place(); }
  };
  $("jump").onclick = () => { if (mode !== "swipe") setMode("swipe"); slide(split > .5 ? 0 : 1); };
  $("stage").addEventListener("pointermove", event => {
    if (mode !== "lens" || event.pointerType === "touch") return;
    const box = $("stage").getBoundingClientRect();
    lens = [event.clientX - box.left, event.clientY - box.top];
    place();
  });
  for (const button of document.querySelectorAll("[data-mode-button]")) button.onclick = () => { lens = null; setMode(button.dataset.modeButton); };
  $("open-sky").onclick = openSky;
  $("home").onclick = () => { map.flyToBounds(home, { animate: !reduced, duration: 2 }); };
  $("tour-start").onclick = () => tourTo(0);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.target.id === "search") return;
    if (sky.on) closeSky();
    else if (tour.at >= 0) endTour();
    else if (!area.whole) choose(whole(), false);
  });
  $("draw").onclick = () => {
    if ($("stage").classList.contains("drawing")) { selecting(false); return choose(area, false); }
    if (!area.whole) return choose(whole());
    selecting(true);
  };
  $("play").onclick = play;
  for (const button of document.querySelectorAll("[data-view]")) {
    button.onclick = () => { closeSky(); setView(button.dataset.view); };
  }
  await draw();
  if (arrive) {
    // Begin above the region, whose images are stored, and come down to the city. Any touch of the map stops the flight.
    const stop = () => map.stop();
    setTimeout(() => { if (tour.at < 0 && area.whole) map.flyToBounds(home, { duration: 2.6 }); }, 900);
    map.getContainer().addEventListener("pointerdown", stop, { once: true });
  }

  freshWater().then(latest => { city.water.latest = latest; wellMarks(); if (!player) panel(false); }).catch(error => console.warn("Using stored water readings", error));
  closeUps().then(list => { releases = list; stamp("then"); stamp("now"); }).catch(error => console.warn("No close-ups", error));
  notice("Fetching the newest satellite pass");
  try {
    const passes = (await newestPasses(city.box, city.size)).filter(p => p.date > frames.at(-1).date);
    if (passes.length) {
      const clear = passes.find(p => !p.cloudy);
      if (clear) await clear.image();
      const following = !player && pick.now === frames.length - 1;
      frames.push(...passes);
      ticks();
      if (following && clear) { pick.now = frames.indexOf(clear); await draw(); } else timeline();
      latest();
    }
    notice("");
  } catch (error) {
    console.warn(error);
    notice(`The newest pass is not available. Showing ${longDate(frames.at(-1).date)}.`);
    setTimeout(() => notice(""), 8000);
  }
}
// The last few passes are too close together to pick on the timeline.
function latest() {
  const button = $("latest"), last = frames.at(-1);
  button.hidden = !last.cloudy;
  const shown = pick.now === frames.length - 1;
  button.textContent = shown ? "Back to the last clear day" : `Newest, some cloud · ${longDate(last.date).replace(/ \d{4}$/, "")}`;
  button.onclick = async () => {
    pick.now = frames.length - (shown ? 2 : 1);
    if (!shown) notice("Fetching the newest satellite pass");
    await draw();
    if (!shown) notice("");
  };
}
start().catch(error => { console.error(error); notice(error.message); });
