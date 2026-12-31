"""Offline browser checks for the then and now map, the photo archive and the NASA comparison."""

import os
import unittest
from importlib.util import find_spec
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

VIEWER = Path(__file__).resolve().with_name("viewer")


@unittest.skipUnless(find_spec("playwright"), "Optional Playwright browser tests")
class BrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from playwright.sync_api import sync_playwright

        runtime = sync_playwright().start()
        cls.addClassCleanup(runtime.stop)
        cls.browser = runtime.chromium.launch(
            executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH")
        )
        cls.addClassCleanup(cls.browser.close)


class City(BrowserTest):
    """Local files are real. Every remote service is replaced or refused."""

    def open(self, passes=None, live=None):
        self.page = page = self.browser.new_page(viewport={"width": 1280, "height": 800}, reduced_motion="reduce")
        self.addCleanup(page.close)
        self.errors, self.fetched = [], []
        page.on("pageerror", lambda error: self.errors.append(str(error)))

        def serve(route):
            url = urlsplit(route.request.url)
            if url.path.startswith("/live/"):
                name = url.path.split("/")[-1]
                route.fulfill(json=live[name]) if live and name in live else route.abort()
            elif url.netloc == "localhost":
                route.fulfill(path=VIEWER / url.path.lstrip("/"))
            elif passes and url.path.endswith("/search"):
                route.fulfill(json={"features": passes})
            elif passes and "/item/bbox/" in url.path:
                self.fetched.append(parse_qs(url.query)["item"][0])
                route.fulfill(path=VIEWER / "data/2026-02-11.webp")
            else:
                route.abort()

        page.route("**/*", serve)
        page.goto("http://localhost/index.html")
        page.wait_for_selector("#panel .lead")

    def tearDown(self):
        self.assertEqual(self.errors, [])

    @staticmethod
    def scene(name, date, cloud, west=77):
        ring = [[west, 12.5], [west + 1, 12.5], [west + 1, 13.5], [west, 13.5], [west, 12.5]]
        return {"id": name, "geometry": {"type": "Polygon", "coordinates": [ring]},
                "properties": {"datetime": f"{date}T05:00:00Z", "eo:cloud_cover": cloud}}

    def test_newest_clear_pass_covers_the_city_and_cloudy_one_is_optional(self):
        self.open([self.scene("neighbour", "2026-12-30", 0, west=77.7), self.scene("cloudy", "2026-12-28", 4),
                   self.scene("clear", "2026-11-23", 0), self.scene("older", "2026-11-13", 0)])
        page = self.page
        page.get_by_text("23 Nov 2026", exact=False).wait_for()
        self.assertEqual(self.fetched, ["clear"])
        page.click("#latest")
        page.get_by_text("28 Dec 2026", exact=False).wait_for()
        self.assertEqual(self.fetched, ["clear", "cloudy"])

    def test_works_without_any_live_service(self):
        self.open()
        page = self.page
        page.get_by_text("The newest pass is not available", exact=False).wait_for()
        page.get_by_text("Live readings are not available").wait_for()
        self.assertEqual(page.inner_text("#now-year"), "2026")
        self.assertIn("206", page.inner_text(".lead .pair"))

    def test_selected_area_changes_the_numbers_and_clears(self):
        self.open()
        page = self.page
        city = page.inner_text(".lead .pair")
        page.click("#draw")
        page.mouse.move(500, 300)
        page.mouse.down()
        page.mouse.move(640, 420, steps=4)
        page.mouse.up()
        page.get_by_role("heading", name="Selected area").wait_for()
        self.assertNotEqual(page.inner_text(".lead .pair"), city)
        page.click("#draw")
        page.get_by_role("heading", name="Greater Bengaluru").wait_for()
        self.assertEqual(page.inner_text(".lead .pair"), city)

    def test_seasons_are_matched_and_early_construction_is_not_invented(self):
        self.open()
        page = self.page
        for _ in range(4):
            page.press("#then", "ArrowRight")
        page.click('[data-view="water"]')
        page.get_by_text("14 Oct 1981", exact=False).first.wait_for()
        page.wait_for_function("document.querySelector('#now-note').textContent.startsWith('29 Oct 2026')")
        page.get_by_text("Lakes cannot be measured in the 1981 image", exact=False).wait_for()
        page.click('[data-view="construction"]')
        page.wait_for_function("document.querySelector('#then-year').textContent === '1985'")
        self.assertIn("growth is counted from there, not from 1981", page.inner_text(".lead"))

    def test_street_monitors_are_read_for_the_selected_area(self):
        def monitor(name, lat, lon, aqi, dust):
            return {"name": name, "lat": lat, "lon": lon, "aqi": aqi, "main": "PM2.5",
                    "at": "2026-12-31T22:00:00", "parts": {"PM2.5": dust}}

        self.open(live={"air.json": [monitor("Hebbal", 13.029, 77.586, 40, 40), monitor("Silk Board", 12.917, 77.623, 150, 150),
                                     monitor("Peenya", 13.025, 77.508, 80, 80)]})
        page = self.page
        page.get_by_text("AQI 80").wait_for()
        page.fill("#search", "whitefield")
        page.press("#search", "Enter")
        page.get_by_text("From the Silk Board monitor, 14", exact=False).wait_for()
        # An index of 150 lies halfway between 60 and 90 micrograms.
        self.assertIn("75 µg/m³", page.inner_text(".live"))
        self.assertNotIn("null", page.inner_text("#panel"))

    def test_dust_before_the_record_is_marked_as_an_estimate(self):
        self.open()
        page = self.page
        page.press("#then", "ArrowRight")
        page.get_by_text("was probably between", exact=False).wait_for()
        years = page.evaluate("backcast([[1998, 20], [1999, 40]], {1980: 1, 1982: 5, 1991: 5, 1998: 1, 1999: 2})")
        self.assertEqual(years, [[1980, 20]])

    def test_wells_are_only_compared_with_themselves(self):
        self.open()
        change = self.page.evaluate("""() => {
          const years = (from, to, depth) => Object.fromEntries(Array.from({length: to - from + 1}, (_, i) => [from + i, depth]));
          return wellChange(whole(), {
            old: [13, 77.6, {...years(1993, 1997, 10), ...years(2021, 2025, 14)}],
            deepAndNew: [13, 77.6, years(2021, 2025, 200)],
          }, 1973, 2026);
        }""")
        self.assertEqual((change["count"], change["before"], change["after"]), (1, 10, 14))

    def test_one_click_selects_and_the_corner_resizes(self):
        self.open()
        page = self.page
        page.mouse.click(300, 420)
        page.wait_for_selector("#card:not([hidden])")
        size = page.inner_text("#card .sub")
        corner = page.locator(".grip.se").bounding_box()
        page.mouse.move(corner["x"] + 14, corner["y"] + 14)
        page.mouse.down()
        page.mouse.move(corner["x"] + 60, corner["y"] + 50, steps=5)
        page.mouse.up()
        page.wait_for_function("old => document.querySelector('#card .sub').innerText !== old", arg=size)
        page.keyboard.press("Escape")
        page.wait_for_selector("#card", state="hidden")

    def test_compare_keeps_the_first_place_beside_the_second(self):
        self.open()
        page = self.page
        for place in ("whitefield", "jayanagar"):
            page.fill("#search", place)
            page.press("#search", "Enter")
            page.wait_for_function("name => document.querySelector('#card h2')?.innerText.toLowerCase() === name", arg=place)
            if place == "whitefield":
                page.get_by_role("button", name="Compare", exact=True).click()
        self.assertIn("against Whitefield", page.inner_text("#card"))

    def test_city_image_stays_above_the_regional_one(self):
        self.open()
        page = self.page
        page.evaluate("map.setView([12.97, 77.6], 9, {animate: false})")
        page.wait_for_function("layers.now.region")
        city, region = page.evaluate("[layers.now.canvas, layers.now.region].map(c => Number(getComputedStyle(c).zIndex))")
        self.assertGreater(city, region)

    def test_outside_the_city_only_known_figures_are_shown(self):
        self.open()
        page = self.page
        page.evaluate("""() => {
          growthAnywhere = async () => ({w: 2, h: 1, years: Float32Array.of(1985, 2010), unit: 5, area: 10, end: 2015});
          around('Mysuru', 76.64, 12.3, .05);
        }""")
        page.wait_for_function("document.querySelector('#panel .lead .big')?.innerText === '2.0× larger'")
        text = page.inner_text("#card")
        self.assertIn("1985 to 2015", text)
        self.assertNotIn("Tree cover", text)

    def test_growth_is_not_counted_across_the_two_building_maps(self):
        self.open()
        result = self.page.evaluate("""() => {
          const codes = [[0, 0], [1, 1], [31, 0], [0, 1], [0, 2], [5, 9]];
          return codes.map(([settled, building]) => firstBuilt(settled, building));
        }""")
        self.assertEqual(result, [0, 1985, 2015, 1, 2017, 1989])


class Archive(BrowserTest):
    def setUp(self):
        self.page = self.browser.new_page(has_touch=True)
        self.addCleanup(self.page.close)
        self.errors = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))

        # A local HTTP origin allows WebGL texture uploads without a running server.
        def serve(route):
            url = urlsplit(route.request.url)
            path = (VIEWER / url.path.lstrip("/")).resolve()
            if url.netloc != "localhost" or not path.is_relative_to(VIEWER):
                self.errors.append(route.request.url)
                route.abort()
            else:
                route.fulfill(path=path)

        self.page.route("**/*", serve)
        self.page.goto("http://localhost/archive.html")
        self.page.wait_for_selector(".pin.current")

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def search(self, query):
        self.page.fill("#search", query)
        self.page.press("#search", "Enter")

    def test_search_and_timeline_distinguish_events_from_photos(self):
        page = self.page
        self.search("Whitefield 2023")
        self.assertEqual(page.inner_text("#location"), "Whitefield Metro")
        self.assertFalse(page.is_visible("#enter"))
        page.press("#year", "ArrowRight")
        self.assertEqual(page.inner_text("#stamp"), "2025")
        self.assertTrue(page.is_disabled("#next"))
        page.click("#play")
        self.assertEqual(page.inner_text("#stamp"), "1537")
        page.click("#enter")
        page.wait_for_selector("#flat")
        self.assertIn("2012", page.inner_text("#caption"))
        self.assertEqual(page.get_attribute("#play", "aria-label"), "Play history")
        start = page.locator("#flat").bounding_box()["x"]
        page.keyboard.press("ArrowRight")
        self.assertLess(page.locator("#flat").bounding_box()["x"], start)
        page.keyboard.press("Escape")
        self.assertEqual(page.inner_text("#stamp"), "1537")

    def test_phone_drag_photo_pin_then_tap_and_find_nearby_history(self):
        page = self.page
        page.set_viewport_size({"width": 390, "height": 802})
        pin = page.locator(".pin.current")
        pin.tap(trial=True)
        box = pin.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x + 60, y + 20, steps=4)
        page.mouse.up()
        pin.tap(trial=True)
        self.assertFalse(page.is_visible("#viewer"))
        self.assertAlmostEqual(pin.bounding_box()["x"], box["x"] + 60, delta=1)
        pin.tap()
        self.assertIn("1890", page.inner_text("#caption"))
        page.tap("#exit")
        self.search("ಇಂದಿರಾನಗರ")
        self.assertEqual(page.inner_text("#location"), "Indiranagar")
        self.assertFalse(page.is_visible("#cite"))
        page.tap("#more button:first-child")
        self.assertTrue(page.is_visible("#cite"))
        self.assertEqual(page.evaluate("document.body.scrollWidth"), 390)

    def test_domlur_viewpoint_and_gallery(self):
        page = self.page
        page.click("#sphere")
        link = urlsplit(page.get_attribute("#street", "href"))
        self.assertEqual(parse_qs(link.query)["viewpoint"], ["12.965461,77.637844"])
        page.wait_for_selector("#sphere-view:visible, #flat:visible")
        if page.is_visible("#sphere-view"):
            sphere = page.locator("#sphere-view")
            before = sphere.screenshot()
            page.mouse.move(860, 340)
            page.mouse.down()
            page.mouse.move(360, 340, steps=5)
            page.mouse.up()
            self.assertNotEqual(sphere.screenshot(), before)
        else:
            self.assertIn("Flat panorama", page.inner_text("#instructions"))
        page.click("#forward")
        page.wait_for_selector("#flat")
        self.assertIn("Vidhana Soudha", page.inner_text("#caption"))
        self.assertFalse(page.is_visible("#sphere-view"))
        page.click("#exit")
        self.assertEqual(page.inner_text("#stamp"), "1956")


class Viewer(BrowserTest):
    def setUp(self):
        self.page = self.browser.new_page()
        self.addCleanup(self.page.close)
        self.requests = []

        def intercept(route):
            self.requests.append(parse_qs(urlsplit(route.request.url).query))
            route.fulfill(content_type="image/png", body=self.response)

        self.response = self.page.evaluate("""() => {
          const canvas = document.createElement("canvas");
          return atob(canvas.toDataURL().split(",")[1]);
        }""").encode("latin1")
        self.page.route("https://**/*", intercept)
        self.page.goto((VIEWER / "compare.html").as_uri())
        self.page.wait_for_selector('#map[aria-busy="false"] img')

    def test_drag_split_and_play_selected_years_offline(self):
        page = self.page
        bounds = page.locator("#map").bounding_box()
        y = bounds["y"] + bounds["height"] / 2
        page.mouse.move(bounds["width"] / 2, y)
        page.mouse.down()
        page.mouse.move(bounds["width"] / 4, y)
        page.mouse.up()
        self.assertEqual(page.get_attribute("#divider", "aria-valuenow"), "25")
        page.select_option("#from", "2023")
        page.wait_for_selector('#date-a[datetime="2023-02-17"]')
        page.click("#play")
        page.wait_for_selector('#date-b[datetime="2024-02-07"]')
        page.wait_for_selector('#date-b[datetime="2025-02-06"]')
        self.assertEqual(page.get_attribute("#date-a", "datetime"), "2023-02-17")
        self.assertEqual(self.requests, [])

    def test_custom_bounds_leap_year_and_empty_imagery(self):
        page = self.page
        page.click("#ndvi")
        page.select_option("#month", "3")
        page.click("#location")
        page.fill("#lat", "-12.5")
        page.fill("#lon", "25")
        page.click("#custom button")
        self.assertEqual(self.requests, [])
        page.click("#load")
        page.get_by_text("No visible imagery", exact=False).wait_for()
        self.assertEqual(sorted(q["TIME"][0] for q in self.requests), ["2020-03-05", "2025-03-06"])
        self.assertEqual({q["BBOX"][0] for q in self.requests},
                         {"24.7800,-12.7200,25.2200,-12.2800"})
        self.assertFalse(page.is_visible("#pan"))
        page.click("#restore")
        page.wait_for_selector('#date-b[datetime="2025-02-06"]')
        self.assertTrue(page.is_visible("#pan"))

    def test_lowest_cloud_cover_then_earliest_pass(self):
        def catalog(route):
            year = parse_qs(urlsplit(route.request.url).query)["temporal"][0][:4]
            entries = [
                {"time_start": f"{year}-04-{day}T05:00:00Z", "cloud_cover": cover}
                for day, cover in [("01", None), ("02", "10"), ("14", "2"), ("09", "2")]
            ]
            route.fulfill(json={"feed": {"entry": entries}})

        self.page.route("https://cmr.earthdata.nasa.gov/**", catalog)
        self.response = self.page.locator("#map").screenshot()
        self.page.select_option("#month", "4")
        self.page.click("#load")
        self.page.wait_for_selector('#date-b[datetime="2025-04-09"]')
        self.assertEqual(sorted(q["TIME"][0] for q in self.requests), ["2020-04-09", "2025-04-09"])
