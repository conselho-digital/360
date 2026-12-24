// Tour editor. Everything stays in this browser (IndexedDB) until exported.
import { mountTour, el, safeUrl } from './viewer.js';
import { buildDemo } from './demo.js';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.js';

const $ = (id) => document.getElementById(id);
const PANO_WIDTH = 4096;
const PLAYER_FILES = [
  'player.css', 'js/viewer.js', 'js/player-main.js', 'vendor/LICENSES.txt', 'vendor/three.module.min.js',
  'vendor/three.core.min.js', 'vendor/psv-core.js', 'vendor/psv-core.css', 'vendor/psv-markers.js',
  'vendor/psv-markers.css', 'vendor/psv-gyroscope.js', 'vendor/psv-autorotate.js',
];

// ─── Storage ──────────────────────────────────────────────────────────────────

const db = await new Promise((resolve, reject) => {
  const req = indexedDB.open('tour-studio', 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('tours', { keyPath: 'id' });
    req.result.createObjectStore('files');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

function store(name, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const req = action(tx.objectStore(name));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

const urls = new Map();
const urlFor = (key) => urls.get(key) || '';

async function putFile(key, blob) {
  await store('files', 'readwrite', (s) => s.put(blob, key));
  urls.set(key, URL.createObjectURL(blob));
}

const fileKeys = (t) => [
  t.plan,
  ...t.scenes.flatMap((s) => [s.img, s.thumb, ...s.spots.map((p) => p.img)]),
].filter(Boolean);

async function dropFiles(keys) {
  for (const key of keys) {
    await store('files', 'readwrite', (s) => s.delete(key));
    URL.revokeObjectURL(urls.get(key));
    urls.delete(key);
  }
}

// ─── Images ───────────────────────────────────────────────────────────────────

// Re-encoding through a canvas also strips EXIF data, GPS included.
async function saveImage(source, maxWidth) {
  const width = Math.min(maxWidth, source.width);
  const c = Object.assign(document.createElement('canvas'),
    { width, height: Math.round(source.height * width / source.width) });
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(source, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
  if (!blob) throw new Error('Falha ao gerar imagem');
  const key = crypto.randomUUID();
  await putFile(key, blob);
  return key;
}

// Gear 360 originals are 2:1 with black corners around the two circles.
function detectKind(img) {
  if (Math.abs(img.width / img.height - 2) > 0.02) return 'flat';
  const c = Object.assign(document.createElement('canvas'), { width: 200, height: 100 });
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, 200, 100);
  const dark = ([x, y]) => { const [r, gr, b] = g.getImageData(x, y, 1, 1).data; return r + gr + b < 60; };
  const corners = [[1, 1], [98, 1], [101, 1], [198, 1], [1, 98], [98, 98], [101, 98], [198, 98]];
  // A night panorama is black along the whole top and bottom; a lens circle reaches them.
  const lensEdges = [[50, 4], [150, 4], [50, 95], [150, 95]];
  return corners.every(dark) && !lensEdges.every(dark) ? 'fisheye' : 'pano';
}

// An imported ZIP is untrusted: check every file before writing anything, re-encode
// the photos (drops EXIF) and use new ids so saved work is never overwritten.
async function restoreImages(next, zip) {
  const oldKeys = [...new Set(fileKeys(next))];
  const images = new Map();
  for (const key of oldKeys) {
    const bytes = /^[0-9a-f-]{36}$/.test(key) && zip[`fotos/${key}.jpg`];
    if (!bytes) throw new Error('Foto ausente ou inválida');
    images.set(key, await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })));
  }
  const renamed = new Map();
  for (const [key, img] of images) renamed.set(key, await saveImage(img, PANO_WIDTH));
  const swap = (key) => renamed.get(key) || '';
  next.id = crypto.randomUUID();
  next.plan = swap(next.plan);
  for (const scene of next.scenes) {
    scene.img = swap(scene.img);
    scene.thumb = swap(scene.thumb);
    for (const spot of scene.spots) spot.img = swap(spot.img);
  }
}

// ─── State ────────────────────────────────────────────────────────────────────

let tour = null;
let player = null;
let tool = null;
let previewing = false;

const emptyTour = () => ({ id: crypto.randomUUID(), title: '', whatsapp: '', start: null, plan: '', scenes: [] });
const sceneById = (id) => tour.scenes.find((s) => s.id === id);

async function save() {
  await store('tours', 'readwrite', (s) => s.put(tour));
  await listTours();
}

async function listTours() {
  const all = await store('tours', 'readonly', (s) => s.getAll());
  $('tour-list').replaceChildren(...all.map((t) =>
    el('option', { value: t.id, textContent: t.title || 'Passeio sem nome', selected: t.id === tour?.id })));
}

async function open(next) {
  tour = next;
  for (const key of fileKeys(tour)) {
    if (urls.has(key)) continue;
    const blob = await store('files', 'readonly', (s) => s.get(key));
    if (blob) urls.set(key, URL.createObjectURL(blob));
  }
  localStorage.setItem('last-tour', tour.id);
  $('title').value = tour.title;
  $('whatsapp').value = tour.whatsapp;
  await save();
  remount();
}

function remount(sceneId) {
  setTool(null);
  player?.destroy();
  player = null;
  $('empty').hidden = tour.scenes.length > 0;
  $('tour').hidden = !tour.scenes.length;
  $('plan-edit').hidden = !tour.plan;
  if (tour.plan) $('plan-img').src = urlFor(tour.plan);
  renderScenes();
  if (!tour.scenes.length) return;
  const start = tour.start;
  if (sceneId) tour.start = sceneId;
  player = mountTour($('tour'), tour, urlFor,
    previewing ? null : { onPlace, onMarker, onScene: () => queueMicrotask(renderScenes) });
  tour.start = start;
}

function renderScenes() {
  $('scenes').replaceChildren(...tour.scenes.map((s, i) => {
    const name = el('input', { value: s.name, ariaLabel: 'Nome da foto' });
    // No list rebuild here: it would swallow the click that caused the blur.
    name.onchange = async () => {
      s.name = name.value = name.value.trim() || s.name;
      await save();
      player.refresh();
    };
    const move = (step) => async () => {
      const j = i + step;
      if (j < 0 || j >= tour.scenes.length) return;
      [tour.scenes[i], tour.scenes[j]] = [tour.scenes[j], tour.scenes[i]];
      await save(); renderScenes(); player.refresh();
    };
    const star = el('button', { textContent: tour.start === s.id ? '★' : '☆', title: 'Começar por esta' });
    star.onclick = async () => { tour.start = s.id; await save(); renderScenes(); };
    const del = el('button', { textContent: '✕', title: 'Apagar foto' });
    del.onclick = () => removeScene(s);
    const img = el('img', { src: urlFor(s.thumb), alt: s.name, onclick: () => player.goto(s.id) });
    const up = el('button', { textContent: '↑', title: 'Subir', onclick: move(-1) });
    const row = el('li', { className: player?.scene === s ? 'active' : '' }, img, name, star, up, del);
    return row;
  }));
}

async function removeScene(scene) {
  if (!confirm(`Apagar "${scene.name}"?`)) return;
  const keys = [scene.img, scene.thumb, ...scene.spots.map((p) => p.img)].filter(Boolean);
  tour.scenes = tour.scenes.filter((s) => s !== scene);
  tour.scenes.forEach((s) => { s.links = s.links.filter((l) => l.to !== scene.id); });
  if (tour.start === scene.id) tour.start = tour.scenes[0]?.id || null;
  await save();
  remount();
  await dropFiles(keys);
}

// Compass direction on the plan from one pin to a point, 0 = up.
function bearing(from, to) {
  const { naturalWidth: w, naturalHeight: h } = $('plan-img');
  return Math.atan2((to.x - from.x) * w, (from.y - to.y) * h);
}

// A passage and two pins tell which way each photo faces, unless set by hand.
function alignPlan() {
  for (const scene of tour.scenes) {
    if (!scene.plan || scene.plan.manual) continue;
    const link = scene.links.find((l) => sceneById(l.to)?.plan);
    scene.plan.aligned = !!link;
    if (link) scene.plan.north = bearing(scene.plan, sceneById(link.to).plan) - link.yaw;
  }
}

// ─── Tools ────────────────────────────────────────────────────────────────────

function hint(text) {
  $('hint').textContent = text || '';
  $('hint').hidden = !text;
}

function setTool(next) {
  tool = next === tool ? null : next;
  document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  $('place-pin').classList.toggle('active', tool === 'pin');
  $('set-north').classList.toggle('active', tool === 'north');
  hint(!tool ? '' : tool === 'pin' ? 'Clique na planta, neste cômodo'
    : tool === 'north' ? 'Centralize algo, clique nele na planta'
    : 'Clique na foto para posicionar');
}

// Shows a dialog; resolves with the pressed button's value ('' when dismissed).
function ask(title, fields, buttons = [['ok', 'Salvar']]) {
  const dialog = $('dialog');
  const actions = [...buttons, ['', 'Cancelar']].map(([value, text]) =>
    el('button', { value, textContent: text, formNoValidate: true, className: value === 'ok' ? 'primary' : '' }));
  dialog.firstElementChild.replaceChildren(el('h3', { textContent: title }), ...fields, el('div', { className: 'row' }, ...actions));
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((r) => dialog.addEventListener('close', () => r(dialog.returnValue), { once: true }));
}

const field = (label, input) => el('label', {}, label, input);

function linkFields(link) {
  const here = player.scene;
  const to = el('select', {}, ...tour.scenes.filter((s) => s !== here)
    .map((s) => el('option', { value: s.id, textContent: s.name, selected: s.id === link.to })));
  const style = el('select', {}, ...[['arrow', 'Seta'], ['strip', 'Faixa'], ['door', 'Porta'], ['button', 'Botão']]
    .map(([v, t]) => el('option', { value: v, textContent: t, selected: v === link.style })));
  const label = el('input', { value: link.label, placeholder: 'Nome do destino' });
  return { to, style, label, nodes: [field('Leva para', to), field('Formato', style), field('Texto (opcional)', label)] };
}

function spotFields(spot) {
  const title = el('input', { value: spot.title });
  const text = el('textarea', { value: spot.text, rows: 4 });
  const url = el('input', { value: spot.url, placeholder: 'https://' });
  const photo = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp' });
  return { title, text, url, photo, nodes: [field('Título', title), field('Texto', text), field('Link (opcional)', url),
    field(spot.img ? 'Trocar mini foto' : 'Mini foto (opcional)', photo)] };
}

async function applySpot(spot, f) {
  spot.title = f.title.value.trim();
  spot.text = f.text.value.trim();
  spot.url = safeUrl(f.url.value.trim());
  const file = f.photo.files[0];
  if (!file) return;
  const old = spot.img;
  try {
    spot.img = await busy(async () => saveImage(await createImageBitmap(file), 1000));
  } catch (err) {
    await imageError(); // the typed text is kept, only the photo is skipped
    return;
  }
  if (old) await dropFiles([old]);
}

async function onPlace(yaw, pitch) {
  if (!tool || tool === 'pin' || tool === 'north') return;
  const kind = tool;
  const scene = player.scene;
  setTool(null);
  if (kind === 'spot') {
    const spot = { id: crypto.randomUUID(), yaw, pitch, title: '', text: '', url: '', img: '' };
    const f = spotFields(spot);
    if (!(await ask('Nova bolinha', f.nodes))) return;
    await applySpot(spot, f);
    scene.spots.push(spot);
  } else {
    if (tour.scenes.length < 2) return void ask('Envie outra foto primeiro', [], []);
    const f = linkFields({ style: kind, label: '' });
    const back = el('input', { type: 'checkbox', checked: true });
    if (!(await ask('Nova passagem', [...f.nodes, el('label', { className: 'check' }, back, 'Criar o caminho de volta')]))) return;
    const link = { id: crypto.randomUUID(), yaw, pitch, to: f.to.value, style: f.style.value, label: f.label.value.trim() };
    scene.links.push(link);
    const target = sceneById(link.to);
    if (back.checked && target.type === 'pano' && !target.links.some((l) => l.to === scene.id)) {
      target.links.push({ id: crypto.randomUUID(), yaw: (yaw + Math.PI) % (2 * Math.PI), pitch,
        to: scene.id, style: link.style, label: '' });
    }
  }
  alignPlan();
  await save();
  player.refresh();
}

async function onMarker(kind, id) {
  const scene = player.scene;
  const list = kind === 'link' ? scene.links : scene.spots;
  const item = list.find((x) => x.id === id);
  const f = kind === 'link' ? linkFields(item) : spotFields(item);
  const buttons = [['ok', 'Salvar'], ['delete', 'Apagar']];
  if (kind === 'link') buttons.push(['go', 'Ir']);
  const action = await ask(kind === 'link' ? 'Passagem' : 'Bolinha', f.nodes, buttons);
  if (action === 'go') return player.goto(item.to);
  if (action === 'delete') {
    list.splice(list.indexOf(item), 1);
    if (kind === 'spot' && item.img) await dropFiles([item.img]);
  } else if (action === 'ok') {
    if (kind === 'link') Object.assign(item, { to: f.to.value, style: f.style.value, label: f.label.value.trim() });
    else await applySpot(item, f);
  } else return;
  alignPlan();
  await save();
  player.refresh();
}

// Locks the page while images are processed, so the current tour cannot change midway.
async function busy(task) {
  document.body.inert = true;
  try {
    return await task();
  } finally {
    document.body.inert = false;
  }
}

const imageError = () => ask('Não consegui abrir a imagem', [], []);

// ─── Events ───────────────────────────────────────────────────────────────────

$('photos').onchange = (e) => busy(async () => {
  const files = [...e.target.files];
  const failed = [];
  for (const [i, file] of files.entries()) {
    hint(`Processando ${i + 1} de ${files.length}…`);
    try {
      const img = await createImageBitmap(file);
      const kind = $('kind').value === 'auto' ? detectKind(img) : $('kind').value;
      const source = kind === 'fisheye' ? convertDualFisheye(img, PANO_WIDTH) : img;
      const scene = {
        id: crypto.randomUUID(), name: file.name.replace(/\.\w+$/, ''), type: kind === 'flat' ? 'flat' : 'pano',
        yaw: 0, pitch: 0, plan: null, links: [], spots: [],
        img: await saveImage(source, PANO_WIDTH), thumb: await saveImage(source, 320),
      };
      tour.scenes.push(scene);
      tour.start ||= scene.id;
      await save();
    } catch (err) {
      failed.push(file.name);
    }
  }
  e.target.value = '';
  remount(player?.scene?.id);
  if (failed.length) ask('Não consegui abrir', [el('p', { textContent: failed.join(', ') })], []);
});

$('plan').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await busy(async () => {
      const old = tour.plan;
      tour.plan = await saveImage(await createImageBitmap(file), 1600);
      await save();
      remount(player?.scene?.id);
      if (old) await dropFiles([old]);
    });
  } catch (err) {
    imageError();
  }
};

$('plan-img').onclick = async (e) => {
  const scene = player?.scene;
  if (!scene || (tool !== 'pin' && tool !== 'north')) return;
  const box = e.target.getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width;
  const y = (e.clientY - box.top) / box.height;
  if (tool === 'pin') {
    scene.plan = { north: 0, ...scene.plan, x, y };
  } else {
    if (!scene.plan) return hint('Marque o cômodo primeiro');
    scene.plan.north = bearing(scene.plan, { x, y }) - (player.position?.yaw || 0);
    scene.plan.manual = scene.plan.aligned = true;
  }
  alignPlan();
  setTool(null);
  await save();
  player.refresh();
};

document.querySelectorAll('[data-tool]').forEach((b) => {
  b.onclick = () => { if (player?.scene?.type === 'pano') setTool(b.dataset.tool); };
});
$('place-pin').onclick = () => { if (tour.plan && player) setTool('pin'); };
$('set-north').onclick = () => { if (tour.plan && player?.scene?.type === 'pano') setTool('north'); };

$('set-view').onclick = async () => {
  if (player?.scene?.type !== 'pano') return;
  const { yaw, pitch } = player.position;
  Object.assign(player.scene, { yaw, pitch });
  await save();
  hint('Vista salva');
  setTimeout(() => hint(''), 1500);
};

$('title').onchange = async () => { tour.title = $('title').value.trim(); await save(); player?.refresh(); };
$('whatsapp').onchange = async () => { tour.whatsapp = $('whatsapp').value.trim(); await save(); remount(player?.scene?.id); };
$('new-tour').onclick = () => open(emptyTour());
$('tour-list').onchange = async (e) => open(await store('tours', 'readonly', (s) => s.get(e.target.value)));

$('delete-tour').onclick = async () => {
  if (!confirm('Apagar este passeio inteiro? Exporte o ZIP antes para guardar.')) return;
  const gone = tour;
  await store('tours', 'readwrite', (s) => s.delete(gone.id));
  await dropFiles(fileKeys(gone));
  const rest = await store('tours', 'readonly', (s) => s.getAll());
  await open(rest[0] || emptyTour());
};

$('demo').onclick = () => busy(async () => {
  await buildDemo(tour, saveImage);
  await open(tour);
});

$('preview').onclick = () => {
  if (!player) return;
  const here = player.scene.id;
  const show = (on) => {
    previewing = on;
    document.body.classList.toggle('preview', on);
    remount(on ? tour.start : here);
  };
  show(true);
  const exit = el('button', { id: 'exit-preview', textContent: '← Voltar ao editor' });
  exit.onclick = () => { exit.remove(); show(false); };
  document.body.append(exit);
};

$('export').onclick = async () => {
  if (!tour.scenes.length) return;
  hint('Gerando ZIP…');
  try {
    const get = async (path) => {
      const res = await fetch(path);
      if (!res.ok) throw new Error(path);
      return new Uint8Array(await res.arrayBuffer());
    };
    const files = { 'index.html': await get('player.html'), 'tour.json': strToU8(JSON.stringify(tour)) };
    for (const path of PLAYER_FILES) files[path] = await get(path);
    for (const key of fileKeys(tour)) files[`fotos/${key}.jpg`] = [await get(urlFor(key)), { level: 0 }];
    const slug = (tour.title || 'passeio').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'passeio';
    const href = URL.createObjectURL(new Blob([zipSync(files)], { type: 'application/zip' }));
    el('a', { href, download: slug + '.zip' }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
    hint('');
    await ask('Como colocar no site', [
      el('p', { textContent: `1. Extraia o ZIP numa pasta "${slug}". 2. Envie a pasta para o site do cliente. 3. Cole este código na página:` }),
      el('pre', { textContent: `<iframe src="/${slug}/index.html" width="100%" height="600" style="border:0" allow="fullscreen; gyroscope; accelerometer" allowfullscreen></iframe>` }),
    ], []);
  } catch (err) {
    hint('');
    ask('Falha ao exportar', [el('p', { textContent: err.message })], []);
  }
};

$('import').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const next = JSON.parse(strFromU8(zip['tour.json']));
    await busy(async () => {
      await restoreImages(next, zip);
      await open(next);
    });
  } catch (err) {
    ask('ZIP inválido', [el('p', { textContent: 'Use um ZIP exportado por este estúdio.' })], []);
  }
};

// ─── Start ────────────────────────────────────────────────────────────────────

const saved = await store('tours', 'readonly', (s) => s.getAll());
await open(saved.find((t) => t.id === localStorage.getItem('last-tour')) || saved[0] || emptyTour());

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./service-worker.js');
