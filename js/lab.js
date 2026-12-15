// Orbital mechanics for the lab: a real Keplerian ellipse around Earth.
// Units: kilometres, seconds. Distances are mapped to screen by a log curve,
// because a geostationary orbit is 6.6 Earth radii and LEO is 1.06.

import { deg } from './math.js';

export const MU = 398600.4418; // Earth's gravitational parameter, km^3/s^2
export const R_EARTH = 6371; // mean radius, km
export const WARP = 1000; // time acceleration on screen
const VIS_SCALE = 2.35; // how far the log curve stretches an orbit
const TWO_PI = Math.PI * 2;

export const PRESETS = [
  { id: 'iss', name: 'МКС', hp: 408, ha: 408, inc: 51.6 },
  { id: 'sputnik', name: 'Спутник-1', hp: 215, ha: 939, inc: 65.1 },
  { id: 'molniya', name: 'Молния', hp: 500, ha: 39700, inc: 63.4 },
  { id: 'geo', name: 'Геостационар', hp: 35786, ha: 35786, inc: 0 },
];

export function elements(hp, ha, inc) {
  const rp = R_EARTH + hp; // perigee radius
  const ra = R_EARTH + ha; // apogee radius
  const a = (rp + ra) / 2; // semi-major axis
  const e = (ra - rp) / (ra + rp);
  const T = TWO_PI * Math.sqrt(a ** 3 / MU); // Kepler's third law
  return {
    hp, ha, inc, rp, ra, a, e, T, n: TWO_PI / T,
    // vis-viva: speed at any radius of the ellipse
    vp: Math.sqrt(MU * (2 / rp - 1 / a)),
    va: Math.sqrt(MU * (2 / ra - 1 / a)),
    revsPerDay: 86400 / T,
  };
}

// Solve Kepler's equation M = E - e sin E by Newton's method.
export function solveKepler(M, e) {
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 6; i++) {
    E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  }
  return E;
}

export const visualRadius = (r) => 1 + VIS_SCALE * Math.log(r / R_EARTH);

// Orientation of the drawing: the perigee looks to the lower left, in front of the planet,
// the apogee leaves for the upper right, behind it.
const OMEGA = deg(-38); // argument of perigee, rotation inside the orbital plane

// Position on the drawn orbit for the mean anomaly M (radians). The same mapping is used
// for the ribbon and for the satellite, so the satellite always sits on the line.
export function orbitPoint(el, M) {
  const E = solveKepler(((M % TWO_PI) + TWO_PI) % TWO_PI, el.e);
  const nu = 2 * Math.atan2(
    Math.sqrt(1 + el.e) * Math.sin(E / 2),
    Math.sqrt(1 - el.e) * Math.cos(E / 2),
  );
  const r = visualRadius(el.a * (1 - el.e * Math.cos(E)));
  // in the orbital plane: x towards the perigee, z along the motion
  let x = r * Math.cos(nu);
  let z = r * Math.sin(nu);
  let y = 0;
  // argument of perigee (about the orbit normal)
  const co = Math.cos(OMEGA), so = Math.sin(OMEGA);
  [x, z] = [x * co + z * so, -x * so + z * co];
  // inclination (about the line of nodes)
  const ci = Math.cos(deg(el.inc)), si = Math.sin(deg(el.inc));
  [y, z] = [y * ci - z * si, y * si + z * ci];
  return [x, y, z];
}

// Mean anomaly of the satellite at (warped) time t.
export function meanAnomaly(el, t) {
  return (el.n * t) % TWO_PI;
}

// ---- log slider mapping: 150 km .. 40 000 km ----
export const ALT_MIN = 150;
export const ALT_MAX = 40000;

export const sliderToAlt = (v) =>
  Math.exp(Math.log(ALT_MIN) + ((Math.log(ALT_MAX) - Math.log(ALT_MIN)) * v) / 1000);
export const altToSlider = (km) =>
  (1000 * (Math.log(km) - Math.log(ALT_MIN))) / (Math.log(ALT_MAX) - Math.log(ALT_MIN));
// Values a person would type: round to a step that depends on the magnitude.
export function roundAlt(km) {
  const step = km < 1000 ? 10 : km < 10000 ? 100 : 1000;
  return Math.min(ALT_MAX, Math.max(ALT_MIN, Math.round(km / step) * step));
}

// ---- number formatting in Russian ----
const nf1 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf3 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 3, maximumFractionDigits: 3 });

export function formatAlt(km) {
  return `${nf0.format(km)} км`;
}

export function formatPeriod(seconds) {
  if (seconds < 7200) return `${nf1.format(seconds / 60)} мин`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds - hours * 3600) / 60);
  return `${hours} ч ${minutes.toString().padStart(2, '0')} мин`;
}

export const formatSpeed = (kms) => `${nf2.format(kms)} км/с`; // kilometres per second
export const formatRevs = (n) => nf1.format(n);
export const formatEcc = (e) => nf3.format(e);
