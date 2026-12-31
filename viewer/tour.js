"use strict";

const tour = { at: -1, timer: null };
const around2 = (lon, lat, reach) => ({ w: lon - reach, e: lon + reach, s: lat - reach, n: lat + reach });
const grewBy = (a, from) => { const p = growthHere(a), x = builtBy(p, from), y = builtBy(p, 2026); return { times: (y / x).toFixed(1), before: percent(x / p.area), after: percent(y / p.area) }; };
const STOPS = [
  { title: "Bengaluru, 1973", then: "1973", view: "satellite", split: .92, zoom: [12.97, 77.6, 11.25],
    text: () => "A compact city ringed by fields and tanks. This is one of the earliest Landsat images of it." },
  { title: "The same ground today", then: "1973", view: "satellite", split: .08, zoom: [12.97, 77.6, 11.25],
    text: () => { const g = grewBy(whole(), 1985); return `Built-up land across this map is ${g.times} times what it was in 1985.`; } },
  { title: "Whitefield", then: "1989", view: "construction", split: .5, area: ["Whitefield", around2(77.7497, 12.9696, .018)],
    text: () => { const g = grewBy(around2(77.7497, 12.9696, .018), 1985); return `Built-up land went from ${g.before} of this square to ${g.after}.`; } },
  { title: "An airport on farmland", then: "2005", view: "satellite", split: .5, zoom: [13.18, 77.706, 13],
    text: () => "Kempegowda International Airport opened in 2008. On the left, the same fields in 2005." },
  { title: "Bellandur", then: "1992", view: "satellite", split: .5, area: ["Bellandur", around2(77.667, 12.932, .022)],
    text: () => { const g = grewBy(around2(77.667, 12.932, .022), 1992); return `Offices and towers closed in around the lake. ${g.before} of this square was built up in 1992, ${g.after} now.`; } },
  { title: "The skyline", then: "1989", view: "satellite", split: .5, sky: true,
    text: () => { const t = tallest(whole(), skylineCells); return `Blocks with a building over 40 m went from ${whole1(t.towers0)} in 2016 to ${whole1(t.towers1)} in 2023. Drag to look around.`; } },
];

async function tourTo(i) {
  clearTimeout(tour.timer);
  if (i < 0 || i >= STOPS.length) return endTour();
  const mine = tour.at = i, stop = STOPS[i];
  if (player) pause();
  if (!stop.sky) closeSky();
  await loadSkyline();
  setView(stop.view, false);
  pick.now = frames.findLastIndex(f => !f.cloudy);
  pick.then = frames.findIndex(f => f.date.startsWith(stop.then));
  draw();
  if (stop.area) choose({ name: stop.area[0], ...stop.area[1] });
  else {
    if (!area.whole) choose(whole(), false);
    if (stop.zoom) fly(stop.zoom.slice(0, 2), stop.zoom[2]);
  }
  setMode("swipe");
  setTimeout(() => { if (tour.at === mine && !stop.sky) slide(stop.split, 1400); }, reduced ? 0 : 900);
  if (stop.sky) openSky();
  const button = (text, to) => { const b = make("button", {}, text); b.onclick = () => tourTo(to); return b; };
  const bar = make("i", { className: "progress" });
  $("tour").replaceChildren(make("h2", {}, stop.title), make("p", {}, stop.text()),
    make("div", { className: "actions" }, i ? button("Back", i - 1) : null, button(i === STOPS.length - 1 ? "Finish" : "Next", i + 1), make("span", {}, `${i + 1} of ${STOPS.length}`), make("button", { className: "close", ariaLabel: "End tour", onclick: endTour }, "×")), bar);
  $("tour").hidden = false;
  $("stage").classList.add("touring");
  if (!reduced && !stop.sky) { bar.classList.add("run"); tour.timer = setTimeout(() => tourTo(i + 1), 9000); }
}
function endTour() {
  clearTimeout(tour.timer);
  tour.at = -1;
  $("tour").hidden = true;
  $("stage").classList.remove("touring");
}
function fly(centre, zoom) {
  if (reduced) return map.setView(centre, zoom, { animate: false });
  map.flyTo(centre, zoom, { duration: 1.8 });
}
