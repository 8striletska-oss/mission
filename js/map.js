/*
 * Мапа місій (MapLibre GL JS): точки, вигнуті стрілки з підписами, кільця зустрічей, сітка MGRS.
 * Стиль мапи задається в js/config.js (на тесті — OpenFreeMap, у проді — свій сервер тайлів).
 */
'use strict';

const MapView = (() => {
  let map = null, ready = false, pending = null, gridOn = false;
  let handlers = { onMapClick: null, onPointClick: null, onVertex: null, onHover: null, onTap: null };
  let vtx = [], drag = null;
  const vtxFc = () => fc(vtx.map((v, i) => pf(v[0], v[1], { i })));
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const images = new Set();

  /* ---------- Геометрія стрілок ---------- */
  function curve(a, n = 28) {
    const k = Math.cos((a.fromLat + a.toLat) / 2 * Math.PI / 180);
    const x0 = a.fromLon * k, y0 = a.fromLat, x1 = a.toLon * k, y1 = a.toLat;
    const dx = x1 - x0, dy = y1 - y0, d = Math.max(Math.hypot(dx, dy), 1e-9);
    const bend = a.bend == null ? 0.28 : a.bend;
    const cx = (x0 + x1) / 2 + dy / d * bend * d, cy = (y0 + y1) / 2 - dx / d * bend * d;
    const out = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      out.push([((1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1) / k, (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1, t]);
    }
    return out;
  }
  function bearing(a, b) {
    const k = Math.cos((a[1] + b[1]) / 2 * Math.PI / 180);
    return Math.atan2((b[0] - a[0]) * k, b[1] - a[1]) * 180 / Math.PI;
  }

  /* ---------- Картинки (підписи, назви, лічильники) ---------- */
  function canvasImage(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = Math.ceil(w * dpr); c.height = Math.ceil(h * dpr);
    const g = c.getContext('2d'); g.scale(dpr, dpr); draw(g);
    return { width: c.width, height: c.height, data: new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer) };
  }
  const FONT = '-apple-system, "Segoe UI", Roboto, sans-serif';
  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function pill(lines, sub, color) {
    const m = document.createElement('canvas').getContext('2d');
    m.font = `700 11.5px ${FONT}`; const wMain = Math.max(...lines.map(s => m.measureText(s).width));
    m.font = `700 10.5px ${FONT}`; const wSub = sub ? m.measureText(sub).width : 0;
    const w = Math.max(wMain, wSub) + 18, lh = 14, h = lh * (lines.length + (sub ? 1 : 0)) + 10;
    return canvasImage(w + 2, h + 2, g => {
      roundRect(g, 1, 1, w, h, 7); g.fillStyle = 'rgba(13,17,23,0.93)'; g.fill();
      g.lineWidth = 1.4; g.strokeStyle = color; g.stroke();
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      let y = 5 + lh * 0.82;
      g.font = `700 11.5px ${FONT}`; g.fillStyle = '#e6edf3';
      lines.forEach(s => { g.fillText(s, 1 + w / 2, y); y += lh; });
      if (sub) { g.font = `700 10.5px ${FONT}`; g.fillStyle = color; g.fillText(sub, 1 + w / 2, y); }
    });
  }
  function nameImg(text, color) {
    const m = document.createElement('canvas').getContext('2d'); m.font = `800 13px ${FONT}`;
    const w = m.measureText(text).width + 10;
    return canvasImage(w, 20, g => {
      g.font = `800 13px ${FONT}`; g.lineJoin = 'round';
      g.lineWidth = 4; g.strokeStyle = '#0d1117'; g.strokeText(text, 5, 15);
      g.fillStyle = color; g.fillText(text, 5, 15);
    });
  }
  function badgeImg(n, color) {
    return canvasImage(22, 22, g => {
      g.beginPath(); g.arc(11, 11, 9.5, 0, Math.PI * 2); g.fillStyle = '#0d1117'; g.fill();
      g.lineWidth = 2; g.strokeStyle = color; g.stroke();
      g.font = `800 11.5px ${FONT}`; g.fillStyle = '#e6edf3'; g.textAlign = 'center'; g.fillText(String(n), 11, 15);
    });
  }
  function headImg() {
    return canvasImage(18, 18, g => {
      g.beginPath(); g.moveTo(9, 0); g.lineTo(18, 18); g.lineTo(9, 13); g.lineTo(0, 18); g.closePath(); g.fillStyle = '#fff'; g.fill();
    });
  }
  function ensureImage(id, make) {
    if (images.has(id) && map.hasImage(id)) return;
    if (!map.hasImage(id)) map.addImage(id, make(), { pixelRatio: dpr });
    images.add(id);
  }
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

  /* ---------- Ініціалізація ---------- */
  function init(el, h) {
    handlers = h || handlers;
    map = new maplibregl.Map({
      container: el, style: window.MAP_STYLE, center: [24.42, 49.55], zoom: 11,
      attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.on('load', () => {
      ['grid', 'routes', 'arrows', 'heads', 'labels', 'pts', 'names', 'rings', 'vtx'].forEach(id => map.addSource(id, { type: 'geojson', data: empty() }));
      map.addImage('head', headImg(), { pixelRatio: dpr, sdf: true });
      map.addLayer({ id: 'grid', type: 'line', source: 'grid', paint: { 'line-color': 'rgba(70,110,200,0.75)', 'line-width': 1.2 } });
      // Маршрути: темна підкладка + кольорова лінія, під стрілками.
      map.addLayer({ id: 'routes-case', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#0d1117', 'line-opacity': ['*', 0.7, ['get', 'op']], 'line-width': 6 } });
      map.addLayer({ id: 'routes', type: 'line', source: 'routes', filter: ['==', ['get', 'dash'], false], layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-opacity': ['get', 'op'], 'line-width': 3 } });
      map.addLayer({ id: 'routes-dash', type: 'line', source: 'routes', filter: ['==', ['get', 'dash'], true], layout: { 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-opacity': ['get', 'op'], 'line-width': 3, 'line-dasharray': [1, 1.5] } });
      map.addLayer({ id: 'arrows-solid', type: 'line', source: 'arrows', filter: ['==', ['get', 'dash'], false],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-opacity': ['get', 'op'], 'line-width': 4 } });
      map.addLayer({ id: 'arrows-dash', type: 'line', source: 'arrows', filter: ['==', ['get', 'dash'], true],
        paint: { 'line-color': ['get', 'color'], 'line-opacity': ['get', 'op'], 'line-width': 4, 'line-dasharray': [1.6, 1.4] } });
      map.addLayer({ id: 'heads', type: 'symbol', source: 'heads',
        layout: { 'icon-image': 'head', 'icon-rotate': ['get', 'rot'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'icon-color': ['get', 'color'], 'icon-opacity': ['get', 'op'] } });
      map.addLayer({ id: 'rings', type: 'circle', source: 'rings',
        paint: { 'circle-radius': 20, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2.5 } });
      map.addLayer({ id: 'pts', type: 'circle', source: 'pts',
        paint: { 'circle-radius': 8, 'circle-color': ['get', 'fill'], 'circle-opacity': ['get', 'op'],
          'circle-stroke-color': ['get', 'stroke'], 'circle-stroke-width': ['get', 'sw'], 'circle-stroke-opacity': ['get', 'op'] } });
      map.addLayer({ id: 'pts-dot', type: 'circle', source: 'pts', paint: { 'circle-radius': 3, 'circle-color': '#0d1117', 'circle-opacity': ['get', 'op'] } });
      map.addLayer({ id: 'names', type: 'symbol', source: 'names',
        layout: { 'icon-image': ['get', 'img'], 'icon-anchor': 'left', 'icon-offset': [9, 0], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'icon-opacity': ['get', 'op'] } });
      map.addLayer({ id: 'labels', type: 'symbol', source: 'labels',
        layout: { 'icon-image': ['get', 'img'], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        paint: { 'icon-opacity': ['get', 'op'] } });
      // Вузли маршруту, що редагується.
      map.addLayer({ id: 'vtx', type: 'circle', source: 'vtx',
        paint: { 'circle-radius': 7, 'circle-color': '#ffffff', 'circle-stroke-color': '#e6a817', 'circle-stroke-width': 3 } });
      ready = true;
      if (pending) { const p = pending; pending = null; setData(p.data); if (p.fit) fit(p.fit); }
      updateGrid();
    });
    map.on('moveend', updateGrid);
    // Перетягування вузлів маршруту (миша і дотик). Клік без руху — видалити вузол.
    const startDrag = e => {
      if (!handlers.onVertex || !e.features || !e.features.length) return;
      e.preventDefault();
      drag = { i: e.features[0].properties.i, moved: false, x: e.point.x, y: e.point.y };
      map.getCanvas().style.cursor = 'grabbing';
    };
    const moveDrag = e => {
      if (!drag) return;
      if (Math.abs(e.point.x - drag.x) + Math.abs(e.point.y - drag.y) > 3) drag.moved = true;
      if (!drag.moved) return;
      vtx[drag.i] = [e.lngLat.lat, e.lngLat.lng];
      map.getSource('vtx').setData(vtxFc());
      if (handlers.onVertexMove) handlers.onVertexMove(vtx.slice());
    };
    const endDrag = () => {
      if (!drag) return;
      const d = drag; drag = null; map.getCanvas().style.cursor = '';
      skipClick = true; setTimeout(() => { skipClick = false; }, 50);
      if (handlers.onVertex) handlers.onVertex(d.moved ? { type: 'move', i: d.i, list: vtx.slice() } : { type: 'remove', i: d.i });
    };
    let skipClick = false;
    map.on('mousedown', 'vtx', startDrag);
    map.on('touchstart', 'vtx', e => { if (e.points && e.points.length === 1) startDrag(e); });
    map.on('mousemove', moveDrag);
    map.on('touchmove', moveDrag);
    map.on('mouseup', endDrag);
    map.on('touchend', endDrag);
    map.on('click', e => {
      if (skipClick) return;
      const r = 14, p = e.point;
      const hit = ready ? map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers: ['pts'] }) : [];
      if (hit.length && handlers.onPointClick) handlers.onPointClick(hit[0].properties.id);
      else if (handlers.onMapClick) handlers.onMapClick(e.lngLat.lat, e.lngLat.lng);
      else if (handlers.onTap) handlers.onTap(pick(p), p);
    });
    // Підказки: наведення мишею.
    let hoverKey = null;
    map.on('mousemove', e => {
      if (!ready || drag || !handlers.onHover) return;
      const t = pick(e.point), k = t ? t.kind + ':' + t.id : null;
      if (k !== hoverKey || t) { hoverKey = k; handlers.onHover(t, e.point); }
    });
    map.getCanvas().addEventListener('mouseleave', () => { hoverKey = null; if (handlers.onHover) handlers.onHover(null); });
    map.on('movestart', () => { if (handlers.onMapMove) handlers.onMapMove(); });
    map.on('mousemove', e => {
      if (!ready) return;
      const p = e.point;
      const hit = map.queryRenderedFeatures([[p.x - 10, p.y - 10], [p.x + 10, p.y + 10]], { layers: ['pts'] });
      if (drag) return;
      const onVtx = handlers.onVertex && map.queryRenderedFeatures([[p.x - 8, p.y - 8], [p.x + 8, p.y + 8]], { layers: ['vtx'] }).length;
      map.getCanvas().style.cursor = onVtx ? 'grab' : hit.length && handlers.onPointClick ? 'pointer' : handlers.onMapClick ? 'crosshair' : '';
    });
  }
  const empty = () => ({ type: 'FeatureCollection', features: [] });
  const fc = f => ({ type: 'FeatureCollection', features: f });
  const pf = (lat, lon, props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: props });

  /* ---------- Дані ---------- */
  function setData(data) {
    if (!ready) { pending = Object.assign(pending || {}, { data }); return; }
    const lines = [], heads = [], labels = [];
    (data.arrows || []).forEach(a => {
      const c = curve(a);
      const body = c.filter(p => p[2] >= 0.07 && p[2] <= 0.88);
      lines.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: body.map(p => [p[0], p[1]]) },
        properties: { mid: a.id, color: a.color, op: a.opacity == null ? 1 : a.opacity, dash: !!a.dashed } });
      const tip = c.find(p => p[2] >= 0.88), pre = c.filter(p => p[2] <= 0.8).pop();
      heads.push(pf(tip[1], tip[0], { mid: a.id, color: a.color, op: a.opacity == null ? 1 : a.opacity, rot: bearing(pre, tip) }));
      const mid = c[Math.floor(c.length / 2)];
      let img = null;
      if (a.label) { img = 'lab_' + hash(a.label.join('|') + a.sub + a.color); ensureImage(img, () => pill(a.label, a.sub, a.color)); }
      else if (a.badge != null) { img = 'bad_' + hash(a.badge + a.color); ensureImage(img, () => badgeImg(a.badge, a.color)); }
      if (img) labels.push(pf(mid[1], mid[0], { mid: a.id, img, op: a.label ? 1 : (a.opacity == null ? 1 : a.opacity) }));
    });
    const pts = (data.points || []).map(p => pf(p.lat, p.lon, {
      id: p.id,
      fill: p.highlight ? '#e6a817' : p.kind === 'mid' ? '#8b949e' : '#e6edf3',
      stroke: p.highlight ? 'rgba(230,168,23,0.4)' : p.kind === 'meet' ? MEET_COLOR : '#0d1117',
      sw: p.highlight ? 6 : p.kind === 'meet' ? 3 : 2,
      op: p.opacity == null ? 1 : p.opacity,
    }));
    const names = (data.points || []).map(p => {
      const col = p.highlight ? '#e6a817' : '#e6edf3';
      const img = 'nm_' + hash(p.name + col);
      ensureImage(img, () => nameImg(p.name, col));
      return pf(p.lat, p.lon, { img, op: p.opacity == null ? 1 : p.opacity });
    });
    const rings = (data.rings || []).map(r => pf(r.lat, r.lon, { color: r.color }));
    const routes = (data.routes || []).filter(r => r.coords.length > 1).map(r => ({ type: 'Feature',
      geometry: { type: 'LineString', coordinates: r.coords.map(c => [c[1], c[0]]) },
      properties: { mid: r.id, color: r.color, op: r.opacity == null ? 1 : r.opacity, dash: !!r.dashed } }));
    vtx = (data.vertices || []).map(v => [v[0], v[1]]);
    map.getSource('routes').setData(fc(routes));
    map.getSource('vtx').setData(vtxFc());
    map.getSource('arrows').setData(fc(lines));
    map.getSource('heads').setData(fc(heads));
    map.getSource('labels').setData(fc(labels));
    map.getSource('pts').setData(fc(pts));
    map.getSource('names').setData(fc(names));
    map.getSource('rings').setData(fc(rings));
  }

  function fit(points) {
    if (!ready) { pending = Object.assign(pending || {}, { fit: points }); return; }
    if (!points.length) return;
    if (points.length === 1) { map.jumpTo({ center: [points[0].lon, points[0].lat], zoom: 13 }); return; }
    const b = new maplibregl.LngLatBounds();
    points.forEach(p => b.extend([p.lon, p.lat]));
    map.fitBounds(b, { padding: { top: 90, bottom: 50, left: 60, right: 60 }, duration: 0, maxZoom: 14 });
  }

  function updateGrid() {
    if (!ready) return;
    const src = map.getSource('grid');
    if (!gridOn) { src.setData(empty()); return; }
    const b = map.getBounds();
    const ls = Mgrs.gridLines(b.getWest(), b.getSouth(), b.getEast(), b.getNorth(), map.getZoom());
    src.setData(fc(ls.map(l => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: l }, properties: {} }))));
  }
  function setGrid(on) { gridOn = on; updateGrid(); }
  function setHandlers(h) { handlers = h; }
  function resize() { if (map) map.resize(); }

  /** Що під курсором: точка, потім підпис стрілки, потім лінія стрілки чи маршруту. */
  function pick(p) {
    if (!ready) return null;
    const q = (r, layers) => map.queryRenderedFeatures([[p.x - r, p.y - r], [p.x + r, p.y + r]], { layers });
    let f = q(11, ['pts']);
    if (f.length) return { kind: 'point', id: f[0].properties.id };
    f = q(2, ['labels']).concat(q(6, ['heads', 'arrows-solid', 'arrows-dash', 'routes', 'routes-dash']));
    const hit = f.find(x => x.properties.mid && x.properties.mid !== 'draft');
    return hit ? { kind: 'move', id: hit.properties.mid } : null;
  }

  /** Індекс відрізка лінії (масив [lat, lon]), найближчого до точки на екрані. */
  function nearestSegment(coords, lat, lon) {
    const P = map.project([lon, lat]);
    let best = 0, bd = Infinity;
    for (let i = 1; i < coords.length; i++) {
      const a = map.project([coords[i - 1][1], coords[i - 1][0]]), b = map.project([coords[i][1], coords[i][0]]);
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((P.x - a.x) * dx + (P.y - a.y) * dy) / l2)) : 0;
      const d = Math.hypot(P.x - (a.x + t * dx), P.y - (a.y + t * dy));
      if (d < bd) { bd = d; best = i; }
    }
    return best; // вставляти перед coords[best]
  }

  return { init, setData, fit, setGrid, setHandlers, resize, nearestSegment, get map() { return map; } };
})();
