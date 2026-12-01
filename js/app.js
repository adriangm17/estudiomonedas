/* ===== ESTUDIO · Plaza Mayor =====
   Flujo: cargar copia de Plaza Mayor → cola de ejemplares sin foto → cámara (auto-captura al quedarse quieta la moneda)
   → anverso → reverso → revisión rápida → siguiente. Las fotos se guardan solo en este dispositivo. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const TICK = 200;                       // cada cuánto se mira la imagen en vivo (ms)
  const DEF = { auto: true, still: 900, minT: 20, out: 900, quality: 0.92, sound: true, deviceId: '', cartonMode: 'circle', review: 4 };
  const cfg = Object.assign({}, DEF, (() => { try { return JSON.parse(localStorage.getItem('estudio_cfg') || '{}'); } catch (e) { return {}; } })());
  const saveCfg = () => { try { localStorage.setItem('estudio_cfg', JSON.stringify(cfg)); } catch (e) {} };

  const S = { ej: [], flags: new Map(), urls: new Map(), country: '', pending: true, queue: [], qi: 0 };
  const C = { stream: null, timer: null, live: false, busy: false, armed: true, hist: [], empty: 0, step: 'front', redo: null, shots: {}, cur: null, wake: null, reviewT: null, audio: null };

  const normQ = t => String(t == null ? '' : t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[#.]/g, '');
  const hasBoth = k => { const f = S.flags.get(k); return !!(f && f.front && f.back); };
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let toastT = null;
  function toast(t, ms) { const el = $('toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => { el.style.display = 'none'; }, ms || 2600); }

  /* ---------- IMPORTAR COPIA DE PLAZA MAYOR ---------- */
  async function importBackup(file) {
    let b;
    try { b = JSON.parse(await file.text()); } catch (e) { return toast('No se pudo leer el archivo.'); }
    if (!b || !Array.isArray(b.coins)) return toast('Ese archivo no parece una copia de Plaza Mayor.');
    const cMap = new Map((b.countries || []).map(c => [c.id, c])), pMap = new Map((b.periods || []).map(p => [p.id, p]));
    const list = [], lite = [];
    b.coins.forEach((c, ci) => {   // copia ligera (sin fotos) de TODAS las fichas, para poder revisar por qué una no entra
      if (!c || typeof c !== 'object') return;
      const co = cMap.get(c.countryId), pe = pMap.get(c.periodId), copy = Object.assign({}, c); delete copy.imgFront; delete copy.imgBack;
      const country = (co && co.name) || c.country || '', period = (pe && pe.name) || c.period || '';
      lite.push({ id: c.id || ('n' + ci), hay: normQ(country) + ' ' + normQ(period) + ' ' + normQ(c.denom) + ' ' + normQ(c.km).replace(/\s+/g, '') + ' ' + normQ(c.km), country, period, raw: JSON.stringify(copy) });
    });
    b.coins.forEach((c, ci) => {
      if (!c || !c.denom) return;
      // monedas conseguidas de copias antiguas (sin lista de ejemplares): se crea uno con su año y estado
      const items = Array.isArray(c.items) ? c.items : ((String(c.grade || '').trim() || c.acquired === true) ? [{ year: c.year, grade: c.grade || 'TBD', format: '' }] : []);
      const country = cMap.get(c.countryId), period = pMap.get(c.periodId);
      items.forEach((it, idx) => {
        if (!it || !String(it.grade || '').trim()) return;          // solo los conseguidos (con estado de conservación)
        list.push({
          key: c.id + '|' + idx, coinId: c.id, idx,
          country: (country && country.name) || c.country || 'Sin país', period: (period && period.name) || c.period || 'General',
          denom: c.denom, km: c.km || '', year: String(it.year || ''), grade: it.grade, format: it.format || 'carton', range: c.range || '',
          sort: ((country && country.order) ?? 9999) * 1e8 + ((period && period.order) ?? 9999) * 1e5 + (c.order ?? ci) * 10 + idx
        });
      });
    });
    // resumen: qué países hay en la copia y cuáles se quedan fuera por no tener ninguna moneda conseguida
    const allC = new Set((b.countries || []).map(c => c.name)); b.coins.forEach(c => { if (c && !c.countryId && c.country) allC.add(c.country); });
    const withC = new Set(list.map(e => e.country));
    const noGrade = b.coins.filter(c => c && c.denom && Array.isArray(c.items) && c.items.length && !c.items.some(i => i && String(i.grade || '').trim())).length;
    try { localStorage.setItem('estudio_meta', JSON.stringify({ fichas: b.coins.length, paises: allC.size, ejemplares: list.length, conPaises: withC.size, sin: [...allC].filter(n => !withC.has(n)).sort((x, y) => x.localeCompare(y, 'es')), noGrade })); } catch (e) {}
    if (!list.length) { renderHome(); return toast('No hay ejemplares con estado en esa copia.'); }
    list.sort((a, b2) => a.sort - b2.sort);
    const before = new Set(S.ej.map(e => e.key)), fresh = list.filter(e => !before.has(e.key)).length;
    await Store.replaceEj(list);
    try { await Store.replaceLite(lite); } catch (e) { console.warn('Diagnóstico no disponible', e); }
    toast(`${list.length} ejemplares cargados` + (before.size ? ` (${fresh} nuevos)` : ''), 3500);
    await refresh();
  }

  /* ---------- REVISAR UNA FICHA ---------- */
  async function checkCoin() {
    const q = normQ($('chk-q').value).split(/\s+/).filter(Boolean), out = $('chk-out');
    if (!q.length) { out.textContent = ''; return; }
    const lite = await Store.allLite(); if (!lite.length) { out.textContent = 'Primero carga una copia.'; return; }
    const hits = lite.filter(l => q.every(t => l.hay.includes(t))).slice(0, 6);
    if (!hits.length) { out.textContent = 'Ninguna ficha de la copia coincide con eso (' + lite.length + ' fichas en total). Si debería estar, la copia está desactualizada.'; return; }
    out.innerHTML = hits.map(h => {
      const c = JSON.parse(h.raw), items = Array.isArray(c.items) ? c.items : null;
      const graded = items ? items.filter(i => i && String(i.grade || '').trim()).length : 0;
      const verdict = graded ? `✔ entra (${graded} ejemplar${graded > 1 ? 'es' : ''} con estado)` : (items ? '✘ NO entra: hay ' + items.length + ' ejemplares pero ninguno con estado' : (String(c.grade || '').trim() || c.acquired === true ? '✔ entra (copia antigua: conseguida sin lista de ejemplares)' : '✘ NO entra: no está marcada como conseguida'));
      return `<div class="chk-hit"><b>${esc(h.country)} · ${esc(h.period)}</b><br>${esc(c.denom)} ${esc(c.km || '')}<br><b>${verdict}</b><pre>${esc(JSON.stringify(Object.fromEntries(Object.entries(c).filter(([k]) => /^(id|countryId|periodId|denom|km|range|acquired|year|grade|items|order|type)$/.test(k)))))}</pre></div>`;
    }).join('') + (hits.length === 6 ? '<div class="muted small">Hay más coincidencias; afina la búsqueda.</div>' : '');
  }

  /* ---------- INICIO ---------- */
  async function refresh() {
    S.ej = await Store.allEj(); S.flags = await Store.photoFlags(); renderHome();
  }
  function filtered() { return S.ej.filter(e => (!S.country || e.country === S.country) && (!S.pending || !hasBoth(e.key))); }

  function renderHome() {
    const has = S.ej.length > 0;
    $('card-progress').classList.toggle('hidden', !has); $('card-export').classList.toggle('hidden', !has);
    let meta = null; try { meta = JSON.parse(localStorage.getItem('estudio_meta') || 'null'); } catch (e) {}
    let info = has ? `${S.ej.length} ejemplares cargados` + (meta ? ` en ${meta.conPaises} de ${meta.paises} países de la copia (${meta.fichas} fichas).` : '.') : 'Aún no has cargado nada.';
    if (meta && meta.sin.length) info += `<br><small>Sin ninguna moneda conseguida (no aparecen): ${meta.sin.map(esc).join(', ')}.</small>`;
    if (meta && meta.noGrade) info += `<br><small>${meta.noGrade} fichas tienen ejemplar pero sin estado de conservación (tampoco entran).</small>`;
    $('load-info').innerHTML = info;
    if (!has) { $('list').innerHTML = ''; return; }
    const done = S.ej.filter(e => hasBoth(e.key)).length;
    $('p-done').textContent = done; $('p-total').textContent = S.ej.length; $('p-bar').style.width = (100 * done / S.ej.length) + '%';
    const sel = $('f-country'), countries = [...new Set(S.ej.map(e => e.country))];
    sel.innerHTML = '<option value="">Todos los países</option>' + countries.map(c => `<option ${c === S.country ? 'selected' : ''}>${esc(c)}</option>`).join('');
    $('f-pending').checked = S.pending;
    const withPhotos = [...S.flags.values()].filter(f => f.front || f.back).length;
    $('export-info').textContent = withPhotos ? `${withPhotos} ejemplares con fotos listos para exportar.` : 'Todavía no hay fotos.';
    $('btn-start').disabled = !filtered().some(e => !hasBoth(e.key));
    $('btn-start').style.opacity = $('btn-start').disabled ? .45 : 1;

    const list = filtered(); let html = '', lastG = '';
    list.forEach(e => {
      const g = e.country + ' · ' + e.period;
      if (g !== lastG) { html += `<div class="group">${esc(e.country)}<small>${esc(e.period)}</small></div>`; lastG = g; }
      const f = S.flags.get(e.key) || {};
      html += `<div class="item" data-key="${esc(e.key)}"><div class="thumb ${f.front ? '' : 'empty'}" data-th="${esc(e.key)}"></div>
        <div><div class="t">${esc(e.denom)} ${e.km ? '· ' + esc(e.km) : ''}</div><div class="s">${esc(e.year || 'S/F')} · ${esc(e.grade)}</div></div>
        <div class="dots"><i class="${f.front ? 'on' : ''}"></i><i class="${f.back ? 'on' : ''}"></i></div></div>`;
    });
    $('list').innerHTML = html || '<div class="muted" style="text-align:center;margin:26px 0">No hay ejemplares con este filtro.</div>';
    document.querySelectorAll('[data-th]').forEach(async el => {
      const key = el.dataset.th; if (!(S.flags.get(key) || {}).front) return;
      let u = S.urls.get(key);
      if (!u) { const b = await Store.getPhoto(key, 'front'); if (!b) return; u = URL.createObjectURL(b); S.urls.set(key, u); }
      el.innerHTML = `<img src="${u}" alt="">`;
    });
  }
  function dropUrl(key) { const u = S.urls.get(key); if (u) { URL.revokeObjectURL(u); S.urls.delete(key); } }

  /* ---------- EXPORTAR ---------- */
  const safe = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'x';
  async function exportZip() {
    const entries = [], man = [];
    for (const e of S.ej) {
      const f = S.flags.get(e.key); if (!f || (!f.front && !f.back)) continue;
      const base = `${safe(e.country)}/${safe(e.period)}/${safe(e.denom)} ${safe(e.km)} ${safe(e.year || 'SF')} ${safe(e.grade)} #${e.idx + 1}`, rec = { coinId: e.coinId, idx: e.idx, year: e.year, grade: e.grade, front: null, back: null };
      for (const side of ['front', 'back']) {
        if (!f[side]) continue;
        const blob = await Store.getPhoto(e.key, side); if (!blob) continue;
        const name = `${base} ${side === 'front' ? 'anverso' : 'reverso'}.${blob.type === 'image/png' ? 'png' : 'webp'}`;
        entries.push({ name: 'fotos/' + name, blob }); rec[side] = 'fotos/' + name;
      }
      man.push(rec);
    }
    if (!entries.length) return toast('No hay fotos que exportar.');
    entries.push({ name: 'estudio_fotos.json', blob: new Blob([JSON.stringify({ app: 'Plaza Mayor Estudio', version: 1, date: new Date().toISOString(), ejemplares: man }, null, 1)], { type: 'application/json' }) });
    toast('Preparando ZIP…', 60000);
    const zip = await Zip.build(entries, (i, n) => { if (i % 20 === 0) toast(`Preparando ZIP… ${i}/${n}`, 60000); });
    const a = document.createElement('a'); a.href = URL.createObjectURL(zip); a.download = `PlazaMayor_Fotos_${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`ZIP listo (${man.length} ejemplares)`, 3500);
  }

  /* ---------- CÁMARA ---------- */
  function beep() {
    if (!cfg.sound) return;
    try { if (navigator.vibrate) navigator.vibrate(25); C.audio = C.audio || new (window.AudioContext || window.webkitAudioContext)(); const a = C.audio, o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.value = .08; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + .07); } catch (e) {}
  }
  const modeFor = e => ((e.format === 'carton' || e.format === 'coincard') && cfg.cartonMode === 'circle') ? 'circle' : 'loose';
  const setMsg = t => { $('cam-msg').textContent = t; };

  function stopTracks() { if (C.stream) C.stream.getTracks().forEach(t => t.stop()); C.stream = null; }
  async function startStream() {
    stopTracks();
    const base = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    const video = cfg.deviceId ? Object.assign({ deviceId: { exact: cfg.deviceId } }, base) : Object.assign({ facingMode: { ideal: 'environment' } }, base);
    C.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    const v = $('video'); v.srcObject = C.stream; await v.play().catch(() => {});
    await new Promise(r => { if (v.videoWidth) r(); else v.onloadedmetadata = () => r(); });
    $('stage').style.aspectRatio = v.videoWidth + '/' + v.videoHeight;
    try { if (navigator.wakeLock) C.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
    fillDevices(); setupTools();
  }
  function stopStream() {
    clearInterval(C.timer); C.live = false;
    if (C.stream) C.stream.getTracks().forEach(t => t.stop()); C.stream = null;
    try { if (C.wake) C.wake.release(); } catch (e) {} C.wake = null;
  }
  /* ---- Enfoque, zoom y cámara ---- */
  function setupTools() {
    const tr = C.stream && C.stream.getVideoTracks()[0]; C.track = tr || null;
    const caps = (tr && tr.getCapabilities) ? tr.getCapabilities() : {}, modes = caps.focusMode || []; C.caps = caps;
    if (tr && modes.includes('continuous')) tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
    const zw = $('t-zoom-w'), z = $('t-zoom');
    if (caps.zoom) { zw.classList.remove('hidden'); z.min = caps.zoom.min; z.max = caps.zoom.max; z.step = caps.zoom.step || 0.1; z.value = (tr.getSettings && tr.getSettings().zoom) || caps.zoom.min; } else zw.classList.add('hidden');
    const mw = $('t-mf-w'), fd = $('t-fd');
    if (caps.focusDistance && modes.includes('manual')) { mw.classList.remove('hidden'); fd.min = caps.focusDistance.min; fd.max = caps.focusDistance.max; fd.step = caps.focusDistance.step || 0.01; fd.value = (tr.getSettings && tr.getSettings().focusDistance) || caps.focusDistance.min; fd.disabled = true; $('t-mf').checked = false; } else mw.classList.add('hidden');
  }
  const adv = o => (C.track ? C.track.applyConstraints({ advanced: [o] }) : Promise.reject());
  async function focusNow() {
    if (!C.track) return;
    const modes = (C.caps && C.caps.focusMode) || [];
    try {
      if (modes.includes('single-shot')) { await adv({ focusMode: 'single-shot' }); setMsg('Enfocando…'); setTimeout(() => { if (modes.includes('continuous')) adv({ focusMode: 'continuous' }).catch(() => {}); }, 1500); }
      else if (modes.includes('continuous') && modes.includes('manual')) { await adv({ focusMode: 'manual' }); setTimeout(() => adv({ focusMode: 'continuous' }).catch(() => {}), 250); setMsg('Enfocando…'); }
      else if (modes.includes('continuous')) { await adv({ focusMode: 'continuous' }); setMsg('Enfoque automático activo: aleja un poco el móvil (25-30 cm)'); }
      else toast('Este móvil no deja controlar el enfoque desde la web: aleja el móvil (25-30 cm) y usa el zoom.', 4500);
    } catch (e) { toast('No se pudo cambiar el enfoque.'); }
  }
  async function cycleCam() {
    let devs = []; try { devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); } catch (e) {}
    if (devs.length < 2) return toast('Solo hay una cámara disponible.');
    const cur = C.track && C.track.getSettings && C.track.getSettings().deviceId, i = devs.findIndex(d => d.deviceId === cur), nx = devs[(i + 1) % devs.length];
    cfg.deviceId = nx.deviceId; saveCfg();
    try { await startStream(); toast('Cámara: ' + (nx.label || ('n.º ' + ((i + 1) % devs.length + 1))), 3000); } catch (e) { toast('No se pudo cambiar de cámara.'); }
  }

  async function fillDevices() {
    try {
      const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
      $('s-device').innerHTML = '<option value="">Trasera (por defecto)</option>' + devs.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === cfg.deviceId ? 'selected' : ''}>${esc(d.label || 'Cámara ' + (i + 1))}</option>`).join('');
    } catch (e) {}
  }

  async function openSession(queue) {
    S.queue = queue; S.qi = 0;
    $('cam').classList.remove('hidden'); $('home').classList.add('hidden');
    history.pushState({ cam: 1 }, '');
    try { await startStream(); } catch (e) { closeSession(true); return toast('No se pudo abrir la cámara (¿permiso? ¿https?).', 4000); }
    C.live = true; C.armed = true; C.hist = []; C.empty = 0; C.busy = false;
    C.timer = setInterval(tick, TICK);
    beginCurrent();
  }
  function closeSession(fromPop) {
    stopStream(); clearTimeout(C.reviewT); $('review').classList.add('hidden');
    $('cam').classList.add('hidden'); $('home').classList.remove('hidden');
    if (!fromPop && history.state && history.state.cam) { ignorePop++; history.back(); }
    refresh();
  }

  function beginCurrent() {
    const key = S.queue[S.qi], e = S.ej.find(x => x.key === key);
    if (!e) return closeSession();
    C.cur = e; C.step = 'front'; C.redo = null; C.shots = {}; C.hist = [];
    $('review').classList.add('hidden');
    $('cam-name').textContent = `${e.denom}${e.km ? ' · ' + e.km : ''}`;
    $('cam-sub').textContent = `${e.country} · ${e.year || 'S/F'} · ${e.grade}`;
    $('cam-count').textContent = `${S.qi + 1}/${S.queue.length}`;
    updateStep();
  }
  function updateStep() { $('cam-step').textContent = C.step === 'front' ? 'ANVERSO' : 'REVERSO'; $('cam-auto').classList.toggle('on', cfg.auto); $('cam-auto').textContent = cfg.auto ? 'Auto ✓' : 'Auto'; }

  /* Vigilancia de la imagen en vivo: ¿hay moneda?, ¿está quieta?, ¿se retiró? */
  const sc = document.createElement('canvas'), sx = sc.getContext('2d', { willReadFrequently: true });
  function tick() {
    if (!C.live || C.busy || !$('review').classList.contains('hidden')) return;
    const v = $('video'); if (!v.videoWidth) return;
    const w = 160, h = Math.max(8, Math.round(160 * v.videoHeight / v.videoWidth));
    sc.width = w; sc.height = h; sx.drawImage(v, 0, 0, w, h);
    const a = Segment.analyze(sx.getImageData(0, 0, w, h).data, w, h, { minThreshold: cfg.minT });
    const ring = $('ring');
    if (a.ok) {
      const r = Math.sqrt(a.area / Math.PI) / w;
      ring.style.left = (100 * a.cx / w) + '%'; ring.style.top = (100 * a.cy / h) + '%'; ring.style.width = (200 * r) + '%'; ring.classList.add('on');
      C.empty = 0; C.hist.push({ x: a.cx / w, y: a.cy / h, a: a.area / (w * h) }); if (C.hist.length > 12) C.hist.shift();
      if (!C.armed) { ring.className = 'ring on stale'; return setMsg('Retira la moneda (o pulsa el disparador)'); }
      const n = Math.max(2, Math.round(cfg.still / TICK)), last = C.hist.slice(-n);
      const stable = last.length >= n && last.every(p => Math.abs(p.x - last[last.length - 1].x) < 0.012 && Math.abs(p.y - last[last.length - 1].y) < 0.02 && Math.abs(p.a - last[last.length - 1].a) / last[last.length - 1].a < 0.04);
      ring.className = 'ring on ' + (stable ? 'ok' : 'hold');
      if (stable && cfg.auto) return capture();
      setMsg(cfg.auto ? 'Mantén quieta la moneda…' : 'Pulsa el disparador');
    } else {
      ring.className = 'ring'; C.hist = []; C.empty++;
      if (!C.armed && C.empty >= 2) C.armed = true;
      setMsg(C.armed ? 'Coloca la moneda sobre el fondo' : 'Retira la moneda…');
    }
  }

  async function capture() {
    if (C.busy || !C.live) return;
    C.busy = true;
    const v = $('video'), f = document.createElement('canvas'); f.width = v.videoWidth; f.height = v.videoHeight; f.getContext('2d').drawImage(v, 0, 0);
    const fl = $('flash'); fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go'); beep();
    await new Promise(r => setTimeout(r, 30));
    const want = modeFor(C.cur);
    let r = null; try { r = Proc.make(f, { out: cfg.out, minT: cfg.minT, mode: want }); } catch (e) { console.error(e); }
    if (!r) { C.busy = false; return toast('No veo la moneda: fondo liso y moneda entera en cuadro.'); }
    const side = C.redo || C.step;
    C.shots[side] = { canvas: r.canvas, frame: f, mode: r.mode };
    if (want === 'circle' && r.mode !== 'circle') toast('No encontré el círculo de la ventana: recorte como suelta.', 3200);
    const blob = await Proc.encode(r.canvas, cfg.quality);
    await Store.putPhoto(C.cur.key, side, blob);
    const fg = S.flags.get(C.cur.key) || {}; fg[side] = true; S.flags.set(C.cur.key, fg); dropUrl(C.cur.key);
    C.armed = false; C.hist = []; C.empty = 0;
    if (C.redo) { C.redo = null; C.busy = false; return showReview(false); }
    if (side === 'front') { C.step = 'back'; updateStep(); C.busy = false; return setMsg('Gira la moneda: ahora el reverso'); }
    C.busy = false; showReview(true);
  }

  /* ---------- REVISIÓN ---------- */
  async function paintReview() {
    for (const s of ['front', 'back']) {
      const b = await Store.getPhoto(C.cur.key, s), im = $('rv-' + s);
      if (im.dataset.u) URL.revokeObjectURL(im.dataset.u);
      if (b) { im.dataset.u = URL.createObjectURL(b); im.src = im.dataset.u; }
      const sh = C.shots[s], cb = $('crop-' + s);
      cb.style.display = sh && sh.frame ? '' : 'none';
      if (sh && sh.frame) cb.textContent = sh.mode === 'circle' ? 'Recorte ◯' : 'Recorte ▢';
    }
  }
  async function showReview(auto) {
    await paintReview(); $('review').classList.remove('hidden');
    const bar = $('rv-bar'); bar.style.transition = 'none'; bar.style.transform = 'scaleX(1)';
    clearTimeout(C.reviewT);
    const secs = +cfg.review || 0;
    $('rv-bar').parentElement.style.visibility = (auto && secs) ? 'visible' : 'hidden';
    if (auto && secs) { void bar.offsetWidth; bar.style.transition = `transform ${secs}s linear`; bar.style.transform = 'scaleX(0)'; C.reviewT = setTimeout(next, secs * 1000); }
  }
  const stopAuto = () => { clearTimeout(C.reviewT); const bar = $('rv-bar'); bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)'; };
  function next() {
    clearTimeout(C.reviewT); $('review').classList.add('hidden');
    S.qi++; C.armed = false; C.hist = []; C.empty = 0;
    if (S.qi >= S.queue.length) { toast('¡Cola terminada! 🎉', 3500); return closeSession(); }
    beginCurrent();
  }
  async function rotateSide(side, deg) {
    stopAuto();
    let base = C.shots[side] && C.shots[side].canvas;
    if (!base) { const b = await Store.getPhoto(C.cur.key, side); if (!b) return; const im = await createImageBitmap(b); base = document.createElement('canvas'); base.width = im.width; base.height = im.height; base.getContext('2d').drawImage(im, 0, 0); }
    const rc = Proc.rotate(base, deg); C.shots[side] = Object.assign(C.shots[side] || {}, { canvas: rc });
    await Store.putPhoto(C.cur.key, side, await Proc.encode(rc, cfg.quality)); dropUrl(C.cur.key); await paintReview();
  }

  async function recrop(side) {
    stopAuto();
    const sh = C.shots[side]; if (!sh || !sh.frame) return;
    const to = sh.mode === 'circle' ? 'loose' : 'circle';
    const r = Proc.make(sh.frame, { out: cfg.out, minT: cfg.minT, mode: to });
    if (!r) return toast('No se pudo recortar de nuevo.');
    if (to === 'circle' && r.mode !== 'circle') return toast('No encuentro el círculo en esta foto.');
    sh.canvas = r.canvas; sh.mode = r.mode;
    await Store.putPhoto(C.cur.key, side, await Proc.encode(r.canvas, cfg.quality)); dropUrl(C.cur.key); await paintReview();
  }

  /* ---------- VISOR Y DETALLE ---------- */
  let ignorePop = 0;
  const layerOpen = () => history.pushState({ layer: 1 }, '');
  function layerClose(el) { el.classList.add('hidden'); if (history.state && history.state.layer) { ignorePop++; history.back(); } }
  function openViewer(src) { if (!src) return; const im = $('vw-img'); im.classList.remove('z'); im.src = src; $('viewer').classList.remove('hidden'); layerOpen(); }
  let detailKey = null;
  async function openDetail(key) {
    const e = S.ej.find(x => x.key === key); if (!e) return; detailKey = key;
    $('dt-name').textContent = `${e.denom}${e.km ? ' · ' + e.km : ''}`; $('dt-sub').textContent = `${e.country} · ${e.year || 'S/F'} · ${e.grade}`;
    for (const side of ['front', 'back']) {
      const im = $('dt-' + side), b = await Store.getPhoto(key, side);
      if (im.dataset.u) URL.revokeObjectURL(im.dataset.u);
      if (b) { im.dataset.u = URL.createObjectURL(b); im.src = im.dataset.u; } else { im.removeAttribute('src'); im.dataset.u = ''; }
    }
    $('detail').classList.remove('hidden'); layerOpen();
  }
  const startFrom = key => openSession([key, ...S.ej.filter(x => (!S.country || x.country === S.country) && !hasBoth(x.key) && x.key !== key).map(x => x.key)]);

  /* ---------- AJUSTES ---------- */
  function openSheet() {
    $('s-auto').checked = cfg.auto; $('s-still').value = cfg.still; $('s-minT').value = cfg.minT; $('s-out').value = String(cfg.out); $('s-sound').checked = cfg.sound; $('s-carton').value = cfg.cartonMode; $('s-review').value = String(cfg.review);
    $('s-still-v').textContent = (cfg.still / 1000).toFixed(1) + ' s sin moverse'; $('sheet').classList.remove('hidden'); fillDevices();
  }
  function bindSettings() {
    $('s-auto').onchange = e => { cfg.auto = e.target.checked; saveCfg(); updateStep(); };
    $('s-still').oninput = e => { cfg.still = +e.target.value; $('s-still-v').textContent = (cfg.still / 1000).toFixed(1) + ' s sin moverse'; saveCfg(); };
    $('s-minT').oninput = e => { cfg.minT = +e.target.value; saveCfg(); };
    $('s-out').onchange = e => { cfg.out = +e.target.value; saveCfg(); };
    $('s-carton').onchange = e => { cfg.cartonMode = e.target.value; saveCfg(); };
    $('s-review').onchange = e => { cfg.review = +e.target.value; saveCfg(); };
    $('s-sound').onchange = e => { cfg.sound = e.target.checked; saveCfg(); };
    $('s-device').onchange = async e => { cfg.deviceId = e.target.value; saveCfg(); if (C.live) { try { await startStream(); } catch (x) { toast('No se pudo cambiar de cámara.'); } } };
    $('sheet-close').onclick = () => $('sheet').classList.add('hidden');
    $('sheet').onclick = e => { if (e.target.id === 'sheet') $('sheet').classList.add('hidden'); };
  }

  /* ---------- ARRANQUE ---------- */
  function bind() {
    $('btn-load').onclick = () => $('file-json').click();
    $('chk-go').onclick = checkCoin; $('chk-q').onkeydown = e => { if (e.key === 'Enter') checkCoin(); };
    $('file-json').onchange = async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      toast('Leyendo la copia…', 60000);
      try { await importBackup(f); } catch (err) { console.error(err); toast('Error al cargar: ' + ((err && err.message) || err), 8000); }
      try { await refresh(); } catch (err) { console.error(err); }
    };
    $('f-country').onchange = e => { S.country = e.target.value; renderHome(); };
    $('f-pending').onchange = e => { S.pending = e.target.checked; renderHome(); };
    $('btn-start').onclick = () => { const q = filtered().filter(e => !hasBoth(e.key)).map(e => e.key); if (q.length) openSession(q); };
    $('list').onclick = e => {
      const it = e.target.closest('.item'); if (!it) return;
      const key = it.dataset.key, f = S.flags.get(key) || {};
      if (f.front || f.back) openDetail(key); else startFrom(key);
    };
    $('btn-export').onclick = exportZip;
    $('btn-settings').onclick = openSheet;
    $('cam-exit').onclick = () => closeSession();
    $('cam-shot').onclick = capture; $('stage').onclick = e => { if (!e.target.closest('#review')) focusNow(); };
    $('t-focus').onclick = focusNow; $('t-cam').onclick = cycleCam;
    $('t-zoom').oninput = e => adv({ zoom: +e.target.value }).catch(() => {});
    $('t-mf').onchange = e => { $('t-fd').disabled = !e.target.checked; (e.target.checked ? adv({ focusMode: 'manual', focusDistance: +$('t-fd').value }) : adv({ focusMode: 'continuous' })).catch(() => {}); };
    $('t-fd').oninput = e => adv({ focusMode: 'manual', focusDistance: +e.target.value }).catch(() => {});
    $('cam-skip').onclick = () => { if (C.busy) return; S.qi++; if (S.qi >= S.queue.length) return closeSession(); C.armed = false; beginCurrent(); };
    $('cam-auto').onclick = () => { cfg.auto = !cfg.auto; saveCfg(); updateStep(); };
    $('rv-next').onclick = next;
    $('dt-close').onclick = () => layerClose($('detail'));
    $('detail').onclick = e => { if (e.target.id === 'detail') layerClose($('detail')); else if (e.target.tagName === 'IMG') openViewer(e.target.src); };
    $('dt-redo').onclick = () => { const k = detailKey; $('detail').classList.add('hidden'); startFrom(k); };
    $('dt-del').onclick = async () => { if (!confirm('¿Borrar las fotos de este ejemplar?')) return; await Store.delPhotos(detailKey); dropUrl(detailKey); layerClose($('detail')); await refresh(); };
    $('vw-close').onclick = () => layerClose($('viewer'));
    $('vw-img').onclick = e => e.target.classList.toggle('z');
    $('review').addEventListener('click', e => {
      if (e.target.tagName === 'IMG') { stopAuto(); return openViewer(e.target.src); }
      const b = e.target.closest('button'); if (!b) return stopAuto();
      stopAuto();
      if (b.dataset.crop) return recrop(b.dataset.crop);
      if (b.dataset.rot) { const [s, d] = b.dataset.rot.split(':'); rotateSide(s, +d); }
      if (b.dataset.redo) { C.redo = b.dataset.redo; C.step = b.dataset.redo; $('review').classList.add('hidden'); C.armed = false; updateStep(); setMsg('Repite la ' + (C.redo === 'front' ? 'foto del anverso' : 'foto del reverso')); }
    });
    document.addEventListener('keydown', e => { if (!$('cam').classList.contains('hidden') && (e.code === 'Space' || e.code === 'Enter')) { e.preventDefault(); if ($('review').classList.contains('hidden')) capture(); else next(); } });
    window.addEventListener('popstate', () => {
      if (ignorePop > 0) { ignorePop--; return; }
      if (!$('viewer').classList.contains('hidden')) return $('viewer').classList.add('hidden');
      if (!$('detail').classList.contains('hidden')) return $('detail').classList.add('hidden');
      if (!$('cam').classList.contains('hidden')) closeSession(true); else $('sheet').classList.add('hidden');
    });
    bindSettings();
  }

  window.addEventListener('error', ev => toast('Error: ' + (ev.message || 'desconocido'), 8000));
  window.addEventListener('unhandledrejection', ev => toast('Error: ' + ((ev.reason && ev.reason.message) || ev.reason), 8000));
  window.addEventListener('DOMContentLoaded', async () => {
    bind(); try { await refresh(); } catch (err) { toast('No se pudo abrir el almacén: ' + err.message, 9000); }
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  });
})();
