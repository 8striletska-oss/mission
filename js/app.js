/* Веб-версія місій 8СР для адміна: перебіг місії і постановка. Без бекенда. */
'use strict';

const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Стан інтерфейсу (не зберігається). */
const ui = {
  stageView: null,   // null — поточний етап
  mode: 'view',      // view / point / move / route (малювання маршруту в формі)
  pick: null,        // точка «звідки» в режимі «+ Рух»
  draft: null,       // форма переміщення
  tab: 3,            // вкладка постановки
  grid: false,
  routes: true,      // показувати маршрути
  sel: new Set(),    // обрані люди
  simCs: 'Яструб',
  fitFor: null,
  chat: '', check: '', mgrsNew: '', mgrsErr: false,
};

/* ---------- Утиліти відображення ---------- */
const nm = (m, id) => (M.pt(m, id) || {}).name || '?';
const pillCls = k => ({ ok: 'ok', move: 'move', delay: 'delay', problem: 'problem' }[k] || 'wait');
function wrapNames(names, max = 18) {
  const out = []; let cur = '';
  names.forEach(n => { const s = cur ? cur + ' · ' + n : n; if (s.length > max && cur) { out.push(cur); cur = n; } else cur = s; });
  if (cur) out.push(cur);
  return out.length ? out : ['хто?'];
}
function arrowFor(m, mv, o) {
  const a = M.pt(m, mv.from), b = M.pt(m, mv.to);
  if (!a || !b) return null;
  const idx = m.moves.indexOf(mv);
  const same = m.moves.slice(0, idx < 0 ? m.moves.length : idx).filter(x => x.from === mv.from && x.to === mv.to).length;
  return {
    id: mv.id, fromLat: a.lat, fromLon: a.lon, toLat: b.lat, toLon: b.lon,
    color: o.color || M.moveColor(m, mv), opacity: o.opacity, dashed: !!o.dashed,
    label: o.label ? wrapNames(mv.who) : null,
    sub: T.label(mv.depart) + (mv.arriveBy ? ' → до ' + T.hhmm(mv.arriveBy) : ''),
    badge: o.badge ? mv.who.length : null, bend: 0.28 + same * 0.18,
  };
}

/* ---------- Мапа ---------- */
function renderMap(m) {
  if (!m) { MapView.setData({}); return; }
  const draftMode = !m.published;
  const sv = currentStageView(m);
  const pts = m.points.map(p => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, kind: p.type,
    highlight: draftMode && (p.id === ui.pick || (ui.draft && (p.id === ui.draft.from || p.id === ui.draft.to))) }));
  const arrows = [], routes = [];
  m.moves.forEach(mv => {
    if (ui.draft && mv.id === ui.draft.id) return;
    let a, o;
    if (sv === 0) o = { opacity: 0.9, badge: true };
    else if (mv.stage < sv) o = { opacity: 0.3 };
    else if (mv.stage === sv) o = { opacity: 1, label: true };
    else o = { opacity: draftMode ? 0.3 : 0.55, dashed: !draftMode };
    a = arrowFor(m, mv, o);
    if (a) arrows.push(a);
    if (ui.routes && mv.route && mv.route.length)
      routes.push({ id: mv.id, coords: Route.coords(m, mv), color: M.moveColor(m, mv), opacity: o.opacity, dashed: !!o.dashed });
  });
  let vertices = [];
  if (ui.draft && ui.draft.route && ui.draft.route.length) {
    routes.push({ coords: Route.coords(m, ui.draft), color: '#e6a817', opacity: 1 });
  }
  if (ui.draft && ui.mode === 'route') vertices = ui.draft.route || [];
  if (ui.draft) {
    const d = ui.draft, a = M.pt(m, d.from), b = M.pt(m, d.to);
    if (a && b) arrows.push({ id: 'draft', fromLat: a.lat, fromLon: a.lon, toLat: b.lat, toLon: b.lon, color: '#e6a817', opacity: 1, dashed: true,
      label: wrapNames(d.who), sub: `Д${d.day} ${d.time} · етап ${d.stage}`, bend: 0.28 });
  }
  const rings = M.meetings(m).filter(p => sv === 0 || p.meetStage === sv || draftMode).map(p => ({ lat: p.lat, lon: p.lon, color: MEET_COLOR }));
  MapView.setData({ points: pts, arrows, rings, routes, vertices });
  const fitKey = m.id + ':' + m.points.length;
  if (ui.fitFor !== fitKey) { ui.fitFor = fitKey; MapView.fit(m.points); }
}

function currentStageView(m) {
  if (!m.published) return ui.stageView == null ? 0 : ui.stageView;
  if (ui.stageView != null) return ui.stageView;
  return M.finished(m) ? 0 : M.currentStage(m);
}

function renderTools(m) {
  const tools = [];
  if (m && !m.published) {
    tools.push(`<button class="seg ${ui.mode === 'view' ? 'on' : ''}" data-act="mode" data-v="view">Огляд</button>`);
    tools.push(`<button class="seg ${ui.mode === 'point' ? 'on' : ''}" data-act="mode" data-v="point">+ Точка</button>`);
    tools.push(`<button class="seg ${ui.mode === 'move' ? 'on' : ''}" data-act="mode" data-v="move">+ Рух</button>`);
  }
  tools.push(`<button class="seg ${ui.routes ? 'on' : ''}" data-act="routes" title="Показувати маршрути">Маршрути</button>`);
  tools.push(`<button class="seg ${ui.grid ? 'on' : ''}" data-act="grid" title="Сітка MGRS">MGRS</button>`);
  if (ui.mode === 'route') {
    tools.push(`<button class="seg" data-act="route-undo">↶ Останній вузол</button>`);
    tools.push(`<button class="seg on" data-act="route-done">Готово</button>`);
  }
  $('#maptools').innerHTML = tools.join('');
  const hint = ui.mode === 'route' ? 'Клацайте по мапі — додати вузол · тягніть — перемістити · клік по вузлу — видалити'
    : ui.mode === 'point' ? 'Клацніть на мапі, де поставити точку'
    : ui.mode === 'move' ? (ui.pick ? `Звідки: ${nm(m, ui.pick)} · тепер КУДИ` : 'Оберіть точку ЗВІДКИ') : '';
  $('#hint').hidden = !hint; $('#hint').textContent = hint;
}

/* ---------- Верх ---------- */
function renderTop() {
  $('#missions').innerHTML = Store.missions.map(x =>
    `<button class="mtab ${x.id === Store.selectedId ? 'on' : ''}" data-act="select" data-id="${esc(x.id)}">${esc(x.name)} · ${esc(M.dateRange(x))}${x.published ? '' : ' <span class="draft">✎ чернетка</span>'}</button>`).join('');
}

/* ---------- Картки 5W ---------- */
function wRow(k, v, miss) { return v ? `<div class="w"><b>${k}</b><span class="${miss ? 'miss' : ''}">${esc(v)}</span></div>` : ''; }
function moveCard(m, mv, clickable) {
  const done = m.confirms[mv.id];
  const to = M.pt(m, mv.to), fb = M.pt(m, mv.fallback);
  const how = [mv.how, mv.comms, mv.signal ? 'сигнал: ' + mv.signal : ''].filter(Boolean).join(' · ');
  return `<div class="card ${clickable ? 'click' : ''}" ${clickable ? `data-act="edit-move" data-id="${esc(mv.id)}"` : ''}>
    <div class="title"><span class="bar" style="background:${M.moveColor(m, mv)}"></span><span class="grow">${esc(nm(m, mv.from))} → ${esc(nm(m, mv.to))}</span>
      ${done ? `<span class="pill ok">✓ ${T.hhmm(done.at)}</span>` : ''}</div>
    ${wRow('ХТО', mv.who.join(' · '))}
    ${wRow('ЩО', 'подія «' + mv.event + '»')}
    ${wRow('КОЛИ', 'вихід ' + T.label(mv.depart) + (mv.arriveBy ? ', прибути до ' + T.label(mv.arriveBy) : ''))}
    ${to ? `<div class="w"><b>ДЕ</b><span><span class="mono">${esc(Mgrs.format(to.lat, to.lon))}</span>${to.landmark ? '\n' + esc(to.landmark) : ''}</span></div>` : ''}
    ${routeRow(m, mv)}
    ${wRow('НАВІЩО', mv.task || '— не задано', !mv.task)}
    ${wRow('ЯК', how)}
    ${fb || mv.fallbackRule ? wRow('ЯКЩО ЗРИВ', mv.fallbackRule + (fb ? ` (запасна: ${fb.name})` : '')) : ''}
  </div>`;
}
function meetCard(m, p) {
  const who = [...new Set(m.moves.filter(x => x.to === p.id).flatMap(x => x.who))];
  const done = m.confirms['meet:' + p.id];
  return `<div class="card meet">
    <div class="title" style="color:var(--meet)"><span class="grow">Зустріч на ${esc(p.name)}</span>${done ? `<span class="pill ok">✓ ${T.hhmm(done.at)}</span>` : ''}</div>
    ${wRow('ХТО', who.join(' · '))}
    ${wRow('КОЛИ', p.meetAt ? T.label(p.meetAt) : '')}
    <div class="w"><b>ДЕ</b><span><span class="mono">${esc(Mgrs.format(p.lat, p.lon))}</span>${p.landmark ? '\n' + esc(p.landmark) : ''}</span></div>
    <div class="muted">Після «Зустрілись» — одна група, статуси спільні.</div>
  </div>`;
}

function routeInfo(m, mv) {
  if (!mv.route || !mv.route.length) return null;
  const km = Route.km(Route.coords(m, mv)), min = Route.minutes(m, mv);
  const late = mv.arriveBy && T.abs(mv.depart) + min > T.abs(mv.arriveBy);
  return { text: `${Route.fmtKm(km)} · ≈ ${Route.fmtMin(min)} (${(mv.how || 'пішки').toLowerCase()}) · ${mv.route.length} вузл.`, late };
}
function routeRow(m, mv) {
  const r = routeInfo(m, mv);
  if (!r) return wRow('МАРШРУТ', '— не задано, лише напрямок', true);
  return wRow('МАРШРУТ', r.text + (r.late ? ' — не встигають до ' + T.hhmm(mv.arriveBy) : ''), r.late);
}

/* ---------- Люди і групи ---------- */
function peopleBlock(m, onlyParticipants) {
  const people = onlyParticipants ? M.participants(m) : ROSTER;
  const groups = [...new Set(people.map(cs => M.groupOf(m, cs)))];
  let h = '';
  groups.forEach(g => {
    const mem = M.members(m, g).filter(cs => people.includes(cs));
    const col = M.groupColor(m, g), st = m.statuses[g];
    h += `<div class="gtitle"><span class="bar" style="background:${col}"></span><span style="color:${col}">${mem.length > 1 ? 'ГРУПА · ' + mem.length : 'ОКРЕМО'}</span>
      ${st && m.published ? `<span class="pill ${pillCls(st.kind)}">${esc(st.text)}</span><span class="muted">${esc(st.by)} · ${T.label(st.at)}</span>` : ''}</div>`;
    mem.forEach(cs => {
      let right;
      if (m.published) {
        const nx = M.stepsOf(m, cs).find(s => !m.confirms[s.key]);
        right = nx ? (nx.move ? `${nm(m, nx.move.from)} → ${nm(m, nx.move.to)}` : 'зустріч ' + nx.meet.name) : 'виконав';
      } else {
        const n = m.moves.filter(x => x.who.includes(cs)).length;
        right = n ? n + ' перем.' : 'не задіяний';
      }
      h += `<label class="person"><input type="checkbox" data-act="sel" data-cs="${esc(cs)}" ${ui.sel.has(cs) ? 'checked' : ''}><span class="name">${esc(cs)}</span><span class="muted">${esc(right)}</span></label>`;
    });
  });
  if (ui.sel.size) h += `<div class="selbar"><span class="grow">Обрано: ${ui.sel.size}</span><button class="btn sec sm" data-act="split">Окремо</button><button class="btn sm" data-act="group">Група</button></div>`;
  return h;
}

/* ---------- Панель: перебіг місії ---------- */
function progressPanel(m) {
  const cur = M.currentStage(m), sv = currentStageView(m), st = M.stages(m);
  let h = `<div class="row">${M.finished(m) ? '<span class="pill ok">Виконано</span>' : `<span class="pill ok">Йде · етап ${cur} з ${st.length}</span>`}
    <span class="muted">${T.label(m.now)} · ${M.participants(m).length} осіб</span></div>`;
  h += `<div class="stages"><button class="schip ${sv === 0 ? 'on' : ''}" data-act="stage" data-v="0">Всі</button>` +
    st.map(s => `<button class="schip ${sv === s ? 'on' : ''}" data-act="stage" data-v="${s}">${s}${M.stageDone(m, s) ? ' ✓' : s === cur ? ' ●' : ''}<small>${esc(M.stageName(m, s))}</small></button>`).join('') + '</div>';
  if (sv === 0) h += '<p class="muted">Усі переміщення місії. Цифра на стрілці — кількість людей. Оберіть етап, щоб побачити 5W.</p>';
  else {
    m.moves.filter(x => x.stage === sv).forEach(mv => h += moveCard(m, mv, false));
    M.meetings(m).filter(p => p.meetStage === sv).forEach(p => h += meetCard(m, p));
  }
  h += '<h2 class="sect">ЛЮДИ І ГРУПИ</h2><div class="muted">Позначте кількох і натисніть «Група» — статус будь-кого стане спільним для всіх у групі.</div>' + peopleBlock(m, true);
  h += `<h2 class="sect">МЕТА (БАЧИТЕ ЛИШЕ ВИ)</h2><div>${esc(m.goal || '—')}</div>`;

  // Тест без сервера: імітувати відмітки учасників.
  const ps = M.participants(m);
  if (!ps.includes(ui.simCs)) ui.simCs = ps[0] || '';
  const nx = ui.simCs ? M.stepsOf(m, ui.simCs).find(s => !m.confirms[s.key]) : null;
  const needDepart = nx && nx.move && !(m.departed || {})[nx.key];
  const nxText = !nx ? 'усе виконано' : needDepart ? `Вийшли з ${nm(m, nx.move.from)}` : nx.move ? `${nx.move.event} · ${nm(m, nx.move.to)}` : 'Зустрілись на ' + nx.meet.name;
  h += `<h2 class="sect">ТЕСТ: ВІДМІТКИ ВІД ІМЕНІ УЧАСНИКА</h2><div class="sim">
    <div class="row"><select class="field" style="width:auto" data-field="simCs">${ps.map(cs => `<option ${cs === ui.simCs ? 'selected' : ''}>${esc(cs)}</option>`).join('')}</select>
      <span class="muted grow">наступний крок: ${esc(nxText)}</span></div>
    <div class="row" style="margin-top:8px;flex-wrap:wrap">
      ${needDepart ? '<button class="btn sm" data-act="sim-depart">Вийшли</button>' : ''}
      <button class="btn ${needDepart ? 'sec' : ''} sm" data-act="sim-confirm" ${nx ? '' : 'disabled'}>${esc(nx ? (nx.move ? nx.move.event : 'Зустрілись') : 'Виконано')}</button>
      <button class="btn sec sm" data-act="sim-flag" data-k="delay">Затримка</button>
      <button class="btn danger sm" data-act="sim-flag" data-k="problem">Проблема</button>
      <button class="btn sec sm" data-act="sim-flag" data-k="move">Все гаразд</button></div>
    <div class="muted" style="margin-top:6px">У проді це роблять учасники в Android-застосунку. Статус ставиться всій групі.</div></div>`;

  h += '<h2 class="sect">ПОДІЇ</h2>' + (m.log.length ? m.log.map(e => `<div class="log"><span class="t">${T.label(e.at)}</span><span>${esc(e.who)} — ${esc(e.what)}</span></div>`).join('') : '<div class="muted">Подій ще немає</div>');
  h += '<h2 class="sect">ЧАТ МІСІЇ</h2>' + m.chat.map(c => `<div class="msg ${c.from === 'admin' ? 'me' : ''}">${esc(c.text)}<small>${esc(c.name)} · ${esc(c.at)}</small></div>`).join('');
  h += `<div class="row" style="margin-top:8px"><input class="field grow" data-field="chat" placeholder="Повідомлення…" value="${esc(ui.chat)}"><button class="btn" data-act="chat-send">➤</button></div>`;
  return h;
}

/* ---------- Панель: постановка ---------- */
function planPanel(m) {
  const issues = checkMission(m);
  const errs = issues.filter(i => i.level === 'err').length, warns = issues.filter(i => i.level !== 'info').length;
  const tabs = ['Основне', 'Точки', 'Люди', 'Рух', 'Перевірка'];
  let h = '<div class="tabs" role="tablist">' + tabs.map((t, i) =>
    `<button role="tab" aria-selected="${ui.tab === i}" class="tab ${ui.tab === i ? 'on' : ''} ${i === 4 && errs ? 'err' : ''}" data-act="tab" data-v="${i}">${t}${i === 4 && warns ? ' · ' + warns : ''}</button>`).join('') + '</div>';
  h += '<div class="draftnote">Чернетка · учасники не бачать</div>';
  if (ui.tab === 0) h += planMain(m);
  else if (ui.tab === 1) h += planPoints(m);
  else if (ui.tab === 2) h += '<div class="muted" style="margin-top:8px">Позначте кількох і натисніть «Група». Групу можна обрати однією кнопкою в переміщенні.</div>' + peopleBlock(m, false);
  else if (ui.tab === 3) h += ui.draft ? moveForm(m, ui.draft) : planMoves(m);
  else h += planCheck(m, issues);
  return h;
}

function planMain(m) {
  return `<label class="lbl" for="f-name">НАЗВА</label>
    <div class="row"><input id="f-name" class="field grow" data-field="name" value="${esc(m.name)}"><button class="btn sec" data-act="codename">Кодова</button></div>
    <div class="row"><div class="grow"><label class="lbl" for="f-start">Д1 — ДАТА</label><input id="f-start" type="date" class="field" data-field="start" value="${esc(m.start)}"></div>
      <div><label class="lbl">ДНІВ</label><div class="row"><button class="btn sec" data-act="days" data-v="-1">−</button><b>${m.days}</b><button class="btn sec" data-act="days" data-v="1">+</button></div></div></div>
    <label class="lbl" for="f-goal">МЕТА · БАЧИТЕ ЛИШЕ ВИ</label><textarea id="f-goal" class="field" data-field="goal" placeholder="Навіщо ця місія">${esc(m.goal)}</textarea>
    <label class="lbl">ЧЕК-ЛИСТ МІСІЇ · БАЧАТЬ УСІ УЧАСНИКИ</label>
    ${m.checklist.map((c, i) => `<div class="row" style="padding:4px 0"><span style="color:var(--green);font-weight:800">✓</span><span class="grow">${esc(c)}</span><button class="btn sec sm" data-act="check-del" data-v="${i}" aria-label="Видалити пункт">×</button></div>`).join('')}
    <div class="row" style="margin-top:6px"><input class="field grow" data-field="check" placeholder="Новий пункт…" value="${esc(ui.check)}"><button class="btn" data-act="check-add">Додати</button></div>
    <div style="margin-top:24px"><button class="btn danger" data-act="del-mission">Видалити чернетку</button></div>`;
}

function planPoints(m) {
  let h = `<div style="margin-top:10px"><button class="btn sec big" data-act="mode" data-v="point">+ Поставити точку на мапі</button></div>
    <div class="row" style="margin-top:8px"><input class="field grow" data-field="mgrsNew" placeholder="або MGRS: 35U LQ 14287 95862" value="${esc(ui.mgrsNew)}"><button class="btn" data-act="add-mgrs">Додати</button></div>
    ${ui.mgrsErr ? '<div style="color:var(--red);font-size:12px">Не схоже на MGRS</div>' : ''}`;
  const maxSt = Math.max(0, ...M.stages(m));
  m.points.forEach(p => {
    h += `<div class="pcard"><div class="row"><input class="field grow" data-field="pt-name" data-id="${esc(p.id)}" value="${esc(p.name)}" aria-label="Назва точки">
      <button class="btn danger sm" data-act="pt-del" data-id="${esc(p.id)}" aria-label="Видалити точку">×</button></div>
      <div class="chips" style="margin-top:8px">${Object.entries(PTYPES).map(([k, l]) => `<button class="chip ${p.type === k ? 'on' : ''}" style="--c:${k === 'meet' ? MEET_COLOR : '#8b949e'}" data-act="pt-type" data-id="${esc(p.id)}" data-v="${k}">${l}</button>`).join('')}</div>
      <label class="lbl">MGRS</label><div class="row"><input class="field grow mono" data-field="pt-mgrs" data-id="${esc(p.id)}" value="${esc(Mgrs.format(p.lat, p.lon))}">
        <button class="btn sec sm" data-act="pt-move" data-id="${esc(p.id)}">Перенести</button><button class="btn sec sm" data-act="copy" data-v="${esc(Mgrs.format(p.lat, p.lon))}">Копіювати</button></div>
      <label class="lbl">ОРІЄНТИР</label><input class="field" data-field="pt-landmark" data-id="${esc(p.id)}" value="${esc(p.landmark)}" placeholder="Наприклад: розвилка біля вежі">
      ${p.type === 'meet' ? `<label class="lbl" style="color:var(--meet)">ЗУСТРІЧ: ЕТАП І ЧАС</label>
        <div class="row"><button class="btn sec sm" data-act="meet-stage" data-id="${esc(p.id)}" data-v="-1">−</button><b>етап ${p.meetStage || maxSt + 1}</b><button class="btn sec sm" data-act="meet-stage" data-id="${esc(p.id)}" data-v="1">+</button>
        <select class="field" style="width:auto" data-field="meet-day" data-id="${esc(p.id)}">${Array.from({ length: m.days }, (_, i) => `<option value="${i + 1}" ${(p.meetAt ? p.meetAt.d : m.days) === i + 1 ? 'selected' : ''}>Д${i + 1}</option>`).join('')}</select>
        <input class="field" style="width:90px" data-field="meet-time" data-id="${esc(p.id)}" value="${p.meetAt ? T.hhmm(p.meetAt) : ''}" placeholder="09:00"></div>` : ''}
    </div>`;
  });
  if (!m.points.length) h += '<p class="muted">Точок ще немає.</p>';
  return h;
}

function planMoves(m) {
  const st = M.stages(m), sv = currentStageView(m);
  let h = `<div style="margin-top:10px"><button class="btn sec big" data-act="mode" data-v="move">+ Переміщення: точка → точка на мапі</button></div>
    <div class="chips" style="margin-top:10px"><button class="schip ${sv === 0 ? 'on' : ''}" data-act="stage" data-v="0">Всі</button>${st.map(s => `<button class="schip ${sv === s ? 'on' : ''}" data-act="stage" data-v="${s}">${s}</button>`).join('')}</div>`;
  st.filter(s => sv === 0 || s === sv).forEach(s => {
    h += `<h2 class="sect">ЕТАП ${s}</h2>`;
    m.moves.filter(x => x.stage === s).sort((a, b) => T.cmp(a.depart, b.depart)).forEach(mv => {
      h += moveCard(m, mv, true) + `<div style="text-align:right;margin-top:4px"><button class="btn danger sm" data-act="move-del" data-id="${esc(mv.id)}">Видалити</button></div>`;
    });
    M.meetings(m).filter(p => p.meetStage === s).forEach(p => h += meetCard(m, p));
  });
  if (!m.moves.length) h += '<p class="muted">Переміщень ще немає. Натисніть «+ Рух», потім дві точки на мапі.</p>';
  return h;
}

function moveForm(m, d) {
  const groups = [...new Set(ROSTER.map(cs => M.groupOf(m, cs)))];
  const maxSt = Math.max(0, ...M.stages(m));
  const days = Array.from({ length: m.days }, (_, i) => i + 1);
  const okTime = !!T.make(d.day, d.time);
  return `<div class="formbox"><h3>${esc(nm(m, d.from))} → ${esc(nm(m, d.to))}</h3>
    <label class="lbl">ХТО</label><div class="chips">${groups.map(g => {
      const names = M.members(m, g), on = names.every(n => d.who.includes(n));
      return `<button class="chip ${on ? 'on' : ''}" style="--c:${M.groupColor(m, g)}" data-act="d-who" data-g="${esc(g)}">${esc(names.join(' · '))}</button>`; }).join('')}</div>
    <label class="lbl">ЩО — ПОДІЯ, ЯКУ ПІДТВЕРДЖУЮТЬ</label><div class="chips">${['Прибули', 'Передав', 'Заступили', 'Забрали'].map(e => `<button class="chip ${d.event === e ? 'on' : ''}" data-act="d-set" data-k="event" data-v="${e}">${e}</button>`).join('')}</div>
    <label class="lbl">КОЛИ</label>
    <div class="row"><span class="muted" style="width:80px">Вихід</span>${days.map(x => `<button class="schip ${d.day === x ? 'on' : ''}" data-act="d-set" data-k="day" data-v="${x}">Д${x}</button>`).join('')}
      <input class="field" style="width:90px" data-field="d-time" value="${esc(d.time)}" placeholder="05:00"></div>
    <div class="row" style="margin-top:6px"><span class="muted" style="width:80px">Прибути до</span>${days.map(x => `<button class="schip ${d.arriveDay === x ? 'on' : ''}" data-act="d-set" data-k="arriveDay" data-v="${x}">Д${x}</button>`).join('')}
      <input class="field" style="width:90px" data-field="d-arriveTime" value="${esc(d.arriveTime)}" placeholder="09:30"></div>
    ${okTime ? '' : '<div style="color:var(--red);font-size:12px;margin-top:4px">Час виходу у форматі 05:00</div>'}
    <label class="lbl">ЕТАП</label><div class="chips">${Array.from({ length: maxSt + 1 }, (_, i) => i + 1).map(s => `<button class="schip ${d.stage === s ? 'on' : ''}" data-act="d-set" data-k="stage" data-v="${s}">${s > maxSt ? '+ ' + s : s}</button>`).join('')}</div>
    <label class="lbl">ДЕ — МАРШРУТ</label>
    ${(() => { const r = routeInfo(m, Object.assign({}, d, { depart: T.make(d.day, d.time) || { d: d.day, m: 0 }, arriveBy: T.make(d.arriveDay, d.arriveTime) }));
      return `<div class="row" style="flex-wrap:wrap"><span class="grow ${r && r.late ? 'miss' : ''}" style="${r && r.late ? 'color:var(--accent)' : ''}">${r ? esc(r.text) + (r.late ? ' — не встигають' : '') : '<span class="muted">Не задано: учасник побачить лише напрямок.</span>'}</span>
        ${ui.mode === 'route' ? '<button class="btn sm" data-act="route-done">Готово</button>'
          : `<button class="btn sec sm" data-act="route-draw">${r ? 'Змінити на мапі' : 'Намалювати на мапі'}</button>`}
        ${r ? '<button class="btn danger sm" data-act="route-clear">Очистити</button>' : ''}</div>`; })()}
    <label class="lbl">НАВІЩО — ЗАДАЧА (БАЧАТЬ ТІ, ХТО ЇДЕ)</label><textarea class="field" data-field="d-task" placeholder="Напр.: забрати трійку Вітра і привезти на ДУБ">${esc(d.task)}</textarea>
    <label class="lbl">ЯК</label><div class="chips">${['Пішки', 'Техніка', 'Пішки + техніка'].map(x => `<button class="chip ${d.how === x ? 'on' : ''}" data-act="d-set" data-k="how" data-v="${x}">${x}</button>`).join('')}</div>
    <input class="field" style="margin-top:6px" data-field="d-how" value="${esc(d.how)}" placeholder="Уточнення: яка техніка">
    <input class="field" style="margin-top:6px" data-field="d-comms" value="${esc(d.comms)}" placeholder="Зв'язок: рація, канал">
    <input class="field" style="margin-top:6px" data-field="d-signal" value="${esc(d.signal)}" placeholder="Сигнал на зустрічі (необов'язково)">
    <label class="lbl">ЯКЩО ЗРИВ — ЗАПАСНА ТОЧКА</label><div class="chips"><button class="chip ${!d.fallback ? 'on' : ''}" data-act="d-set" data-k="fallback" data-v="">Немає</button>${m.points.filter(p => p.id !== d.to).map(p => `<button class="chip ${d.fallback === p.id ? 'on' : ''}" data-act="d-set" data-k="fallback" data-v="${esc(p.id)}">${esc(p.name)}</button>`).join('')}</div>
    <textarea class="field" style="margin-top:6px" data-field="d-fallbackRule" placeholder="Правило: якщо до 09:30 зустрічі немає — відходите на…">${esc(d.fallbackRule)}</textarea>
    <div class="row" style="margin-top:14px"><button class="btn sec big" data-act="d-cancel">Скасувати</button><button class="btn big" data-act="d-save" ${d.who.length && okTime ? '' : 'disabled'}>${d.id ? 'Зберегти' : 'Додати'}</button></div>
  </div>`;
}

function planCheck(m, issues) {
  const errs = issues.filter(i => i.level === 'err').length;
  const name = { err: 'Конфлікт', warn: 'Увага', info: 'Інфо' };
  let h = issues.length ? issues.map(i => `<div class="issue ${i.level}"><b>${name[i.level]}</b>${esc(i.text)}</div>`).join('')
    : '<div class="issue ok"><b>Все гаразд</b>Конфліктів і пропусків не знайдено.</div>';
  h += `<p class="muted">${m.points.length} точок · ${m.moves.length} переміщень · ${M.stages(m).length} етапів · ${M.participants(m).length} учасників</p>
    <button class="btn big" data-act="publish" ${errs ? 'disabled' : ''}>${errs ? 'Спершу виправте конфлікти' : 'Опублікувати місію'}</button>
    <p class="muted" style="text-align:center">Кожен учасник побачить лише свої переміщення. Мету місії бачите лише ви.</p>`;
  return h;
}

/* ---------- Спливаючі підказки ---------- */
const dot = c => `<span class="tdot" style="background:${c}"></span>`;
function statusLine(m, g) {
  const st = m.statuses[g];
  return st ? ` — <span class="tst ${pillCls(st.kind)}">${esc(st.text)}</span> <span class="muted">${esc(st.by)}, ${T.hhmm(st.at)}</span>` : '';
}
function groupRows(m, names, extra) {
  return M.byGroup(m, names).map(e => `<div class="trow">${dot(M.groupColor(m, e.g))}<span><b>${esc(e.names.join(' · '))}</b>${extra ? extra(e) : ''}</span></div>`).join('');
}
function moveTiming(m, mv) {
  const st = M.moveState(m, mv), dep = (m.departed || {})[mv.id], c = m.confirms[mv.id];
  const until = mv.arriveBy ? ', до ' + T.hhmm(mv.arriveBy) : '';
  if (st === 'done') return `прибули о ${T.hhmm(c.at)}`;
  if (st === 'transit') return `в дорозі з ${T.hhmm(dep.at)}${until}`;
  return `ще не вийшли · вихід ${T.label(mv.depart)}${until}`;
}
function tipPoint(m, p) {
  let h = `<div class="thead"><b>${esc(p.name)}</b><span class="muted">${esc(PTYPES[p.type].toLowerCase())}${p.type === 'meet' && p.meetAt ? ' · ' + T.label(p.meetAt) : ''}</span></div>`;
  if (m.published) {
    const here = M.participants(m).filter(cs => { const ps = M.position(m, cs); return ps && ps.state === 'at' && ps.point === p.id; });
    h += '<div class="tsec">Зараз тут</div>' + (here.length ? groupRows(m, here, e => statusLine(m, e.g)) : '<div class="muted">нікого</div>');
    const cur = M.currentStage(m);
    const coming = m.moves.filter(mv => mv.to === p.id && mv.stage === cur && M.moveState(m, mv) !== 'done');
    if (coming.length) {
      h += `<div class="tsec">Прямують сюди · етап ${cur}</div>`;
      coming.forEach(mv => { h += groupRows(m, mv.who, () => ` — ${moveTiming(m, mv)} <span class="muted">з ${esc(nm(m, mv.from))}</span>`); });
    }
    h += `<div class="tfoot">за відмітками · ${T.label(m.now)}</div>`;
  } else {
    // Чернетка: хто буде на точці по етапах.
    const start = ROSTER.filter(cs => { const f = m.moves.filter(x => x.who.includes(cs)).sort((a, b) => a.stage - b.stage)[0]; return f && f.from === p.id; });
    let any = false;
    if (start.length) { h += '<div class="tsec">На початку</div>' + groupRows(m, start); any = true; }
    M.stages(m).forEach(s => {
      const arr = m.moves.filter(x => x.stage === s && x.to === p.id), dep = m.moves.filter(x => x.stage === s && x.from === p.id);
      if (!arr.length && !dep.length) return;
      any = true;
      h += `<div class="tsec">Етап ${s}</div>`;
      arr.forEach(x => h += groupRows(m, x.who, () => ` — прибувають${x.arriveBy ? ' до ' + T.label(x.arriveBy) : ''} <span class="muted">з ${esc(nm(m, x.from))}</span>`));
      dep.forEach(x => h += groupRows(m, x.who, () => ` — вирушають ${T.label(x.depart)} <span class="muted">на ${esc(nm(m, x.to))}</span>`));
    });
    if (!any) h += '<div class="muted" style="margin-top:6px">Ніхто не планується</div>';
  }
  return h;
}
function tipMove(m, mv) {
  const state = M.moveState(m, mv);
  const lbl = !m.published ? 'план' : { done: 'виконано', transit: 'в дорозі', wait: mv.stage === M.currentStage(m) ? 'поточний етап' : 'план' }[state];
  let h = `<div class="thead"><b>${esc(nm(m, mv.from))} → ${esc(nm(m, mv.to))}</b><span class="muted">етап ${mv.stage} · ${lbl}</span></div>`;
  h += '<div class="tsec">Хто</div>' + groupRows(m, mv.who, m.published ? (e => statusLine(m, e.g)) : null);
  h += '<div class="tsec">Коли</div><div>' + (m.published ? moveTiming(m, mv) : `вихід ${T.label(mv.depart)}${mv.arriveBy ? ', до ' + T.label(mv.arriveBy) : ''}`) + '</div>';
  const r = routeInfo(m, mv);
  h += '<div class="tsec">Маршрут</div><div' + (r && r.late ? ' style="color:var(--accent)"' : '') + '>' +
    (r ? esc(r.text) + (r.late ? ' — не встигають' : '') : '<span class="muted">не задано, лише напрямок</span>') + '</div>';
  return h;
}
const tip = { pinned: false };
function showTip(target, p) {
  const el = $('#tip'), m = Store.current();
  if (!target || !m) { el.hidden = true; tip.pinned = false; return; }
  let html = null;
  if (target.kind === 'point') { const pt = M.pt(m, target.id); if (pt) html = tipPoint(m, pt); }
  else { const mv = m.moves.find(x => x.id === target.id); if (mv) html = tipMove(m, mv); }
  if (!html) { el.hidden = true; return; }
  el.innerHTML = html; el.hidden = false;
  const box = el.parentElement.getBoundingClientRect(), w = el.offsetWidth, hh = el.offsetHeight;
  let x = p.x + 16, y = p.y + 16;
  if (x + w > box.width - 8) x = Math.max(8, p.x - w - 16);
  if (y + hh > box.height - 8) y = Math.max(8, box.height - hh - 8);
  el.style.left = x + 'px'; el.style.top = y + 'px';
}

/* ---------- Головний рендер ---------- */
function render() {
  const m = Store.current();
  if (m) Store.selectedId = m.id;
  renderTop();
  renderTools(m);
  const panel = $('#panel'), scroll = panel.scrollTop;
  panel.innerHTML = !m ? '<p class="muted">Місій немає. Натисніть «+ Нова місія».</p>' : m.published ? progressPanel(m) : planPanel(m);
  panel.scrollTop = scroll;
  renderMap(m);
  const routeMode = m && !m.published && ui.mode === 'route' && ui.draft;
  showTip(null);
  MapView.setHandlers({
    onHover: (t, p) => { if (!tip.pinned || t) { tip.pinned = false; showTip(t, p); } },
    onTap: ui.mode === 'view' ? (t, p) => { showTip(t, p); tip.pinned = !!t; } : null,
    onMapMove: () => showTip(null),
    onVertex: routeMode ? ev => {
      if (ev.type === 'remove') ui.draft.route.splice(ev.i, 1); else ui.draft.route = ev.list;
      render();
    } : null,
    onVertexMove: routeMode ? list => { ui.draft.route = list; renderMap(m); } : null,
    onMapClick: routeMode ? (lat, lon) => {
      const full = Route.coords(m, ui.draft);
      const at = MapView.nearestSegment(full, lat, lon); // вставити перед full[at]
      ui.draft.route.splice(at - 1, 0, [lat, lon]);
      render();
    } : m && !m.published && ui.mode === 'point' ? (lat, lon) => {
      Store.update(m.id, x => { x.points.push({ id: newId('p'), name: 'ТОЧКА ' + (x.points.length + 1), lat, lon, type: 'mid', landmark: '', meetStage: 0, meetAt: null }); return x; });
      ui.mode = 'view'; ui.tab = 1; render();
    } : null,
    onPointClick: m && !m.published && ui.mode === 'move' ? id => {
      if (!ui.pick) ui.pick = id;
      else if (ui.pick === id) ui.pick = null;
      else {
        const maxSt = Math.max(0, ...M.stages(m));
        ui.draft = { id: null, from: ui.pick, to: id, who: [], stage: maxSt + 1, day: m.days, time: '09:00', arriveDay: m.days, arriveTime: '',
          event: 'Прибули', task: '', how: 'Пішки', comms: '', signal: '', fallback: null, fallbackRule: '', route: [] };
        ui.pick = null; ui.mode = 'view'; ui.tab = 3;
      }
      render();
    } : null,
  });
}

function toast(text) {
  const t = document.createElement('div');
  t.textContent = text;
  Object.assign(t.style, { position: 'fixed', bottom: '20px', left: '50%', transform: 'translateX(-50%)', background: '#21262d', color: '#e6edf3',
    border: '1px solid #30363d', borderRadius: '10px', padding: '10px 16px', zIndex: 99, fontWeight: 600 });
  document.body.appendChild(t); setTimeout(() => t.remove(), 2200);
}

/* ---------- Дії ---------- */
function act(a, el) {
  const m = Store.current(), id = el.dataset.id, v = el.dataset.v;
  const up = f => Store.update(m.id, x => { f(x); return x; });
  switch (a) {
    case 'select': Store.selectedId = id; Store.save(); Object.assign(ui, { stageView: null, mode: 'view', pick: null, draft: null, sel: new Set() }); break;
    case 'new': Store.newDraft(); Object.assign(ui, { stageView: null, mode: 'view', pick: null, draft: null, tab: 1 }); break;
    case 'reset': if (!confirm('Повернути тестові дані? Усі ваші зміни зникнуть.')) return; Store.reset(); ui.fitFor = null; ui.draft = null; ui.stageView = null; break;
    case 'grid': ui.grid = !ui.grid; MapView.setGrid(ui.grid); break;
    case 'mode': ui.mode = v; ui.pick = null; if (v === 'move' || v === 'point') ui.draft = null; break;
    case 'stage': ui.stageView = +v; break;
    case 'tab': ui.tab = +v; break;
    case 'group': case 'split': Actions.regroup(m.id, [...ui.sel], a === 'split'); ui.sel = new Set(); break;
    case 'sim-depart': Actions.depart(m.id, ui.simCs); break;
    case 'sim-confirm': Actions.confirm(m.id, ui.simCs); ui.stageView = null; break;
    case 'sim-flag': Actions.flag(m.id, ui.simCs, el.dataset.k, { delay: 'Затримка', problem: 'Проблема', move: 'Рухаємось далі' }[el.dataset.k]); break;
    case 'chat-send': {
      const t = ui.chat.trim(); if (!t) return;
      up(x => x.chat.push({ from: 'admin', name: 'Командир', text: t, at: new Date().toTimeString().slice(0, 5) })); ui.chat = ''; break;
    }
    case 'codename': up(x => x.name = ['ГРАНІТ', 'ПІВНІЧ', 'ЖУРАВЕЛЬ', 'КОМПАС', 'ОБРІЙ', 'КРЕМІНЬ', 'ЯВІР', 'СТЕП'][Math.floor(Math.random() * 8)]); break;
    case 'days': up(x => x.days = Math.min(7, Math.max(1, x.days + +v))); break;
    case 'check-add': { const t = ui.check.trim(); if (t) { up(x => x.checklist.push(t)); ui.check = ''; } break; }
    case 'check-del': up(x => x.checklist.splice(+v, 1)); break;
    case 'del-mission': if (!confirm('Видалити чернетку «' + m.name + '»?')) return; Store.remove(m.id); ui.fitFor = null; break;
    case 'add-mgrs': {
      const ll = Mgrs.parse(ui.mgrsNew);
      if (!ll) { ui.mgrsErr = true; break; }
      up(x => x.points.push({ id: newId('p'), name: 'ТОЧКА ' + (x.points.length + 1), lat: ll[0], lon: ll[1], type: 'mid', landmark: '', meetStage: 0, meetAt: null }));
      ui.mgrsNew = ''; ui.mgrsErr = false; break;
    }
    case 'pt-del': up(x => { x.points = x.points.filter(p => p.id !== id); x.moves = x.moves.filter(mv => mv.from !== id && mv.to !== id); }); break;
    case 'pt-type': up(x => { const p = x.points.find(q => q.id === id); p.type = v; if (v === 'meet' && !p.meetStage) p.meetStage = Math.max(0, ...M.stages(x)) + 1; }); break;
    case 'pt-move': {
      const inp = document.querySelector(`[data-field="pt-mgrs"][data-id="${CSS.escape(id)}"]`);
      const ll = Mgrs.parse(inp ? inp.value : '');
      if (!ll) { toast('Не схоже на MGRS'); return; }
      up(x => { const p = x.points.find(q => q.id === id); p.lat = ll[0]; p.lon = ll[1]; }); ui.fitFor = null; break;
    }
    case 'copy': navigator.clipboard && navigator.clipboard.writeText(v).then(() => toast('Скопійовано: ' + v), () => toast(v)); return;
    case 'meet-stage': up(x => { const p = x.points.find(q => q.id === id); p.meetStage = Math.max(1, (p.meetStage || 1) + +v); }); break;
    case 'edit-move': {
      const mv = m.moves.find(x => x.id === id); if (!mv) return;
      ui.draft = { id: mv.id, from: mv.from, to: mv.to, who: mv.who.slice(), stage: mv.stage, day: mv.depart.d, time: T.hhmm(mv.depart),
        arriveDay: mv.arriveBy ? mv.arriveBy.d : mv.depart.d, arriveTime: mv.arriveBy ? T.hhmm(mv.arriveBy) : '',
        event: mv.event, task: mv.task, how: mv.how, comms: mv.comms, signal: mv.signal, fallback: mv.fallback, fallbackRule: mv.fallbackRule,
        route: (mv.route || []).map(c => c.slice()) };
      document.getElementById('panel').scrollTop = 0; break;
    }
    case 'move-del': up(x => x.moves = x.moves.filter(mv => mv.id !== id)); break;
    case 'd-who': {
      const names = M.members(m, el.dataset.g), on = names.every(n => ui.draft.who.includes(n));
      ui.draft.who = on ? ui.draft.who.filter(n => !names.includes(n)) : ui.draft.who.concat(names.filter(n => !ui.draft.who.includes(n))); break;
    }
    case 'd-set': {
      const k = el.dataset.k;
      ui.draft[k] = ['day', 'arriveDay', 'stage'].includes(k) ? +v : (k === 'fallback' ? (v || null) : v);
      if (k === 'day' && ui.draft.arriveDay < +v) ui.draft.arriveDay = +v;
      break;
    }
    case 'd-cancel': ui.draft = null; ui.mode = 'view'; break;
    case 'route-draw': ui.mode = 'route'; ui.pick = null; break;
    case 'route-done': ui.mode = 'view'; break;
    case 'route-undo': if (ui.draft && ui.draft.route.length) ui.draft.route.pop(); break;
    case 'route-clear': if (ui.draft) ui.draft.route = []; break;
    case 'routes': ui.routes = !ui.routes; break;
    case 'd-save': {
      const d = ui.draft;
      const mv = { id: d.id || newId('mv'), from: d.from, to: d.to, who: d.who, stage: d.stage, depart: T.make(d.day, d.time) || { d: d.day, m: 0 },
        arriveBy: T.make(d.arriveDay, d.arriveTime), event: d.event, task: d.task.trim(), how: d.how.trim(), comms: d.comms.trim(), signal: d.signal.trim(),
        fallback: d.fallback, fallbackRule: d.fallbackRule.trim(), route: d.route || [] };
      up(x => { if (d.id) x.moves = x.moves.map(q => q.id === d.id ? mv : q); else x.moves.push(mv); });
      ui.stageView = d.stage; ui.draft = null; ui.mode = 'view'; break;
    }
    case 'publish': Actions.publish(m.id); ui.stageView = null; toast('Опубліковано. Учасникам піде push (у проді).'); break;
    default: return;
  }
  render();
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  act(el.dataset.act, el);
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.matches('input[type=checkbox][data-act="sel"]')) {
    const cs = el.dataset.cs; if (el.checked) ui.sel.add(cs); else ui.sel.delete(cs); render(); return;
  }
  if (el.dataset.field) { field(el, true); }
});
document.addEventListener('input', e => { if (e.target.dataset.field) field(e.target, false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.dataset.field === 'chat') act('chat-send', e.target);
  if (e.key === 'Escape' && (ui.mode !== 'view' || ui.pick)) { ui.mode = 'view'; ui.pick = null; render(); }
  if (e.key === 'Enter' && ui.mode === 'route' && !e.target.dataset.field) { ui.mode = 'view'; render(); }
});

/** Поля форм: під час набору — тихо в модель, на «change» — перемалювати. */
function field(el, commit) {
  const m = Store.current(); if (!m) return;
  const f = el.dataset.field, id = el.dataset.id, v = el.value;
  const up = fn => Store.update(m.id, x => { fn(x); return x; });
  const pt = x => x.points.find(q => q.id === id);
  switch (f) {
    case 'chat': ui.chat = v; return;
    case 'check': ui.check = v; return;
    case 'mgrsNew': ui.mgrsNew = v; ui.mgrsErr = false; return;
    case 'simCs': ui.simCs = v; break;
    case 'name': up(x => x.name = v.toUpperCase().slice(0, 24)); if (!commit) { renderTop(); return; } break;
    case 'start': if (v) up(x => x.start = v); break;
    case 'goal': up(x => x.goal = v); return;
    case 'pt-name': up(x => pt(x).name = v.toUpperCase().slice(0, 20)); if (!commit) return; break;
    case 'pt-landmark': up(x => pt(x).landmark = v); return;
    case 'pt-mgrs': return;
    case 'meet-day': case 'meet-time': {
      const box = el.closest('.pcard');
      const day = +box.querySelector('[data-field="meet-day"]').value, tm = box.querySelector('[data-field="meet-time"]').value;
      const t = T.make(day, tm); if (t) up(x => pt(x).meetAt = t);
      if (!commit) return; break;
    }
    default:
      if (f.startsWith('d-') && ui.draft) {
        const k = f.slice(2); ui.draft[k] = v;
        if (!commit) { if (k === 'time') { renderMap(m); } return; }
        if (k !== 'time' && k !== 'arriveTime') return;
        break;
      }
      return;
  }
  if (commit) render();
}

/* ---------- Старт ---------- */
Store.load();
MapView.init(document.getElementById('map'), {});
render();
window.addEventListener('resize', () => MapView.resize());
