# Green Time Machine

## Then and now map

Double-click [start.command](start.command), or run `python3 serve.py` and visit
[the local map](http://127.0.0.1:18765/). No API key, install or build is needed. The page
stops working when the server does, for example after a restart: start it again.

- **Drag** the divider, or **Jump** to flip between the two dates. Move either
  handle on the timeline, or press play to run through the years.
- **Construction, Trees and Water** colour the same map by what was detected.
  The water layer also shows every official well. Hover or tap for its depth.
- **Select an area** or search a neighbourhood to recount every figure for it.
- Zoom in close on any year since 2014 for street-level imagery.
- **Click anywhere** to select a square. Its card compares the place with the city average,
  replays its growth, opens it in 3D, compares it with a second place or saves a short film.
  Drag the corners to resize it and the top bar to move it.
- **Lens** shows the old image in a circle that follows the pointer.
- **3D city** raises every block in the year its land was first built on.
- **Take the tour** visits six places. **Search** finds any place in the world.

### What is live and what is stored

| Data | Period | Source | When it is read |
|---|---|---|---|
| Newest satellite pass | Last clear day, plus the latest with some cloud | Sentinel-2 | Live |
| Air quality index | Last 24 hours, street monitors | Central Pollution Control Board | Live |
| Temperature, humidity | Current hour, modelled | Open-Meteo | Live |
| Depth to water in wells | 1989 to 2026, monthly at best | National Water Data Portal | Stored, newest live |
| KRS reservoir storage | 1990 to 2026, daily | National Water Data Portal | Stored, newest live |
| Street-level close-ups | 2014 on | Esri World Imagery Wayback | Live |
| One satellite scene a year | 1972 to 2026, with gaps | Landsat, Sentinel-2 | Stored |
| Mysuru to Kolar, 100 m | 1973, 1992, 2001, 2014, 2026 | Landsat, Sentinel-2 | Stored |
| Rest of the world | About 1990 and 2000, then yearly from 2016 to 2025 | NASA GIBS, EOX | Live |
| Built-up land elsewhere | 1985 to 2015 | DLR World Settlement Footprint | Live |
| Building heights | 2016 and 2023 | Google Open Buildings 2.5D Temporal | Stored |
| Built-up land | 1985 to January 2026 | DLR World Settlement Footprint | Stored |
| Fine dust, PM2.5 | 1998 to 2022 | SatPM2.5 V6.GL.02.02 | Stored |
| Dust estimate | 1980 to 1997 | Derived from NASA MERRA-2 haze | Stored |
| Tree canopy over 3 m | One map, imagery of 2018 to 2020 | Meta and WRI, 1 m | Stored |
| Tree groves | 2000, 2005, 2010, 2015, 2020 | GLAD, University of Maryland, 30 m | Stored |
| Population | City 2000 to 2020, areas 2015 to 2026 | WorldPop | Stored |
| Rain and heat | 1972 to 2025 | ERA5 through Open-Meteo | Stored |

Stored files live in [viewer/data](viewer/data/). [build_data.py](build_data.py) rebuilds
all of them except `places.json`, which was exported from [atlas.js](viewer/atlas.js).
Without a connection the map still works from the stored files.

### Reading the numbers

- **No usable scene** was found for 1974, 1978 to 1980, 1982 to 1987, 1990, 2008 or 2012.
  The only 1981 pass over the city, on 14 October, missed the east side.
- **Built-up land** joins two maps that measure different things. The first marks
  settled land at 30 m until 2015. The second marks single buildings at 10 m from
  July 2016. Only buildings that appear after July 2016, outside the older footprint,
  are added, so growth since 2015 is a minimum.
- **Water** is flagged where `(green - NIR) / (green + NIR) > 0.05` and NIR < 0.15.
  Of nine dates checked, 79 to 98% of flagged pixels were water at some time in the
  JRC Global Surface Water atlas. It measures area on one day, in the scene of the
  chosen year closest to the same time of year. Lake depth is not published.
  The rule fails on the 1981 scene, so no lake figure is shown for that year.
- **Wells** are compared only with themselves, using five-year averages, because newer
  wells are often much deeper. Eleven reach back to 1993-97. The portal writes -0.05
  for months without a reading, and those are dropped.
- **Trees** come from two maps that should not be mixed. Canopy is every tree over 3 m
  at 1 m detail, but for one date. Groves are 30 m squares that are mostly trees, for
  five dates. The canopy map gives 68% for the core of the IISc campus, where IISc's
  own survey of the whole campus found 61%.
- **AQI** is India's index from street monitors. The feed gives each pollutant as an index,
  so PM2.5 is converted back to a concentration. `serve.py` reads this feed and the
  well data because their servers do not allow web pages to.
- **3D heights** are satellite estimates, drawn 14 times taller than true scale. Each block
  is about 110 m wide and as tall as the tallest part of it, sampled at 16 m. Heights before
  2016 are not known, so earlier blocks rise at their 2016 height.
- **Outside the city** only construction to 2015, live weather and rain are available.
- **Population** uses two WorldPop releases. The older has a city total near the census
  but misplaces people between neighbourhoods. The newer places them better but totals
  about a third less for the city in 2020.
- Image colours are approximate: 1970s satellites had no blue band.

### Dust before 1998

No PM2.5 record for Bengaluru before 1998 was found. This estimate starts from

    haze = dust x scattering per gram x humidity growth x depth of the hazy layer

Treating the last three as constant leaves `PM2.5 = k x haze`. Fitting 1998 to 2022 gives
k = 122 (correlation 0.87), and 16 µg/m³ for 1981.

- Hiding 1998-2003 and predicting it from later years was off by 2.9 µg/m³ on average
  (root mean square), and 2.4 too high. The range shown is twice that error.
- 1982-85 and 1991-94 are left out: the El Chichón and Pinatubo eruptions put haze in the
  upper atmosphere, not in the street.
- It assumes the kind of dust and its height have not changed since 1980, which cannot
  be checked. Airport visibility since 1973 was tried as a second route and rejected: it
  does not follow the dust record where both exist (correlation -0.19).

Data terms: Landsat is public domain. Contains modified Copernicus Sentinel data
2016–2026. World Settlement Footprint © DLR. Air, rain and temperature by
[Open-Meteo](https://open-meteo.com/) (CC BY 4.0, free for non-commercial use).
[WorldPop](https://www.worldpop.org/), canopy height (Meta and WRI) and GLAD land cover are CC BY 4.0.
Well and reservoir data: National Water Data Portal, Government of India, listed as open. Place names © OpenStreetMap
contributors (ODbL). [Leaflet](viewer/vendor/LEAFLET-LICENSE) is BSD licensed.
Building heights: [Google Open Buildings](https://sites.research.google/gr/open-buildings/temporal/) (CC BY 4.0).
World images: NASA GIBS, and [Sentinel-2 cloudless](https://s2maps.eu) by EOX, whose editions
after 2017 are for non-commercial use only (CC BY-NC-SA 4.0). These tiles are linked, not stored here.
Check [Esri's terms](https://www.esri.com/en-us/legal/terms/full-master-agreement)
for the close-ups before publishing this anywhere.

## Old photos and 360°

Open **Old photos and 360°** from the map, or
[archive.html](viewer/archive.html) directly. Opened as a file it shows the photo
sphere as a flat panorama. It needs no internet connection.

- Search for `Cubbon Park`, `Whitefield 2023`, `MG Road`, `ಇಂದಿರಾನಗರ` or a year.
  The search covers local map features and curated records, not all addresses.
- Drag the map, pinch or use the wheel or zoom buttons and tap a place. Tapping an
  unmarked point finds nearby records; it does not attach them to that point.
- The timeline steps between **records**, not evenly spaced years. The map
  shows modern geography for orientation, not reconstructed historical streets.
  Map pins can also jump to another year. Each event has a source.
- Tap an image pin or the story photo. Drag, zoom or use the arrow keys; Esc
  leaves the viewer. **Domlur 360°** uses a real 18 February 2016 photo sphere
  with WebGL 2. Other views are stills or finite panoramas. The supplied
  sphere has a stitching gap at the fence. Camera dates and event years differ.
- Optional Google Street View links leave the app and send the selected
  coordinates to Google. Coverage and dates are not guaranteed.

### Map and photo credits

[Local map data](viewer/atlas.js): [OpenFreeMap](https://openfreemap.org/),
© [OpenMapTiles](https://openmaptiles.org/), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
The derived database is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
It is a simplified extract of the 2026-12-20 Bengaluru vector tiles (zoom 12,
x 2928–2933, y 1897–1901), with reduced road, water, land, rail and place data.
Coordinates use 1024 units per tile relative to the northwest corner.

[Archive photographs](viewer/archive/) are WebP conversions and cropped previews;
each adaptation retains its source licence. [The catalogue](viewer/history.js)
also supplies original file links and viewer credits.

| Subject | Photographer or collection | Terms |
|---|---|---|
| Cubbon Park, Government Museum, Palace (1890) | Curzon Collection, British Library | Public domain |
| [Glass House (2010)](https://commons.wikimedia.org/wiki/File:Lalbagh_glass_house_during_flower_show_2010.jpg) | Rameshng | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| [Infosys campus (2011)](https://commons.wikimedia.org/wiki/File:InfosysBangloreCampus.jpg) | Uditsaikia | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| [Bengaluru Fort (2012)](https://commons.wikimedia.org/wiki/File:Bangalore_Fort_Inside_Panorama.jpg) | Aravind V | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| [Domlur (2016)](https://commons.wikimedia.org/wiki/File:360%C2%B0_panoramic_view_of_Domlur_2nd_Stage,_Bengaluru,_Karnataka,_India.JPG) | Subhashish Panigrahi | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [Vidhana Soudha (2019)](https://commons.wikimedia.org/wiki/File:Panorama_of_Vidhana_Soudha,_Bengaluru_%28January_2019%29.jpg) | IM3847 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

## NASA comparison

The first version of this project is still at [compare.html](viewer/compare.html).

- **Offline:** Bengaluru, February 2020–2025. Drag the dividing line, pan either
  image or zoom. Both sides share a viewport. Arrow keys also move the focused
  divider, map and timeline handles.
- **Time:** Set A and B using the dropdowns or timeline. One month applies to
  both years. Play keeps A fixed and steps B through the intervening years.
  The viewer offers completed months from 2016, not guaranteed coverage.
- **Location:** Select a city or enter latitude and longitude to four decimal
  places. The full 0.44° square must fit within geographic bounds. Panning is
  limited to this frame. For other scenes the viewer asks before sending map
  coordinates and dates to NASA. Reload to return to offline defaults.

### Sources and limits

**Satellite** uses [NASA HLS S30](https://hls.gsfc.nasa.gov/products-description/s30/)
Sentinel-2 imagery at 30 m, not native 10 m reflectance. The viewer queries
[NASA CMR](https://cmr.earthdata.nasa.gov/search/site/docs/search/api.html)
for HLSS30 v2.0 at the selected point, ranks by reported tile cloud cover and
breaks ties by earliest acquisition. The tile score is not a pixel quality mask.
See [HLS processing and masks](https://hls.gsfc.nasa.gov/algorithms/).

**NDVI** uses the first Terra MODIS 250 m, 16-day composite starting in the
selected month. Its date is the start of the interval, not the Sentinel-2 pass.
See [NASA's vegetation guide](https://science.nasa.gov/earth/earth-observatory/measuring-vegetation-ndvi-evi/)
and [product legend](https://gibs.earthdata.nasa.gov/legends/MODIS_L3_NDVI_H.png).

The offline frames use [GIBS WMS 1.1.1](https://nasa-gibs.github.io/gibs-api-docs/access-basics/)
in EPSG:4326 at `77.3746,12.7516,77.8146,13.1916` (west, south, east, north).
Sentinel-2 tile T43PGQ dates are 2020-02-03, 2021-02-07, 2022-02-27, 2023-02-17,
2024-02-07 and 2025-02-06. The MODIS intervals all start February 2.
[Imagery requests](viewer/imagery.js) specify the layer names and dimensions.
GIBS PNGs were converted to WebP (satellite quality 86, NDVI lossless, alpha
preserved). Grey hatching indicates transparent pixels, not all possible clouds.

Matching month and bounds does **not** establish alignment accuracy or equal
growing conditions. These are browse images, not inputs to the Python analysis.
There are no park-level alerts, statistical confidence estimates or impact claims.

We acknowledge the use of imagery provided by services from NASA's Global
Imagery Browse Services (GIBS), part of NASA's Earth Science Data and
Information System (ESDIS). Contains modified Copernicus Sentinel data 2020–2025.

## Synthetic experiment

Which changes in greenness survive stricter thresholds? Run `python3 green.py`
and `python3 -m unittest` (Python 3.10+). Each result contains the same
synthetic 10 by 10 grid in row-major order at a different threshold.

`compare` takes two equal lists of aligned `(red, near infrared)` reflectances.
The normalized difference vegetation index is `(NIR - red) / (NIR + red)`.
Missing, cloud-masked (`None`) and zero-sum pixels do not enter the denominator.

A change in this index is not proof of deforestation or carbon impact. Real
comparisons require aligned imagery, seasonal controls and quality masks.
No synthetic cell represents an actual city.

The optional browser tests run with `python3 -m unittest test_viewer` when
Playwright for Python and its Chromium browser are installed. They do not
contact NASA.
