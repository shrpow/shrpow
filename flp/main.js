'use strict';

// Flat UI: file -> info (from worker) -> pick target -> convert -> download.
// No dependencies; the worker holds the wasm module.

const $ = (id) => document.getElementById(id);
const drop = $('drop'), fileInfo = $('file-info'), fileInput = $('file');
const form = $('form'), versionSel = $('version'), buildSel = $('build');
const convertBtn = $('convert'), log = $('log');

let worker = new Worker('worker.js');
let workerReady = false;
let pending = new Map();
let reqId = 0;
let current = null; // {name, bytes, info}

// Target versions from the FLEngine 26.2 loader upcaster thresholds
// (notes/08_version_thresholds.md): only versions that actually change the
// event encoding. Each entry is one threshold range with a real release as
// its representative (build 0 = no verified release build). Conversion
// between targets inside one range is byte-identical.
const CATALOG = [
  ['26.2.0', [5708]],
  ['25.1.6', [4997]],            // threshold 25.1.0..26.2: real release
  ['24.2.99', [0]],              // threshold: old mixer geometry (master 126)
  ['21.2.3', [4004]],            // range 21.0..24.2.98: one encoding, popular target
  ['21.0', [3329]],
  ['20.9.2', [2963]],            // threshold 20.9.0..20.99: real release
  ['20.9', [0]],
  ['20.8', [0]],
  ['20.7', [0]],
  ['20.2', [0]],                 // oldest threshold in the 20.x line
];

function call(op, payload) {
  return new Promise((resolve, reject) => {
    const id = ++reqId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, op, ...payload });
  });
}

worker.onmessage = (e) => {
  const { id, ok, result, error, ready } = e.data;
  if (ready !== undefined) {
    workerReady = ready;
    if (!ready) note('failed to load wasm: ' + error);
    return;
  }
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  ok ? p.resolve(result) : p.reject(new Error(error));
};

function note(msg, cls = '') {
  log.hidden = false;
  log.textContent += msg + '\n';
  log.className = cls;
}

function resetLog() { log.hidden = false; log.textContent = ''; log.className = ''; }

function fillCatalog(currentVersion) {
  versionSel.replaceChildren(...CATALOG.map(([v]) => new Option(v, v)));
  const refillBuilds = () => {
    const row = CATALOG.find(([v]) => v === versionSel.value);
    buildSel.replaceChildren(...(row ? row[1] : []).map((b) => new Option(b, b)));
  };
  versionSel.onchange = refillBuilds;
  versionSel.value = currentVersion || '25.1.6';
  refillBuilds();
  buildSel.value = String(CATALOG.find(([v]) => v === versionSel.value)?.[1][0] ?? '');
}

async function loadFile(file) {
  resetLog();
  note('Reading ' + file.name + '…');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = await call('info', { data: bytes });
  current = { name: file.name, bytes, info };
  fileInfo.hidden = false;
  fileInfo.textContent = `${file.name} — ${info.preset ? 'preset' : 'project'} ` +
    `${info.hasVer ? 'FL ' + info.version : '(version not stored)'} ` +
    `${info.events} events`;
  drop.classList.add('loaded');
  form.hidden = false;
  note('Loaded. Pick the target version.');
  fillCatalog();
}

form.onsubmit = async (e) => {
  e.preventDefault();
  if (!current || !workerReady) return;
  convertBtn.disabled = true;
  resetLog();
  const target = targetVersion(versionSel.value, buildSel.value);
  try {
    note(`Converting to ${target}…`);
    const op = current.info.preset ? 'downgrade' : 'downgrade';
    const res = await call(op, { data: current.bytes, target });
    note(`Done: ${res.version}, ${res.image.byteLength} bytes`);
    (res.warnings || []).forEach((w) => note('warning: ' + w));
    download(`${outName(current.name, res.version)}`, res.image);
  } catch (err) {
    note('Error: ' + err.message, 'err');
  } finally {
    convertBtn.disabled = false;
  }
};

function targetVersion(version, build) {
  const parts = version.split('.');
  while (parts.length < 3) parts.push('0');
  return parts.join('.') + '.' + build;
}

function outName(name, version) {
  const ext = name.toLowerCase().endsWith('.fst') ? '.fst' : '.flp';
  return name.replace(/\.(flp|fst)$/i, '') + '.' + version + ext;
}

function download(name, buf) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buf], { type: 'application/octet-stream' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

drop.onclick = () => fileInput.click();
fileInput.onchange = () => fileInput.files[0] && loadFile(fileInput.files[0]);
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('drag'); };
drop.ondragleave = () => drop.classList.remove('drag');
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove('drag');
  if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]);
};
