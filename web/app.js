// The page itself. The slow work is in worker.js, so the page stays quick.
import { sketch } from './turning.js';
import { PENS } from './engine/pens.js';
import { makeGlb, sampleRobot } from './shapes.js';

const $ = (id) => document.getElementById(id);
const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// ---------- the worker ----------
let worker = null, lastId = 0;
const waiting = new Map();

function start() {
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.stage) { $('stage-text').textContent = `${data.stage}…`; return; }
    const job = waiting.get(data.id);
    if (!job) return;
    waiting.delete(data.id);
    data.error ? job.reject(new Error(data.error)) : job.resolve(data.result);
  };
  worker.onerror = (e) => {
    e.preventDefault();
    stop(new Error("This browser couldn't start the drawing engine. Try a current version of Chrome, Edge, Firefox or Safari."));
  };
}

function stop(error) {
  worker?.terminate();
  worker = null;
  const jobs = [...waiting.values()];
  waiting.clear();
  for (const job of jobs) job.reject(error);
}

function ask(job, fields) {
  if (!worker) start();
  const id = ++lastId;
  return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage({ id, job, ...fields }); });
}

// ---------- what the drawing should be ----------
const FIRST_VIEW = { yaw: -55, pitch: 25, tip: 0, roll: 0 };
let view = { ...FIRST_VIEW }, name = '', model = null, result = null, turning = false, opening = 0;
const smallest = () => 400 * (Number($('smallest').value) / 100) ** 2; // finer steps at the small end
const pressed = (group) => document.querySelector(`#${group} [aria-pressed="true"]`).dataset;
const look = () => ({ style: pressed('styles').style, pen: pressed('pens').pen, color: $('color').value, thickness: Number($('thickness').value) });

// Only one drawing is made at a time. Changes made meanwhile are picked up by the next one.
let busy = false, need = null; // need: 'draw' for a new view, 'look' for a new style or color
async function update(what) {
  if (!model) return;
  if (need !== 'draw') need = what;
  if (busy) return;
  busy = true;
  const mine = model;
  const slow = setTimeout(() => { $('status').textContent = 'Drawing…'; }, 150), verySlow = setTimeout(() => { $('status').textContent = 'Still drawing. This is a big model.'; $('stop').hidden = false; }, 6000);
  try {
    while (need && model === mine && !turning) {
      const job = need;
      need = null;
      const r = await ask(job, { view: { ...view, smallest: smallest() }, look: look() });
      if (model !== mine) return;
      result = { ...result, ...r };
      if (!need && !turning) await show();
    }
    $('draw-error').hidden = true;
  } catch (e) {
    if (model !== mine) return;
    need = null;
    result = null;
    enableSaving();
    if (!worker) { forget(); return showFileError(e.message); } // stopped, or the engine quit
    $('draw-error').textContent = e.message;
    $('draw-error').hidden = false;
  } finally {
    clearTimeout(slow); clearTimeout(verySlow);
    if (model === mine || !model) { busy = false; $('stop').hidden = true; }
    if (result && !turning) tellStatus();
  }
}

async function show() {
  const img = $('drawing'), old = img.src, url = URL.createObjectURL(new Blob([result.svg], { type: 'image/svg+xml' })), next = new Image();
  next.src = url;
  await next.decode().catch(() => {}); // so there is no flash between the old drawing and the new one
  img.src = url;
  img.hidden = turning;
  if (old.startsWith('blob:')) URL.revokeObjectURL(old);
  if (!turning) $('turning').hidden = true;
  $('paper').classList.toggle('dark', isPale($('color').value));
  enableSaving();
}

function tellStatus() {
  const { parts, drawn } = result.stats;
  $('status').textContent = `${plural(result.lines, 'line')}. Not to scale.`;
  $('hidden-count').textContent = drawn === parts ? `Showing ${parts === 1 ? 'the only part' : `all ${plural(parts, 'part')}`}` : `Hiding ${(parts - drawn).toLocaleString('en-US')} of ${plural(parts, 'part')}`;
}

const isPale = (c) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)); return 0.3 * r + 0.59 * g + 0.11 * b > 165; };
function enableSaving() { $('save-svg').disabled = $('save-png').disabled = !result; }

function forget() {
  model = result = null;
  busy = false; need = null;
  $('bench').hidden = true;
  $('look-hint').textContent = 'Open a file first. Your drawing will show up here.';
  enableSaving();
}

// ---------- opening a file ----------
function showFileError(message) {
  $('file-error').textContent = message;
  $('file-error').hidden = false;
  $('drop').classList.remove('has-file');
  $('drop-text').textContent = 'Drop another file here, or choose it';
  $('file-error').scrollIntoView({ block: 'nearest' });
}

async function open(file, fileName = file.name) {
  const mine = ++opening;
  if (waiting.size) stop(new Error('stopped')); // whatever the last file was doing doesn't matter now
  forget();
  name = fileName.replace(/\.\w+$/, '') || 'drawing';
  $('file-error').hidden = $('draw-error').hidden = true;
  $('save-status').textContent = '';
  $('drop').classList.add('has-file');
  $('drop-text').textContent = fileName;
  $('stage-text').textContent = 'Opening the file…';
  $('working').hidden = false;
  try {
    const opened = await ask('open', { file, name: fileName });
    if (mine !== opening) return;
    model = opened;
    // The three-quarter view that shows the model's long side
    const { lo, hi } = model.bounds, deep = model.up === 'y' ? 2 : 1;
    const yaw = hi[0] - lo[0] >= hi[deep] - lo[deep] ? -55 : 35;
    $('views').firstElementChild.dataset.yaw = yaw;
    view = { ...FIRST_VIEW, yaw };
    $('smallest').value = $('smallest').defaultValue;
    $('drawing').hidden = true;
    $('bench').hidden = false;
    $('paper').setAttribute('aria-label', `Line drawing of ${name}`);
    $('drawing').alt = `Line drawing of ${name}`;
    $('look-hint').textContent = 'Drag the drawing to turn it. With a keyboard, use the arrow keys.' + (model.missing ? ` ${plural(model.missing, 'shape was', 'shapes were')} missing from the zip, so the drawing may have gaps.` : '');
    pressView();
    update('draw');
    $('look-title').focus({ preventScroll: true });
    $('studio').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (e) {
    if (mine !== opening) return;
    showFileError(e.message);
  } finally {
    if (mine === opening) $('working').hidden = true;
  }
}

$('file').onchange = () => { const [f] = $('file').files; $('file').value = ''; if (f) open(f); };
$('sample').onclick = () => open(new Blob([makeGlb(sampleRobot())]), 'Sample robot.glb');
addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', (e) => { e.preventDefault(); $('drop').classList.remove('over'); const [f] = e.dataTransfer.files; if (f) open(f); });
$('stop').onclick = () => {
  stop(new Error('Stopped. To draw this model, export it again with the Resolution set to Coarse, or export just one part of it.'));
};

// ---------- turning it ----------
function pressView() {
  for (const b of $('views').children) b.setAttribute('aria-pressed', String(Number(b.dataset.yaw) === view.yaw && Number(b.dataset.pitch) === view.pitch));
}

let frame = 0;
function showSketch() {
  $('turning').hidden = false;
  $('drawing').hidden = true;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => { if (model) sketch($('turning'), model.turning, { view, up: model.up, color: $('color').value }); });
}

function turnBy(yaw, pitch) {
  view.yaw = ((view.yaw + yaw + 180) % 360 + 360) % 360 - 180;
  view.pitch = Math.max(-90, Math.min(90, view.pitch + pitch));
  pressView();
  showSketch();
}

let from = null;
$('paper').onpointerdown = (e) => {
  if (!model || e.button || from) return;
  from = { id: e.pointerId, x: e.clientX, y: e.clientY };
  $('paper').setPointerCapture(e.pointerId);
};
$('paper').onpointermove = (e) => {
  if (!from || e.pointerId !== from.id) return;
  const dx = e.clientX - from.x, dy = e.clientY - from.y;
  if (!turning && Math.hypot(dx, dy) < 3) return;
  turning = true;
  from.x = e.clientX; from.y = e.clientY;
  const speed = 200 / Math.min(700, $('paper').clientWidth); // degrees for each pixel
  turnBy(-dx * speed, dy * speed);
};
$('paper').onpointerup = $('paper').onpointercancel = (e) => {
  if (!from || e.pointerId !== from.id) return;
  from = null;
  if (turning) { turning = false; update('draw'); }
};
let settle = 0;
$('paper').onkeydown = (e) => {
  const by = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, 15], ArrowDown: [0, -15] }[e.key];
  if (!by || !model || e.metaKey || e.ctrlKey || e.altKey) return;
  e.preventDefault();
  turnBy(...by);
  clearTimeout(settle);
  settle = setTimeout(() => update('draw'), 250);
};

$('views').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  view.yaw = Number(b.dataset.yaw); view.pitch = Number(b.dataset.pitch);
  pressView();
  showSketch();
  update('draw');
};
for (const id of ['tip', 'roll']) $(id).onclick = () => { view[id] = (view[id] + 1) % 4; showSketch(); update('draw'); };

// ---------- the look ----------
let ownColor = false; // whether the student picked a color. Until then, each line style brings its own.
for (const group of ['styles', 'pens']) $(group).onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  for (const o of $(group).children) o.setAttribute('aria-pressed', String(o === b));
  if (!ownColor) $('color').value = PENS[pressed('pens').pen].ink;
  update('look');
};
$('color').oninput = () => { ownColor = true; update('look'); };
$('thickness').oninput = () => update('look');
$('smallest').oninput = () => update('draw');

// ---------- saving ----------
function save(blob, fileName) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  $('save-status').textContent = `Saved ${fileName}.`;
}

$('save-svg').onclick = () => save(new Blob([result.svg], { type: 'image/svg+xml' }), `${name}.svg`);
$('save-png').onclick = async () => {
  const { svg, width, height } = result, longest = Number($('png-size').value), k = longest / Math.max(width, height), w = Math.round(width * k), h = Math.round(height * k);
  $('save-png').disabled = true;
  try {
    // Asking for the full size in the SVG itself keeps the lines sharp in every browser.
    const url = URL.createObjectURL(new Blob([svg.replace(/ width="\d+" height="\d+"/, ` width="${w}" height="${h}"`)], { type: 'image/svg+xml' })), img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    URL.revokeObjectURL(url);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    if (!blob) throw new Error('no picture');
    save(blob, `${name}.png`);
  } catch {
    $('save-status').textContent = "This browser couldn't make a picture that big. Pick a smaller size, or save the SVG.";
  } finally {
    enableSaving();
  }
};
