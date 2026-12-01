// Distances are in mm. These coefficients are illustrative and uniform.
export const WIDTH = 18;
export const DEPTH = 7;
export const DETECTOR_WIDTH = 2;
export const PHOTONS = 160;
const SCATTERING = 1.04;
const ABSORPTION = 0.075;
const EXTINCTION = SCATTERING + ABSORPTION;

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function trace(source, random) {
  let x = source;
  let z = 0;
  let dx = 0;
  let dz = 1;
  let distance = 0;
  const points = [{ x, z, distance }];

  for (;;) {
    // In the absence of collisions, find the first boundary on this ray.
    const top = dz < 0 ? -z / dz : Infinity;
    const bottom = dz > 0 ? (DEPTH - z) / dz : Infinity;
    const side = dx < 0 ? -x / dx : dx > 0 ? (WIDTH - x) / dx : Infinity;
    const boundary = Math.min(top, bottom, side);
    const flight = -Math.log1p(-random()) / EXTINCTION;
    const stop = flight >= boundary;
    const travel = stop ? boundary : flight;
    x = Math.max(0, Math.min(WIDTH, x + dx * travel));
    z = Math.max(0, Math.min(DEPTH, z + dz * travel));
    distance += travel;
    points.push({ x, z, distance });

    if (stop) return { points, distance, outcome: boundary === top ? 'returned' : 'escaped', exitX: x };
    if (random() < ABSORPTION / EXTINCTION) return { points, distance, outcome: 'absorbed', exitX: null };

    // Uniform direction on the 3D sphere. The y component is unobserved,
    // so only x and z are needed in the model and its projection.
    dz = 2 * random() - 1;
    dx = Math.sqrt(Math.max(0, 1 - dz * dz)) * Math.cos(2 * Math.PI * random());
  }
}

export function tracePulse(position, seed = 20261201) {
  const source = Math.max(.05, Math.min(WIDTH - .05, position));
  const random = seededRandom(seed);
  return Array.from({ length: PHOTONS }, () => trace(source, random));
}

export function detects(photon, center) {
  return photon.outcome === 'returned' && Math.abs(photon.exitX - center) <= DETECTOR_WIDTH / 2;
}
