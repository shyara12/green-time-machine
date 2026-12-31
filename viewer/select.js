"use strict";

// The selected square on the map: handles, the card beside it, the growth replay, comparing and saving.

let patch = null, pinned = null, replay = null, rank = null, skylineCells = null;

async function loadSkyline() {
  if (!skylineCells) {
    const data = await rgba("data/skyline.png"), n = city.skyline.side ** 2;
    const pickBand = (from, band, scale) => Float32Array.from({ length: n }, (_, i) => data[(from * n + i) * 4 + band] * scale);
    skylineCells = { side: city.skyline.side, h0: pickBand(0, 0, .5), h1: pickBand(1, 0, .5), s0: pickBand(0, 1, .01), s1: pickBand(1, 1, .01) };
  }
  return skylineCells;
}
function tallest(here, cells) {
  const { side } = cells, [w, s, e, n] = city.box, at = (v, lo, hi) => clamp(Math.floor((v - lo) / (hi - lo) * side), 0, side - 1);
  let before = 0, after = 0, towers0 = 0, towers1 = 0;
  for (let y = at(n - here.n + s, s, n); y <= at(n - here.s + s, s, n); y++) {
    for (let x = at(here.w, w, e); x <= at(here.e, w, e); x++) {
      const i = y * side + x;
      before = Math.max(before, cells.h0[i]); after = Math.max(after, cells.h1[i]);
      towers0 += cells.h0[i] >= 40; towers1 += cells.h1[i] >= 40;
    }
  }
  return { before, after, towers0, towers1 };
}

// How this square's new building compares with 2 km squares around every named place in the city.
function standing(share, from, to) {
  if (rank?.key !== `${from}/${to}`) {
    const reach = .009, list = [];
    for (const [, lon, lat, type] of places) {
      if (!["suburb", "town", "village"].includes(type)) continue;
      const a = { w: lon - reach, e: lon + reach, s: lat - reach, n: lat + reach };
      if (!insideCity(a)) continue;
      const { x0, y0, x1, y1, size } = pixels(a, city);
      let fresh = 0;
      for (let y = y0; y < y1; y += 2) for (let i = y * size + x0; i < y * size + x1; i += 2) if (built[i] > from && built[i] <= to) fresh++;
      list.push(fresh / (Math.ceil((x1 - x0) / 2) * Math.ceil((y1 - y0) / 2)));
    }
    rank = { key: `${from}/${to}`, list };
  }
  return { above: rank.list.filter(v => v < share).length / rank.list.length, count: rank.list.length };
}

function builtBy(p, year) {
  let n = 0;
  for (const y of p.years) if (y > 1 && y <= year) n++;
  return n * p.unit;
}
function facts(here, p, cells) {
  const from = Math.max(1985, decimalYear(frame("then").date)), to = Math.min(p.end, Math.max(1985, decimalYear(frame("now").date)));
  const before = builtBy(p, from), after = builtBy(p, to);
  const out = { name: here.name, size: p.area, from: Math.floor(from), to: Math.floor(to), before, after, share: after / p.area, fresh: (after - before) / p.area };
  if (!insideCity(here)) return out;
  const local = city.people.local, cell = (local.step * 111.32) ** 2 * Math.cos(13 * Math.PI / 180);
  return {
    ...out, trees: canopyCover(here, city, canopy).share, crowd: coarse(here, local).at(-1)[1] / cell,
    tall: cells && tallest(here, cells), place: to > from ? standing(out.fresh, from, to) : null,
  };
}

const percent = v => `${(v * 100).toFixed(v < .1 ? 1 : 0)}%`;
let cityFacts = null;
function row(label, value, bar, usual, other) {
  const line = make("div", { className: "fact" }, make("dt", {}, label), make("dd", {}, value, other ? make("em", {}, other) : null));
  if (bar !== undefined) {
    const track = make("i", {}), fill = make("b", {});
    fill.style.width = `${clamp(bar, 0, 1) * 100}%`;
    track.append(fill);
    if (usual !== undefined) { const tick = make("u", { title: "City average" }); tick.style.left = `${clamp(usual, 0, 1) * 100}%`; track.append(tick); }
    line.append(track);
  }
  return line;
}
function card(f) {
  const box = $("card"), other = pinned?.facts;
  if (!f) { box.hidden = true; return; }
  const usual = cityFacts ??= facts(whole(), growthHere(whole()), skylineCells);
  const times = f.before > f.size * .002 ? f.after / f.before : null;
  const rows = [
    row("Built-up", percent(f.share), f.share, insideCity(area) ? usual.share : undefined, other && percent(other.share)),
    f.trees !== undefined ? row("Tree cover", percent(f.trees), f.trees * 2, usual.trees * 2, other?.trees !== undefined && percent(other.trees)) : null,
    f.crowd !== undefined ? row("People per km²", whole1(f.crowd), f.crowd / 14000, usual.crowd / 14000, other?.crowd !== undefined && whole1(other.crowd)) : null,
    f.tall ? row("Tallest building", `${f.tall.after.toFixed(0)} m`, f.tall.after / 100, undefined, other?.tall && `${other.tall.after.toFixed(0)} m`) : null,
  ];
  const action = (text, run, on) => { const b = make("button", {}, text); b.onclick = run; if (on !== undefined) b.setAttribute("aria-pressed", on); return b; };
  const close = make("button", { className: "close", ariaLabel: "Clear selection" }, "×");
  close.onclick = () => choose(whole(), false);
  const verdict = f.place && f.fresh > .005 ? `More new building than ${Math.round(f.place.above * 100)}% of the ${f.place.count} places compared across the city`
    : f.fresh <= .005 ? "Almost nothing new was built here" : `${percent(f.fresh)} of this land is newly built`;
  box.replaceChildren(...[close,
    make("h2", {}, f.name), make("p", { className: "sub" }, `${amount(f.size)} km²`, other ? ` against ${other.name}` : ""),
    make("p", { className: "headline" }, make("b", { id: "card-times" }, times ? `${times.toFixed(1)}×` : `+${amount(f.after - f.before)} km²`), make("span", { id: "card-years" }, `built-up land, ${f.from} to ${f.to}`)),
    make("p", { className: "verdict" }, verdict),
    make("dl", {}, ...rows),
    f.tall && f.tall.towers1 ? make("p", { className: "sub" }, `Blocks with a building over 40 m: ${f.tall.towers0} in 2016, ${f.tall.towers1} in 2023`) : null,
    insideCity(area) ? make("p", { className: "sub key" }, make("u", {}), "city average") : make("p", { className: "sub" }, "Outside the city only construction to 2015 and live weather are known."),
    make("div", { className: "actions" }, action("Replay", () => grow()),
      insideCity(area) ? action("3D", () => openSky()) : null,
      action(pinned ? "Stop comparing" : "Compare", () => comparing(f), !!pinned),
      insideCity(area) && window.MediaRecorder ? action("Save video", event => saveClip(event.currentTarget)) : null),
  ].filter(Boolean));
  box.hidden = false;
  settle();
}
// Keep the card beside the square, on whichever side has room.
function settle() {
  const box = $("card");
  if (box.hidden || area.whole || innerWidth <= 860) return void (box.style.transform = "");
  const { x, y } = map.getSize(), a = map.latLngToContainerPoint([area.n, area.w]), b = map.latLngToContainerPoint([area.s, area.e]);
  const w = box.offsetWidth, h = box.offsetHeight, right = b.x + 20 + w < x - 12;
  const left = right ? Math.max(12, b.x + 20) : a.x - 20 - w > 12 ? a.x - 20 - w : x - w - 72;
  box.style.transform = `translate(${Math.round(left)}px, ${Math.round(clamp((a.y + b.y) / 2 - h / 2, 76, Math.max(76, y - h - 16)))}px)`;
}
function comparing(f) {
  if (pinned) { pinned.outline.remove(); pinned = null; return card(f); }
  pinned = { facts: f, outline: L.rectangle([[area.s, area.w], [area.n, area.e]], { color: "#f2ad74", weight: 2, dashArray: "6 6", fill: false, interactive: false }).addTo(map) };
  notice("Now click another place to compare");
  setTimeout(() => notice(""), 6000);
  card(f);
}

/* Handles */

function handles() {
  const corner = { nw: ["n", "w"], ne: ["n", "e"], se: ["s", "e"], sw: ["s", "w"] };
  layers.handles = {};
  for (const [key, [v, h]] of Object.entries({ ...corner, move: ["n", null] })) {
    const mark = L.marker([0, 0], { draggable: true, keyboard: false, pane: "handles", icon: L.divIcon({ className: `grip ${key}`, iconSize: [28, 28] }) });
    let start;
    mark.on("dragstart", () => { start = { ...area, at: mark.getLatLng() }; stopGrow(); });
    mark.on("drag", () => {
      const p = mark.getLatLng(), next = { ...area, name: "Selected area", whole: false };
      if (key === "move") {
        const dx = p.lng - start.at.lng, dy = p.lat - start.at.lat;
        Object.assign(next, { w: start.w + dx, e: start.e + dx, s: start.s + dy, n: start.n + dy });
      } else {
        next[v] = v === "n" ? Math.max(p.lat, area.s + .004) : Math.min(p.lat, area.n - .004);
        next[h] = h === "e" ? Math.max(p.lng, area.w + .004) : Math.min(p.lng, area.e - .004);
      }
      area = next;
      outline(key);
      if (insideCity(area)) { patch = growthHere(area); card(facts(area, patch, skylineCells)); } else settle();
    });
    mark.on("dragend", () => choose(area, false));
    layers.handles[key] = mark;
  }
}
function outline(held) {
  layers.outline.setBounds([[area.s, area.w], [area.n, area.e]]).setStyle({ opacity: area.whole ? 0 : 1 });
  const spots = { nw: [area.n, area.w], ne: [area.n, area.e], se: [area.s, area.e], sw: [area.s, area.w], move: [area.n, area.w + (area.e - area.w) * .25] };
  for (const [key, mark] of Object.entries(layers.handles)) {
    if (area.whole) mark.remove();
    else if (key !== held) mark.setLatLng(spots[key]).addTo(map);
  }
}

/* Growth replay: land lights up in the year it was first built on */

function stopGrow() {
  cancelAnimationFrame(replay?.frame);
  replay?.overlay.remove();
  replay = null;
}
function grow() {
  stopGrow();
  if (!patch || area.whole) return;
  const p = patch, from = Math.max(1985, decimalYear(frame("then").date)), to = Math.min(p.end, Math.max(1985, decimalYear(frame("now").date)));
  if (to <= from) return;
  const canvas = make("canvas", { width: p.w, height: p.h }), pen = canvas.getContext("2d"), picture = pen.createImageData(p.w, p.h), out = new Uint32Array(picture.data.buffer);
  const run = replay = { overlay: L.svgOverlay(canvas, [[area.s, area.w], [area.n, area.e]], { pane: "grow" }).addTo(map) };
  const counts = new Map();
  let first = 0;
  for (const y of p.years) if (y > 1 && y <= from) first++; else if (y > 1) counts.set(y, (counts.get(y) || 0) + 1);
  const steps = [...counts].sort((a, b) => a[0] - b[0]), long = clamp((to - from) * 110, 1200, 4500), began = performance.now();
  const big = $("card-times"), small = $("card-years"), final = [big?.textContent, small?.textContent];
  const paintAt = now => {
    for (let i = 0; i < out.length; i++) {
      const y = p.years[i];
      if (y <= 1 || y > now) { out[i] = 0x70000000; continue; }
      if (y <= from) { out[i] = OLD; continue; }
      const age = now - y;
      out[i] = age < 1.2 ? 0xffffffff : age < 3 ? 0xff9fe8ff : NEW;
    }
    pen.putImageData(picture, 0, 0);
  };
  const tick = time => {
    if (replay !== run) return;
    const t = Math.min(1, (time - began) / long), now = from + (to - from) * t;
    paintAt(t === 1 ? to + 9 : now);
    if (big?.isConnected) {
      const n = (first + steps.reduce((sum, [y, c]) => sum + (y <= now ? c : 0), 0)) * p.unit;
      big.textContent = t === 1 ? final[0] : first * p.unit > p.area * .002 ? `${(n / (first * p.unit)).toFixed(1)}×` : `+${amount(n - first * p.unit)} km²`;
      small.textContent = t === 1 ? final[1] : `built-up land by ${Math.floor(now)}`;
    }
    if (t < 1) { run.frame = requestAnimationFrame(tick); return; }
    if (view !== "construction") {
      canvas.classList.add("fade");
      setTimeout(() => { if (replay === run) stopGrow(); }, 2600);
    } else stopGrow();
  };
  if (reduced) return stopGrow();
  run.frame = requestAnimationFrame(tick);
}

async function showArea() {
  const mine = area;
  stopGrow();
  outline();
  if (area.whole) { patch = null; if (pinned) { pinned.outline.remove(); pinned = null; } return card(null); }
  if (!insideCity(mine)) patch = null; // Do not show the last place's figures while this one loads.
  try {
    const next = insideCity(mine) ? growthHere(mine) : await growthAnywhere(mine);
    if (area !== mine) return;
    patch = next;
    const cells = insideCity(mine) ? await loadSkyline() : null;
    if (area !== mine) return;
    card(facts(mine, patch, cells));
    grow();
    if (!cells) panel(false);
  } catch (error) {
    console.warn(error);
    if (area === mine) { card(null); notice("The construction map did not answer for this place. Try again in a moment."); setTimeout(() => notice(""), 6000); }
  }
}

/* Save a short film of the square */

async function saveClip(button) {
  const here = area, label = button.textContent;
  button.disabled = true;
  try {
    const side = 720, canvas = make("canvas", { width: side, height: side }), pen = canvas.getContext("2d");
    const { x0, y0, x1, y1 } = pixels(here, city), w = x1 - x0, h = y1 - y0, scale = Math.min(side / w, side / h), dw = w * scale, dh = h * scale;
    const shots = [];
    for (const item of frames.filter(f => !f.live && f.date >= frame("then").date && f.date <= frame("now").date && f.date !== MUDDY)) {
      button.textContent = `Preparing ${item.date.slice(0, 4)}`;
      const full = await paint(item, { key: "satellite" }), small = new OffscreenCanvas(w, h);
      small.getContext("2d").drawImage(full, x0, y0, w, h, 0, 0, w, h);
      shots.push([item.date.slice(0, 4), small]);
    }
    if (shots.length < 2) throw new Error("Pick years further apart to make a film");
    const type = ["video/mp4", "video/webm"].find(t => MediaRecorder.isTypeSupported(t)), chunks = [];
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 6e6 });
    recorder.ondataavailable = event => chunks.push(event.data);
    const done = new Promise(resolve => { recorder.onstop = resolve; });
    const scene = t => {
      const at = Math.min(shots.length - 1, t * shots.length), i = Math.floor(at), mix = clamp((at - i) * 3 - 2, 0, 1);
      pen.fillStyle = "#101a17"; pen.fillRect(0, 0, side, side);
      const put = (shot, alpha) => { pen.globalAlpha = alpha; pen.drawImage(shot, (side - dw) / 2, (side - dh) / 2, dw, dh); pen.globalAlpha = 1; };
      put(shots[i][1], 1);
      if (mix && shots[i + 1]) put(shots[i + 1][1], mix);
      pen.shadowColor = "#000c"; pen.shadowBlur = 12; pen.fillStyle = "#fff";
      pen.font = "600 84px system-ui, sans-serif"; pen.fillText(shots[i][0], 32, 104);
      pen.font = "500 26px system-ui, sans-serif"; pen.fillText(here.name, 34, 142);
      pen.font = "15px system-ui, sans-serif"; pen.fillText("Landsat, USGS and NASA · Copernicus Sentinel-2", 34, side - 24);
      pen.shadowBlur = 0;
    };
    recorder.start();
    const long = Math.max(5000, shots.length * 260), began = performance.now();
    await new Promise(resolve => {
      const step = () => {
        const t = (performance.now() - began) / long;
        scene(Math.min(t, .9999));
        button.textContent = `Recording ${Math.min(100, Math.round(t * 100))}%`;
        t < 1.08 ? setTimeout(step, 33) : resolve();
      };
      step();
    });
    recorder.stop();
    await done;
    const link = make("a", { href: URL.createObjectURL(new Blob(chunks, { type })), download: `${here.name.toLowerCase().replace(/\W+/g, "-")}-${shots[0][0]}-${shots.at(-1)[0]}.${type.slice(6)}` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 6e4);
  } catch (error) {
    console.warn(error);
    notice(error.message);
    setTimeout(() => notice(""), 6000);
  }
  button.disabled = false;
  button.textContent = label;
}
