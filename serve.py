"""Serve the map, and read the official feeds that browsers are not allowed to fetch themselves.

python3 serve.py            needs only the standard library
"""

import csv
import datetime
import io
import json
import re
import sys
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PORT = 18765
BOX = (77.36, 12.76, 77.84, 13.24)  # west, south, east, north
PORTAL = "https://nwdp.nwic.gov.in/dataset/"
WELLS = PORTAL + ("1cbc78e5-42e2-4140-a584-ec752c994955/resource/{}/download/"
                  "karnataka_man_gw_wl_monthly_data_{}.csv")
WELLS_NOW = WELLS.format("4e393536-9a75-4ae8-a246-64a2530e16a9", "2026_2030")
RESERVOIRS = PORTAL + ("e35dc28a-6f9c-486d-b598-87a21397018e/resource/26800982-045c-41de-821d-b1ca080a79a8/"
                       "download/karnataka_man_reservoir_data.csv")
MONITORS = "https://airquality.cpcb.gov.in/caaqms/rss_feed"


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (green-time-machine)"})
    with urllib.request.urlopen(request, timeout=90) as reply:
        return reply.read().decode("utf-8-sig")


def read_wells(text):
    """{well: (lat, lon, {"2026-06": metres below ground})}. A depth of -0.05 marks a month with no reading."""
    wells = {}
    for row in csv.reader(io.StringIO(text)):
        try:
            lat, lon, depth = float(row[13]), float(row[14]), float(row[16])
            month = datetime.datetime.strptime(row[15], "%d-%m-%Y").strftime("%Y-%m")
        except (ValueError, IndexError):
            continue
        if depth > 0 and BOX[0] < lon < BOX[2] and BOX[1] < lat < BOX[3]:
            wells.setdefault(row[0].zfill(6), (lat, lon, {}))[2][month] = depth
    return wells


def read_krs(text):
    """{date: (stored water in TMC, level in feet)} for the Krishna Raja Sagara reservoir."""
    days = {}
    for row in csv.reader(io.StringIO(text)):
        if row[0] != "K.R.Sagara Dam":
            continue
        try:
            date = datetime.datetime.strptime(row[4][:10], "%d-%m-%Y").date().isoformat()
            level, capacity, stored = float(row[6]), float(row[7]), float(row[8])
        except ValueError:
            continue
        if 0 < stored <= capacity * 1.02:
            days[date] = (stored, level)
    return days


def latest_water(wells, krs):
    date = max(krs)
    return {
        "wells": {key: [lat, lon, max(months), months[max(months)]] for key, (lat, lon, months) in wells.items()},
        "krs": {"date": date, "tmc": round(krs[date][0], 2), "feet": krs[date][1]},
    }


def read_monitors(text):
    stations = []
    for station in ET.fromstring(text).iterfind(".//City[@id='Bengaluru']/Station"):
        index = station.find("Air_Quality_Index")
        if index is None or not index.get("Value", "").isdigit():
            continue
        parts = {p.get("id"): int(p.get("Avg")) for p in station.iterfind("Pollutant_Index") if p.get("Avg", "").isdigit()}
        stations.append({
            "name": re.sub(r",.*", "", station.get("id")).replace("_", " "),
            "lat": float(station.get("latitude")), "lon": float(station.get("longitude")),
            "at": datetime.datetime.strptime(station.get("lastupdate"), "%d-%m-%Y %H:%M:%S").isoformat(),
            "aqi": int(index.get("Value")), "main": index.get("Predominant_Parameter"), "parts": parts,
        })
    if not stations:
        raise ValueError("No Bengaluru monitor is reporting")
    return stations


FEEDS = {
    "/live/air.json": (600, lambda: read_monitors(fetch(MONITORS))),
    "/live/water.json": (6 * 3600, lambda: latest_water(read_wells(fetch(WELLS_NOW)), read_krs(fetch(RESERVOIRS)))),
}
kept, locks = {}, {path: threading.Lock() for path in FEEDS}


def feed(path):
    seconds, read = FEEDS[path]
    with locks[path]:
        if path not in kept or time.time() - kept[path][0] > seconds:
            kept[path] = time.time(), json.dumps(read()).encode()
        return kept[path][1]


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        if path not in FEEDS:
            return super().do_GET()
        try:
            status, body = 200, feed(path)
        except Exception as error:  # Any failure upstream should reach the page as a plain error.
            print(f"{path}: {error!r}", file=sys.stderr)
            status, body = 502, b'{"error": "The official feed did not answer"}'
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), partial(Handler, directory=str(ROOT / "viewer")))
    print(f"Open http://127.0.0.1:{PORT}/   Press Ctrl+C to stop")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
