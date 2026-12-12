// Almacén del teléfono (IndexedDB): historial, fotos y audios.
// Si el navegador no permite IndexedDB, usa memoria para no romper la app.
window.HPStore = (() => {
  const NAMES = ['events', 'media', 'kv'];
  const mem = Object.fromEntries(NAMES.map(n => [n, new Map()]));
  let opening = null;

  function open() {
    if (!opening) {
      opening = new Promise(resolve => {
        try {
          const req = indexedDB.open('hoshipocket', 1);
          req.onupgradeneeded = () => NAMES.forEach(n => {
            if (!req.result.objectStoreNames.contains(n)) req.result.createObjectStore(n, { keyPath: 'id' });
          });
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (_) { resolve(null); }
      });
    }
    return opening;
  }

  async function run(store, mode, action) {
    const db = await open();
    if (!db) return undefined;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = action(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  return {
    async put(store, obj) { if (!(await open())) { mem[store].set(obj.id, obj); return; } await run(store, 'readwrite', s => s.put(obj)); },
    async get(store, id) { if (!(await open())) return mem[store].get(id); return run(store, 'readonly', s => s.get(id)); },
    async all(store) { if (!(await open())) return [...mem[store].values()]; return run(store, 'readonly', s => s.getAll()); },
    async del(store, id) { if (!(await open())) { mem[store].delete(id); return; } await run(store, 'readwrite', s => s.delete(id)); },
    async clear(store) { if (!(await open())) { mem[store].clear(); return; } await run(store, 'readwrite', s => s.clear()); },
    uuid() {
      if (crypto.randomUUID) return crypto.randomUUID();
      const b = crypto.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
      const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }
  };
})();
