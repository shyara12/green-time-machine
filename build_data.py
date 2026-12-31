"""Rebuild viewer/data from open sources. No account or API key is needed.

pip install rasterio h5py fsspec aiohttp truststore requests pillow numpy
python build_data.py [frames|built|air|people|climate|haze|trees|water|region|skyline ...]
"""

import datetime
import io
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
import truststore
from PIL import Image

from serve import BOX, RESERVOIRS, WELLS, WELLS_NOW, latest_water, read_krs, read_wells

truststore.inject_into_ssl()  # honour certificates installed in the operating system
web = requests.Session()
web.mount("https://", requests.adapters.HTTPAdapter(max_retries=requests.adapters.Retry(
    total=6, backoff_factor=2, status_forcelist=(429, 500, 502, 503, 504))))

OUT = Path(__file__).resolve().with_name("viewer") / "data"
SIZE = 1600  # about 33 m per pixel
STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/collections/{}/items/{}"
SIGN = "https://planetarycomputer.microsoft.com/api/sas/v1/sign"

# One clear scene a year, February where possible. October 1981 is the only
# pass that year to cover the city, so October 2026 is kept to match its season.
SCENES = """
LM01_L1TP_154051_19721111_02_T2 LM01_L1TP_154051_19730227_02_T2 LM02_L1TP_154051_19750226_02_T2
LM02_L1TP_154051_19761205_02_T2 LM02_L1TP_154051_19770305_02_T2 
LM03_L1TP_155051_19811014_02_T2
LT05_L2SP_144051_19880119_02_T1 LT05_L2SP_144051_19890222_02_T1
LT05_L2SP_144051_19910212_02_T1 LT05_L2SP_144051_19920130_02_T1 LT05_L2SP_144051_19930217_02_T1
LT05_L2SP_144051_19940220_02_T1 LT05_L2SP_144051_19950223_02_T1 LT05_L2SP_144051_19961108_02_T1
LT05_L2SP_144051_19970316_02_T1 LT05_L2SP_144051_19980114_02_T1 LT05_L2SP_144051_19990218_02_T1
LE07_L2SP_144051_20000316_02_T1 LE07_L2SP_144051_20010303_02_T1 LE07_L2SP_144051_20020218_02_T1
LE07_L2SP_144051_20030309_02_T1 LT05_L2SP_144051_20040303_02_T1 LT05_L2SP_144051_20050218_02_T1
LT05_L2SP_144051_20060205_02_T1 LT05_L2SP_144051_20070224_02_T1 LT05_L2SP_144051_20090213_02_T1
LT05_L2SP_144051_20100216_02_T1 LT05_L2SP_144051_20110307_02_T1
LC08_L2SP_144051_20130413_02_T1 LC08_L2SP_144051_20140211_02_T1 LC08_L2SP_144051_20150214_02_T1
S2A_MSIL2A_20160130T052442_R019_T43PGQ_20210528T000958
S2A_MSIL2A_20170223T050811_R019_T43PGQ_20210208T160634
S2A_MSIL2A_20180218T050851_R019_T43PGQ_20201013T223625
S2A_MSIL2A_20190213T050921_R019_T43PGQ_20201007T162011
S2B_MSIL2A_20200213T050919_R019_T43PGQ_20201001T215628
S2B_MSIL2A_20210207T050959_R019_T43PGQ_20210207T144926
S2A_MSIL2A_20220227T050751_R019_T43PGQ_20220302T161554
S2B_MSIL2A_20230217T050859_R019_T43PGQ_20230217T213108
S2B_MSIL2A_20240222T050829_R019_T43PGQ_20240222T101916
S2B_MSIL2A_20250216T050809_R019_T43PGQ_20250216T073441
S2B_MSIL2A_20260211T050839_R019_T43PGQ_20260211T085923
S2B_MSIL2A_20261029T050929_R019_T43PGQ_20261029T105708
""".split()


LANDSAT_1973 = (1.37, 1.28, 1.81)  # display only, see scene()

# Mysuru to Kolar at about 100 m, for five periods. Later scenes only fill what earlier ones leave empty.
REGION = (76.4, 12.0, 79.0, 13.95)
REGION_SIZE = (2600, 1950)
PERIODS = {
    1973: ("landsat-c2-l1", "1973-01-20/1973-02-28", 3, None),
    1992: ("landsat-c2-l2", "1991-12-15/1992-03-31", 6, "landsat-5"),
    2001: ("landsat-c2-l2", "2000-12-15/2001-03-31", 6, "landsat-7"),
    2014: ("landsat-c2-l2", "2014-01-10/2014-03-20", 6, "landsat-8"),
    2026: ("sentinel-2-l2a", "2026-01-25/2026-03-08", 1, None),
}


def signed(href):
    return web.get(SIGN, params={"href": href}, timeout=60).json()["href"]


def warp(href, method, box=BOX, size=(SIZE, SIZE), **options):
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_bounds
    from rasterio.vrt import WarpedVRT

    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY=5,
                      GDAL_HTTP_RETRY_DELAY=2), rasterio.open(signed(href), **options) as src:
        with WarpedVRT(src, crs="EPSG:4326", transform=from_bounds(*box, *size),
                       width=size[0], height=size[1], resampling=Resampling[method]) as vrt:
            return vrt.read(1)


def classify(nir, red, green, invalid):
    """0 other, 1 green vegetation, 2 open water, 3 cloud or no data. viewer.js uses the same rule."""
    ndvi = (nir - red) / np.maximum(nir + red, 1e-6)
    ndwi = (green - nir) / np.maximum(green + nir, 1e-6)
    result = np.where(ndvi > .4, 1, 0).astype("uint8")
    result[(ndwi > .05) & (nir < .15)] = 2
    result[invalid] = 3
    return result


def scene(name):
    kind = name[:2]
    collection = {"LM": "landsat-c2-l1", "S2": "sentinel-2-l2a"}.get(kind, "landsat-c2-l2")
    item = web.get(STAC.format(collection, name), timeout=60).json()
    assets = item["assets"]
    date = item["properties"]["datetime"][:10]
    keys = ["B08", "B04", "B03"] if kind == "S2" else ["nir08", "red", "green"]
    raw = np.stack([warp(assets[k]["href"], "average" if kind == "S2" else "bilinear")
                    for k in keys]).astype("float32")
    invalid = (raw == 0).any(0)
    raw_counts = raw.copy()
    if kind == "LM":
        meta = web.get(signed(assets["mtl.json"]["href"]), timeout=60).json()
        meta = {k: v for group in meta["LANDSAT_METADATA_FILE"].values() for k, v in group.items()}
        sun = np.sin(np.radians(float(meta["SUN_ELEVATION"])))
        for i, key in enumerate(keys):
            band = assets[key]["eo:bands"][0]["name"][1:]
            raw[i] = (raw[i] * float(meta[f"REFLECTANCE_MULT_BAND_{band}"])
                      + float(meta[f"REFLECTANCE_ADD_BAND_{band}"])) / sun
            # These scenes have no surface correction: remove haze using the darkest pixels.
            raw[i] -= max(0, np.percentile(raw[i][~invalid], .1) - .01)
        invalid |= (raw[2] > .3) & (raw[1] > .3)
        # Bands end at slightly different places along the edge of a pass, which looks like water.
        gap = (raw_counts == 0).any(0)
        for axis in (0, 1):
            gap = np.any([np.roll(gap, shift, axis) for shift in range(-4, 5)], axis=0)
        invalid |= gap
    elif kind == "S2":
        raw = (raw - (1000 if item["properties"]["s2:processing_baseline"] >= "04.00" else 0)) / 1e4
        invalid |= np.isin(warp(assets["SCL"]["href"], "nearest"), [0, 1, 3, 8, 9, 10])
    else:
        raw = raw * 2.75e-5 - .2
        invalid |= (warp(assets["qa_pixel"]["href"], "nearest") & 0b11011) > 0
    raw = raw.clip(0, .6)
    mask = classify(*raw, invalid)
    Image.fromarray(mask).save(OUT / f"{date}.png", optimize=True)
    if kind == "LM":  # For display only: match February 1973 to the corrected scene of February 1989.
        raw = (raw * np.array(LANDSAT_1973, "float32")[:, None, None]).clip(0, .6)
    pixels = (np.sqrt(raw / .6) * 255).round().astype("uint8").transpose(1, 2, 0)
    Image.fromarray(pixels).save(OUT / f"{date}.webp", quality=82, method=6)
    print(date, name, "invalid %.1f%%" % (invalid.mean() * 100), flush=True)
    return {"date": date, "id": name, "sensor": "Sentinel-2" if kind == "S2" else f"Landsat {int(name[2:4])}",
            "metres": {"LM": 60, "S2": 10}.get(kind, 30)}


def frames():
    for old in [*OUT.glob("*-*.webp"), *OUT.glob("*-*.png")]:
        old.unlink()
    with ThreadPoolExecutor(6) as pool:
        return sorted(pool.map(scene, SCENES), key=lambda s: s["date"])


def region():
    search = "https://planetarycomputer.microsoft.com/api/stac/v1/search"

    def reflectance(item):
        assets, props, kind = item["assets"], item["properties"], item["id"][:2]
        keys = ["B08", "B04", "B03"] if kind == "S2" else ["nir08", "red", "green"]
        coarse = {"overview_level": 2} if kind == "S2" else {}  # Sentinel-2 at 80 m
        raw = np.stack([warp(assets[k]["href"], "average", REGION, REGION_SIZE, **coarse) for k in keys]).astype("float32")
        empty = (raw == 0).any(0)
        if empty.all():
            return raw, empty
        if kind == "LM":
            meta = web.get(signed(assets["mtl.json"]["href"]), timeout=60).json()
            meta = {k: v for group in meta["LANDSAT_METADATA_FILE"].values() for k, v in group.items()}
            for i, key in enumerate(keys):
                band = assets[key]["eo:bands"][0]["name"][1:]
                raw[i] = (raw[i] * float(meta[f"REFLECTANCE_MULT_BAND_{band}"])
                          + float(meta[f"REFLECTANCE_ADD_BAND_{band}"])) / np.sin(np.radians(float(meta["SUN_ELEVATION"])))
                raw[i] = (raw[i] - max(0, np.percentile(raw[i][~empty], .1) - .01)) * LANDSAT_1973[i]
            for axis in (0, 1):
                empty = np.any([np.roll(empty, shift, axis) for shift in range(-3, 4)], axis=0)
        elif kind == "S2":
            raw = (raw - (1000 if props["s2:processing_baseline"] >= "04.00" else 0)) / 1e4
        else:
            raw = raw * 2.75e-5 - .2
        return raw.clip(0, .6), empty

    periods = {}
    for year, (collection, dates, cloud, platform) in PERIODS.items():
        query = {"eo:cloud_cover": {"lt": cloud}}
        if platform:
            query["platform"] = {"eq": platform}
        found = web.post(search, timeout=90, json={"collections": [collection], "bbox": REGION, "datetime": dates,
                                                   "limit": 250, "query": query}).json()["features"]
        found.sort(key=lambda f: (f["properties"]["eo:cloud_cover"] > .5, f["properties"].get("s2:nodata_pixel_percentage", 0) > 20,
                                  f["properties"]["datetime"]))
        picture, empty, used = np.zeros((3, *REGION_SIZE[::-1]), "float32"), np.ones(REGION_SIZE[::-1], bool), []
        # Each tile or path adds only a little after its first two clear scenes.
        count, chosen = {}, []
        for item in found:
            key = item["properties"].get("s2:mgrs_tile") or item["id"][10:16]
            count[key] = count.get(key, 0) + 1
            if count[key] <= 2:
                chosen.append(item)
        with ThreadPoolExecutor(6) as pool:
            for item, (raw, gap) in zip(chosen, pool.map(reflectance, chosen)):
                new = empty & ~gap
                if new.mean() < .001:
                    continue
                shared = ~empty & ~gap
                if shared.sum() > 5000:  # Level neighbouring passes so their joins do not show.
                    raw *= (np.median(picture[:, shared], 1) / np.maximum(np.median(raw[:, shared], 1), 1e-3)).clip(.75, 1.33)[:, None, None]
                picture[:, new] = raw[:, new]
                empty &= gap
                used.append(item["properties"]["datetime"][:10])
        pixels = (np.sqrt(picture.clip(0, .6) / .6) * 255).round().astype("uint8").transpose(1, 2, 0)
        pixels[empty] = 0
        Image.fromarray(pixels).save(OUT / f"region-{year}.webp", quality=72, method=6)
        periods[year] = [min(used), max(used)]
        print(year, len(used), "scenes, empty %.1f%%" % (empty.mean() * 100), flush=True)
    return {"box": REGION, "size": REGION_SIZE, "periods": periods}


def built():
    """Red: year first settled, 1985-2015 (1-31). Green: half-year a building first appears, July 2016 on (1-20).

    The first maps settled land at 30 m, the second individual buildings at 10 m, so their areas
    cannot be subtracted. The server also inflates buildings when zoomed out: sample them at full size.
    """
    def layer(name, detail):
        side = SIZE * detail
        reply = web.get("https://geoservice.dlr.de/eoc/land/wms", timeout=300, params={
            "service": "WMS", "version": "1.1.1", "request": "GetMap", "layers": name, "styles": "",
            "srs": "EPSG:4326", "bbox": ",".join(map(str, BOX)), "width": side, "height": side,
            "format": "image/png", "transparent": "true"})
        reply.raise_for_status()
        pixels = np.array(Image.open(io.BytesIO(reply.content)).convert("RGBA"))[detail // 2::detail, detail // 2::detail]
        legend = web.get("https://geoservice.dlr.de/eoc/land/wms", timeout=60, params={
            "service": "WMS", "version": "1.3.0", "request": "GetLegendGraphic", "format": "image/png",
            "width": 20, "height": 20, "layer": name})
        column = np.array(Image.open(io.BytesIO(legend.content)).convert("RGB"))[34::23, 10]
        code = np.zeros((SIZE, SIZE), "uint8")
        for i, colour in enumerate(column):
            code[(pixels[..., :3] == colour).all(-1) & (pixels[..., 3] == 255)] = i + 1
        assert ((pixels[..., 3] == 255) == (code > 0)).all(), f"{name}: legend has changed"
        return code, len(column)
    settled, years = layer("WSF_Evolution", 1)
    buildings, halves = layer("WSF_TRACKER", 3)
    assert years == 31, years
    Image.fromarray(np.dstack([settled, buildings, np.zeros_like(buildings)])).save(OUT / "built.png", optimize=True)
    return {"halves": halves}


def window(lats, lons):
    y = np.flatnonzero((lats > BOX[1]) & (lats < BOX[3]))
    x = np.flatnonzero((lons > BOX[0]) & (lons < BOX[2]))
    return slice(y[0], y[-1] + 1), slice(x[0], x[-1] + 1)


def grid(lats, lons, values):
    order = slice(None, None, -1) if lats[0] < lats[-1] else slice(None)
    return {"north": round(float(lats.max()), 5), "west": round(float(lons.min()), 5),
            "step": round(abs(float(lats[1] - lats[0])), 7), "rows": len(lats), "cols": len(lons),
            "years": {k: v[order].ravel().tolist() for k, v in values.items()}}


def air():
    import fsspec
    import h5py

    base = "https://s3.us-west-2.amazonaws.com/v6.pm25.global/V6.02.02/AS/Annual/V6GL02.02.CNNPM25.AS."

    def year(y, tries=4):
        try:
            with fsspec.open(f"{base}{y}01-{y}12.nc", block_size=2**20, cache_type="blockcache").open() as f:
                with h5py.File(f) as h:
                    lats, lons = h["lat"][:], h["lon"][:]
                    rows, cols = window(lats, lons)
                    return y, lats[rows], lons[cols], np.round(h["PM25"][rows, cols].astype(float), 1)
        except Exception:
            if not tries:
                raise
            return year(y, tries - 1)
    data = [year(y) for y in range(1998, 2023)]
    return grid(data[0][1], data[0][2], {y: v for y, _, _, v in data})


def people():
    import rasterio
    from rasterio.windows import from_bounds

    # Two releases that must not be joined. The older one reaches back to 2000 and its city total sits near the
    # census, but it places people badly: 479 per km2 in Whitefield, 40,911 in Peenya. The newer one places them
    # by building, from 2015, with a city total about a third lower in 2020.
    base = "https://data.worldpop.org/GIS/Population/"
    older = base + "Global_2000_2020_1km_UNadj/{0}/IND/ind_ppp_{0}_1km_Aggregated_UNadj.tif"
    newer = base + "Global_2015_2030/R2025A/{0}/IND/v1/1km_ua/constrained/ind_pop_{0}_CN_1km_R2025A_UA_v1.tif"

    def year(job):
        y, url = job[0], job[1].format(job[0])
        reply = web.get(url, timeout=300)
        reply.raise_for_status()
        with rasterio.MemoryFile(reply.content) as memory, memory.open() as src:
            w = from_bounds(*BOX, src.transform).round_offsets().round_lengths()
            t = src.window_transform(w)
            v = src.read(1, window=w).astype(float)
            v[v < 0] = 0
            return y, t.f + (np.arange(v.shape[0]) + .5) * t.e, t.c + (np.arange(v.shape[1]) + .5) * t.a, v.round().astype(int)
    with ThreadPoolExecutor(4) as pool:
        old = list(pool.map(year, [(y, older) for y in range(2000, 2021)]))
        new = list(pool.map(year, [(y, newer) for y in range(2015, 2027)]))
    return {"city": {y: int(v.sum()) for y, _, _, v in old},
            "local": grid(new[0][1], new[0][2], {y: v for y, _, _, v in new})}


def climate():
    reply = web.get("https://archive-api.open-meteo.com/v1/archive", timeout=120, params={
        "latitude": 12.97, "longitude": 77.59, "start_date": "1972-01-01", "end_date": "2025-12-31",
        "daily": "temperature_2m_max,precipitation_sum", "models": "era5", "timezone": "Asia/Kolkata"})
    reply.raise_for_status()
    daily = reply.json()["daily"]
    years = np.array([int(t[:4]) for t in daily["time"]])
    heat, rain = (np.array(daily[k], float) for k in ("temperature_2m_max", "precipitation_sum"))
    return {int(y): [round(rain[years == y].sum()), round(heat[years == y].mean(), 2)] for y in np.unique(years)}


def haze():
    """Yearly mean aerosol optical depth from NASA MERRA-2, read back from the colours of its public map."""
    layer = "MERRA2_Total_Aerosol_Optical_Thickness_550nm_Extinction_Monthly"
    legend = web.get(f"https://gibs.earthdata.nasa.gov/colormaps/v1.3/{layer}.xml", timeout=60).text
    value = {}
    for entry in re.findall(r"<ColorMapEntry ([^>]*)/>", legend):
        fields = dict(re.findall(r'(\w+)="([^"]*)"', entry))
        limits = [float(v) for v in re.findall(r"\d+\.?\d*(?:[eE][-+]?\d+)?", fields.get("value", ""))]
        if limits and fields.get("nodata") != "true":
            value[tuple(map(int, fields["rgb"].split(",")))] = sum(limits) / len(limits)

    def month(when):
        reply = web.get("https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi", timeout=60, params={
            "SERVICE": "WMS", "REQUEST": "GetMap", "VERSION": "1.1.1", "LAYERS": layer, "STYLES": "",
            "SRS": "EPSG:4326", "BBOX": "77.45,12.85,77.75,13.15", "WIDTH": 9, "HEIGHT": 9,
            "FORMAT": "image/png", "TIME": "%d-%02d-01" % when})
        reply.raise_for_status()
        pixels = np.array(Image.open(io.BytesIO(reply.content)).convert("RGB")).reshape(-1, 3)
        return float(np.mean([value[tuple(map(int, p))] for p in pixels]))
    years = range(1980, 2026)
    with ThreadPoolExecutor(12) as pool:
        months = list(pool.map(month, [(y, m) for y in years for m in range(1, 13)]))
    return {y: round(float(np.mean(months[i * 12:i * 12 + 12])), 4) for i, y in enumerate(years)}


def trees():
    """canopy.png: percent of each 66 m cell under trees of 3 m or more, from 1 m imagery of 2018-2020.
    groves.png: one bit for each of 2000, 2005, 2010, 2015 and 2020 where a 30 m pixel is mostly trees.
    """
    import rasterio
    from rasterio.warp import transform_bounds
    from rasterio.windows import Window, from_bounds

    side, west, south, east, north = SIZE // 2, *BOX
    left, bottom, right, top = transform_bounds("EPSG:4326", "EPSG:3857", *BOX)
    base = "/vsicurl/https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/{}.tif"
    jobs = []
    for tile in ("123303310", "123303312"):
        with rasterio.open(base.format(tile)) as src:
            b = src.bounds
            w = from_bounds(max(left, b.left), max(bottom, b.bottom), min(right, b.right), min(top, b.top),
                            src.transform).round_offsets().round_lengths()
        x1, y1 = w.col_off + w.width, w.row_off + w.height
        jobs += [(tile, Window(x, y, min(8192, x1 - x), min(2048, y1 - y)))
                 for y in range(int(w.row_off), int(y1), 2048) for x in range(int(w.col_off), int(x1), 8192)]

    def count(job):
        tile, w = job
        with rasterio.open(base.format(tile)) as src:
            height, t = src.read(1, window=w), src.window_transform(w)
        lon = np.degrees((t.c + (np.arange(height.shape[1]) + .5) * t.a) / 6378137)
        lat = np.degrees(2 * np.arctan(np.exp((t.f + (np.arange(height.shape[0]) + .5) * t.e) / 6378137)) - np.pi / 2)
        col = np.floor((lon - west) / (east - west) * side).astype(int)
        row = np.floor((north - lat) / (north - south) * side).astype(int)
        rows, cols = (row >= 0) & (row < side), (col >= 0) & (col < side)
        height = height[rows][:, cols]
        cell = (row[rows][:, None] * side + col[cols][None, :]).ravel()
        seen = height != 255
        return (np.bincount(cell, (seen & (height >= 3)).ravel(), side * side), np.bincount(cell, seen.ravel(), side * side))
    tall, seen = np.zeros(side * side), np.zeros(side * side)
    with ThreadPoolExecutor(8) as pool:
        for a, b in pool.map(count, jobs):
            tall += a
            seen += b
    canopy = (tall / np.maximum(seen, 1) * 100).round().astype("uint8").reshape(side, side)
    Image.fromarray(canopy).save(OUT / "canopy.png", optimize=True)

    bits = np.zeros((SIZE, SIZE), "uint8")
    for i, year in enumerate((2000, 2005, 2010, 2015, 2020)):
        with rasterio.open("/vsicurl/https://storage.googleapis.com/earthenginepartners-hansen/GLCLU2000-2020/v2/"
                           f"{year}/20N_070E.tif") as src:
            code = src.read(1, window=from_bounds(*BOX, src.transform))
        pick = ((np.arange(SIZE) + .5) * len(code) / SIZE).astype(int)
        code = code[np.ix_(pick, pick)]
        # Codes 25-96 and 125-196 give tree height of 3 m or more, on dry land and wetland.
        bits |= ((((code >= 25) & (code <= 96)) | ((code >= 125) & (code <= 196))).astype("uint8") << i)
    Image.fromarray(bits).save(OUT / "groves.png", optimize=True)
    return {"years": [2000, 2005, 2010, 2015, 2020]}


def water():
    """Yearly mean depth of each well with at least six monthly readings, and daily storage at KRS."""
    history = {}
    for key, span in (("00ee62df-76d2-4431-85dd-a5da3bfc36f0", "1971_2020"), ("ac075bf0-3894-4387-89c7-ae242f2cb060", "2021_2025")):
        reply = web.get(WELLS.format(key, span), timeout=300, headers={"User-Agent": "Mozilla/5.0"})
        reply.raise_for_status()
        for well, (lat, lon, months) in read_wells(reply.content.decode("utf-8-sig")).items():
            history.setdefault(well, (lat, lon, {}))[2].update(months)
    wells = {}
    for well, (lat, lon, months) in sorted(history.items()):
        years = {}
        for month, depth in months.items():
            years.setdefault(month[:4], []).append(depth)
        wells[well] = [lat, lon, {y: round(sum(v) / len(v), 1) for y, v in sorted(years.items()) if len(v) >= 6}]
    now, dams = (web.get(u, timeout=300, headers={"User-Agent": "Mozilla/5.0"}) for u in (WELLS_NOW, RESERVOIRS))
    for reply in (now, dams):
        reply.raise_for_status()
    krs = read_krs(dams.content.decode("utf-8-sig"))
    first, last = (datetime.date.fromisoformat(f(krs)) for f in (min, max))
    days = [(first + datetime.timedelta(d)).isoformat() for d in range((last - first).days + 1)]
    return {"wells": wells, "krs": {"start": days[0], "full": 49.45, "tmc": [round(krs[d][0], 1) if d in krs else None for d in days]},
            "latest": latest_water(read_wells(now.content.decode("utf-8-sig")), krs)}


def skyline():
    """skyline.png: 480 cells a side, 2016 above 2023. Red: tallest building patch in half metres. Green: percent of land under buildings."""
    import rasterio
    from rasterio.warp import transform, transform_bounds

    side, west, south, east, north = 480, *BOX
    store = "https://storage.googleapis.com/open-buildings-temporal-data/"
    left, bottom, right, top = transform_bounds("EPSG:4326", "EPSG:32643", *BOX)
    layers = []
    for year in (2016, 2023):
        index = web.get(f"{store}v1/manifests/3b_EPSG_32643_{year}_06_30.json", timeout=120).json()
        tiles = []
        for source in index["tilesets"][0]["sources"]:
            t, d = source["affineTransform"], source["dimensions"]
            x, y = t["translateX"], t["translateY"]
            if x < right and x + d["width"] * t["scaleX"] > left and y > bottom and y + d["height"] * t["scaleY"] < top:
                tiles.append(index["uriPrefix"].replace("gs://open-buildings-temporal-data/", store) + source["uris"][0])

        def read(url):
            with rasterio.Env(GDAL_HTTP_MAX_RETRY=6, GDAL_HTTP_RETRY_DELAY=2), rasterio.open("/vsicurl/" + url) as src:
                _, height, presence = src.read(out_shape=(3, 781, 781))  # about 16 m
                t = src.transform * src.transform.scale(src.width / 781, src.height / 781)
            cols, rows = np.meshgrid(np.arange(781) + .5, np.arange(781) + .5)
            lon, lat = transform("EPSG:32643", "EPSG:4326", (t.c + cols * t.a).ravel(), (t.f + rows * t.e).ravel())
            col = np.floor((np.array(lon) - west) / (east - west) * side).astype(int)
            row = np.floor((north - np.array(lat)) / (north - south) * side).astype(int)
            ok = (col >= 0) & (col < side) & (row >= 0) & (row < side) & (height.ravel() >= 0)
            return row[ok] * side + col[ok], height.ravel()[ok], presence.ravel()[ok]
        tall, share, seen = np.zeros(side * side), np.zeros(side * side), np.zeros(side * side)
        with ThreadPoolExecutor(8) as pool:
            for cell, height, presence in pool.map(read, tiles):
                there = presence > .34  # the threshold its authors suggest for counting a building
                np.maximum.at(tall, cell[there], height[there])
                share += np.bincount(cell[there], minlength=side * side)
                seen += np.bincount(cell, minlength=side * side)
        print(year, len(tiles), "tiles, empty cells", int((seen == 0).sum()), "tallest", round(tall.max(), 1), flush=True)
        layers.append(np.dstack([(tall * 2).clip(0, 255).round(), share / np.maximum(seen, 1) * 100, np.zeros(side * side)]).reshape(side, side, 3))
    Image.fromarray(np.vstack(layers).round().astype("uint8")).save(OUT / "skyline.png", optimize=True)
    return {"side": side, "years": [2016, 2023]}


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    path = OUT / "city.json"
    city = json.loads(path.read_text()) if path.exists() else {"box": BOX, "size": SIZE}
    for part in sys.argv[1:] or ["frames", "built", "air", "people", "climate", "haze", "trees", "water", "region", "skyline"]:
        city[part] = globals()[part]()
        path.write_text(json.dumps(city, separators=(",", ":")) + "\n")
        print("wrote", part, flush=True)
