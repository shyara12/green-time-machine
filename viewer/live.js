"use strict";

// Everything fetched while the page is open. None of these services needs a key.
const catalogue = "https://planetarycomputer.microsoft.com/api";

async function get(url, options) {
  const reply = await fetch(url, { signal: AbortSignal.timeout(60000), ...options });
  if (!reply.ok) throw new Error(`${new URL(url).host} answered ${reply.status}`);
  return reply;
}

// Neighbouring tiles touch the map too, so check that every corner lies inside the picture.
function covers({ coordinates: [ring] }, [w, s, e, n]) {
  return [[w, s], [e, s], [e, n], [w, n]].every(([x, y]) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
    }
    return inside;
  });
}

// The newest clear Sentinel-2 pass over the whole map and, when it is more recent, the newest with some cloud.
async function newestPasses(box, size) {
  const since = new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10);
  const found = await (await get(`${catalogue}/stac/v1/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      collections: ["sentinel-2-l2a"], bbox: box, datetime: `${since}/..`, limit: 100,
      query: { "eo:cloud_cover": { lt: 15 } }, sortby: [{ field: "datetime", direction: "desc" }],
    }),
  })).json();
  const usable = found.features.filter(f => f.geometry.type === "Polygon" && covers(f.geometry, box));
  const cloud = f => f.properties["eo:cloud_cover"], clear = usable.find(f => cloud(f) < 1);
  return [...new Set([clear, usable[0]])].filter(Boolean).map(f => {
    let picture;
    return {
      date: f.properties.datetime.slice(0, 10), sensor: "Sentinel-2", metres: 10, live: true, cloudy: cloud(f) >= 1,
      image: () => picture ??= pass(f.id, box, size).catch(error => { picture = null; throw error; }),
    };
  });
}
// Passes are kept in the browser so that reopening the page is quick.
async function pass(id, box, size) {
  const url = `${catalogue}/data/v1/item/bbox/${box.join(",")}/${size}x${size}.png?collection=sentinel-2-l2a&item=${id}`
    + "&assets=B08&assets=B04&assets=B03&asset_as_band=true&rescale=1000,7000";
  const store = await caches.open("passes");
  let reply = await store.match(url);
  if (!reply) {
    reply = await get(url);
    const old = await store.keys();
    for (const entry of old.slice(0, Math.max(0, old.length - 2))) await store.delete(entry);
    await store.put(url, reply.clone());
  }
  return reply.blob();
}

const recent = new Map();
async function readJson(url, minutes = 15) {
  if (!(recent.get(url)?.at > Date.now() - minutes * 6e4)) recent.set(url, { at: Date.now(), data: await (await get(new URL(url, location))).json() });
  return recent.get(url).data;
}
// serve.py reads these two official feeds, because their servers do not let web pages in.
const monitors = () => readJson("live/air.json");
const freshWater = () => readJson("live/water.json");

const spot = (lat, lon) => `latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&timezone=Asia%2FKolkata`;
const weather = async (lat, lon) => (await readJson(`https://api.open-meteo.com/v1/forecast?${spot(lat, lon)}&current=temperature_2m,relative_humidity_2m`)).current;
const modelAir = async (lat, lon) => (await readJson(`https://air-quality-api.open-meteo.com/v1/air-quality?${spot(lat, lon)}&current=pm2_5`)).current;

// Esri keeps every published version of its high-resolution basemap since 2014.
async function closeUps() {
  const list = await (await get("https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json")).json();
  return Object.values(list).map(v => ({
    date: v.itemTitle.match(/\d{4}-\d\d-\d\d/)[0],
    tiles: v.itemURL.replace("{level}", "{z}").replace("{row}", "{y}").replace("{col}", "{x}"),
    meta: v.metadataLayerUrl,
  })).sort((a, b) => a.date.localeCompare(b.date));
}

// A release date is not a photo date, so ask when the image at this point was taken.
async function photographed(release, { lat, lng }, zoom) {
  const query = new URLSearchParams({
    f: "json", geometry: `${lng},${lat}`, geometryType: "esriGeometryPoint", inSR: 4326,
    spatialRel: "esriSpatialRelIntersects", outFields: "SRC_DATE2", returnGeometry: false,
  });
  const found = await (await get(`${release.meta}/${23 - Math.min(Math.max(Math.round(zoom), 16), 19)}/query?${query}`)).json();
  const time = found.features?.[0]?.attributes.SRC_DATE2;
  return time ? new Date(time).toISOString().slice(0, 10) : null;
}
