/* ===== MOTOR DE RECORTE (JS puro, sin canvas) =====
   Detecta una moneda sobre un fondo liso: ajusta un plano de color al borde de la imagen (aguanta degradados de luz),
   mide la distancia de cada píxel a ese fondo, umbral automático (Otsu), cierra huecos y se queda con la mayor mancha.
   Trabaja con datos RGBA (Uint8ClampedArray) para poder probarse fuera del navegador. */
(function (root) {
  'use strict';

  /* Ajuste por mínimos cuadrados de c(x,y) = a + b·x + c·y para cada canal con los píxeles del borde */
  function fitPlane(pts) {   // pts: [{x,y,v}]
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sv = 0, sxv = 0, syv = 0;
    for (const p of pts) { n++; sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; sv += p.v; sxv += p.x * p.v; syv += p.y * p.v; }
    const M = [[n, sx, sy, sv], [sx, sxx, sxy, sxv], [sy, sxy, syy, syv]];
    for (let i = 0; i < 3; i++) {
      let piv = i; for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
      [M[i], M[piv]] = [M[piv], M[i]];
      if (Math.abs(M[i][i]) < 1e-9) return [sv / Math.max(1, n), 0, 0];
      for (let r = 0; r < 3; r++) if (r !== i) { const f = M[r][i] / M[i][i]; for (let c = i; c < 4; c++) M[r][c] -= f * M[i][c]; }
    }
    return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
  }

  function estimateBackground(d, w, h) {
    const m = Math.max(2, Math.round(Math.min(w, h) * 0.05)), step = 2;
    const pts = [[], [], []];
    const add = (x, y) => { const i = (y * w + x) * 4; for (let c = 0; c < 3; c++) pts[c].push({ x: x / w, y: y / h, v: d[i + c] }); };
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (x < m || y < m || x >= w - m || y >= h - m) add(x, y);
    // 2 pasadas: se descartan los puntos que se alejan mucho del plano (sombras, motas) y se reajusta
    const planes = [0, 1, 2].map(c => fitPlane(pts[c]));
    for (let c = 0; c < 3; c++) {
      const [a, b, cc] = planes[c];
      const res = pts[c].map(p => Math.abs(p.v - (a + b * p.x + cc * p.y)));
      const sorted = [...res].sort((p, q) => p - q), cut = Math.max(6, sorted[Math.floor(sorted.length * 0.9)] * 1.5);
      const keep = pts[c].filter((p, i) => res[i] <= cut);
      if (keep.length > 30) planes[c] = fitPlane(keep);
    }
    // ruido del fondo (desviación típica de los residuos)
    let s2 = 0, k = 0;
    for (let c = 0; c < 3; c++) { const [a, b, cc] = planes[c]; for (const p of pts[c]) { const e = p.v - (a + b * p.x + cc * p.y); if (Math.abs(e) < 40) { s2 += e * e; k++; } } }
    return { planes, sigma: Math.sqrt(s2 / Math.max(1, k)), at(x, y, c) { const q = this.planes[c]; return q[0] + q[1] * x + q[2] * y; } };
  }

  function distanceMap(d, w, h, bg) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const fy = y / h;
      for (let x = 0; x < w; x++) {
        const fx = x / w, i = (y * w + x) * 4;
        const dr = d[i] - bg.at(fx, fy, 0), dg = d[i + 1] - bg.at(fx, fy, 1), db = d[i + 2] - bg.at(fx, fy, 2);
        const dl = (dr + dg + db) / 3;                       // parte de luz: pesa menos (las sombras son oscuras pero del mismo color)
        const cr = dr - dl, cg = dg - dl, cb = db - dl;      // parte de color
        const v = Math.sqrt(0.55 * 0.55 * 3 * dl * dl + 1.6 * 1.6 * (cr * cr + cg * cg + cb * cb));
        out[y * w + x] = v > 255 ? 255 : v;
      }
    }
    return out;
  }

  function otsu(dist) {
    const hist = new Float64Array(256); for (let i = 0; i < dist.length; i++) hist[dist[i]]++;
    const total = dist.length; let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let wB = 0, sB = 0, best = 0, thr = 20;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue; const wF = total - wB; if (!wF) break;
      sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = t; }
    }
    return thr;
  }

  function dilate(m, w, h, r) {
    for (let k = 0; k < r; k++) {
      const o = new Uint8Array(m.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        o[i] = m[i] || (x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w]) ? 1 : 0;
      }
      m = o;
    }
    return m;
  }
  function erode(m, w, h, r) {
    for (let k = 0; k < r; k++) {
      const o = new Uint8Array(m.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        o[i] = m[i] && x > 0 && m[i - 1] && x < w - 1 && m[i + 1] && y > 0 && m[i - w] && y < h - 1 && m[i + w] ? 1 : 0;
      }
      m = o;
    }
    return m;
  }

  function largestComponent(m, w, h) {
    const lab = new Int32Array(m.length), stack = new Int32Array(m.length);
    let bestId = 0, bestArea = 0, id = 0;
    for (let s = 0; s < m.length; s++) {
      if (!m[s] || lab[s]) continue;
      id++; let sp = 0, area = 0; stack[sp++] = s; lab[s] = id;
      while (sp) {
        const i = stack[--sp]; area++;
        const x = i % w, y = (i - x) / w;
        if (x > 0 && m[i - 1] && !lab[i - 1]) { lab[i - 1] = id; stack[sp++] = i - 1; }
        if (x < w - 1 && m[i + 1] && !lab[i + 1]) { lab[i + 1] = id; stack[sp++] = i + 1; }
        if (y > 0 && m[i - w] && !lab[i - w]) { lab[i - w] = id; stack[sp++] = i - w; }
        if (y < h - 1 && m[i + w] && !lab[i + w]) { lab[i + w] = id; stack[sp++] = i + w; }
      }
      if (area > bestArea) { bestArea = area; bestId = id; }
    }
    const out = new Uint8Array(m.length);
    if (bestId) for (let i = 0; i < m.length; i++) if (lab[i] === bestId) out[i] = 1;
    return { mask: out, area: bestArea };
  }

  /* Rellena lo que no se puede alcanzar desde el borde (zonas de la moneda que se parecen al fondo) */
  function fillHoles(m, w, h) {
    const reach = new Uint8Array(m.length), stack = new Int32Array(m.length);
    let sp = 0;
    const push = i => { if (!m[i] && !reach[i]) { reach[i] = 1; stack[sp++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const i = stack[--sp], x = i % w;
      if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < m.length - w) push(i + w);
    }
    const out = new Uint8Array(m.length);
    for (let i = 0; i < m.length; i++) out[i] = reach[i] ? 0 : 1;
    return out;
  }

  /* opts: { minThreshold (def. 20): más alto = menos sensible al ruido y a las sombras */
  function analyze(d, w, h, opts) {
    opts = opts || {};
    const bg = estimateBackground(d, w, h);
    const dist = distanceMap(d, w, h, bg);
    // Otsu manda, pero sin pasarse de un tercio del contraste medio de la moneda (si no, se come el borde en monedas de poco contraste)
    const to = otsu(dist); let fs = 0, fk = 0; for (let i = 0; i < dist.length; i++) if (dist[i] > to) { fs += dist[i]; fk++; }
    const meanFg = fk ? fs / fk : to;
    const t = Math.max(Math.min(to, meanFg * 0.35), bg.sigma * 4, opts.minThreshold || 20);
    let m = new Uint8Array(w * h); for (let i = 0; i < m.length; i++) m[i] = dist[i] > t ? 1 : 0;
    m = erode(dilate(m, w, h, 2), w, h, 2);             // cierra grietas del borde
    const lc = largestComponent(m, w, h);
    m = fillHoles(lc.mask, w, h);
    m = erode(m, w, h, 1);                              // quita el halo de sombra
    let x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0, sx = 0, sy = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { area++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const fraction = area / (w * h);
    const mg = 4, touches = x0 <= mg || y0 <= mg || x1 >= w - 1 - mg || y1 >= h - 1 - mg;   // margen de 4 px: las erosiones comen 3 px de un objeto cortado por el borde
    return { ok: area > 0 && fraction >= 0.015 && fraction <= 0.85 && !touches, mask: m, area, fraction, touches,
             bbox: { x0, y0, x1, y1 }, cx: area ? sx / area : 0, cy: area ? sy / area : 0, threshold: t, bg };
  }

  /* Ganancias por canal para que el fondo quede neutro y a un brillo fijo: corrige luz y balance de blancos sin aplanar la moneda */
  function backgroundGains(bg, target) {
    target = target || 118;
    const mean = [0, 1, 2].map(c => bg.at(0.5, 0.5, c));
    const avg = (mean[0] + mean[1] + mean[2]) / 3;
    const spread = Math.max(...mean) - Math.min(...mean);
    return mean.map(v => {
      const wantNeutral = spread < 60 ? avg / Math.max(8, v) : 1;      // si el fondo es muy coloreado no se toca el color
      const g = (target / Math.max(8, avg)) * wantNeutral;
      return Math.min(1.8, Math.max(0.6, g));
    });
  }


  /* Círculo dentro de un objeto (p. ej. la ventana de un cartón de monedas): transformada de Hough por dirección del gradiente.
     d: RGBA, bbox: caja del objeto (de analyze). Devuelve { cx, cy, r, score } en píxeles de d, o null si no hay un círculo claro. */
  function findCircle(d, w, h, bbox) {
    const hw = w >> 1, hh = h >> 1, g = new Float32Array(hw * hh);
    for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
      let a = 0; for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const i = ((2 * y + dy) * w + 2 * x + dx) * 4; a += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
      g[y * hw + x] = a / 4;
    }
    const x0 = Math.max(1, bbox.x0 >> 1), y0 = Math.max(1, bbox.y0 >> 1), x1 = Math.min(hw - 2, bbox.x1 >> 1), y1 = Math.min(hh - 2, bbox.y1 >> 1);
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, S = Math.min(bw, bh);
    if (S < 30) return null;
    const rMin = Math.max(6, Math.round(S * 0.15)), rMax = Math.round(S * 0.5), nR = rMax - rMin + 1;
    // bordes (Sobel) con umbral por percentil
    const ex = [], ey = [], ux = [], uy = [], mags = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * hw + x;
      const gx = (g[i - hw + 1] + 2 * g[i + 1] + g[i + hw + 1]) - (g[i - hw - 1] + 2 * g[i - 1] + g[i + hw - 1]);
      const gy = (g[i + hw - 1] + 2 * g[i + hw] + g[i + hw + 1]) - (g[i - hw - 1] + 2 * g[i - hw] + g[i - hw + 1]);
      const m = Math.hypot(gx, gy); if (m > 0) { ex.push(x); ey.push(y); ux.push(gx / m); uy.push(gy / m); mags.push(m); }
    }
    if (mags.length < 50) return null;
    const sorted = Float32Array.from(mags).sort(), thr = Math.max(40, 0.25 * sorted[Math.floor(sorted.length * 0.98)]);   // relativo a los bordes más fuertes (no a un percentil: el contorno del cartón se comería el cupo)
    const acc = new Uint16Array(nR * bw * bh);
    for (let k = 0; k < ex.length; k++) {
      if (mags[k] < thr) continue;
      for (let ri = 0; ri < nR; ri++) {
        const r = rMin + ri;
        for (let sg = -1; sg <= 1; sg += 2) {
          const cx = Math.round(ex[k] + sg * ux[k] * r) - x0, cy = Math.round(ey[k] + sg * uy[k] * r) - y0;
          if (cx >= 0 && cy >= 0 && cx < bw && cy < bh) acc[(ri * bh + cy) * bw + cx]++;
        }
      }
    }
    // mejor círculo por fracción de circunferencia apoyada. Los votos caen repartidos por el redondeo y el grosor del borde:
    // se suma un entorno de 3×3×3 (centro y radio) antes de buscar el máximo.
    const best = [], cell = (ri, y, x) => (ri < 0 || ri >= nR || y < 0 || y >= bh || x < 0 || x >= bw) ? 0 : acc[(ri * bh + y) * bw + x];
    for (let ri = 0; ri < nR; ri++) {
      let m = 0, mi = 0;
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        if (!acc[(ri * bh + y) * bw + x]) continue;
        let t = 0; for (let dr = -1; dr <= 1; dr++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) t += cell(ri + dr, y + dy, x + dx);
        if (t > m) { m = t; mi = y * bw + x; }
      }
      best.push({ r: rMin + ri, score: m / (2 * Math.PI * (rMin + ri)), cx: (mi % bw) + x0, cy: Math.floor(mi / bw) + y0 });
    }
    const top = Math.max(...best.map(b => b.score));
    if (top < 0.5) return null;
    const pick = best.filter(b => b.score >= top * 0.9).sort((a, b) => b.r - a.r)[0];
    // ajuste fino por mínimos cuadrados (Kåsa) con los puntos de borde cercanos a la circunferencia
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
    for (let k = 0; k < ex.length; k++) {
      if (mags[k] < thr) continue;
      if (Math.abs(Math.hypot(ex[k] - pick.cx, ey[k] - pick.cy) - pick.r) > 3) continue;
      const x = ex[k], y = ey[k], z = x * x + y * y; n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z;
    }
    let cx = pick.cx, cy = pick.cy, r = pick.r;
    if (n > 20) {
      const A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], B = [sxz / 2, syz / 2, sz / 2];
      const det = M => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
      const D = det(A);
      if (Math.abs(D) > 1e-6) {
        const col = i => A.map((row, ri) => row.map((v, ci) => ci === i ? B[ri] : v));
        const a = det(col(0)) / D, b = det(col(1)) / D, c = det(col(2)) / D, rr = Math.sqrt(Math.max(0, c + a * a + b * b));
        if (Math.abs(rr - pick.r) < 4 && Math.hypot(a - pick.cx, b - pick.cy) < 4) { cx = a; cy = b; r = rr; }
      }
    }
    return { cx: cx * 2 + 0.5, cy: cy * 2 + 0.5, r: r * 2, score: top };
  }

  const api = { findCircle, estimateBackground, distanceMap, otsu, largestComponent, fillHoles, analyze, backgroundGains, dilate, erode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Segment = api;
})(typeof self !== 'undefined' ? self : this);
