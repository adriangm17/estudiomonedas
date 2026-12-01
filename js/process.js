/* ===== PROCESADO DE LA FOTO: detectar moneda → recortar centrada → quitar fondo → igualar luz → salida cuadrada ===== */
const Proc = (() => {
  const FILL = 0.94;   // la moneda ocupa el 94 % del cuadrado: todas quedan del mismo tamaño en pantalla

  function toSmall(src, maxDim) {
    const k = Math.min(1, maxDim / Math.max(src.width, src.height));
    const w = Math.max(8, Math.round(src.width * k)), h = Math.max(8, Math.round(src.height * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(src, 0, 0, w, h);
    return { c, x, w, h, k: src.width / w };
  }

  /* Desenfoque de caja separable sobre un canal (alfa): alisa los escalones que deja ampliar una máscara pequeña */
  function boxBlur(a, w, h, r) {
    const t = new Float32Array(a.length), n = 2 * r + 1;
    for (let y = 0; y < h; y++) { let s = 0; const o = y * w; for (let x = -r; x <= r; x++) s += a[o + Math.min(w - 1, Math.max(0, x))]; for (let x = 0; x < w; x++) { t[o + x] = s / n; s += a[o + Math.min(w - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; } }
    const o2 = new Float32Array(a.length);
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[Math.min(h - 1, Math.max(0, y)) * w + x]; for (let y = 0; y < h; y++) { o2[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; } }
    return o2;
  }

  /* src: canvas con el fotograma completo. Devuelve { canvas, ok } o null si no hay moneda */
  function make(src, o) {
    o = o || {};
    const OUT = o.out || 900;
    const sm = toSmall(src, 480);
    const sdata = sm.x.getImageData(0, 0, sm.w, sm.h).data;
    const a = Segment.analyze(sdata, sm.w, sm.h, { minThreshold: o.minT });
    if (!a.area || a.fraction < 0.01) return null;
    // Cartón / coincard: se busca el círculo de la ventana y se recorta solo la moneda (máscara = disco), sin el cartón
    let mode = 'loose', disc = null;
    if (o.mode === 'circle') {
      const c = Segment.findCircle(sdata, sm.w, sm.h, a.bbox);
      if (c) {
        const r = c.r * 0.975, m = new Uint8Array(sm.w * sm.h);
        for (let y = Math.max(0, Math.floor(c.cy - r)); y <= Math.min(sm.h - 1, Math.ceil(c.cy + r)); y++) for (let x = Math.max(0, Math.floor(c.cx - r)); x <= Math.min(sm.w - 1, Math.ceil(c.cx + r)); x++) if ((x - c.cx) * (x - c.cx) + (y - c.cy) * (y - c.cy) <= r * r) m[y * sm.w + x] = 1;
        disc = { cx: c.cx, cy: c.cy, r }; a.mask = m; a.bbox = { x0: Math.floor(c.cx - r), y0: Math.floor(c.cy - r), x1: Math.ceil(c.cx + r), y1: Math.ceil(c.cy + r) }; mode = 'circle';
      }
    }
    const bw = a.bbox.x1 - a.bbox.x0 + 3, bh = a.bbox.y1 - a.bbox.y0 + 3;
    const side = Math.max(bw, bh) / FILL;
    const sx = (a.bbox.x0 + a.bbox.x1 + 1) / 2 - side / 2, sy = (a.bbox.y0 + a.bbox.y1 + 1) / 2 - side / 2;   // coords. del tamaño pequeño

    const out = document.createElement('canvas'); out.width = out.height = OUT;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, sx * sm.k, sy * sm.k, side * sm.k, side * sm.k, 0, 0, OUT, OUT);
    const img = ctx.getImageData(0, 0, OUT, OUT), px = img.data, g = Segment.backgroundGains(a.bg, o.target);

    // máscara pequeña → tamaño de salida (la ampliación suaviza el borde; luego se afila)
    const mc = document.createElement('canvas'); mc.width = sm.w; mc.height = sm.h;
    const mx = mc.getContext('2d'), mi = mx.createImageData(sm.w, sm.h);
    for (let i = 0; i < a.mask.length; i++) { const j = i * 4; mi.data[j] = mi.data[j + 1] = mi.data[j + 2] = 255; mi.data[j + 3] = a.mask[i] ? 255 : 0; }
    mx.putImageData(mi, 0, 0);
    const m2 = document.createElement('canvas'); m2.width = m2.height = OUT;
    const c2 = m2.getContext('2d', { willReadFrequently: true }); c2.imageSmoothingQuality = 'high';
    c2.drawImage(mc, sx, sy, side, side, 0, 0, OUT, OUT);
    const ma = c2.getImageData(0, 0, OUT, OUT).data;

    const al0 = new Float32Array(OUT * OUT); for (let i = 0; i < al0.length; i++) al0[i] = ma[i * 4 + 3];
    const alB = boxBlur(boxBlur(al0, OUT, OUT, Math.max(2, Math.round(OUT / 300))), OUT, OUT, Math.max(2, Math.round(OUT / 300)));
    // en modo círculo el borde se calcula exacto a la resolución de salida (sin escalones)
    const k2 = OUT / side, dcx = disc ? (disc.cx - sx) * k2 : 0, dcy = disc ? (disc.cy - sy) * k2 : 0, dr = disc ? disc.r * k2 : 0;
    for (let i = 0; i < px.length; i += 4) {
      let al;
      if (disc) { const q = i >> 2, dd = Math.hypot((q % OUT) + 0.5 - dcx, ((q / OUT) | 0) + 0.5 - dcy); al = (dr - dd + 0.5) * 255; }
      else al = (alB[i >> 2] - 128) * 2.4 + 128;
      px[i + 3] = al < 0 ? 0 : al > 255 ? 255 : al;
      const r = px[i] * g[0], gg = px[i + 1] * g[1], b = px[i + 2] * g[2];
      px[i] = r > 255 ? 255 : r; px[i + 1] = gg > 255 ? 255 : gg; px[i + 2] = b > 255 ? 255 : b;
    }
    ctx.putImageData(img, 0, 0);
    return { canvas: out, ok: a.ok, fraction: a.fraction, mode };
  }

  function rotate(canvas, deg) {
    const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
    const x = c.getContext('2d'); x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    return c;
  }
  function encode(canvas, quality) { return new Promise(res => canvas.toBlob(b => res(b), 'image/webp', quality || 0.92)); }

  return { make, rotate, encode, toSmall };
})();
