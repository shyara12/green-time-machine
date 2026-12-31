"use strict";

const $ = id => document.getElementById(id);
const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
const stops = historyStops;
const last = stops.length - 1;
const canvas = $("streets");
const ctx = canvas.getContext("2d");
let selected = stops.findIndex(s => s.year === 1890);
let timer, drawRequest;
let width = canvas.clientWidth, height = canvas.clientHeight;
let scale = 0.52;
let focusPoint, center;
const domlur = stops.findIndex(s => s.photo === "domlur");

// Web Mercator, 1024 drawing units per z12 tile, origin at 2928/1897.
function project({ lat, lon }) {
  return [
    ((lon + 180) / 360 * 4096 - 2928) * 1024,
    ((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * 2048 - 1897) * 1024,
  ];
}

function streetLink([x, y]) {
  const lon = (x / 1024 + 2928) / 4096 * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - (y / 1024 + 1897) / 2048))) * 180 / Math.PI;
  $("street").href = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)}%2C${lon.toFixed(6)}`;
}

const points = stops.map(project);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const extent = [0, 1].map(axis => {
  const values = points.map(point => point[axis]);
  return [Math.min(...values), Math.max(...values)];
});
const markers = stops.map((s, index) => {
  const button = document.createElement("button");
  button.className = "pin";
  button.setAttribute("aria-label", `${s.place}, ${s.year}${s.photo ? ", open photo" : ""}`);
  if (s.photo) {
    const img = new Image();
    img.src = `archive/${s.photo}-small.webp`;
    img.alt = "";
    img.draggable = false;
    button.append(img);
  } else {
    button.append(s.year);
  }
  const name = document.createElement("span");
  name.textContent = `${s.place} · ${s.year}`;
  button.append(name);
  button.onclick = () => {
    choose(index);
    if (s.photo) openPhoto(s.photo);
  };
  $("pins").append(button);
  return button;
});

// Rasterize only visible tiles. Keep a small cache while dragging the map.
const cache = new Map();
function tileImage(tx, ty, paths, size) {
  const key = `${tx}/${ty}/${size}`;
  if (cache.has(key)) return cache.get(key);
  const tile = document.createElement("canvas");
  tile.width = tile.height = size;
  const brush = tile.getContext("2d");
  brush.scale(size / 1024, size / 1024);
  brush.translate(-tx * 1024, -ty * 1024);
  brush.lineJoin = brush.lineCap = "round";
  for (const [kind, color] of [["block", "#dedbcf"], ["green", "#b4cfa6"], ["water", "#85bdc9"]]) {
    brush.fillStyle = color;
    if (paths[kind]) brush.fill(new Path2D(paths[kind]));
  }
  for (const [kind, color, weight] of [
    ["lane", "#fbf9f0", 1.25], ["rail", "#aaa99f", 1.5], ["street", "#fffef6", 2.6],
    ["main", "#c4b795", 5.5], ["main", "#fff8dc", 3.6],
  ]) {
    if (!paths[kind]) continue;
    brush.strokeStyle = color;
    brush.lineWidth = weight;
    brush.stroke(new Path2D(paths[kind]));
  }
  const capacity = size === 512 ? 30 : size === 1024 ? 12 : 6;
  while (cache.size >= capacity) cache.delete(cache.keys().next().value);
  cache.set(key, tile);
  return tile;
}

function draw() {
  drawRequest = null;
  const left = width / 2 - center[0] * scale;
  const top = height / 2 - center[1] * scale;
  ctx.clearRect(0, 0, width, height);
  const side = 1024 * scale;
  // Fit every visible tile in the cache, including partial tiles on wide screens.
  const visible = (Math.ceil(width / side) + 1) * (Math.ceil(height / side) + 1);
  const size = scale < .4 || visible > 12 ? 512 : scale < 1 || visible > 6 ? 1024 : 1536;
  for (const [tx, ty, paths] of atlas.tiles) {
    const x = tx * side + left, y = ty * side + top;
    if (x >= width || y >= height || x + side <= 0 || y + side <= 0) continue;
    ctx.drawImage(tileImage(tx, ty, paths, size), x, y, side + .5, side + .5);
  }

  const occupied = [];
  function fits(x, y, w, h) {
    if (occupied.some(([a, b, c, d]) => Math.abs(x - a) < (w + c) / 2 && Math.abs(y - b) < (h + d) / 2)) return false;
    occupied.push([x, y, w, h]);
    return true;
  }
  if (focusPoint) {
    const x = focusPoint[0] * scale + left, y = focusPoint[1] * scale + top;
    ctx.fillStyle = "#b34b23";
    ctx.strokeStyle = "white";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    fits(x, y, 32, 32);
  }
  for (const i of markerOrder) {
    const [a, b] = points[i];
    const x = a * scale + left, y = b * scale + top;
    const pin = markers[i], current = !focusPoint && selected === i;
    const box = current ? 72 : 46;
    pin.hidden = x < 20 || y < 20 || x > width - 20 || y > height - 20 || !fits(x, y, box, box);
    if (pin.hidden) continue;
    pin.style.left = `${x}px`;
    pin.style.top = `${y}px`;
    pin.classList.toggle("current", current);
    if (current) occupied.push([x, y - 50, 196, 32]);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = "#f8f5e9";
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  for (const [name, a, b, type] of labels) {
    const x = a * scale + left, y = b * scale + top;
    if (x < 30 || y < 12 || x > width - 30 || y > height - 16) continue;
    if (scale < 0.85 && !["suburb", "town", "lake"].includes(type)) continue;
    const major = type === "suburb" || type === "town";
    ctx.font = major ? "600 13px system-ui" : "12px system-ui";
    if (!fits(x, y, ctx.measureText(name).width + 26, major ? 38 : 28)) continue;
    ctx.fillStyle = type === "lake" ? "#175769" : major ? "#3a4c44" : "#626b65";
    ctx.strokeText(name, x, y);
    ctx.fillText(name, x, y);
  }
}

const labels = atlas.places.filter(p => p[3] !== "city" && p[3] !== "station")
  .sort((a, b) => Number(b[3] === "suburb") - Number(a[3] === "suburb"));
let markerOrder;
function boundedScale(value) {
  return clamp(value, Math.max(width / 6144, height / 5120), 3);
}
function refresh() {
  scale = boundedScale(scale);
  const dx = width / (2 * scale), dy = height / (2 * scale);
  center[0] = clamp(center[0], dx, 6144 - dx);
  center[1] = clamp(center[1], dy, 5120 - dy);
  if (!drawRequest) drawRequest = requestAnimationFrame(draw);
}
function resize() {
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.scale(ratio, ratio);
  refresh();
  ticks();
}

function pauseHistory() {
  clearInterval(timer);
  timer = null;
  $("play").setAttribute("aria-label", "Play history");
  $("play").querySelector("path").setAttribute("d", "M7 4v16l13-8Z");
}

function show(point, name, title, text, index) {
  const event = stops[index];
  focusPoint = event ? null : point;
  center = [...point];
  markerOrder = stops.map((_, i) => i).sort((a, b) =>
    Number(b === index) - Number(a === index) || Number(!!stops[b].photo) - Number(!!stops[a].photo)
    || Math.abs(a - selected) - Math.abs(b - selected));
  $("stamp").textContent = event ? event.year : "Map";
  $("location").textContent = name;
  $("title").textContent = title;
  $("story").textContent = text;
  $("cite").hidden = !event;
  if (event) $("cite").href = event.source;
  streetLink(point);
  $("enter").hidden = !event?.photo;
  if (event?.photo) {
    const photo = event.photo;
    const [date, caption] = photos[photo];
    $("preview").src = `archive/${photo}-small.webp`;
    $("preview").alt = caption;
    $("action").textContent = `${photo === "domlur" ? "Enter 360°" : "View photo"} · ${date}`;
    $("enter").onclick = () => openPhoto(photo);
  }
  $("nearby").textContent = event ? "More from this area" : "Nearest recorded events";
  $("more").replaceChildren();
  const nearby = stops.map((s, i) => ({ ...s, i, dist: distance(point, points[i]) }))
    .filter(s => s.i !== index).sort((a, b) => a.dist - b.dist).slice(0, 3);
  for (const s of nearby) {
    const button = document.createElement("button");
    const year = document.createElement("small");
    year.textContent = s.year;
    button.append(year, s.dist < 1 ? s.title : s.place);
    button.onclick = () => choose(s.i);
    $("more").append(button);
  }
  document.querySelector("aside").scrollTop = 0;
  search.value = "";
  closeResults();
  refresh();
}
function choose(index, autoplay = false) {
  if (!autoplay) pauseHistory();
  selected = index;
  const s = stops[index];
  $("events").value = $("year").value = index;
  $("year").setAttribute("aria-valuetext", `${s.year}, ${s.place}`);
  $("previous").disabled = index === 0;
  $("next").disabled = index === last;
  show(points[index], s.place, s.title, s.story, index);
}
function inspect(point, name) {
  pauseHistory();
  show(point, name, "Around this spot",
    "Explore nearby records below. Google Street View opens separately and may show a different date or a nearby road.");
}
function ticks() {
  const count = Math.max(3, Math.floor($("ticks").clientWidth / 78));
  $("ticks").replaceChildren(...stops.map((s, i) => {
    const mark = document.createElement("span");
    if (i === last || (i % Math.ceil(last / count) === 0 && last - i >= last / count)) mark.textContent = s.year;
    return mark;
  }));
}
stops.forEach((s, i) => $("events").add(new Option(`${s.year} · ${s.place}`, i)));
$("year").max = last;
$("events").onchange = $("year").oninput = e => choose(Number(e.target.value));
$("previous").onclick = () => choose(selected - 1);
$("next").onclick = () => choose(selected + 1);
$("play").onclick = () => {
  if (timer) return pauseHistory();
  $("play").setAttribute("aria-label", "Pause history");
  $("play").querySelector("path").setAttribute("d", "M5 4h5v16H5zM14 4h5v16h-5z");
  if (selected === last || focusPoint) choose(selected === last ? 0 : selected, true);
  timer = setInterval(() => {
    choose(selected + 1, true);
    if (selected === last) pauseHistory();
  }, 4500);
};

function zoom(factor, dx = 0, dy = 0) {
  const old = scale;
  scale = boundedScale(scale * factor);
  center[0] += dx * (1 / old - 1 / scale);
  center[1] += dy * (1 / old - 1 / scale);
  refresh();
}
$("closer").onclick = () => zoom(1.5);
$("further").onclick = () => zoom(1 / 1.5);
$("home").onclick = () => {
  pauseHistory();
  center = extent.map(([lo, hi]) => (lo + hi) / 2);
  scale = Math.min(...extent.map(([lo, hi], axis) => ([width, height][axis] - 88) / (hi - lo)));
  refresh();
};
canvas.onwheel = event => {
  event.preventDefault();
  zoom(Math.exp(-clamp(event.deltaY, -150, 150) / 320), event.offsetX - width / 2, event.offsetY - height / 2);
};
function gestures(element, drag, pinch, tap) {
  const touches = new Map();
  let moved;
  element.onpointerdown = e => {
    if (e.button !== 0 || touches.size === 2) return;
    pauseHistory();
    const target = e.target.closest("button") || element;
    target.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    moved = touches.size > 1;
  };
  element.onpointermove = e => {
    const before = touches.get(e.pointerId);
    if (!before) return;
    const now = [e.clientX, e.clientY];
    if (!moved && distance(before, now) <= 5) return;
    moved = true;
    touches.set(e.pointerId, now);
    if (touches.size === 1) return drag(now[0] - before[0], now[1] - before[1]);
    const other = [...touches.values()].find(point => point !== now);
    const start = distance(before, other), end = distance(now, other);
    if (start < 1 || end < 1) return;
    const rect = element.getBoundingClientRect();
    pinch(end / start, (now[0] + other[0] - rect.left - rect.right) / 2,
      (now[1] + other[1] - rect.top - rect.bottom) / 2);
  };
  element.onpointerup = e => {
    if (touches.delete(e.pointerId) && !moved && e.target === element) tap?.(e.offsetX, e.offsetY);
  };
  element.onpointercancel = element.onlostpointercapture = e => touches.delete(e.pointerId);
  // A drag that started on a marker must not also open its photograph.
  element.addEventListener("click", e => {
    if (moved && e.detail) e.stopPropagation();
  }, true);
}
gestures($("pins"), (dx, dy) => {
  center[0] -= dx / scale;
  center[1] -= dy / scale;
  refresh();
}, zoom, (x, y) => {
  inspect([center[0] + (x - width / 2) / scale, center[1] + (y - height / 2) / scale], "Dropped pin");
});
canvas.onkeydown = e => {
  const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (e.key === "Enter") return inspect([...center], "Dropped pin");
  if (e.key === "+" || e.key === "-") return zoom(e.key === "+" ? 1.5 : 1 / 1.5);
  if (!Object.hasOwn(moves, e.key)) return;
  e.preventDefault();
  center = center.map((v, i) => v + moves[e.key][i] * 80 / scale);
  refresh();
};

const search = $("search"), results = $("results");
const normalize = text => text.toLowerCase().replace(/bangalore/g, "bengaluru").replace(/[^\p{L}\p{M}\d]/gu, "");
const entries = [
  ...stops.map((s, i) => ({ name: s.place, detail: String(s.year), keywords: `${s.title} ${s.story}`, go: () => choose(i) })),
  ...atlas.places.map(([name, x, y, type, kn]) => ({
    name, detail: type, keywords: kn, go: () => { scale = 1; inspect([x, y], name); },
  })),
];
let highlight;
function closeResults() {
  results.hidden = true;
  search.setAttribute("aria-expanded", "false");
  search.removeAttribute("aria-activedescendant");
}
function highlightResult(i) {
  highlight = i;
  for (const item of results.children) item.setAttribute("aria-selected", item.id === `match-${i}`);
  if (!results.children[i]) return search.removeAttribute("aria-activedescendant");
  search.setAttribute("aria-activedescendant", `match-${i}`);
  results.children[i].scrollIntoView({ block: "nearest" });
}
function findPlaces() {
  pauseHistory();
  const query = search.value.trim().replace(/[\s,]+(?:bengaluru|bangalore)$/i, "");
  const term = normalize(query);
  const words = query.split(/\s+/).map(normalize).filter(Boolean);
  const matches = term ? entries.map(item => {
    const name = normalize(item.name);
    const keywords = normalize(item.keywords);
    const rank = name === term || item.detail === term || keywords === term ? 0
      : name.startsWith(term) ? 1 : name.includes(term) ? 2
      : words.every(word => name.includes(word) || item.detail.includes(word) || keywords.includes(word)) ? 3 : 4;
    return { ...item, rank };
  }).filter(item => item.rank < 4).sort((a, b) => a.rank - b.rank).slice(0, 8)
    : entries.slice(0, stops.length).filter((item, i) =>
      i === selected || i === domlur || item.name === "Lalbagh" || item.name === "Whitefield · ITPL");
  results.replaceChildren();
  results.hidden = false;
  search.setAttribute("aria-expanded", "true");
  if (!matches.length) results.textContent = "No local record. Try a neighbourhood or a year.";
  matches.forEach((item, i) => {
    const row = document.createElement("button"), meta = document.createElement("small");
    row.id = `match-${i}`;
    row.setAttribute("role", "option");
    row.tabIndex = -1;
    meta.textContent = item.detail;
    row.append(item.name, meta);
    row.onclick = item.go;
    results.append(row);
  });
  highlightResult(0);
}
search.onfocus = search.oninput = search.onclick = findPlaces;
search.onkeydown = e => {
  if (e.key === "Escape") return closeResults();
  if (e.key === "Tab") return closeResults();
  if (results.hidden || !results.children.length) return;
  if (e.key === "Enter") {
    results.children[highlight].click();
    search.blur();
  }
  if (["ArrowDown", "ArrowUp"].includes(e.key)) {
    e.preventDefault();
    highlightResult(clamp(highlight + (e.key === "ArrowDown" ? 1 : -1), 0, results.children.length - 1));
  }
};
document.addEventListener("pointerdown", e => { if (!$("finder").contains(e.target)) closeResults(); });
$("sphere").onclick = () => { choose(domlur); openPhoto("domlur"); };
choose(selected);
resize();
new ResizeObserver(resize).observe(canvas);
