"use strict";

// Everything beyond the detailed city square: regional images that are stored, and worldwide tiles that are not.

const tileUrl = {
  1990: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual/default/1990-12-01/GoogleMapsCompatible_Level12/{z}/{y}/{x}.jpg",
  2000: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual/default/2000-12-01/GoogleMapsCompatible_Level12/{z}/{y}/{x}.jpg",
};
const eox = year => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless${year === 2016 ? "" : `-${year}`}_3857/default/g/{z}/{y}/{x}.jpg`;
const worldYear = y => y <= 1995 ? 1990 : y <= 2008 ? 2000 : y <= 2017 ? 2016 : Math.min(y, 2025);
const regionYear = y => Object.keys(city.region.periods).map(Number).reduce((a, b) => Math.abs(b - y) < Math.abs(a - y) ? b : a);
const boundsOf = ([w, s, e, n]) => L.latLngBounds([[s, w], [n, e]]);
const outsideCity = () => !boundsOf(city.box).contains(map.getCenter());
const farAway = () => !boundsOf(city.region.box).contains(map.getCenter());

// The region spans two degrees, so rows are moved from even latitude steps to the map's own projection.
const regionShots = new Map();
async function regionShot(y, grey) {
  const key = `${y}/${grey}`;
  if (regionShots.has(key)) return regionShots.get(key);
  const [w, h] = city.region.size, bands = await rgba(`data/region-${y}.webp`);
  const flat = new OffscreenCanvas(w, h), pen = flat.getContext("2d"), picture = pen.createImageData(w, h);
  const out = new Uint32Array(picture.data.buffer);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    if (bands[p] + bands[p + 1] + bands[p + 2] > 9) out[i] = shade(root[bands[p]], root[bands[p + 1]], root[bands[p + 2]], grey);
  }
  pen.putImageData(picture, 0, 0);
  const canvas = new OffscreenCanvas(w, h), brush = canvas.getContext("2d");
  const [, s, , n] = city.region.box, m = lat => Math.asinh(Math.tan(lat * Math.PI / 180)), top = m(n), tall = top - m(s);
  for (let row = 0; row < h; row++) {
    const lat = Math.atan(Math.sinh(top - (row + .5) / h * tall)) * 180 / Math.PI;
    brush.drawImage(flat, 0, clamp((n - lat) / (n - s) * h - .5, 0, h - 1), w, 1, 0, row, w, 1);
  }
  if (regionShots.size > 5) regionShots.delete(regionShots.keys().next().value);
  regionShots.set(key, canvas);
  return canvas;
}

// Colours of the settlement map, one a year from 1985.
const SETTLED = [
  [213, 0, 0], [221, 34, 0], [229, 69, 0], [238, 103, 0], [246, 138, 0], [255, 173, 0], [236, 189, 0], [217, 205, 0],
  [198, 222, 0], [179, 238, 0], [161, 255, 0], [128, 242, 0], [96, 229, 0], [64, 216, 0], [32, 203, 0], [0, 190, 0],
  [0, 185, 35], [0, 181, 70], [0, 176, 105], [0, 172, 140], [0, 168, 175], [0, 138, 184], [0, 108, 193], [0, 78, 202],
  [0, 48, 211], [0, 18, 221], [25, 14, 205], [50, 50, 189], [75, 7, 173], [100, 3, 157], [126, 0, 142],
];
const settledYear = new Map(SETTLED.map(([r, g, b], i) => [r << 16 | g << 8 | b, 1985 + i]));
async function settledPatch(srs, box, w, h) {
  const query = new URLSearchParams({
    service: "WMS", version: "1.1.1", request: "GetMap", layers: "WSF_Evolution", styles: "", srs,
    bbox: box.join(","), width: w, height: h, format: "image/png", transparent: true,
  });
  const data = await rgba(await (await get(`https://geoservice.dlr.de/eoc/land/wms?${query}`)).blob()), out = new Float32Array(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    if (data[p + 3] === 255) out[i] = settledYear.get(data[p] << 16 | data[p + 1] << 8 | data[p + 2]) || 0;
  }
  return out;
}
const growthTiles = new Map();
const WorldGrowth = L.GridLayer.extend({
  createTile({ x, y, z }, done) {
    const tile = make("canvas", { width: 256, height: 256 }), key = `${z}/${x}/${y}`, side = 40075016.6856 / 2 ** z, half = 20037508.3428;
    if (!growthTiles.has(key)) {
      if (growthTiles.size > 300) growthTiles.delete(growthTiles.keys().next().value);
      growthTiles.set(key, settledPatch("EPSG:3857", [x * side - half, half - (y + 1) * side, (x + 1) * side - half, half - y * side], 256, 256));
    }
    growthTiles.get(key).then(codes => {
      const pen = tile.getContext("2d"), picture = pen.createImageData(256, 256), out = new Uint32Array(picture.data.buffer);
      const { from, to } = this.options;
      for (let i = 0; i < out.length; i++) if (codes[i] && codes[i] <= to) out[i] = codes[i] <= from ? OLD : NEW;
      pen.putImageData(picture, 0, 0);
      done(null, tile);
    }).catch(error => { growthTiles.delete(key); done(error, tile); });
    return tile;
  },
});

// Load only what the current view needs, so staying inside the city costs nothing.
let worldTicket = 0;
async function surround() {
  const mine = ++worldTicket, seen = map.getBounds();
  const beyondCity = !boundsOf(city.box).contains(seen), beyondRegion = !boundsOf(city.region.box).contains(seen);
  const grey = view !== "satellite";
  for (const side of ["then", "now"]) {
    const layer = layers[side], y = year(side);
    const wantTiles = beyondRegion ? worldYear(y) : null;
    if (layer.worldYear !== wantTiles) {
      layer.world?.remove();
      layer.world = wantTiles && L.tileLayer(tileUrl[wantTiles] || eox(wantTiles), {
        pane: side, zIndex: 1, maxZoom: 18, maxNativeZoom: wantTiles < 2010 ? 12 : 14, className: "world-tile",
        attribution: wantTiles < 2010 ? "NASA GIBS Landsat WELD" : `<a href="https://s2maps.eu">Sentinel-2 cloudless</a> ${wantTiles} by EOX`,
      }).addTo(map);
      layer.worldYear = wantTiles;
    }
    map.getPane(side).classList.toggle("grey", grey);
    const growth = view === "construction" && beyondCity
      ? { from: Math.max(1985, Math.floor(decimalYear(frame("then").date))), to: Math.max(1985, Math.floor(decimalYear(frame(side).date))) } : null;
    const key = growth && `${growth.from}/${growth.to}`;
    if (layer.growthKey !== key) {
      layer.growth?.remove();
      layer.growth = growth && new WorldGrowth({ pane: side, zIndex: 60, maxZoom: 18, maxNativeZoom: 13, ...growth }).addTo(map);
      layer.growthKey = key;
    }
  }
  const names = beyondCity && (map.getZoom() < 10.5 || outsideCity());
  layers.names.hidden = names;
  if (names && !layers.worldNames) {
    layers.worldNames = L.tileLayer("https://tiles.maps.eox.at/wmts/1.0.0/overlay_3857/default/g/{z}/{y}/{x}.png", { pane: "names", maxZoom: 18, maxNativeZoom: 14 });
  }
  if (layers.worldNames) names ? layers.worldNames.addTo(map) : layers.worldNames.remove();
  $("home").hidden = !outsideCity();

  if (!beyondCity || !boundsOf(city.region.box).intersects(seen)) return;
  for (const side of ["then", "now"]) {
    const layer = layers[side], y = regionYear(year(side)), key = `${y}/${grey}`;
    if (layer.regionKey === key) continue;
    try {
      const shot = await regionShot(y, grey);
      if (mine !== worldTicket) return;
      if (!layer.region) {
        layer.region = make("canvas", { width: shot.width, height: shot.height });
        L.svgOverlay(layer.region, boundsOf(city.region.box), { pane: side }).addTo(map);
        layer.region.style.zIndex = 50; // Leaflet ignores the option here. The sharper city image sits at 100.
      }
      const pen = layer.region.getContext("2d");
      pen.clearRect(0, 0, shot.width, shot.height);
      pen.drawImage(shot, 0, 0);
      layer.regionKey = key;
    } catch (error) {
      console.warn("No regional image", error);
    }
  }
}

// Built-up history of any rectangle on Earth, on a grid of at most 1200 cells a side.
async function growthAnywhere(area) {
  const kmWide = (area.e - area.w) * 111.32 * Math.cos((area.s + area.n) / 2 * Math.PI / 180), kmTall = (area.n - area.s) * 110.6;
  const step = Math.max(.03, Math.max(kmWide, kmTall) / 1200), w = Math.max(8, Math.round(kmWide / step)), h = Math.max(8, Math.round(kmTall / step));
  return { w, h, years: await settledPatch("EPSG:4326", [area.w, area.s, area.e, area.n], w, h), unit: kmWide * kmTall / (w * h), area: kmWide * kmTall, end: 2015 };
}
function growthHere(area) {
  const { x0, y0, x1, y1, size } = pixels(area, city), w = x1 - x0, h = y1 - y0, years = new Float32Array(w * h);
  for (let y = 0; y < h; y++) years.set(built.subarray((y + y0) * size + x0, (y + y0) * size + x1), y * w);
  return { w, h, years, unit: cellKm2(city), area: w * h * cellKm2(city), end: 2026 };
}
const insideCity = a => a.w >= city.box[0] - 1e-6 && a.e <= city.box[2] + 1e-6 && a.s >= city.box[1] - 1e-6 && a.n <= city.box[3] + 1e-6;

async function searchWorld(text) {
  const found = await readJson(`https://photon.komoot.io/api/?limit=5&lang=en&q=${encodeURIComponent(text)}`, 600);
  return found.features.filter(f => ["city", "town", "state", "country", "county", "district", "locality", "other"].includes(f.properties.type) && f.properties.name)
    .map(f => ({ name: f.properties.name, where: [f.properties.state, f.properties.country].filter(v => v && v !== f.properties.name).join(", "), lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))
    .filter((p, i, list) => list.findIndex(q => q.name === p.name && q.where === p.where) === i);
}
