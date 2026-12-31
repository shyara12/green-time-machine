"use strict";

const scene = $("scene"), viewer = $("viewer"), flat = $("flat"), sphereView = $("sphere-view");
const gallery = Object.keys(photos).sort((a, b) => photos[a][0] - photos[b][0]);
let photoId, magnification, horizontal, vertical, renderSphere;

// A ray through the screen maps to longitude and latitude in the original photo sphere.
function sphereRenderer(image) {
  const gl = sphereView.getContext("webgl2", { alpha: false, antialias: false });
  if (!gl || image.naturalWidth > gl.getParameter(gl.MAX_TEXTURE_SIZE)) return null;
  const program = gl.createProgram();
  function shader(type, source) {
    const part = gl.createShader(type);
    gl.shaderSource(part, source);
    gl.compileShader(part);
    if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part));
    gl.attachShader(program, part);
    gl.deleteShader(part);
  }
  shader(gl.VERTEX_SHADER, `#version 300 es
    out vec2 screen;
    void main() {
      screen = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
      gl_Position = vec4(screen, 0., 1.);
    }`);
  shader(gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    in vec2 screen;
    uniform sampler2D photo;
    uniform vec2 view, angle;
    out vec4 color;
    void main() {
      vec3 ray = normalize(vec3(screen * view, 1.));
      float s = sin(angle.y), c = cos(angle.y);
      ray.yz = mat2(c, -s, s, c) * ray.yz;
      float u = (atan(ray.x, ray.z) + angle.x) / 6.2831853;
      float v = asin(clamp(ray.y, -1., 1.)) / 3.14159265;
      color = texture(photo, vec2(0.5 + u, 0.5 - v));
    }`);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const view = gl.getUniformLocation(program, "view"), angle = gl.getUniformLocation(program, "angle");
  return (w, h) => {
    const ratio = Math.min(devicePixelRatio, 2);
    if (sphereView.width !== Math.round(w * ratio) || sphereView.height !== Math.round(h * ratio)) {
      sphereView.width = Math.round(w * ratio);
      sphereView.height = Math.round(h * ratio);
      gl.viewport(0, 0, sphereView.width, sphereView.height);
    }
    const lens = Math.max(w, h) * magnification;
    gl.uniform2f(view, w / lens, h / lens);
    gl.uniform2f(angle, (horizontal + 134) * Math.PI / 180, vertical * Math.PI / 180);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

function positionPhoto() {
  const w = scene.clientWidth, h = scene.clientHeight;
  $("less").disabled = magnification <= 1;
  $("plus").disabled = magnification >= 3;
  if (!sphereView.hidden) {
    vertical = clamp(vertical, -85, 85);
    renderSphere(w, h);
  } else if (!flat.hidden && flat.naturalWidth) {
    const ratio = flat.naturalWidth / flat.naturalHeight;
    const size = magnification * (ratio >= 2 ? h : Math.min(h, w / ratio));
    const maxX = Math.max(0, (size * ratio - w) / 2);
    const maxY = Math.max(0, (size - h) / 2);
    horizontal = clamp(horizontal, -maxX, maxX);
    vertical = clamp(vertical, -maxY, maxY);
    flat.style.height = `${size}px`;
    flat.style.transform = `translate(-50%, -50%) translate(${horizontal}px, ${vertical}px)`;
  }
}

function openPhoto(id) {
  pauseHistory();
  photoId = id;
  const [year, caption, author, file, license] = photos[id];
  const sphere = id === "domlur";
  horizontal = vertical = 0;
  magnification = 1;
  $("caption").textContent = `${caption} · ${year}`;
  $("credit").textContent = author;
  $("credit").href = commons + file;
  $("license").textContent = license ? `CC ${license.replace("/", " ").toUpperCase()}` : "Public domain";
  $("license").href = license ? `https://creativecommons.org/licenses/${license}/` : commons + file + "#Licensing";
  $("instructions").textContent = sphere ? "360° · Drag to look around" : "Zoom and drag to explore the photograph";
  $("error").hidden = flat.hidden = sphereView.hidden = true;
  if (!viewer.open) viewer.showModal();
  scene.focus();
  flat.onerror = () => {
    $("error").textContent = `Could not load ${caption}. Try another photo.`;
    $("error").hidden = false;
  };
  flat.onload = () => {
    if (sphere && location.protocol !== "file:") {
      try {
        renderSphere ??= sphereRenderer(flat);
      } catch (error) {
        console.error("Could not start the panorama renderer", error);
      }
    }
    sphereView.hidden = !sphere || !renderSphere;
    flat.hidden = !sphereView.hidden;
    if (sphere && !flat.hidden) $("instructions").textContent = "Flat panorama · Full 360° requires the local server and WebGL 2";
    positionPhoto();
  };
  flat.alt = caption;
  flat.src = `archive/${id}.webp`;
}

function zoomPhoto(delta, x = 0, y = 0) {
  const next = clamp(magnification + delta, 1, 3);
  if (!flat.hidden) {
    horizontal = x + (horizontal - x) * next / magnification;
    vertical = y + (vertical - y) * next / magnification;
  }
  magnification = next;
  positionPhoto();
}
function rotatePhoto(dx, dy) {
  const factor = sphereView.hidden ? 1 : 90 / (Math.max(scene.clientWidth, scene.clientHeight) * magnification);
  horizontal += dx * (sphereView.hidden ? factor : -factor);
  vertical += dy * factor;
  positionPhoto();
}
function stepPhoto(direction) {
  const id = gallery[(gallery.indexOf(photoId) + direction + gallery.length) % gallery.length];
  const stopIndex = stops.findIndex(s => s.photo === id && s.year === photos[id][0]);
  choose(stopIndex < 0 ? stops.findIndex(s => s.photo === id) : stopIndex);
  openPhoto(id);
}
gestures(scene, rotatePhoto, (factor, x, y) => zoomPhoto(magnification * (factor - 1), x, y));
scene.onwheel = e => {
  e.preventDefault();
  zoomPhoto(-Math.sign(e.deltaY) * .2);
};
viewer.onkeydown = e => {
  const moves = { ArrowLeft: [64, 0], ArrowRight: [-64, 0], ArrowUp: [0, 64], ArrowDown: [0, -64] };
  if (Object.hasOwn(moves, e.key)) {
    e.preventDefault();
    rotatePhoto(...moves[e.key]);
  }
  if (e.key === "+" || e.key === "-") zoomPhoto(e.key === "+" ? .5 : -.5);
};
$("plus").onclick = () => zoomPhoto(.5);
$("less").onclick = () => zoomPhoto(-.5);
$("exit").onclick = () => viewer.close();
$("back").onclick = () => stepPhoto(-1);
$("forward").onclick = () => stepPhoto(1);
new ResizeObserver(() => { if (viewer.open) positionPhoto(); }).observe(scene);
