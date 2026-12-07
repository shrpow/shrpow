// Worker: boots the Go WASM module and serves converter requests.
// Flat protocol: {id, op, data?, target?, index?} -> {id, ok, result?|error?}.
// The wasm main() registers globalThis.flconv and posts {ready:true} to the
// page (go.run() never resolves because main() blocks forever). Inside the
// worker readiness is tracked by the presence of globalThis.flconv.
'use strict';

importScripts('./wasm_exec.js');

const go = new Go();
let ready = false;
let queue = [];

WebAssembly.instantiateStreaming(fetch('./flconv.wasm'), go.importObject)
  .then((res) => go.run(res.instance)) // no await: main blocks forever
  .catch((err) => self.postMessage({ ready: false, error: String(err) }));

// readiness poll: wasm main() runs synchronously once instantiated
const poll = setInterval(() => {
  if (self.flconv) {
    clearInterval(poll);
    ready = true;
    const pending = queue;
    queue = [];
    pending.forEach((ev) => self.onmessage(ev));
  }
}, 30);

self.onmessage = async (e) => {
  if (!ready) {
    queue.push(e);
    return;
  }
  const { id, op, data, target, index } = e.data;
  try {
    const c = self.flconv;
    if (!c) throw new Error('wasm not loaded');
    let result;
    switch (op) {
      case 'info':        result = c.info(data); break;
      case 'slots':       result = c.slots(data); break;
      case 'downgrade':   result = await c.downgrade(data, target); break;
      case 'extractSlot': result = await c.extractSlot(data, index); break;
      default: throw new Error('unknown op: ' + op);
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
