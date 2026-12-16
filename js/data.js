/*
 * Місії: модель, тестові набори даних і логіка (замість бекенда).
 * Та сама модель, що й в Android-застосунку 8СР.
 *
 * 5W для кожного переміщення:
 *   Хто   — who (позивні), групи
 *   Що    — event (подія, яку підтверджують)
 *   Коли  — depart (вихід), arriveBy (прибути не пізніше)
 *   Де    — точки з MGRS і орієнтиром, запасна точка
 *   Навіщо— task (задача переміщення; мету місії бачить лише адмін)
 *   + Як  — how (пішки/техніка), comms (зв'язок), signal (сигнал)
 */
'use strict';

/* ---------- Час місії: { d: день (1…), m: хвилини від півночі } ---------- */
const T = {
  make(d, hhmm) {
    const r = /^\s*(\d{1,2})[:.]?(\d{2})\s*$/.exec(hhmm || '');
    if (!r) return null;
    const h = +r[1], mm = +r[2];
    if (h > 23 || mm > 59) return null;
    return { d, m: h * 60 + mm };
  },
  abs: t => t.d * 1440 + t.m,
  ofAbs: a => ({ d: Math.floor(a / 1440), m: a % 1440 }),
  hhmm: t => String(Math.floor(t.m / 60)).padStart(2, '0') + ':' + String(t.m % 60).padStart(2, '0'),
  label: t => 'Д' + t.d + ' ' + T.hhmm(t),
  add: (t, min) => T.ofAbs(T.abs(t) + min),
  cmp: (a, b) => T.abs(a) - T.abs(b),
};

/* ---------- Маршрут: вузли між точками «звідки» і «куди» ---------- */
const Route = {
  /** Повна лінія маршруту [[lat, lon], …] від точки «звідки» до «куди». */
  coords(m, mv) {
    const a = M.pt(m, mv.from), b = M.pt(m, mv.to);
    if (!a || !b) return [];
    return [[a.lat, a.lon], ...(mv.route || []), [b.lat, b.lon]];
  },
  km(coords) {
    let d = 0;
    for (let i = 1; i < coords.length; i++) {
      const [la1, lo1] = coords[i - 1], [la2, lo2] = coords[i];
      const r = Math.PI / 180, x = (lo2 - lo1) * r * Math.cos((la1 + la2) / 2 * r), y = (la2 - la1) * r;
      d += Math.sqrt(x * x + y * y) * 6371;
    }
    return d;
  },
  /** Швидкість за способом руху, км/год. */
  speed(how) {
    const h = (how || '').toLowerCase();
    if (h.startsWith('пішки +') || h.includes('пішки + техн')) return 10;
    if (h.startsWith('техн')) return 25;
    return 4;
  },
  /** Час у дорозі, хвилини (лише для заданого маршруту). */
  minutes(m, mv) {
    if (!mv.route || !mv.route.length) return null;
    return Math.round(Route.km(Route.coords(m, mv)) / Route.speed(mv.how) * 60);
  },
  fmtKm: km => km.toFixed(1).replace('.', ',') + ' км',
  fmtMin: min => min >= 60 ? `${Math.floor(min / 60)} год ${String(min % 60).padStart(2, '0')} хв` : `${min} хв`,
};

const PTYPES = { pos: 'Позиція', mid: 'Проміжна', meet: 'Зустріч' };
const ROSTER = ['Вітер', 'Грім', 'Яструб', 'Туман', 'Шторм', 'Боцман', 'Дніпро', 'Лиман', 'Кобра', 'Сапсан', 'Ворон', 'Кедр'];
const PALETTE = ['#e6a817', '#58a6ff', '#bc8cff', '#3fb950', '#39c5cf', '#ff7b72', '#f0883e', '#d2a8ff', '#7ee787'];
const MEET_COLOR = '#f0883e';

let seq = Date.now() % 100000;
const newId = p => p + (seq++).toString(36);

/* ---------- Запити до місії ---------- */
const M = {
  pt: (m, id) => m.points.find(p => p.id === id) || null,
  groupOf: (m, cs) => m.groups[cs] || 'solo:' + cs,
  members: (m, g) => ROSTER.filter(cs => M.groupOf(m, cs) === g),
  participants: m => ROSTER.filter(cs => m.moves.some(mv => mv.who.includes(cs))),
  meetings: m => m.points.filter(p => p.type === 'meet' && p.meetStage > 0),
  stages(m) {
    const s = new Set([...m.moves.map(x => x.stage), ...M.meetings(m).map(p => p.meetStage)]);
    return [...s].sort((a, b) => a - b);
  },
  stageDone: (m, s) =>
    m.moves.filter(x => x.stage === s).every(x => m.confirms[x.id]) &&
    M.meetings(m).filter(p => p.meetStage === s).every(p => m.confirms['meet:' + p.id]),
  currentStage(m) {
    const st = M.stages(m);
    const s = st.find(x => !M.stageDone(m, x));
    return s !== undefined ? s : (st.length ? st[st.length - 1] + 1 : 1);
  },
  finished: m => { const st = M.stages(m); return st.length > 0 && st.every(s => M.stageDone(m, s)); },
  stageName(m, s) {
    const meet = M.meetings(m).find(p => p.meetStage === s);
    const ms = m.moves.filter(x => x.stage === s);
    if (meet && !ms.length) return 'зустріч';
    return ms.length ? 'Д' + Math.min(...ms.map(x => x.depart.d)) : '';
  },
  dateRange(m) {
    const d = new Date(m.start + 'T00:00:00');
    const f = x => String(x.getDate()).padStart(2, '0') + '.' + String(x.getMonth() + 1).padStart(2, '0');
    if (m.days <= 1) return f(d);
    const e = new Date(d); e.setDate(e.getDate() + m.days - 1);
    return String(d.getDate()).padStart(2, '0') + '–' + f(e);
  },
  groupColor(m, g) {
    const order = [...new Set(ROSTER.map(cs => M.groupOf(m, cs)))];
    const used = m.moves.some(mv => mv.who.some(cs => M.groupOf(m, cs) === g));
    if (g.startsWith('solo:') && !used) return '#8b949e';
    const i = Math.max(0, order.indexOf(g));
    return PALETTE[i % PALETTE.length];
  },
  moveColor: (m, mv) => mv.who.length ? M.groupColor(m, M.groupOf(m, mv.who[0])) : '#8b949e',
  /**
   * Де людина зараз — лише за відмітками (геолокації немає):
   *   { state: 'transit', move } — відмітила «Вийшли», ще не «Прибули»;
   *   { state: 'at', point }     — на точці (до виходу — на точці виходу);
   *   null                       — не задіяна в місії.
   */
  position(m, cs) {
    const steps = M.stepsOf(m, cs);
    if (!steps.length) return null;
    const next = steps.find(s => !m.confirms[s.key]);
    if (!next) { const last = steps[steps.length - 1]; return { state: 'at', point: last.move ? last.move.to : last.meet.id }; }
    if (next.meet) return { state: 'at', point: next.meet.id };
    if ((m.departed || {})[next.key]) return { state: 'transit', move: next.move };
    return { state: 'at', point: next.move.from };
  },
  /** Стан переміщення: done / transit / wait (ще не вийшли). */
  moveState(m, mv) {
    if (m.confirms[mv.id]) return 'done';
    if ((m.departed || {})[mv.id]) return 'transit';
    return 'wait';
  },
  /** Розбити список позивних на групи (за поточними групами місії). */
  byGroup(m, names) {
    const out = [];
    names.forEach(cs => {
      const g = M.groupOf(m, cs);
      let e = out.find(x => x.g === g);
      if (!e) out.push(e = { g, names: [] });
      e.names.push(cs);
    });
    return out;
  },
  /** Кроки учасника: його переміщення і зустрічі. */
  stepsOf(m, cs) {
    const out = [];
    m.moves.filter(x => x.who.includes(cs)).sort((a, b) => a.stage - b.stage).forEach(mv => {
      out.push({ key: mv.id, stage: mv.stage, move: mv, meet: null });
      const to = M.pt(m, mv.to);
      if (to && to.type === 'meet' && to.meetStage > mv.stage && !out.some(s => s.meet && s.meet.id === to.id))
        out.push({ key: 'meet:' + to.id, stage: to.meetStage, move: null, meet: to });
    });
    return out.sort((a, b) => a.stage - b.stage);
  },
};

/* ---------- Перевірка постановки ---------- */
function checkMission(m) {
  const out = [];
  const nm = id => (M.pt(m, id) || {}).name || '?';
  const by = {};
  m.moves.forEach(mv => mv.who.forEach(cs => (by[cs] = by[cs] || []).push(mv)));
  Object.entries(by).forEach(([cs, list]) => {
    const ms = list.slice().sort((a, b) => a.stage - b.stage);
    for (let i = 1; i < ms.length; i++) {
      if (ms[i].stage === ms[i - 1].stage) out.push(['err', `${cs} — у двох переміщеннях на етапі ${ms[i].stage}.`]);
      else if (ms[i].from !== ms[i - 1].to) out.push(['err', `${cs} виходить з ${nm(ms[i].from)}, але після етапу ${ms[i - 1].stage} він на ${nm(ms[i - 1].to)}.`]);
      if (T.cmp(ms[i].depart, ms[i - 1].depart) < 0) out.push(['err', `${cs}: етап ${ms[i].stage} починається раніше за етап ${ms[i - 1].stage}.`]);
    }
  });
  m.moves.forEach(mv => {
    const r = `${nm(mv.from)} → ${nm(mv.to)}`;
    if (!mv.who.length) out.push(['err', `${r}: ніхто не їде.`]);
    if (mv.arriveBy && T.cmp(mv.arriveBy, mv.depart) <= 0) out.push(['err', `${r}: «прибути не пізніше» раніше за вихід.`]);
    if (mv.depart.d > m.days) out.push(['err', `${r}: Д${mv.depart.d}, а місія на ${m.days} дн.`]);
    if (!mv.task.trim()) out.push(['warn', `${r}: не задано задачу (Навіщо). Учасник не знатиме, що робити, якщо план зламається.`]);
    if (!mv.how.trim()) out.push(['warn', `${r}: не задано, як рухаються (Як).`]);
    if (!mv.arriveBy) out.push(['warn', `${r}: не задано «прибути не пізніше».`]);
    if (!mv.fallback) out.push(['info', `${r}: немає запасної точки.`]);
    const dur = Route.minutes(m, mv);
    if (dur == null) out.push(['info', `${r}: маршрут не задано — учасник бачить лише напрямок.`]);
    else if (mv.arriveBy && T.abs(mv.depart) + dur > T.abs(mv.arriveBy))
      out.push(['warn', `${r}: за маршрутом ${Route.fmtKm(Route.km(Route.coords(m, mv)))} ≈ ${Route.fmtMin(dur)} (${mv.how || 'пішки'}) — не встигають до ${T.label(mv.arriveBy)}.`]);
  });
  M.meetings(m).forEach(p => {
    const arr = m.moves.filter(x => x.to === p.id);
    if (!arr.length) out.push(['warn', `Зустріч на ${p.name}: ніхто не прибуває.`]);
    if (!p.meetAt) out.push(['warn', `Зустріч на ${p.name}: не задано час.`]);
    const after = new Set(m.moves.filter(x => x.from === p.id && x.stage > p.meetStage).flatMap(x => x.who));
    const stuck = [...new Set(arr.flatMap(x => x.who))].filter(cs => !after.has(cs));
    if (stuck.length) out.push(['warn', `Після зустрічі на ${p.name} немає переміщення: ${stuck.join(', ')}.`]);
  });
  m.points.forEach(p => {
    if (!m.moves.some(x => x.from === p.id || x.to === p.id || x.fallback === p.id)) out.push(['warn', `Точка ${p.name} не використана.`]);
  });
  if (!m.moves.length) out.push(['err', 'Немає жодного переміщення.']);
  const idle = ROSTER.filter(cs => !m.moves.some(x => x.who.includes(cs)));
  if (idle.length) out.push(['info', `Не задіяні: ${idle.join(', ')}. Вони не отримають місію.`]);
  const order = { err: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a[0]] - order[b[0]]).map(([level, text]) => ({ level, text }));
}

/* ---------- Тестові набори даних (координати вигадані) ---------- */
const TestData = {
  all() { return [TestData.krug(), TestData.bereh()]; },

  krug() {
    const t = T.make;
    const P = (id, name, lat, lon, type, landmark, extra) => Object.assign({ id, name, lat, lon, type, landmark, meetStage: 0, meetAt: null }, extra || {});
    const mv = (id, from, to, who, stage, dep, arr, event, task, how, comms, signal, fallback, fallbackRule) =>
      ({ id, from, to, who, stage, depart: dep, arriveBy: arr, event, task, how, comms, signal, fallback, fallbackRule, route: ROUTES[id] || [] });
    const ROUTES = {
      k1: [[49.5262, 24.3548], [49.5371, 24.3561], [49.5468, 24.3602], [49.5551, 24.3688]],
      k2: [[49.5161, 24.4571], [49.5203, 24.4466], [49.5262, 24.4371], [49.5318, 24.4262]],
      k3: [[49.5655, 24.3871], [49.5703, 24.4012], [49.5781, 24.4103], [49.5839, 24.4211]],
      k4: [[49.5662, 24.4795], [49.5731, 24.4702], [49.5795, 24.4566], [49.5847, 24.4418]],
      k5: [[49.5847, 24.4418], [49.5795, 24.4566], [49.5731, 24.4702], [49.5662, 24.4795]],
      k6: [[49.5318, 24.4061], [49.5281, 24.3913], [49.5248, 24.3779], [49.5221, 24.3688]],
    };
    const trio = ['Вітер', 'Грім', 'Яструб'], four = ['Шторм', 'Боцман', 'Дніпро', 'Лиман'];
    const groups = {};
    trio.forEach(c => groups[c] = 'A'); groups['Туман'] = 'B'; four.forEach(c => groups[c] = 'C'); groups['Кобра'] = 'D'; groups['Сапсан'] = 'D';
    return {
      id: 'krug', name: 'КРУГ', start: '2026-12-22', days: 2, published: true,
      goal: 'Ротація ОЛЬХА: трійку Вітра і четвірку Шторма звести на КРУЗІ й вивезти на ДУБ. Кобра і Сапсан заступають на ОЛЬХУ.',
      checklist: ['Рації заряджені, частоти звірені', 'Вода і сухпай на 2 доби', 'Аптечка, турнікет у кожного'],
      points: [
        P('p1', 'ОЛЬХА', 49.5205, 24.3610, 'pos', 'Позиція, бліндаж біля посадки'),
        P('p2', 'ВЕРБА', 49.5612, 24.3742, 'mid', 'Хутір, другий будинок від ставка'),
        P('p3', 'КРУГ', 49.5868, 24.4305, 'meet', 'Розвилка біля водонапірної вежі', { meetStage: 3, meetAt: t(2, '09:00') }),
        P('p4', 'ДУБ', 49.5601, 24.4812, 'pos', 'Позиція на узліссі'),
        P('p5', 'ЯСЕН', 49.5352, 24.4198, 'pos', 'Склад у підвалі ферми'),
        P('p6', 'КЛЕН', 49.5148, 24.4702, 'pos', 'Позиція біля мосту'),
      ],
      moves: [
        mv('k1', 'p1', 'p2', trio, 1, t(1, '06:00'), t(1, '09:30'), 'Прибули', 'Вийти з ОЛЬХИ й заночувати на ВЕРБІ, щоб уранці вийти на КРУГ.', 'Пішки', 'Рація, канал 2', '', 'p1', 'Якщо до 09:30 не дійшли — повертаєтесь на ОЛЬХУ.'),
        mv('k2', 'p6', 'p5', ['Туман'], 1, t(1, '07:30'), t(1, '10:30'), 'Передав', 'Доставити воду й батареї на склад ЯСЕН.', 'Техніка (пікап)', 'Рація, канал 4', '', null, ''),
        mv('k3', 'p2', 'p3', trio, 2, t(2, '05:00'), t(2, '09:00'), 'Прибули', 'Вийти на КРУГ, дочекатися групи Шторма і разом відійти на ДУБ.', 'Пішки', 'Рація, канал 2', 'Два короткі світлом', 'p2', 'Якщо до 09:30 зустрічі немає — відходите на ВЕРБУ і доповідаєте.'),
        mv('k4', 'p4', 'p3', four, 2, t(2, '05:30'), t(2, '09:00'), 'Прибули', 'Забрати трійку Вітра на КРУЗІ й привезти на ДУБ.', 'Техніка (бронеавтомобіль)', 'Рація, канал 2', 'Два короткі світлом', 'p4', 'Якщо до 09:30 трійки немає — чекаєте до 10:00, далі повертаєтесь на ДУБ.'),
        mv('k5', 'p3', 'p4', trio.concat(four), 4, t(2, '09:30'), t(2, '11:30'), 'Прибули', 'Відійти разом на ДУБ. Трійка Вітра — на відпочинок.', 'Техніка (бронеавтомобіль)', 'Рація, канал 2', '', 'p2', 'Якщо дорогу перекрито — відходите на ВЕРБУ.'),
        mv('k6', 'p5', 'p1', ['Кобра', 'Сапсан'], 4, t(2, '10:00'), t(2, '12:30'), 'Заступили', 'Заступити на ОЛЬХУ замість трійки Вітра.', 'Пішки', 'Рація, канал 3', '', 'p5', 'Якщо не дійшли до 12:30 — повертаєтесь на ЯСЕН.'),
      ],
      groups,
      now: t(2, '06:10'),
      confirms: { k1: { by: 'Грім', at: t(1, '08:52') }, k2: { by: 'Туман', at: t(1, '09:47') } },
      departed: {
        k1: { by: 'Вітер', at: t(1, '06:03') }, k2: { by: 'Туман', at: t(1, '07:34') },
        k3: { by: 'Яструб', at: t(2, '05:02') }, k4: { by: 'Лиман', at: t(2, '05:34') },
      },
      statuses: {
        A: { kind: 'move', text: 'В дорозі → КРУГ', by: 'Яструб', at: t(2, '05:02') },
        B: { kind: 'ok', text: 'Передав · ЯСЕН', by: 'Туман', at: t(1, '09:47') },
        C: { kind: 'move', text: 'В дорозі → КРУГ', by: 'Лиман', at: t(2, '05:34') },
        D: { kind: 'wait', text: 'Чекає етапу 4', by: 'Кобра', at: t(1, '20:00') },
      },
      log: [
        { at: t(2, '05:34'), who: 'Лиман', what: 'Вийшли з ДУБА (група 4)' },
        { at: t(2, '05:02'), who: 'Яструб', what: 'Вийшли з ВЕРБИ (група 3)' },
        { at: t(1, '09:47'), who: 'Туман', what: 'Передав: ЯСЕН' },
        { at: t(1, '08:52'), who: 'Грім', what: 'Прибули: ВЕРБА (група 3)' },
        { at: t(1, '06:03'), who: 'Вітер', what: 'Вийшли з ОЛЬХИ (група 3)' },
      ],
      chat: [{ from: 'admin', name: 'Командир', text: 'На КРУЗІ без змін, чекайте до 09:30.', at: 'Д2 05:40' }],
    };
  },

  bereh() {
    const t = T.make;
    return {
      id: 'bereh', name: 'БЕРЕГ', start: '2026-12-27', days: 1, published: false,
      goal: 'Розвідка підходів до БЕРЕГА.', checklist: ['Тепловізор заряджений'],
      points: [
        { id: 'b1', name: 'ДУБ', lat: 49.5601, lon: 24.4812, type: 'pos', landmark: 'Позиція на узліссі', meetStage: 0, meetAt: null },
        { id: 'b2', name: 'БЕРЕГ', lat: 49.5980, lon: 24.5150, type: 'mid', landmark: 'Човнова станція', meetStage: 0, meetAt: null },
        { id: 'b3', name: 'КЛЕН', lat: 49.5148, lon: 24.4702, type: 'pos', landmark: 'Позиція біля мосту', meetStage: 0, meetAt: null },
      ],
      moves: [
        { id: 'r1', from: 'b1', to: 'b2', who: ['Ворон', 'Кедр'], stage: 1, depart: t(1, '06:30'), arriveBy: t(1, '08:00'), event: 'Прибули',
          task: '', how: 'Пішки', comms: 'Рація, канал 5', signal: '', fallback: null, fallbackRule: '',
          route: [[49.5688, 24.4893], [49.5805, 24.4962], [49.5911, 24.5071]] },
      ],
      groups: { 'Ворон': 'E', 'Кедр': 'E' },
      now: { d: 1, m: 0 }, confirms: {}, departed: {}, statuses: {}, log: [], chat: [],
    };
  },
};

/* ---------- Сховище (без бекенда: у браузері, localStorage) ---------- */
const Store = {
  KEY: '8sr-missions-v3',
  missions: [],
  selectedId: null,
  load() {
    try {
      const raw = localStorage.getItem(Store.KEY);
      if (raw) { const s = JSON.parse(raw); Store.missions = s.missions; Store.selectedId = s.selectedId; }
    } catch (e) { /* немає доступу до сховища — працюємо в пам'яті */ }
    if (!Store.missions || !Store.missions.length) Store.reset(false);
    Store.missions.forEach(m => { m.departed = m.departed || {}; });
  },
  save() {
    try { localStorage.setItem(Store.KEY, JSON.stringify({ missions: Store.missions, selectedId: Store.selectedId })); } catch (e) { }
  },
  reset(save = true) {
    Store.missions = TestData.all();
    Store.selectedId = Store.missions[0].id;
    if (save) Store.save();
  },
  get: id => Store.missions.find(m => m.id === id) || null,
  current: () => Store.get(Store.selectedId) || Store.missions[0] || null,
  /** Змінити місію: f отримує копію, повертає нову. */
  update(id, f) {
    const i = Store.missions.findIndex(m => m.id === id);
    if (i < 0) return;
    Store.missions[i] = f(JSON.parse(JSON.stringify(Store.missions[i])));
    Store.save();
  },
  newDraft() {
    const d = new Date(); d.setDate(d.getDate() + 7);
    const m = {
      id: newId('m'), name: 'НОВА', start: d.toISOString().slice(0, 10), days: 1, published: false, goal: '', checklist: [],
      points: [], moves: [], groups: {}, now: { d: 1, m: 0 }, confirms: {}, departed: {}, statuses: {}, log: [], chat: [],
    };
    Store.missions.push(m); Store.selectedId = m.id; Store.save();
    return m;
  },
  remove(id) {
    Store.missions = Store.missions.filter(m => m.id !== id);
    Store.selectedId = Store.missions.length ? Store.missions[0].id : null;
    Store.save();
  },
};

/* ---------- Дії учасника (на вебі — імітація для тесту) ---------- */
const Actions = {
  clock(m) {
    const n = new Date(); const c = { d: m.now.d, m: n.getHours() * 60 + n.getMinutes() };
    return T.cmp(c, m.now) < 0 ? m.now : c;
  },
  /** Учасник відмітив «Вийшли» — уся група тепер у дорозі. */
  depart(mid, cs) {
    Store.update(mid, m => {
      const step = M.stepsOf(m, cs).find(s => !m.confirms[s.key]);
      if (!step || !step.move || m.departed[step.key]) return m;
      const at = Actions.clock(m), g = M.groupOf(m, cs);
      m.now = at;
      m.departed[step.key] = { by: cs, at };
      m.statuses[g] = { kind: 'move', text: 'В дорозі → ' + ((M.pt(m, step.move.to) || {}).name || '?'), by: cs, at };
      m.log.unshift({ at, who: cs, what: `Вийшли з ${(M.pt(m, step.move.from) || {}).name || '?'} (група ${M.members(m, g).length})` });
      return m;
    });
  },
  /** Підтвердити наступний крок учасника. Статус стає спільним для всієї групи. */
  confirm(mid, cs) {
    Store.update(mid, m => {
      const step = M.stepsOf(m, cs).find(s => !m.confirms[s.key]);
      if (!step) return m;
      const at = Actions.clock(m), g = M.groupOf(m, cs);
      m.now = at;
      m.confirms[step.key] = { by: cs, at };
      if (step.move && !m.departed[step.key]) m.departed[step.key] = { by: cs, at };
      if (step.meet) {
        const arriving = [...new Set(m.moves.filter(x => x.to === step.meet.id).flatMap(x => x.who))];
        const old = new Set(arriving.map(c => M.groupOf(m, c)));
        const ng = 'meet:' + step.meet.id;
        arriving.forEach(c => m.groups[c] = ng);
        old.forEach(x => delete m.statuses[x]);
        m.statuses[ng] = { kind: 'ok', text: 'Зустрілись на ' + step.meet.name, by: cs, at };
        m.log.unshift({ at, who: cs, what: `Зустрілись на ${step.meet.name} (${arriving.length} людей — тепер одна група)` });
      } else {
        const to = (M.pt(m, step.move.to) || {}).name || '?';
        m.statuses[g] = { kind: 'ok', text: step.move.event + ' · ' + to, by: cs, at };
        m.log.unshift({ at, who: cs, what: `${step.move.event}: ${to} (група ${M.members(m, g).length})` });
      }
      return m;
    });
  },
  flag(mid, cs, kind, text) {
    Store.update(mid, m => {
      const at = Actions.clock(m), g = M.groupOf(m, cs);
      m.statuses[g] = { kind, text, by: cs, at };
      m.log.unshift({ at, who: cs, what: text });
      return m;
    });
  },
  regroup(mid, names, split) {
    Store.update(mid, m => {
      if (split) names.forEach(c => delete m.groups[c]);
      else {
        const g = newId('g');
        const sts = names.map(c => m.statuses[M.groupOf(m, c)]).filter(Boolean).sort((a, b) => T.cmp(b.at, a.at));
        names.forEach(c => m.groups[c] = g);
        if (sts.length) m.statuses[g] = sts[0];
      }
      return m;
    });
  },
  publish(mid) {
    Store.update(mid, m => {
      const st = M.stages(m), first = st.length ? st[0] : 1;
      const dep = m.moves.map(x => x.depart).sort(T.cmp)[0];
      m.published = true;
      m.confirms = {}; m.departed = {};
      m.now = dep ? T.add(dep, -30) : { d: 1, m: 0 };
      m.statuses = {};
      [...new Set(M.participants(m).map(c => M.groupOf(m, c)))].forEach(g => m.statuses[g] = { kind: 'wait', text: 'Чекає етапу ' + first, by: 'адмін', at: m.now });
      m.log = [{ at: m.now, who: 'адмін', what: 'Місію опубліковано, учасникам надіслано push' }];
      return m;
    });
  },
};
