"use strict";

const bengaluru = { name: "Bengaluru, India", lat: 12.9716, lon: 77.5946 };
const februaryPasses = {
  2020: "2020-02-03", 2021: "2021-02-07", 2022: "2022-02-27",
  2023: "2023-02-17", 2024: "2024-02-07", 2025: "2025-02-06",
};
const span = 0.44;
const products = {
  satellite: {
    layer: "HLS_S30_Nadir_BRDF_Adjusted_Reflectance",
    credit: "Sentinel-2 HLS · 30 m", size: 1536,
  },
  ndvi: {
    layer: "MODIS_Terra_L3_NDVI_16Day",
    credit: "Terra MODIS · 250 m", size: 256,
  },
};

function isLocal({ lat, lon }, month, year) {
  return lat === bengaluru.lat && lon === bengaluru.lon && month === 2 && year in februaryPasses;
}

function compositeStart(year, month) {
  // Terra composites restart on day 1 of each year, including leap years.
  const first = Date.UTC(year, 0, 1);
  const period = 16 * 86400000;
  const index = Math.ceil((Date.UTC(year, month - 1, 1) - first) / period);
  return new Date(first + index * period).toISOString().slice(0, 10);
}

async function request(endpoint, parameters, signal) {
  const response = await fetch(`${endpoint}?${new URLSearchParams(parameters)}`, {
    signal, credentials: "omit",
  });
  if (!response.ok) throw new Error(`NASA returned HTTP ${response.status}.`);
  return response;
}

async function satelliteDate({ lat, lon }, year, month, signal) {
  const start = `${year}-${String(month).padStart(2, "0")}`;
  const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  const response = await request("https://cmr.earthdata.nasa.gov/search/granules.json", {
    short_name: "HLSS30", version: "2.0", point: `${lon},${lat}`,
    temporal: `${start}-01T00:00:00Z,${last}T23:59:59Z`, page_size: 100, sort_key: "cloud_cover",
  }, signal);
  const { feed } = await response.json();
  const passes = feed.entry.filter(pass =>
    pass.time_start.startsWith(`${start}-`) && pass.cloud_cover != null &&
    pass.cloud_cover !== "" && pass.cloud_cover >= 0 && pass.cloud_cover <= 100
  );
  if (!passes.length) throw new Error(`No Sentinel-2 pass with cloud metadata for ${start}.`);
  passes.sort((a, b) => a.cloud_cover - b.cloud_cover || a.time_start.localeCompare(b.time_start));
  return passes[0].time_start.slice(0, 10);
}

async function nasaImage({ lat, lon }, { layer, size }, date, signal) {
  const half = span / 2;
  // WMS 1.1.1 uses longitude first for EPSG:4326.
  const bounds = [lon - half, lat - half, lon + half, lat + half].map(n => n.toFixed(4));
  const response = await request("https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi", {
    SERVICE: "WMS", VERSION: "1.1.1", REQUEST: "GetMap", LAYERS: layer, STYLES: "",
    SRS: "EPSG:4326", BBOX: bounds.join(","), WIDTH: size, HEIGHT: size,
    FORMAT: "image/png", TRANSPARENT: "TRUE", TIME: date,
  }, signal);
  if (!response.headers.get("content-type")?.startsWith("image/png")) {
    throw new Error(`NASA did not return imagery for ${date}.`);
  }
  const image = new Image();
  image.src = URL.createObjectURL(await response.blob());
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(image.src);
  }
  // An empty GIBS tile can be a successful HTTP response with no visible pixels.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, size, size).data;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i]) return image;
  }
  throw new Error(`No visible imagery on ${date}.`);
}

async function scene(place, layer, month, year, signal) {
  const local = isLocal(place, month, year);
  const date = layer === "ndvi" ? compositeStart(year, month)
    : local ? februaryPasses[year] : await satelliteDate(place, year, month, signal);
  let image;
  if (local) {
    image = new Image();
    image.src = `frames/${layer}-${year}.webp`;
    await image.decode();
  } else {
    image = await nasaImage(place, products[layer], date, signal);
  }
  image.alt = `${products[layer].credit} at ${place.name}, ${date}`;
  image.draggable = false;
  return { image, date };
}
