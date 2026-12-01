import { WIDTH, DEPTH, DETECTOR_WIDTH, PHOTONS, tracePulse, detects } from './transport.mjs?v=1';

const canvas = document.querySelector('#paths');
const viewport = document.querySelector('#viewport');
const ctx = canvas.getContext('2d');
const slider = document.querySelector('#detector');
const positionReadout = document.querySelector('#detector-position');
const gapReadout = document.querySelector('#gap');
const hitReadout = document.querySelector('#hits');
const pulseStatus = document.querySelector('#pulse-state-text');
const announcement = document.querySelector('#announcement');
const fire = document.querySelector('#fire');
const replay = document.querySelector('#replay');
const outcomeReadouts = {
  returned: document.querySelector('#return-count'),
  absorbed: document.querySelector('#absorb-count'),
  escaped: document.querySelector('#escape-count'),
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const BOARD = { width: 850, height: 453 };
const SLAB = { left: 60, right: 824, top: 107, bottom: 389 };
const slabWidth = SLAB.right - SLAB.left;
const slabHeight = SLAB.bottom - SLAB.top;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const toX = x => SLAB.left + x * slabWidth / WIDTH;
const toY = z => SLAB.top + z * slabHeight / DEPTH;
const toPosition = x => (x - SLAB.left) * WIDTH / slabWidth;
const colour = { returned: '#baa1ff', absorbed: '#ffd294', escaped: '#9d91b5', detected: '#a3ffda' };

let framing;
let board;
let source = 7.1;
let detector = 9.6;
let seed = 20261201;
let pulse;
let elapsed = 0;
let animation = null;
let start = 0;
let dragPointer = null;
let press = null;

function makeBoard(fontSize) {
  const layer = document.createElement('canvas');
  layer.width = BOARD.width;
  layer.height = BOARD.height;
  const pen = layer.getContext('2d');
  const field = pen.createLinearGradient(0, SLAB.top, 0, SLAB.bottom);
  field.addColorStop(0, '#32234d');
  field.addColorStop(.37, '#2b2142');
  field.addColorStop(1, '#211b36');
  pen.fillStyle = field;
  pen.fillRect(SLAB.left, SLAB.top, slabWidth, slabHeight);
  pen.font = `${fontSize}px system-ui, sans-serif`;
  pen.textBaseline = 'middle';
  for (let depth = 0; depth <= DEPTH; depth++) {
    const y = toY(depth);
    pen.strokeStyle = depth === 0 ? '#ac92c8' : '#8973a63c';
    pen.beginPath();
    pen.moveTo(SLAB.left, y);
    pen.lineTo(SLAB.right, y);
    pen.stroke();
    pen.fillStyle = '#b6aaca';
    pen.textAlign = 'right';
    pen.fillText(String(depth), SLAB.left - 11, y);
  }
  pen.save();
  pen.translate(17, (SLAB.top + SLAB.bottom) / 2);
  pen.rotate(-Math.PI / 2);
  pen.textAlign = 'center';
  pen.fillStyle = '#c8bad8';
  pen.fillText('Depth (mm)', 0, 0);
  pen.restore();

  for (let x = 0; x <= WIDTH; x += 3) {
    const px = toX(x);
    pen.strokeStyle = '#a18cb13a';
    pen.beginPath();
    pen.moveTo(px, SLAB.top);
    pen.lineTo(px, SLAB.bottom);
    pen.stroke();
    pen.textAlign = 'center';
    pen.fillStyle = '#b6aaca';
    pen.fillText(String(x), px, SLAB.bottom + 19);
  }
  pen.fillStyle = '#c8bad8';
  pen.fillText('Surface position (mm)', (SLAB.left + SLAB.right) / 2, SLAB.bottom + 44);

  // A faint static grain keeps the tissue field distinct from the plot area.
  let n = 6623;
  const grain = () => ((n = (Math.imul(1664525, n) + 1013904223) >>> 0) / 4294967296);
  pen.fillStyle = '#d2b6f41e';
  for (let i = 0; i < 1050; i++) pen.fillRect(SLAB.left + grain() * slabWidth, SLAB.top + grain() * slabHeight, 1.1, 1.1);
  return layer;
}

function layout() {
  const r = canvas.getBoundingClientRect();
  const scale = Math.min(r.width / BOARD.width, r.height / BOARD.height);
  if (scale <= 0) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(r.width * ratio);
  canvas.height = Math.round(r.height * ratio);
  framing = { scale, ratio, width: r.width, height: r.height, x: (r.width - BOARD.width * scale) / 2, y: (r.height - BOARD.height * scale) / 2 };
  board = makeBoard(Math.max(14, 10 / scale));
  render();
}

function dataFrom(packets) {
  const paths = packets.map((photon, index) => {
    const nodes = photon.points.map(p => ({ x: toX(p.x), y: toY(p.z), distance: p.distance }));
    return { photon, nodes, delay: index * 4.7, duration: clamp(485 + 44 * photon.distance, 560, 1780) };
  });
  const duration = Math.max(...paths.map(path => path.delay + path.duration));
  return { paths, duration };
}

function updateControls() {
  positionReadout.value = `${detector.toFixed(1)} mm`;
  slider.setAttribute('aria-valuetext', `${detector.toFixed(1)} millimetres along the surface`);
  gapReadout.textContent = `${Math.abs(detector - source).toFixed(1)} mm`;
}

function updateOutcomes() {
  const counts = { returned: 0, absorbed: 0, escaped: 0 };
  let hits = 0;
  if (pulse) for (const path of pulse.paths) {
    if (elapsed < path.delay + path.duration) continue;
    counts[path.photon.outcome]++;
    if (detects(path.photon, detector)) hits++;
  }
  const next = String(hits);
  if (hitReadout.value !== next) hitReadout.value = next;
  for (const [outcome, readout] of Object.entries(outcomeReadouts)) {
    const total = String(counts[outcome]);
    if (readout.textContent !== total) readout.textContent = total;
  }
  return hits;
}

function announceResults(hits) {
  announcement.textContent = `Detector at ${detector.toFixed(1)} millimetres. ${hits} of ${PHOTONS} photons caught.`;
}

function beginPulse(position, animate = true) {
  source = clamp(position, .05, WIDTH - .05);
  pulse = dataFrom(tracePulse(source, seed));
  updateControls();
  play(animate);
}

function play(animate = true) {
  if (animation !== null) cancelAnimationFrame(animation);
  animation = null;
  replay.disabled = false;
  if (!animate || reduceMotion.matches) {
    elapsed = pulse.duration;
    pulseStatus.textContent = 'Pulse complete';
    announceResults(updateOutcomes());
    render();
    return;
  }
  elapsed = 0;
  start = performance.now();
  pulseStatus.textContent = 'Pulse in progress';
  updateOutcomes();
  render();
  animation = requestAnimationFrame(tick);
}

function tick(now) {
  elapsed = Math.min(pulse.duration, now - start);
  const hits = updateOutcomes();
  render();
  if (elapsed < pulse.duration) animation = requestAnimationFrame(tick);
  else {
    animation = null;
    pulseStatus.textContent = 'Pulse complete';
    announceResults(hits);
  }
}

function traceLine(path, fraction) {
  const target = path.photon.distance * fraction;
  const { nodes } = path;
  let tip = nodes[0];
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  for (let i = 1; i < nodes.length; i++) {
    const next = nodes[i];
    if (next.distance > target) {
      const weight = (target - tip.distance) / (next.distance - tip.distance);
      tip = { x: tip.x + (next.x - tip.x) * weight, y: tip.y + (next.y - tip.y) * weight };
      ctx.lineTo(tip.x, tip.y);
      break;
    }
    tip = next;
    ctx.lineTo(tip.x, tip.y);
  }
  ctx.stroke();
  return tip;
}

function dot(x, y, size) {
  ctx.beginPath();
  ctx.arc(x, y, size, 0, 2 * Math.PI);
  ctx.fill();
}

function drawPaths() {
  if (!pulse) return;
  const caught = [];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const path of pulse.paths) {
    const fraction = clamp((elapsed - path.delay) / path.duration, 0, 1);
    if (!fraction) continue;
    if (fraction === 1 && detects(path.photon, detector)) {
      caught.push(path);
      continue;
    }
    const kind = path.photon.outcome;
    ctx.strokeStyle = fraction < 1 ? colour.returned : colour[kind];
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = fraction < 1 ? .18 : kind === 'escaped' ? .095 : .16;
    ctx.lineWidth = .86;
    const end = traceLine(path, fraction);
    if (fraction < 1 || kind !== 'escaped') {
      ctx.globalAlpha = fraction < 1 ? .74 : kind === 'absorbed' ? .62 : .57;
      dot(end.x, end.y, fraction < 1 ? 2.15 : 1.8);
    }
  }
  ctx.strokeStyle = colour.detected;
  ctx.fillStyle = colour.detected;
  ctx.lineWidth = 1.7;
  for (const path of caught) {
    ctx.globalAlpha = .87;
    const end = traceLine(path, 1);
    ctx.globalAlpha = 1;
    dot(end.x, end.y, 2.7);
  }
  ctx.globalAlpha = 1;
}

function drawInstruments() {
  const srcX = toX(source);
  const detX = toX(detector);
  const half = slabWidth * DETECTOR_WIDTH / WIDTH / 2;
  ctx.font = `600 ${Math.max(15, 11 / framing.scale)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const glow = ctx.createRadialGradient(srcX, SLAB.top - 15, 0, srcX, SLAB.top - 15, 26);
  glow.addColorStop(0, '#fbd5a9be');
  glow.addColorStop(1, '#fbd5a900');
  ctx.fillStyle = glow;
  dot(srcX, SLAB.top - 13, 27);
  ctx.fillStyle = '#ffdaae';
  dot(srcX, SLAB.top - 18, 5.2);
  ctx.fillRect(srcX - 1, SLAB.top - 13, 2, 14);
  ctx.fillText('Light source', clamp(srcX, SLAB.left + 27, SLAB.right - 36), SLAB.top - 59);

  ctx.fillStyle = '#a6f1d129';
  ctx.fillRect(detX - half, SLAB.top - 2, half * 2, 13);
  ctx.strokeStyle = '#a6f1d1';
  ctx.lineWidth = 2.1;
  ctx.beginPath();
  ctx.moveTo(detX - half, SLAB.top - 4);
  ctx.lineTo(detX - half, SLAB.top + 10);
  ctx.lineTo(detX + half, SLAB.top + 10);
  ctx.lineTo(detX + half, SLAB.top - 4);
  ctx.stroke();
  ctx.fillStyle = '#a6f1d1';
  ctx.beginPath();
  ctx.roundRect(detX - 17, SLAB.top - 12, 34, 7, 4);
  ctx.fill();
  ctx.fillText('Detector', detX, SLAB.top - 32);
}

function render() {
  if (!framing) return;
  const { ratio, width, height, scale, x, y } = framing;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#161326';
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.drawImage(board, 0, 0);
  drawPaths();
  drawInstruments();
  ctx.restore();
}

function moveDetector(value, speak = false) {
  detector = clamp(Math.round(value * 10) / 10, 1, WIDTH - 1);
  slider.value = String(detector);
  updateControls();
  const hits = updateOutcomes();
  if (speak && animation === null) announceResults(hits);
  render();
}

function pointFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left - framing.x) / framing.scale,
    y: (event.clientY - rect.top - framing.y) / framing.scale,
  };
}

function overDetector(point) {
  const half = slabWidth * DETECTOR_WIDTH / WIDTH / 2;
  return Math.abs(point.x - toX(detector)) <= half + 8 && point.y >= SLAB.top - 48 && point.y <= SLAB.top + 15;
}

function onDown(event) {
  if (!framing || event.button !== 0 || !event.isPrimary || dragPointer !== null) return;
  const point = pointFromEvent(event);
  if (point.x < SLAB.left || point.x > SLAB.right || point.y < SLAB.top - 65 || point.y > SLAB.top + Math.max(20, 12 / framing.scale)) return;
  if (overDetector(point)) {
    dragPointer = event.pointerId;
    canvas.dataset.dragging = 'true';
    canvas.setPointerCapture(dragPointer);
  } else {
    press = { id: event.pointerId, ...point };
  }
}

function onMove(event) {
  if (!framing) return;
  const point = pointFromEvent(event);
  if (event.pointerId === dragPointer) moveDetector(toPosition(point.x));
  else canvas.dataset.overDetector = String(overDetector(point));
}

function cancelPointer(event) {
  if (event.pointerId === dragPointer) {
    dragPointer = null;
    canvas.dataset.dragging = 'false';
  }
  if (event.pointerId === press?.id) press = null;
}

function onUp(event) {
  if (event.pointerId === dragPointer) {
    moveDetector(toPosition(pointFromEvent(event).x), true);
    cancelPointer(event);
    return;
  }
  if (event.pointerId !== press?.id) return;
  const point = pointFromEvent(event);
  if (Math.hypot(press.x - point.x, press.y - point.y) <= 22) {
    seed++;
    beginPulse(toPosition(point.x));
  }
  press = null;
}

if (ctx) {
  slider.addEventListener('input', () => moveDetector(Number(slider.value)));
  slider.addEventListener('change', () => announceResults(updateOutcomes()));
  fire.addEventListener('click', () => { seed++; beginPulse(source); });
  replay.addEventListener('click', () => play());
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', cancelPointer);
  canvas.addEventListener('lostpointercapture', cancelPointer);
  canvas.addEventListener('pointerleave', event => {
    canvas.dataset.overDetector = 'false';
    if (event.pointerId === press?.id) press = null;
  });
  reduceMotion.addEventListener('change', event => { if (event.matches && animation !== null) play(false); });
  new ResizeObserver(layout).observe(viewport);
  layout();
  beginPulse(source, false);
} else {
  pulseStatus.textContent = 'Canvas unavailable';
  fire.disabled = true;
  slider.disabled = true;
}
