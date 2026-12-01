/* ===== ALMACÉN LOCAL (IndexedDB) =====
   'ej'     : ejemplares importados de Plaza Mayor  { key, coinId, idx, país, período, denominación, KM, año, estado… }
   'photos' : fotos (Blob), clave  «key|front»  o  «key|back»
   Todo queda en este dispositivo; nada se sube a ninguna nube. */
const Store = (() => {
  let db = null;
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });

  function open() {
    if (db) return Promise.resolve(db);
    return new Promise((resolve, reject) => {
      const r = indexedDB.open('EstudioPlazaMayor');          // sin versión: abre la que haya (v1 o v2 de versiones anteriores)
      r.onupgradeneeded = e => {                               // solo ocurre si la BD no existía
        const d = e.target.result;
        if (!d.objectStoreNames.contains('ej')) d.createObjectStore('ej', { keyPath: 'key' });
        if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos');
      };
      r.onsuccess = e => { db = e.target.result; db.onversionchange = () => { db.close(); db = null; }; resolve(db); };
      r.onerror = e => reject(e.target.error);
      r.onblocked = () => reject(new Error('Hay otra pestaña o ventana de Estudio abierta: ciérrala y vuelve a abrir.'));
    });
  }
  /* Copia ligera de todas las fichas (sin fotos) en una BD aparte, para el diagnóstico «Revisar una ficha» */
  let ldb = null;
  function openLite() {
    if (ldb) return Promise.resolve(ldb);
    return new Promise((resolve, reject) => {
      const r = indexedDB.open('EstudioLite', 1);
      r.onupgradeneeded = e => { e.target.result.createObjectStore('lite', { keyPath: 'id' }); };
      r.onsuccess = e => { ldb = e.target.result; ldb.onversionchange = () => { ldb.close(); ldb = null; }; resolve(ldb); };
      r.onerror = e => reject(e.target.error);
    });
  }
  async function allEj() { await open(); const l = await req(db.transaction('ej').objectStore('ej').getAll()); return l.sort((a, b) => a.sort - b.sort); }
  async function replaceEj(list) {
    await open(); const tx = db.transaction('ej', 'readwrite'), s = tx.objectStore('ej');
    s.clear(); list.forEach(e => s.put(e)); return done(tx);
  }
  async function replaceLite(list) { const d = await openLite(), tx = d.transaction('lite', 'readwrite'), st = tx.objectStore('lite'); st.clear(); list.forEach(e => st.put(e)); return done(tx); }
  async function allLite() { const d = await openLite(); return req(d.transaction('lite').objectStore('lite').getAll()); }
  async function putEj(e) { await open(); const tx = db.transaction('ej', 'readwrite'); tx.objectStore('ej').put(e); return done(tx); }
  async function putPhoto(key, side, blob) { await open(); const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').put(blob, key + '|' + side); return done(tx); }
  async function getPhoto(key, side) { await open(); return (await req(db.transaction('photos').objectStore('photos').get(key + '|' + side))) || null; }
  async function delPhotos(key) { await open(); const tx = db.transaction('photos', 'readwrite'); ['front', 'back', 'rawfront', 'rawback'].forEach(k => tx.objectStore('photos').delete(key + '|' + k)); return done(tx); }
  async function photoFlags() {
    await open(); const keys = await req(db.transaction('photos').objectStore('photos').getAllKeys()), m = new Map();
    keys.forEach(k => { const i = k.lastIndexOf('|'), key = k.slice(0, i), side = k.slice(i + 1); const f = m.get(key) || {}; f[side] = true; m.set(key, f); });
    return m;
  }
  return { open, allEj, replaceEj, putEj, replaceLite, allLite, putPhoto, getPhoto, delPhotos, photoFlags };
})();
