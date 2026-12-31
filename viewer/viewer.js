"use strict";

const $ = id => document.getElementById(id);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});
const cities = [
  bengaluru,
  { name: "Mysuru, India", lat: 12.2958, lon: 76.6394 },
  { name: "Chennai, India", lat: 13.0827, lon: 80.2707 },
  { name: "Hyderabad, India", lat: 17.385, lon: 78.4867 },
  { name: "Mumbai, India", lat: 19.076, lon: 72.8777 },
  { name: "New Delhi, India", lat: 28.6139, lon: 77.209 },
];
const defaults = { place: bengaluru, layer: "satellite", start: 2020, end: 2025, month: 2 };
const view = { ...defaults };
const firstYear = 2016;
const today = new Date();
let lastYear;
let online = false;
let pending;
let baseline;
let playing = false;
let playYear;
let timer;
const initialZoom = 1.15;
let zoom = initialZoom;
let x = 0;
let y = 0;

function showDate(id, date) {
  $(id).dateTime = date;
  $(id).textContent = dateFormat.format(new Date(date));
}

function notice(text, action) {
  $("map").setAttribute("aria-busy", !action);
  $("message").textContent = text;
  $("load").hidden = !action;
  $("load").textContent = action;
  $("notice").hidden = false;
}

function playback(active) {
  playing = active;
  clearTimeout(timer);
  const label = playing ? "Pause" : playYear ? "Resume" : "Play years";
  $("play").title = label;
  $("play").setAttribute("aria-label", label);
  $("play").querySelector("path").setAttribute("d", playing ? "M5 4h5v16H5zM14 4h5v16h-5z" : "M7 4v16l13-8Z");
}

async function compareScenes() {
  pending?.abort();
  const controller = new AbortController();
  pending = controller;
  const { place, layer, month, start, end } = view;
  const year = playYear ?? end;
  const local = isLocal(place, month, start) && isLocal(place, month, year);
  $("play").disabled = true;
  $("place").textContent = place.name;
  for (const id of Object.keys(products)) $(id).setAttribute("aria-pressed", id === layer);
  if (!local && !online) {
    notice("This view needs NASA imagery. Allow requests with the selected coordinates and dates until you close this page?", "Load from NASA");
    return;
  }

  const timeout = setTimeout(() => controller.abort("timeout"), 30000);
  if (!local && !playYear) notice("Loading imagery from NASA…", "");
  try {
    const key = [place.lat, place.lon, layer, month, start].join("/");
    const [a, b] = await Promise.all([
      baseline?.key === key ? baseline : scene(place, layer, month, start, controller.signal),
      scene(place, layer, month, year, controller.signal),
    ]);
    if (controller !== pending) return;
    controller.signal.throwIfAborted();
    baseline = { ...a, key };
    $("earlier").replaceChildren(a.image);
    $("later").replaceChildren(b.image);
    showDate("date-a", a.date);
    showDate("date-b", b.date);
    $("source").textContent = `NASA GIBS · ${products[layer].credit}`;
    $("legend").hidden = layer !== "ndvi";
    $("notice").hidden = true;
    $("map").setAttribute("aria-busy", "false");
    $("play").disabled = end - start < 2;
    if ($("play").disabled) $("play").title = "Select at least three years for playback";
    layout();
    if (playYear === end) {
      playYear = null;
      playback(false);
    }
    $("cursor").hidden = !playYear;
    if (playYear) $("cursor").style.left = position(playYear);
    if (playing) {
      timer = setTimeout(() => {
        playYear++;
        compareScenes();
      }, 1500);
    }
  } catch (error) {
    if (controller !== pending) return;
    controller.abort();
    playYear = null;
    playback(false);
    $("cursor").hidden = true;
    const reason = controller.signal.reason === "timeout" ? "NASA request timed out." : error.message;
    notice(`${reason} Try another month or location.`, "Retry");
  } finally {
    clearTimeout(timeout);
  }
}

function position(year) {
  return `${100 * (year - firstYear) / (lastYear - firstYear)}%`;
}

function timeline() {
  // Only offer completed calendar months shared by both layers.
  lastYear = today.getUTCFullYear() - (view.month > today.getUTCMonth() ? 1 : 0);
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i);
  $("years").replaceChildren(...years.map(year => {
    const tick = document.createElement("span");
    tick.textContent = year;
    tick.classList.toggle("selected", year === view.start || year === view.end);
    return tick;
  }));
  for (const [id, select, min, max] of [
    ["start", "from", firstYear, view.end - 1],
    ["end", "to", view.start + 1, lastYear],
  ]) {
    const thumb = $(id);
    thumb.style.left = position(view[id]);
    thumb.setAttribute("aria-valuemin", min);
    thumb.setAttribute("aria-valuemax", max);
    thumb.setAttribute("aria-valuenow", view[id]);
    $(select).replaceChildren(...years.filter(y => y >= min && y <= max).map(y => new Option(y, y)));
    $(select).value = view[id];
  }
  $("interval").style.left = position(view.start);
  $("interval").style.right = `calc(100% - ${position(view.end)})`;
  $("month").value = view.month;
  for (const option of $("month").options) {
    option.disabled = view.end === today.getUTCFullYear() && Number(option.value) > today.getUTCMonth();
  }
}

function update(changes) {
  playYear = null;
  playback(false);
  $("cursor").hidden = true;
  Object.assign(view, changes);
  timeline();
  compareScenes();
}

function layout() {
  const { clientWidth: w, clientHeight: h } = $("map");
  const ratio = Math.cos(view.place.lat * Math.PI / 180);
  const width = Math.max(w, h * ratio) * zoom;
  const height = width / ratio;
  x = clamp(x, (w - width) / 2, (width - w) / 2);
  y = clamp(y, (h - height) / 2, (height - h) / 2);
  const style = $("pan").style;
  style.setProperty("--width", `${width}px`);
  style.setProperty("--height", `${height}px`);
  style.setProperty("--left", `${(w - width) / 2 + x}px`);
  style.setProperty("--top", `${(h - height) / 2 + y}px`);
  $("out").disabled = zoom <= 1;
  $("in").disabled = zoom >= 5;
  const kmPerPixel = 111.195 * span / height;
  const km = 10 ** Math.floor(Math.log10(kmPerPixel * 90));
  const length = [5, 2, 1].find(multiplier => km * multiplier / kmPerPixel <= 90) * km;
  $("scale").style.width = `${length / kmPerPixel}px`;
  $("scale").textContent = length >= 1 ? `${length} km` : `${Math.round(length * 1000)} m`;
  const lat = view.place.lat + y / height * span;
  const lon = view.place.lon - x / width * span;
  $("coordinates").textContent = `${Math.abs(lat).toFixed(4)}°${lat < 0 ? "S" : "N"}  ${Math.abs(lon).toFixed(4)}°${lon < 0 ? "W" : "E"}`;
}

function setZoom(next) {
  x *= next / zoom;
  y *= next / zoom;
  zoom = next;
  layout();
}

function resetMap() {
  x = y = 0;
  setZoom(initialZoom);
}

function split(value) {
  const percent = clamp(Math.round(value), 0, 100);
  $("map").style.setProperty("--split", `${percent}%`);
  $("divider").setAttribute("aria-valuenow", percent);
  $("divider").setAttribute("aria-valuetext", `${percent}% before`);
}

function drag(element, begin, finish) {
  element.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    const move = begin(event);
    element.setPointerCapture(event.pointerId);
    element.onpointermove = next => {
      if (next.pointerId === event.pointerId) move(next);
    };
    element.onlostpointercapture = () => {
      element.onpointermove = null;
      finish?.();
    };
  });
}

drag($("pan"), event => {
  const left = x - event.clientX;
  const top = y - event.clientY;
  return next => {
    x = left + next.clientX;
    y = top + next.clientY;
    layout();
  };
});
drag($("divider"), () => {
  const rect = $("map").getBoundingClientRect();
  return next => split(100 * (next.clientX - rect.left) / rect.width);
});
drag($("timeline"), event => {
  const rect = $("timeline").getBoundingClientRect();
  const yearAt = e => firstYear + (lastYear - firstYear) * (e.clientX - rect.left) / rect.width;
  const id = event.target.classList.contains("thumb") ? event.target.id
    : yearAt(event) < (view.start + view.end) / 2 ? "start" : "end";
  playback(false);
  $(id).focus();
  const move = next => {
    const year = clamp(Math.round(yearAt(next)), Number($(id).ariaValueMin), Number($(id).ariaValueMax));
    if (view[id] !== year) {
      view[id] = year;
      timeline();
    }
  };
  move(event);
  return move;
}, () => update({}));

for (const id of ["divider", "start", "end"]) {
  $(id).onkeydown = event => {
    const min = Number($(id).ariaValueMin);
    const max = Number($(id).ariaValueMax);
    const value = Number($(id).ariaValueNow);
    const keys = { ArrowLeft: value - 1, ArrowDown: value - 1, ArrowRight: value + 1,
      ArrowUp: value + 1, Home: min, End: max };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    const next = clamp(keys[event.key], min, max);
    if (id === "divider") split(next);
    else if (value !== next) update({ [id]: next });
  };
}
$("pan").onkeydown = event => {
  const offsets = { ArrowLeft: [50, 0], ArrowRight: [-50, 0], ArrowUp: [0, 50], ArrowDown: [0, -50] };
  if (!Object.hasOwn(offsets, event.key)) return;
  event.preventDefault();
  x += offsets[event.key][0];
  y += offsets[event.key][1];
  layout();
};
$("in").onclick = () => setZoom(Math.min(5, zoom * 1.5));
$("out").onclick = () => setZoom(Math.max(1, zoom / 1.5));
$("reset").onclick = resetMap;
new ResizeObserver(layout).observe($("map"));

$("load").onclick = () => {
  if (!isLocal(view.place, view.month, view.start) || !isLocal(view.place, view.month, view.end)) {
    online = true;
  }
  compareScenes();
};
$("restore").onclick = () => {
  online = false;
  resetMap();
  split(50);
  update(defaults);
};
$("play").onclick = () => {
  playback(!playing);
  if (playing) {
    playYear = (playYear ?? view.start) + 1;
    compareScenes();
  }
};
for (let month = 1; month <= 12; month++) {
  const name = new Date(2020, month - 1, 1).toLocaleString("en", { month: "long" });
  $("month").add(new Option(name, month));
}
$("month").onchange = event => update({ month: Number(event.target.value) });
$("from").onchange = event => update({ start: Number(event.target.value) });
$("to").onchange = event => update({ end: Number(event.target.value) });
for (const layer of Object.keys(products)) $(layer).onclick = () => update({ layer });

function locate(place) {
  $("places").close();
  resetMap();
  update({ place });
}

for (const city of cities) {
  const button = document.createElement("button");
  button.textContent = city.name.split(",")[0];
  button.onclick = () => locate(city);
  $("cities").append(button);
}
$("custom").onsubmit = event => {
  event.preventDefault();
  const lat = $("lat").valueAsNumber;
  const lon = $("lon").valueAsNumber;
  locate(cities.find(c => c.lat === lat && c.lon === lon) ?? { name: "Custom location", lat, lon });
};
$("location").onclick = () => {
  $("lat").value = view.place.lat;
  $("lon").value = view.place.lon;
  $("places").showModal();
};
$("guides").onclick = () => $("docs").showModal();
update(defaults);
