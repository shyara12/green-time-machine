"use strict";

// The city in 3D. Each block is about 110 m wide and as tall as the tallest building patch in it.

const TALLER = 14; // Heights are drawn this many times taller than true scale, or a 90 m tower would not show.
const sky = { on: false, year: 1985, goal: 2026, yaw: -.5, pitch: .62, far: 1.25, at: [.05, .05], spin: true };

function skyProgram(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, `#version 300 es\nprecision highp float;\n${source}`);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const spot = {};
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(program, i);
    spot[name] = gl.getUniformLocation(program, name);
  }
  return { program, spot };
}
const times4 = (a, b) => Float32Array.from({ length: 16 }, (_, i) => {
  let t = 0;
  for (let k = 0; k < 4; k++) t += a[k * 4 + i % 4] * b[(i >> 2) * 4 + k];
  return t;
});
function camera(w, h) {
  const { yaw, pitch, far, at } = sky, cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  const eye = [at[0] + far * cp * sy, far * sp, at[1] + far * cp * cy];
  const z = [cp * sy, sp, cp * cy], x = [cy, 0, -sy], y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  const dot = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]);
  const look = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, dot(x), dot(y), dot(z), 1];
  const f = 1 / Math.tan(.38), near = .01, back = 8, lens = [f * Math.min(1, h / w) * (w < h ? 1 : 1), 0, 0, 0, 0, f * (w < h ? w / h : 1), 0, 0, 0, 0, (back + near) / (near - back), -1, 0, 0, 2 * back * near / (near - back), 0];
  if (w < h) { lens[0] = f; lens[5] = f * w / h; }
  return times4(lens, look);
}

async function openSky() {
  const canvas = $("sky-view");
  stopGrow();
  try {
    const cells = await loadSkyline();
    sky.gl ??= canvas.getContext("webgl2", { antialias: true, alpha: false });
    if (!sky.gl) throw new Error("This browser cannot show 3D. WebGL 2 is needed.");
    if (!sky.count) buildSky(cells);
    await groundSky();
  } catch (error) {
    console.error(error);
    notice(error.message);
    return setTimeout(() => notice(""), 6000);
  }
  const [w, s, e, n] = city.box, here = area.whole ? null : area;
  sky.focus = here && [(here.w - w) / (e - w) - .5, (here.e - w) / (e - w) - .5, (n - here.n) / (n - s) - .5, (n - here.s) / (n - s) - .5];
  Object.assign(sky, {
    on: true, spin: !reduced, yaw: -.5, pitch: .62, far: here ? clamp((here.e - here.w) / (e - w) * 4, .22, 1.25) : 1.05,
    at: here ? [(sky.focus[0] + sky.focus[1]) / 2, (sky.focus[2] + sky.focus[3]) / 2] : [0, .03],
  });
  $("sky").hidden = false;
  $("stage").classList.add("in-sky");
  $("card").hidden = true;
  skyFrom(Math.max(1985, decimalYear(frame("then").date)));
  canvas.focus();
  sky.last = performance.now();
  cancelAnimationFrame(sky.frame);
  sky.frame = requestAnimationFrame(drawSky);
}
function closeSky() {
  if (!sky.on) return;
  sky.on = false;
  cancelAnimationFrame(sky.frame);
  $("sky").hidden = true;
  $("stage").classList.remove("in-sky");
  if (!area.whole) $("card").hidden = !patch;
}
function skyFrom(year) {
  sky.goal = Math.min(2026, decimalYear(frame("now").date));
  sky.year = reduced ? sky.goal : Math.min(year, sky.goal);
}

function buildSky(cells) {
  const { gl } = sky, n = cells.side, ratio = city.size / n, data = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const i = r * n + c, h = Math.max(cells.h0[i], cells.h1[i]), share = Math.max(cells.s0[i], cells.s1[i]);
      if (h < 2 || share < .04) continue;
      // The block rises in the middle year among its built pixels.
      const years = [];
      for (let y = Math.floor(r * ratio); y < (r + 1) * ratio; y++) for (let x = Math.floor(c * ratio); x < (c + 1) * ratio; x++) if (built[y * city.size + x] > 1) years.push(built[y * city.size + x]);
      const born = years.length ? years.sort((a, b) => a - b)[years.length >> 1] : cells.s0[i] >= .04 ? 2016 : 2020;
      const early = born > 2016 ? cells.h1[i] : cells.h0[i] || cells.h1[i];
      data.push((c + .5) / n - .5, (r + .5) / n - .5, Math.sqrt(Math.min(1, share * 1.3)) / n, early, cells.h1[i] || early, born);
    }
  }
  sky.count = data.length / 6;
  sky.towers = skyProgram(gl, `
    layout(location=0) in vec3 corner; layout(location=1) in vec3 normal; layout(location=2) in vec3 spot; layout(location=3) in vec3 life;
    uniform mat4 view; uniform float year, scale; uniform vec4 focus; uniform bool focused;
    out vec3 paint; out float haze;
    void main() {
      float age = year - life.z;
      float grown = clamp(age / 1.4, 0., 1.);
      grown = grown >= 1. ? 1. : 1. - pow(1. - grown, 3.) * cos(grown * 7.);
      float tall = mix(life.x, life.y, smoothstep(2016., 2023., year)) * step(0., age) * max(grown, 0.);
      vec3 p = vec3(spot.x + corner.x * spot.z, corner.y * tall * scale, spot.y + corner.z * spot.z);
      if (age < 0.) p = vec3(9.);
      vec3 low = vec3(.52, .50, .45), high = vec3(.86, .95, .60);
      vec3 base = mix(low, high, smoothstep(8., 55., tall));
      float glow = age < 0. ? 0. : exp(-age * .55);
      base = mix(base, vec3(1., .45, .12), glow);
      bool out_ = focused && (spot.x < focus.x || spot.x > focus.y || spot.y < focus.z || spot.y > focus.w);
      if (out_) base = mix(vec3(dot(base, vec3(.33))), vec3(.16, .22, .19), .45);
      float light = .5 + .5 * max(0., dot(normal, normalize(vec3(-.5, .9, .35))));
      paint = base * light * (.62 + .38 * corner.y) + (out_ ? vec3(0.) : vec3(1., .5, .15) * glow * .35);
      gl_Position = view * vec4(p, 1.);
      haze = clamp((gl_Position.w - 1.3) / 1.6, 0., 1.);
    }`, `in vec3 paint; in float haze; out vec4 color; void main() { color = vec4(mix(paint, vec3(.05, .085, .075), haze), 1.); }`);
  sky.ground = skyProgram(gl, `out vec2 uv; out float haze; uniform mat4 view;
    void main() { uv = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = view * vec4(uv.x - .5, 0., uv.y - .5, 1.); haze = clamp((gl_Position.w - 1.3) / 1.6, 0., 1.); }`,
  `in vec2 uv; in float haze; uniform sampler2D photo; out vec4 color; void main() { color = vec4(mix(texture(photo, uv).rgb * .8, vec3(.05, .085, .075), haze), 1.); }`);
  const box = [];
  const face = (a, b, c, d, nx, ny, nz) => { for (const v of [a, b, c, a, c, d]) box.push(...v, nx, ny, nz); };
  const k = .5;
  face([-k, 1, -k], [-k, 1, k], [k, 1, k], [k, 1, -k], 0, 1, 0);
  face([-k, 0, k], [k, 0, k], [k, 1, k], [-k, 1, k], 0, 0, 1);
  face([k, 0, -k], [-k, 0, -k], [-k, 1, -k], [k, 1, -k], 0, 0, -1);
  face([k, 0, k], [k, 0, -k], [k, 1, -k], [k, 1, k], 1, 0, 0);
  face([-k, 0, -k], [-k, 0, k], [-k, 1, k], [-k, 1, -k], -1, 0, 0);
  sky.shape = gl.createVertexArray();
  gl.bindVertexArray(sky.shape);
  const attach = (values, stride, parts, each) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
    parts.forEach((at, i) => { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, stride, i * 12); gl.vertexAttribDivisor(at, each); });
  };
  attach(box, 24, [0, 1], 0);
  attach(data, 24, [2, 3], 1);
  gl.bindVertexArray(null);
  sky.flat = gl.createVertexArray();
}
async function groundSky() {
  const { gl } = sky, item = frame("now"), shot = await paint(item, { key: "satellite" });
  if (sky.photoDate === item.date) return;
  sky.photo ??= gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, sky.photo);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, shot);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  sky.photoDate = item.date;
}

function drawSky(now) {
  if (!sky.on) return;
  const { gl } = sky, canvas = $("sky-view"), gone = Math.min(100, now - sky.last) / 1000, ratio = Math.min(devicePixelRatio || 1, 2);
  sky.last = now;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
  if (sky.year < sky.goal) sky.year = Math.min(sky.goal, sky.year + gone * 3.4);
  else if (sky.year > sky.goal) sky.year = sky.goal;
  if (sky.spin) sky.yaw += gone * .09;
  const view = camera(w, h);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(.05, .085, .075, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.useProgram(sky.ground.program);
  gl.bindVertexArray(sky.flat);
  gl.uniformMatrix4fv(sky.ground.spot.view, false, view);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.useProgram(sky.towers.program);
  gl.bindVertexArray(sky.shape);
  gl.uniformMatrix4fv(sky.towers.spot.view, false, view);
  // Let the last blocks finish rising once the clock stops.
  sky.settle = sky.year >= sky.goal ? Math.min(6, (sky.settle || 0) + gone * 3.4) : 0;
  gl.uniform1f(sky.towers.spot.year, sky.year + (sky.goal >= 2026 ? sky.settle : 0));
  gl.uniform1f(sky.towers.spot.scale, TALLER / 52000);
  gl.uniform1i(sky.towers.spot.focused, sky.focus ? 1 : 0);
  gl.uniform4fv(sky.towers.spot.focus, sky.focus || [0, 0, 0, 0]);
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, sky.count);
  $("sky-year").textContent = Math.floor(sky.year);
  skyNames(view, w, h, ratio);
  sky.frame = requestAnimationFrame(drawSky);
}
const LANDMARKS = ["Whitefield", "Electronic City", "Yelahanka", "Hebbal", "Koramangala", "Jayanagar", "Bellanduru", "Kengeri", "Peenya", "Indiranagar", "Marathahalli", "Begur", "Malleswaram", "Hoskote", "Varthur"];
function skyNames(view, w, h, ratio) {
  const canvas = $("sky-names"), pen = canvas.getContext("2d"), [west, south, east, north] = city.box;
  canvas.width = w * ratio; canvas.height = h * ratio;
  pen.scale(ratio, ratio);
  Object.assign(pen, { font: "500 13px system-ui, sans-serif", textAlign: "center", lineWidth: 3.5, strokeStyle: "#0c1512cc", fillStyle: "#fbfaf2", lineJoin: "round" });
  sky.names ??= LANDMARKS.map(name => places.find(p => p[0].replace(/,.*/, "") === name && p[3] !== "station")).filter(Boolean);
  const taken = [];
  for (const [name, lon, lat] of sky.names) {
    const p = [(lon - west) / (east - west) - .5, 100 * TALLER / 52000, (north - lat) / (north - south) - .5, 1];
    const [x, y, , d] = [0, 1, 2, 3].map(i => view[i] * p[0] + view[4 + i] * p[1] + view[8 + i] * p[2] + view[12 + i]);
    if (d < .02) continue;
    const sx = (x / d + 1) / 2 * w, sy = (1 - y / d) / 2 * h, short = name.replace(/,.*/, "");
    if (sx < 40 || sx > w - 40 || sy < 90 || sy > h - 60 || taken.some(t => Math.abs(t[0] - sx) < 90 && Math.abs(t[1] - sy) < 20)) continue;
    taken.push([sx, sy]);
    pen.strokeText(short, sx, sy);
    pen.fillText(short, sx, sy);
  }
}
function skyControls() {
  const canvas = $("sky-view"), held = new Map();
  const zoomBy = f => { sky.far = clamp(sky.far * f, .12, 2.2); };
  const pan = (dx, dy) => {
    const k = sky.far / canvas.clientHeight, c = Math.cos(sky.yaw), s = Math.sin(sky.yaw);
    sky.at = [clamp(sky.at[0] - (dx * c + dy * s) * k, -.55, .55), clamp(sky.at[1] - (-dx * s + dy * c) * k, -.55, .55)];
  };
  canvas.onpointerdown = event => { sky.spin = false; canvas.setPointerCapture(event.pointerId); held.set(event.pointerId, [event.clientX, event.clientY]); };
  canvas.onpointermove = event => {
    const old = held.get(event.pointerId);
    if (!old) return;
    const now = [event.clientX, event.clientY], dx = now[0] - old[0], dy = now[1] - old[1];
    if (held.size === 2) {
      const other = [...held].find(([id]) => id !== event.pointerId)[1], far = p => Math.hypot(p[0] - other[0], p[1] - other[1]);
      if (far(old) > 1 && far(now) > 1) zoomBy(far(old) / far(now));
      pan(dx / 2, dy / 2);
    } else if (event.shiftKey || event.buttons === 2) pan(dx, dy);
    else { sky.yaw -= dx * .006; sky.pitch = clamp(sky.pitch + dy * .005, .12, 1.5); }
    held.set(event.pointerId, now);
  };
  canvas.onpointerup = canvas.onpointercancel = event => held.delete(event.pointerId);
  canvas.oncontextmenu = event => event.preventDefault();
  canvas.addEventListener("wheel", event => { event.preventDefault(); sky.spin = false; zoomBy(Math.exp(clamp(event.deltaY, -120, 120) / 500)); }, { passive: false });
  canvas.onkeydown = event => {
    const turn = { ArrowLeft: [-.1, 0], ArrowRight: [.1, 0], ArrowUp: [0, .06], ArrowDown: [0, -.06] }[event.key];
    if (turn) { event.preventDefault(); sky.spin = false; sky.yaw += turn[0]; sky.pitch = clamp(sky.pitch + turn[1], .12, 1.5); }
    if (event.key === "+" || event.key === "-") zoomBy(event.key === "+" ? .85 : 1.18);
    if (event.key === "Escape") closeSky();
  };
  $("sky-close").onclick = closeSky;
  $("sky-again").onclick = () => skyFrom(Math.max(1985, decimalYear(frame("then").date)));
}
