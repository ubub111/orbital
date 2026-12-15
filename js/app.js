// Page logic: scroll choreography of the camera, the planet switch, the orbit lab and the HUD.

import * as M from './math.js';
import { Scene } from './scene.js';
import * as Lab from './lab.js';

const TAN_HALF = Math.tan(M.deg(21.5)); // vertical field of view: 43 degrees
const EARTH = 0;
const SATURN = 2;
const TAU = Math.PI * 2;
const KEYS = ['x', 'y', 'r', 'el', 'az', 'phi', 'theta', 'moon', 'mx', 'my', 'mr'];
const RATES = { x: 5, y: 5, r: 5, el: 3.6, az: 3.2, phi: 4, theta: 4, moon: 3, mx: 3, my: 3, mr: 3 };
const ORBIT_SEGMENTS = 400;

const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// NASA Planetary Fact Sheet; Saturn's moons as confirmed in 2025.
const WORLDS = [
  { diameter: 12756, day: '23 ч 56 мин', year: '365,25 сут', gravity: 9.81, moons: 1, dist: 149.6, temp: 15 },
  { diameter: 6792, day: '24 ч 37 мин', year: '687 сут', gravity: 3.71, moons: 2, dist: 227.9, temp: -65 },
  { diameter: 120536, day: '≈ 10 ч 40 мин', year: '29,4 года', gravity: 10.44, moons: 274, dist: 1434, temp: -140 },
];
const signed = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} °C`;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const params = new URLSearchParams(location.search);
const fixedQuality = params.has('fixed');
const debugStep = Math.min(0.34, Math.max(0, parseFloat(params.get('dt')) || 0)); // ?dt=0.1: fixed time step for slow test machines

const canvas = $('#stage');
const chapters = $$('.chapter').map((el) => ({ el, key: el.dataset.scene, weight: 0, vars: {} }));

const state = {
  selected: EARTH, // what the visitor picked in chapter 02
  shown: EARTH, // what is on screen right now
  region: 'earth', // whether chapter 02 owns the planet
  whip: null, // camera turn that hides the switch to another planet
  ringOpen: 0, // Saturn's rings fold out after the cut
  paused: reducedMotion.matches,
  time: 0, // clock of the scene, stops on pause
  turns: [0, 0, 0],
  spin: 4.4, // planet rotation angle
  pointer: { x: 0, y: 0, sx: 0, sy: 0 },
  cur: null, // smoothed scene parameters
  quality: 1,
  frameAvg: 16,
  frames: 0,
  lastSize: '',
  dirty: true,
};
const lab = {
  hp: 408, ha: 408, inc: 51.6, // targets set by the controls
  cur: { hp: 408, ha: 408, inc: 51.6 }, // smoothed, the drawn orbit follows them
  time: 0, // warped mission time, seconds
  orbit: 1,
  preset: 'iss',
};

// ---------------------------------------------------------------- scene anchors

function readSceneVars() {
  chapters.forEach((chapter) => {
    const style = getComputedStyle(chapter.el);
    chapter.vars = {};
    KEYS.forEach((key) => {
      chapter.vars[key] = parseFloat(style.getPropertyValue(`--s-${key}`)) || 0;
    });
    ['x', 'r', 'el'].forEach((key) => {
      chapter.vars[`${key}Saturn`] = parseFloat(style.getPropertyValue(`--s-${key}-saturn`)) || chapter.vars[key];
    });
  });
  state.dirty = true;
}

function chapterTarget(chapter, labRadius) {
  const v = { ...chapter.vars };
  if (chapter.key === 'worlds' && state.selected === SATURN) {
    v.r = v.rSaturn;
    v.x = v.xSaturn;
    v.el = v.elSaturn;
  }
  // large orbits pull the camera back so that the apogee stays in frame
  if (chapter.key === 'lab') v.r = Math.min(v.r, labRadius);
  return v;
}

function updateWeights() {
  const vh = window.innerHeight;
  // Blend across section boundaries, even when a chapter spans several screens.
  let remaining = 1;
  chapters.forEach((chapter, i) => {
    const bottom = chapter.el.getBoundingClientRect().bottom;
    const t = M.clamp((bottom / vh - 0.1) / 0.8, 0, 1);
    chapter.weight = i === chapters.length - 1 ? remaining : remaining * t * t * (3 - 2 * t);
    remaining -= chapter.weight;
  });
  return chapters.reduce((best, chapter) => (chapter.weight > best.weight ? chapter : best), chapters[0]);
}

// ---------------------------------------------------------------- camera

function buildCamera(x, y, r, elDeg, azDeg, aspect, parallax) {
  const dist = 1 / Math.sin(Math.atan(Math.min(r * TAN_HALF, 0.985)));
  const el = M.deg(elDeg);
  const az = M.deg(azDeg);
  const pos = [dist * Math.cos(el) * Math.sin(az), dist * Math.sin(el), dist * Math.cos(el) * Math.cos(az)];
  const fwd0 = M.normalize([-pos[0], -pos[1], -pos[2]]);
  const right0 = M.normalize(M.cross(fwd0, [0, 1, 0]));
  const up0 = M.cross(right0, fwd0);
  // turn the camera so that the planet centre lands exactly at screen point (x, y)
  const X = 2 * x - 1;
  const Y = 1 - 2 * y;
  let fwd = M.add(fwd0, M.add(M.scale(right0, parallax.x - X * TAN_HALF * aspect), M.scale(up0, parallax.y - Y * TAN_HALF)));
  fwd = M.normalize(fwd);
  const right = M.normalize(M.cross(fwd, [0, 1, 0]));
  const up = M.cross(right, fwd);
  return { pos, right, up, fwd, fwd0, right0, up0, dist };
}

// The Sun is placed relative to the direction "camera -> planet": phi to the right, theta up.
function sunDirection(cam, phiDeg, thetaDeg) {
  const phi = M.deg(phiDeg);
  const theta = M.deg(thetaDeg);
  const sx = Math.sin(phi) * Math.cos(theta);
  const sy = Math.sin(theta);
  const sz = -Math.cos(phi) * Math.cos(theta);
  return M.normalize(M.add(M.scale(cam.right0, sx), M.add(M.scale(cam.up0, sy), M.scale(cam.fwd0, sz))));
}

function planetFrame(type, spin) {
  const tilt = type === SATURN ? 26.7 : 23.4; // axial tilt, degrees
  const lean = type === SATURN ? 6 : 14; // how far the pole tips towards the viewer
  return M.mul3(M.rotX(M.deg(lean)), M.mul3(M.rotZ(M.deg(-tilt)), M.rotY(spin)));
}

function sunOnScreen(cam, sun, vw, vh, aspect) {
  const x = M.dot(sun, cam.right);
  const y = M.dot(sun, cam.up);
  const z = M.dot(sun, cam.fwd);
  if (z <= 0.01) return { x: -1e4, y: -1e4, vis: 0 };
  const sx = (x / (z * TAN_HALF * aspect) * 0.5 + 0.5) * vw;
  const sy = (0.5 - y / (z * TAN_HALF) * 0.5) * vh;
  // hidden while the ray to the Sun passes through the planet
  const toPlanet = M.normalize(M.scale(cam.pos, -1));
  const angularRadius = Math.asin(Math.min(1, 1 / M.length(cam.pos)));
  const angle = Math.acos(M.clamp(M.dot(toPlanet, sun), -1, 1));
  const clear = M.smoothstep(angularRadius - 0.012, angularRadius + 0.012, angle);
  const off = Math.max(0, Math.abs(sx - vw / 2) - vw / 2, Math.abs(sy - vh / 2) - vh / 2);
  return { x: sx, y: sy, vis: clear * (1 - M.smoothstep(0, vh * 0.7, off)) };
}

// ---------------------------------------------------------------- orbit lab

function writeVertex(data, o, p, dir, cx, cy, s, kind) {
  data[o] = p[0]; data[o + 1] = p[1]; data[o + 2] = p[2];
  data[o + 3] = dir[0]; data[o + 4] = dir[1]; data[o + 5] = dir[2];
  data[o + 6] = cx; data[o + 7] = cy;
  data[o + 8] = s; data[o + 9] = kind;
}

function orbitTangent(el, m) {
  const h = 0.002;
  return M.scale(M.normalize(M.sub(Lab.orbitPoint(el, m + h * TAU), Lab.orbitPoint(el, m - h * TAU))), 0.03);
}

// Triangle strip along the whole orbit (sampled uniformly in mean anomaly, so the
// trail fades with time), then two ticks and the satellite sprite.
function buildOrbit(el, satM) {
  const data = new Float32Array((2 * (ORBIT_SEGMENTS + 1) + 8) * 10);
  let o = 0;
  for (let i = 0; i <= ORBIT_SEGMENTS; i++) {
    const s = i / ORBIT_SEGMENTS;
    const p = Lab.orbitPoint(el, s * TAU);
    const dir = orbitTangent(el, s);
    writeVertex(data, o, p, dir, -1, 0, s, 0);
    writeVertex(data, o + 10, p, dir, 1, 0, s, 0);
    o += 20;
  }
  const ribbonCount = o / 10;
  [0, 0.5].forEach((s) => {
    const p = Lab.orbitPoint(el, s * TAU);
    const dir = orbitTangent(el, s);
    writeVertex(data, o, p, dir, -1, 0, s, 1);
    writeVertex(data, o + 10, p, dir, 1, 0, s, 1);
    o += 20;
  });
  const sat = Lab.orbitPoint(el, satM);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([cx, cy]) => {
    writeVertex(data, o, sat, [0, 0, 0], cx, cy, 0, 2);
    o += 10;
  });
  return { data, ribbonCount, sat };
}

function project(cam, p, vw, vh, aspect) {
  const rel = M.sub(p, cam.pos);
  const x = M.dot(rel, cam.right);
  const y = M.dot(rel, cam.up);
  const z = M.dot(rel, cam.fwd);
  if (z <= 0.01) return null;
  return { x: (x / (z * TAN_HALF * aspect) * 0.5 + 0.5) * vw, y: (0.5 - y / (z * TAN_HALF) * 0.5) * vh };
}

function hiddenBehindPlanet(cam, p) {
  const dir = M.normalize(M.sub(p, cam.pos));
  const closest = M.length(M.cross(dir, M.scale(cam.pos, -1)));
  return M.smoothstep(1.0, 1.12, closest);
}

// ---------------------------------------------------------------- frame

const labels = {};
$$('.scene-label').forEach((el) => {
  labels[el.dataset.label] = el;
});

function renderFrame(dt, labElements, labMoving) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const aspect = vw / vh;
  updateNavigation(updateWeights());

  // how much room the orbit needs: the apogee must fit in the free half of the screen
  const apogee = Lab.visualRadius(labElements.ra);
  const labRadius = (vw <= 860 ? Math.min(0.29, 0.74 * aspect) : Math.min(0.64, 0.32 * aspect)) / apogee;

  const target = {};
  KEYS.forEach((key) => {
    target[key] = 0;
    chapters.forEach((chapter) => {
      target[key] += chapterTarget(chapter, labRadius)[key] * chapter.weight;
    });
  });
  if (!state.cur) state.cur = { ...target };
  const cur = state.cur;
  let moving = false;
  KEYS.forEach((key) => {
    cur[key] = reducedMotion.matches ? target[key] : M.damp(cur[key], target[key], RATES[key], dt);
    if (Math.abs(cur[key] - target[key]) > 2e-4) moving = true;
  });
  const worldWeight = chapters.find((c) => c.key === 'worlds').weight;
  const labWeight = chapters.find((c) => c.key === 'lab').weight;

  // --- which planet is on screen: a camera turn hides the switch
  if (worldWeight > 0.56 || state.region === 'worlds' && worldWeight > 0.2) state.region = 'worlds';
  else state.region = 'earth';
  const desired = state.region === 'worlds' ? state.selected : EARTH;
  const whip = state.whip;
  let smear = 0;
  let whipOffset = 0;
  if (whip) {
    whip.t += dt / whip.dur;
    if (!whip.cut && whip.t >= 0.5) {
      state.shown = desired;
      whip.cut = true;
    }
    const t = M.clamp(whip.t, 0, 1);
    whipOffset = M.easeInOut(t) * Math.PI;
    smear = Math.sin(Math.PI * t) ** 2 * 300;
    if (whip.t >= 1) state.whip = null;
    moving = true;
  } else if (state.shown !== desired) {
    if (reducedMotion.matches) state.shown = desired;
    else state.whip = { t: 0, dur: 0.95, cut: false };
  }
  const wantRing = state.shown === SATURN ? 1 : 0;
  state.ringOpen = reducedMotion.matches ? wantRing : M.damp(state.ringOpen, wantRing, wantRing ? 2.2 : 10, dt);
  if (Math.abs(state.ringOpen - wantRing) > 0.002) moving = true;

  // --- clocks
  if (!state.paused) {
    state.time += dt;
    const spinRate = M.lerp(0.016, (TAU / 86164) * Lab.WARP, labWeight);
    state.spin += dt * spinRate;
    lab.time += dt * Lab.WARP;
    moving = true;
  }

  // --- pointer parallax
  const parallax = state.pointer;
  parallax.sx = M.damp(parallax.sx, parallax.x * 0.05, 4, dt);
  parallax.sy = M.damp(parallax.sy, parallax.y * 0.035, 4, dt);

  // --- camera, Sun, Moon
  let elevation = cur.el;
  if (state.shown === SATURN) elevation -= (1 - M.easeOut(state.ringOpen)) * (cur.el - 3);
  // Orbit Saturn so manual turns reveal the changing angle of its rings.
  const turn = state.turns[state.shown] * worldWeight;
  const azimuth = cur.az + (whipOffset - (state.shown === SATURN ? turn : 0)) * 180 / Math.PI;
  const cam = buildCamera(cur.x, cur.y, cur.r, elevation, azimuth, aspect, { x: parallax.sx, y: parallax.sy });
  const sun = sunDirection(cam, cur.phi, cur.theta);
  const sunScreen = sunOnScreen(cam, sun, vw, vh, aspect);

  let moon = null;
  if (cur.moon > 0.01) {
    const depth = cam.dist * 1.35;
    const X = 2 * cur.mx - 1;
    const Y = 1 - 2 * cur.my;
    const pos = M.add(cam.pos, M.add(M.scale(cam.fwd, depth), M.add(M.scale(cam.right, X * TAN_HALF * aspect * depth), M.scale(cam.up, Y * TAN_HALF * depth))));
    const apparent = cur.mr * M.deg(43);
    moon = {
      pos,
      radius: Math.tan(apparent) * M.length(M.sub(pos, cam.pos)),
      frame: planetFrame(EARTH, state.spin * 0.3 + 1.2),
      fade: M.clamp(cur.moon * 1.6, 0, 1),
    };
  }

  // --- orbit lab
  const satM = Lab.meanAnomaly(labElements, lab.time);
  const orbit = labWeight > 0 ? buildOrbit(labElements, satM) : null;
  if (orbit) scene.setGeometry(orbit.data);
  const view = M.viewMatrix(cam.right, cam.up, cam.fwd, cam.pos);
  const proj = M.perspectiveMatrix(TAN_HALF, aspect, 0.05, 300);

  // labels for the satellite and the two apsides
  const controlsTop = vw <= 860 && labWeight > 0.6 ? $('#lab .chapter-grid').getBoundingClientRect().top : vh;
  const labelAlpha = labWeight > 0.6 && lab.orbit > 0.5 ? 1 : 0;
  // labels step away from the planet so that they never sit on its face
  const centre = project(cam, [0, 0, 0], vw, vh, aspect) || { x: vw / 2, y: vh / 2 };
  const labelPoints = {
    sat: orbit?.sat,
    peri: Lab.orbitPoint(labElements, 0),
    apo: Lab.orbitPoint(labElements, Math.PI),
  };
  // on a narrow screen only the satellite keeps its label: the apsides would collide with it
  const compact = vw <= 860;
  Object.entries(labelPoints).forEach(([key, p]) => {
    const el = labels[key];
    const screen = labelAlpha && !(compact && key !== 'sat') ? project(cam, p, vw, vh, aspect) : null;
    const visible = screen && screen.x > 0 && screen.x < vw && screen.y > 60 && screen.y < vh - 24 && (!compact || screen.y < controlsTop - 48);
    const alpha = visible && (key === 'sat' || lab.ha !== lab.hp) ? labelAlpha * hiddenBehindPlanet(cam, p) : 0;
    if (alpha > 0.02) {
      const away = M.normalize([screen.x - centre.x, screen.y - centre.y, 0]);
      const left = screen.x + away[0] * 20 - (away[0] < 0 ? el.offsetWidth : 0);
      if (!compact && left < vw * 0.52) {
        el.classList.remove('is-on');
        return;
      }
      el.style.transform = `translate(${Math.round(M.clamp(left, 4, vw - el.offsetWidth - 4))}px, ${Math.round(Math.max(66, screen.y + away[1] * 24 - 10))}px)`;
      el.classList.add('is-on');
    } else {
      el.classList.remove('is-on');
    }
  });

  // --- draw (a paused, settled scene is not redrawn)
  state.settling = moving || labMoving || !!state.whip ||
    Math.abs(parallax.sx - parallax.x * 0.05) >= 1e-4 ||
    Math.abs(parallax.sy - parallax.y * 0.035) >= 1e-4;
  state.dirty = false;
  state.framesDrawn = (state.framesDrawn || 0) + 1;
  // Spend spare pixels on antialiasing. Keep paused views sharp even on slower GPUs.
  const dpr = window.devicePixelRatio || 1;
  const budget = state.paused ? 6500000 : 4200000;
  const preferred = Math.max(dpr, state.paused ? 1.5 : 1.2);
  const scale = fixedQuality ? dpr : Math.min(preferred, 2.5, Math.sqrt(budget / (vw * vh))) *
    (state.paused ? 1 : state.quality);
  const size = `${vw}x${vh}@${scale.toFixed(2)}`;
  if (size !== state.lastSize) {
    state.lastSize = size;
    scene.resize(vw, vh, scale);
  }
  scene.render({
    camera: { ...cam, tanHalf: TAN_HALF },
    sun,
    planet: { pos: [0, 0, 0], radius: 1, type: state.shown, frame: planetFrame(state.shown, state.spin + (state.shown === SATURN ? 0 : turn)), ring: M.easeOut(state.ringOpen) },
    moon,
    universe: 1,
    time: state.time,
    smear,
    grain: reducedMotion.matches ? 0 : 0.0015,
    sunScreen: [sunScreen.x, sunScreen.y],
    sunVisibility: sunScreen.vis,
    geometry: orbit && { view, proj, ribbonCount: orbit.ribbonCount, satS: satM / TAU, orbit: labWeight, line: lab.orbit },
  });
}

function updateNavigation(dominant) {
  // --- HUD: chapter number and the current section in the navigation
  if (dominant !== state.dominant) {
    state.dominant = dominant;
    $('#chapter-now').textContent = String(chapters.indexOf(dominant) + 1).padStart(2, '0');
    $$('.nav a').forEach((a) => {
      if (a.dataset.nav === dominant.key) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  }
}

function adaptQuality(frameMs) {
  if (fixedQuality) return;
  state.frames += 1;
  if (state.frames < 50) return; // let shaders warm up
  state.frameAvg += (frameMs - state.frameAvg) * 0.05;
  if (state.frames % 60) return;
  let next = state.quality;
  if (state.frameAvg > 26 && next > 0.84) next = Math.max(0.84, next - 0.08);
  else if (state.frameAvg < 19 && next < 1) next = Math.min(1, next + 0.08);
  if (next !== state.quality) {
    state.quality = next;
    state.dirty = true;
  }
}

let scene = null;
let last = performance.now();
let lastLab = '';

function tick(now) {
  requestAnimationFrame(tick);
  if (document.hidden) {
    last = now;
    return;
  }
  const ms = Math.max(0, now - last);
  const dt = debugStep || Math.min(0.05, ms / 1000 || 0.016);
  last = now;
  if (!scene) return;

  if (state.paused && !state.dirty && !state.settling) return;
  const { cur } = lab;
  ['hp', 'ha', 'inc'].forEach((key) => {
    cur[key] = reducedMotion.matches ? lab[key] : M.damp(cur[key], lab[key], 9, dt);
  });
  const labElements = Lab.elements(cur.hp, cur.ha, cur.inc);
  const labKey = `${cur.hp.toFixed(1)}|${cur.ha.toFixed(1)}|${cur.inc.toFixed(2)}`;
  const labMoving = labKey !== lastLab;
  lastLab = labKey;

  if (!state.paused) adaptQuality(ms);
  renderFrame(dt, labElements, labMoving);
}

// ---------------------------------------------------------------- lab controls

function fillTrack(input) {
  const pct = ((input.value - input.min) / (input.max - input.min)) * 100;
  input.style.setProperty('--fill', `${pct}%`);
}

function syncLab() {
  const el = Lab.elements(lab.hp, lab.ha, lab.inc);
  $('#hp').value = Lab.altToSlider(lab.hp);
  $('#ha').value = Lab.altToSlider(lab.ha);
  $('#inc').value = lab.inc;
  $('#hp-out').textContent = Lab.formatAlt(lab.hp);
  $('#ha-out').textContent = Lab.formatAlt(lab.ha);
  $('#inc-out').textContent = `${nf1.format(lab.inc)}°`;
  $('#hp').setAttribute('aria-valuetext', Lab.formatAlt(lab.hp));
  $('#ha').setAttribute('aria-valuetext', Lab.formatAlt(lab.ha));
  $('#inc').setAttribute('aria-valuetext', `${nf1.format(lab.inc)} градусов`);
  $$('.slider input').forEach(fillTrack);
  $('#out-period').textContent = Lab.formatPeriod(el.T);
  $('#out-vp').textContent = Lab.formatSpeed(el.vp);
  $('#out-va').textContent = Lab.formatSpeed(el.va);
  $('#out-revs').textContent = Lab.formatRevs(el.revsPerDay);
  $('[data-name="hp"]').textContent = nf0.format(lab.hp);
  $('[data-name="ha"]').textContent = nf0.format(lab.ha);
  $('[data-name="sat"]').textContent = Lab.PRESETS.find((p) => p.id === lab.preset)?.name ?? 'Спутник';
  state.dirty = true;
}

function setPreset(id) {
  const preset = Lab.PRESETS.find((p) => p.id === id);
  if (!preset) return;
  lab.hp = preset.hp;
  lab.ha = preset.ha;
  lab.inc = preset.inc;
  lab.preset = id;
  $$('.presets button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === id)));
  syncLab();
}

function setAlt(key, km) {
  km = Lab.roundAlt(km);
  lab[key] = km;
  // the apogee is never below the perigee
  if (key === 'hp' && lab.ha < km) lab.ha = km;
  if (key === 'ha' && lab.hp > km) lab.hp = km;
  lab.preset = null;
  $$('.presets button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  syncLab();
}

// ---------------------------------------------------------------- world facts

const factNodes = {};
$$('#world-facts [data-fact]').forEach((node) => {
  factNodes[node.dataset.fact] = node;
});
const factFormat = {
  diameter: (v) => nf0.format(v),
  gravity: (v) => nf2.format(v),
  moons: (v) => nf0.format(v),
  dist: (v) => (v < 1000 ? nf1.format(v) : nf0.format(v)),
  temp: signed,
};

function showWorld(index) {
  state.dirty = true;
  state.selected = index;
  state.region = 'worlds'; // the visitor asked for this planet: it is shown at once
  $$('[data-world]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.world) === index)));
  const next = WORLDS[index];
  // Publish one consistent set of values, including for screen readers.
  Object.entries(next).forEach(([key, value]) => {
    factNodes[key].textContent = factFormat[key] ? factFormat[key](value) : value;
  });
  document.documentElement.dataset.planet = index;
}

// ---------------------------------------------------------------- start

function bindUI() {
  $$('[data-turn]').forEach((button) => button.addEventListener('click', () => {
    state.turns[state.selected] += Number(button.dataset.turn) * Math.PI / 6;
    state.dirty = true;
  }));
  $$('[data-world]').forEach((button) => button.addEventListener('click', () => showWorld(Number(button.dataset.world))));
  $$('.presets button').forEach((button) => button.addEventListener('click', () => setPreset(button.dataset.preset)));
  $('#hp').addEventListener('input', (event) => setAlt('hp', Lab.sliderToAlt(Number(event.target.value))));
  $('#ha').addEventListener('input', (event) => setAlt('ha', Lab.sliderToAlt(Number(event.target.value))));
  $('#inc').addEventListener('input', (event) => {
    lab.inc = Number(event.target.value);
    lab.preset = null;
    $$('.presets button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    syncLab();
  });
  $('#lab-reset').addEventListener('click', () => {
    setPreset('iss');
    setOrbit(true);
  });

  const pause = $('#pause');
  const showPause = () => {
    pause.setAttribute('aria-pressed', String(state.paused));
    const label = state.paused ? 'Продолжить анимацию' : 'Остановить анимацию';
    pause.setAttribute('aria-label', label);
    pause.title = label;
  };
  pause.addEventListener('click', () => {
    state.dirty = true;
    state.paused = !state.paused;
    showPause();
  });
  showPause();

  const toggle = $('#orbit-toggle');
  const setOrbit = (on) => {
    lab.orbit = on ? 1 : 0;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.textContent = on ? 'Орбита: вкл.' : 'Орбита: выкл.';
    state.dirty = true;
  };
  toggle.addEventListener('click', () => setOrbit(!lab.orbit));

  window.addEventListener('pointermove', (event) => {
    if (reducedMotion.matches || state.paused || event.pointerType === 'touch') return;
    state.pointer.x = event.clientX / window.innerWidth - 0.5;
    state.pointer.y = event.clientY / window.innerHeight - 0.5;
  }, { passive: true });

  const reveal = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-in');
        reveal.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  chapters.forEach((chapter) => reveal.observe(chapter.el));

  window.addEventListener('scroll', () => {
    state.dirty = true;
    if (!scene) updateNavigation(updateWeights());
  }, { passive: true });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) {
      state.paused = true;
      state.whip = null;
      state.pointer = { x: 0, y: 0, sx: 0, sy: 0 };
      showPause();
    }
    state.dirty = true;
  });
}

async function start() {
  readSceneVars();
  bindUI();
  setPreset('iss');
  window.addEventListener('resize', readSceneVars);
  if (document.fonts) document.fonts.ready.then(readSceneVars);

  try {
    scene = new Scene(canvas);
  } catch (error) {
    document.documentElement.classList.add('no-webgl');
    updateNavigation(updateWeights());
    $('#telemetry').textContent = 'Статичный режим';
    return;
  }
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    document.documentElement.classList.add('no-webgl');
    document.documentElement.classList.remove('scene-ready');
  });
  canvas.addEventListener('webglcontextrestored', () => window.location.reload());

  try {
    await scene.load('textures/', (done, total) => {
      $('#telemetry').textContent = `Карта поверхности · ${done}/${total}`;
    });
  } catch (error) {
    document.documentElement.classList.add('no-webgl');
    scene = null;
    updateNavigation(updateWeights());
    $('#telemetry').textContent = 'Статичный режим';
    return;
  }
  document.documentElement.classList.add('scene-ready');
  $('#telemetry').textContent = 'WebGL 2';
  scene.loadDetail('textures/', () => { state.dirty = true; });
  window.orbital = { scene, state, lab }; // debug handle, also handy in the console
  requestAnimationFrame(tick);
}

start();
