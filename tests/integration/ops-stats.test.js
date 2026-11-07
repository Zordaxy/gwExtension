import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { OpsStats } from 'js/features/opsStats';
import { loadPage } from '../helpers/loadPage';

const KEY = 'gwOpsStats_v1';
const originalUrl = window.location.href;
const line = (time, name = 'Склад', result = 'Успех', info = 'Боевой опыт: +100<br>Квестовый опыт: +25<br>Стоимость груза: +1,200 $<br>Получено: Дерево +2, Динамит') =>
  `<div class="oparchline"><span class="opsm">09.10.2026 ${time}</span> «${name}» <b class="${result === 'Успех' ? 'opok' : 'opbad'}" jstitle="${info}">${result}</b></div>`;
const page = (lines) => `<div id="opdossier"><input name="cls" value="warehouse"><div class="oparch">${lines}</div></div>`;
const costCard = (name, cost) => `<div class="opcard"><div class="opcardname">«${name}»</div>
  <form><input name="action" value="recon"><button data-cost="1">Recon</button></form>
  <form><input name="action" value="raid"><button data-cost="${cost}">Raid</button></form></div>`;
const state = () => JSON.parse(localStorage.getItem(KEY));
const selectPeriod = (period) => {
  document.querySelector(`[data-per="${period === 'all' ? 'custom' : period}"]`).click();
  if (period === 'all' || period === 'custom') {
    const checkbox = document.querySelector('[data-period-all-time]');
    if (checkbox.checked !== (period === 'all')) {
      checkbox.checked = period === 'all';
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
};
const selectView = (view) => view === 'total' ? selectPeriod(state().ui.period)
  : document.querySelector(`[data-view="${view}"]`).click();
const missionPanel = (name) => [...document.querySelectorAll('.gwos-mission')]
  .find(panel => JSON.parse(panel.getAttribute('data-mission'))[1] === name);
const updateArchive = async (lines) => {
  document.querySelector('#opdossier .oparch').innerHTML = lines;
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(300);
};

beforeEach(() => {
  window.history.replaceState({}, '', '/ops.php?cls=warehouse');
  localStorage.clear();
  document.body.innerHTML = page(line('10:00'));
});

afterEach(() => {
  OpsStats.destroy?.();
  document.body.innerHTML = '';
  window.history.replaceState({}, '', originalUrl);
  vi.useRealTimers();
});

test('imports existing archive into history, starts an empty session, and avoids duplicates on reload', () => {
  OpsStats.init();
  expect(document.querySelector('#opdossier').nextElementSibling.id).toBe('gwos');
  expect(document.querySelector('#gwos').textContent).toContain('За цей період нальотів немає');
  selectPeriod('all');
  expect(document.querySelector('#gwos').textContent).toContain('+1,200');
  expect(document.querySelector('#gwos').textContent).toContain('Дерево +2');
  expect(document.querySelector('#gwos').textContent).toContain('Динамит +1');
  OpsStats.init();
  expect(document.querySelectorAll('#gwos')).toHaveLength(1);
  OpsStats.destroy();
  OpsStats.init();
  expect(state().seq).toBe(1);
  expect(state().ui.period).toBe('all');
});

test('captures dossier replacement and deduplicates repeated DOM archive updates', async () => {
  vi.useFakeTimers();
  OpsStats.init();
  document.querySelector('#opdossier').innerHTML = `<div class="oparch">${line('10:01') + line('10:00')}</div>`;
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(300);
  expect(state().seq).toBe(2);
  expect(document.querySelector('#gwos').textContent).toContain('+100');
  await updateArchive(line('10:01'));
  expect(state().seq).toBe(2);
  await updateArchive(line('10:02'));
  expect(state().seq).toBe(3);
  expect(document.querySelector('#gwos').textContent).toContain('+200');
});

test('resets the session without deleting history and filters a custom date range', async () => {
  vi.useFakeTimers();
  OpsStats.init();
  await updateArchive(line('10:02'));
  const entries = state().entries;
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  document.querySelector('[data-act="reset"]').click();
  expect(state().sessionSeq).toBe(2);
  expect(state().entries).toEqual(entries);
  expect(Object.keys(state().entries)).toHaveLength(2);
  expect(document.querySelector('#gwos').textContent).toContain('За цей період нальотів немає');
  selectPeriod('custom');
  for (const range of ['from', 'to']) {
    const input = document.querySelector(`[data-rng="${range}"]`);
    input.value = '2026-10-09';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  expect(document.querySelector('#gwos').textContent).toContain('+200');
  document.querySelector('.ophead').click();
  expect(document.querySelector('.gwos-sum').textContent).toContain('2 оп.');
});

test('keeps history clearing disabled even if a click event is forced', () => {
  OpsStats.init();
  const savedHistory = localStorage.getItem(KEY);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const clear = document.querySelector('[data-act="wipe"]');
  expect(clear.disabled).toBe(true);
  clear.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  expect(confirm).not.toHaveBeenCalled();
  expect(localStorage.getItem(KEY)).toBe(savedHistory);
});

test('only initializes on operation pages with a dossier', () => {
  window.history.replaceState({}, '', '/home.php');
  OpsStats.init();
  expect(document.querySelector('#gwos')).toBeNull();
  window.history.replaceState({}, '', '/ops.php');
  document.body.innerHTML = '';
  OpsStats.init();
  expect(localStorage.getItem(KEY)).toBeNull();
});

test.each(['terminals', 'periphery', 'ports', 'abandoned'])('reads the captured DOM archive on the %s family page', async (family) => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 9, 10, 12));
  loadPage('ops-archive');
  window.history.replaceState({}, '', `/ops.php?cls=warehouse&fam=${family}`);
  document.querySelector('[name="fam"]').value = family;
  // Also exercise the URL fallback when there is no operation form.
  if (family === 'periphery') document.querySelector('[name="cls"]').remove();
  const fetch = vi.spyOn(window, 'fetch');
  const send = vi.spyOn(XMLHttpRequest.prototype, 'send');
  OpsStats.init();
  expect(state().seq).toBe(5);
  expect(Object.values(state().entries).every(entry => entry.k === 'warehouse')).toBe(true);
  selectPeriod('all');
  const text = document.querySelector('#gwos').textContent;
  expect(text).toContain('+322,007');
  expect(text).toContain('+15,870');
  expect(text).toContain('Бокситы +81');
  expect(text).toContain('Маковая соломка +68');
  expect(text).toContain('40% успіху');
  expect(state().units).toBeUndefined();
  expect(text).toContain('Гб');
  // Replacing the dossier mirrors op_modal_close() in the captured game script.
  const dossier = document.querySelector('#opdossier');
  const previousArchive = dossier.querySelector('.oparch').innerHTML;
  dossier.innerHTML = `<div class="oppanel"><div class="oparch">${line('12:01')}${previousArchive}</div></div>`;
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(300);
  expect(state().seq).toBe(6);
  expect(document.querySelector('#gwos').textContent).toContain('+322,107');
  expect(dossier.nextElementSibling.id).toBe('gwos');
  expect(fetch).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test('migrates history and persists the custom period for mission totals across reloads', () => {
  OpsStats.init();
  OpsStats.destroy();
  const legacy = state();
  delete legacy.sections;
  delete legacy.missionResets;
  localStorage.setItem(KEY, JSON.stringify(legacy));
  document.querySelector('.oparch').innerHTML += line('10:01', 'Таможенный склад') +
    line('10:02', 'Таможенный склад', 'Провал', 'Боевой опыт: -10');
  OpsStats.init();
  selectPeriod('all');
  selectView('missions');
  expect(missionPanel('Таможенный склад').textContent).toContain('2 : 50% успіху');
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  selectPeriod('custom');
  const from = document.querySelector('[data-rng="from"]');
  from.value = '2026-10-10';
  from.dispatchEvent(new Event('change', { bubbles: true }));
  selectView('missions');
  expect(missionPanel('Таможенный склад').textContent).toContain('0 : ');
  expect(document.querySelector('#gwos select')).toBeNull();
  expect(state().ui).toMatchObject({period: 'custom', from: '2026-10-10', view: 'missions'});
  OpsStats.destroy();
  OpsStats.init();
  expect(document.querySelector('[data-rng="from"]').value).toBe('2026-10-10');
  expect(missionPanel('Таможенный склад').textContent).toContain('0 : ');
  const restoredFrom = document.querySelector('[data-rng="from"]');
  restoredFrom.value = '2026-10-09';
  restoredFrom.dispatchEvent(new Event('change', { bubbles: true }));
  expect(missionPanel('Таможенный склад').textContent).toContain('2 : ');
  expect(state().ui.from).toBe('2026-10-09');
  expect(Object.keys(state().entries)).toHaveLength(3);
});

test('cleans unused storage fields while preserving history, session, reference, AP costs, and filters', () => {
  OpsStats.init();
  const original = state();
  original.sections = {'["warehouse","terminals"]': {cls: 'warehouse', fam: 'terminals', label: 'Крупные терминалы', missions: ['Склад']}};
  original.gaps = [{a: 1, b: 2}];
  original.ui = {period: 'custom', from: '2026-10-01', to: '2026-10-09', periodAllTime: false, view: 'missions', collapsed: false};
  const legacy = structuredClone(original);
  legacy.units = {'Стоимость груза': 'Гб'};
  legacy.missionCosts = {'["warehouse","Склад"]': 9};
  legacy.startedAt = 123;
  legacy.missionResets = {'["warehouse","Склад"]': 1};
  Object.assign(legacy.ui, {missionPeriod: 'today', missionFrom: '2026-01-01', missionTo: '2026-01-02'});
  localStorage.setItem(KEY, JSON.stringify(legacy));
  OpsStats.destroy();
  OpsStats.init();
  expect(state()).toEqual(original);
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  expect(missionPanel('Склад').textContent).toContain('Гб');
});

test('all-time checkbox persists within the custom period and preserves the saved date range', () => {
  OpsStats.init();
  expect(document.querySelector('[data-per="all"]')).toBeNull();
  selectPeriod('custom');
  const from = document.querySelector('[data-rng="from"]');
  from.value = '2099-01-01';
  from.dispatchEvent(new Event('change', { bubbles: true }));
  selectView('missions');
  expect(missionPanel('Склад').textContent).toContain('0 : ');
  const checkbox = document.querySelector('[data-period-all-time]');
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  expect(document.querySelector('[data-rng="from"]').disabled).toBe(true);
  expect(state().ui).toMatchObject({period: 'all', periodAllTime: true, from: '2099-01-01'});
  OpsStats.destroy();
  OpsStats.init();
  expect(document.querySelector('[data-period-all-time]').checked).toBe(true);
  const restored = document.querySelector('[data-period-all-time]');
  restored.checked = false;
  restored.dispatchEvent(new Event('change', { bubbles: true }));
  expect(document.querySelector('[data-rng="from"]').value).toBe('2099-01-01');
  expect(document.querySelector('[data-rng="from"]').disabled).toBe(false);
  expect(missionPanel('Склад').textContent).toContain('0 : ');
});

test('mission history is independent of session resets and ignores obsolete mission-reset markers', () => {
  OpsStats.init();
  const saved = state();
  saved.missionResets = {[JSON.stringify(['warehouse', 'Склад'])]: saved.seq};
  saved.ui.missionPeriod = 'custom';
  saved.ui.missionFrom = '2099-01-01';
  localStorage.setItem(KEY, JSON.stringify(saved));
  selectView('missions');
  expect(document.querySelector('[data-mission-period]')).toBeNull();
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  selectView('total');
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  document.querySelector('[data-act="reset"]').click();
  expect(document.querySelector('#gwos').textContent).toContain('За цей період нальотів немає');
  selectView('missions');
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  expect(Object.keys(state().entries)).toHaveLength(1);
  OpsStats.destroy();
  OpsStats.init();
  expect(missionPanel('Склад').textContent).toContain('1 : ');
});

test('has no mission reset controls and preserves mission totals across reloads and archive updates', async () => {
  vi.useFakeTimers();
  document.querySelector('.oparch').innerHTML += line('10:01', 'Таможенный склад');
  OpsStats.init();
  selectPeriod('all');
  selectView('missions');
  expect(document.querySelectorAll('[data-act^="reset"]')).toHaveLength(0);
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  expect(missionPanel('Таможенный склад').textContent).toContain('1 : ');
  const oldArchive = document.querySelector('#opdossier .oparch').innerHTML;
  OpsStats.destroy();
  OpsStats.init();
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  await updateArchive(oldArchive);
  expect(missionPanel('Склад').textContent).toContain('1 : ');
  await updateArchive(line('10:03') + oldArchive);
  expect(missionPanel('Склад').textContent).toContain('2 : ');
  expect(missionPanel('Таможенный склад').textContent).toContain('1 : ');
  expect(Object.keys(state().entries)).toHaveLength(3);
  selectView('total');
  expect(document.querySelector('#gwos').textContent).toContain('+300');
  expect(document.querySelector('[data-act="wipe"]').disabled).toBe(true);
});

test('learns multiple missions and sections from cards, retaining associations across visits', async () => {
  vi.useFakeTimers();
  loadPage('ops-archive');
  window.history.replaceState({}, '', '/ops.php?cls=warehouse&fam=terminals');
  OpsStats.init();
  const terminalsKey = JSON.stringify(['warehouse', 'terminals']);
  const peripheryKey = JSON.stringify(['warehouse', 'periphery']);
  expect(state().sections[terminalsKey]).toMatchObject({ label: 'Крупные терминалы', missions: ['Таможенный склад'] });
  // The archive contains this mission, but its card was not in the selected section.
  expect(state().sections[terminalsKey].missions).not.toContain('Частный грузовой аэродром');
  const archive = document.querySelector('#opdossier .oparch').outerHTML;
  OpsStats.destroy();
  window.history.replaceState({}, '', '/ops.php?cls=warehouse&fam=periphery');
  document.querySelector('#opdossier').innerHTML = '<div class="opcardname">«Склад временного хранения»</div>' +
    '<div class="opcardname">«Таможенный склад»</div>' + archive;
  OpsStats.init();
  expect(state().sections[peripheryKey]).toMatchObject({ label: 'Объекты периферии', missions: ['Склад временного хранения', 'Таможенный склад'] });
  document.querySelector('#opdossier').innerHTML = '<div class="opcardname">«Новая миссия»</div>' + archive;
  await Promise.resolve();
  await vi.advanceTimersByTimeAsync(300);
  expect(state().sections[peripheryKey].missions).toHaveLength(3);
  selectView('missions');
  expect(document.querySelector('.gwos-reference').textContent).toContain('Крупные терминалы');
  expect(document.querySelector('.gwos-reference').textContent).toContain('Объекты периферии');
  expect(document.querySelector('.gwos-reference').textContent.match(/Таможенный склад/g)).toHaveLength(2);
  const sections = state().sections;
  selectView('missions');
  expect(state().sections).toEqual(sections);
  OpsStats.destroy();
  OpsStats.init();
  selectView('missions');
  expect(state().sections).toEqual(sections);
  expect(document.querySelector('.gwos-reference').textContent).toContain('Склад временного хранения');
});

test('reference sections follow the game tab order instead of alphabetical or visit order', () => {
  loadPage('ops-archive');
  window.history.replaceState({}, '', '/ops.php?cls=warehouse&fam=terminals');
  OpsStats.init();
  const saved = state();
  saved.sections = {};
  for (const [fam, label] of [['terminals', 'Крупные терминалы'], ['periphery', 'Объекты периферии'],
    ['ports', 'Порты и транзит'], ['abandoned', 'Заброшенные объекты']]) {
    saved.sections[JSON.stringify(['warehouse', fam])] = {cls: 'warehouse', fam, label, missions: []};
  }
  localStorage.setItem(KEY, JSON.stringify(saved));
  selectView('missions');
  const families = () => [...document.querySelectorAll('.gwos-reference tbody a')]
    .map(link => new URL(link.href).searchParams.get('fam'));
  expect(families()).toEqual(['abandoned', 'ports', 'periphery', 'terminals']);
  OpsStats.destroy();
  document.querySelector('#optabs').remove();
  OpsStats.init();
  expect(families()).toEqual(['abandoned', 'ports', 'periphery', 'terminals']);
});

test('combines section membership and mission statistics into one table', () => {
  loadPage('ops-archive');
  window.history.replaceState({}, '', '/ops.php?cls=warehouse&fam=terminals');
  OpsStats.init();
  const saved = state();
  saved.sections[JSON.stringify(['warehouse', 'terminals'])].missions.push('Частный грузовой аэродром');
  localStorage.setItem(KEY, JSON.stringify(saved));
  selectPeriod('all');
  selectView('missions');
  const table = document.querySelector('.gwos-reference');
  expect([...table.querySelectorAll('th')].map(th => th.textContent)).toEqual([
    'Розділ', 'Місії', 'Успішність', 'exp/AP', 'гб/АР',
  ]);
  expect(document.querySelector('#gwos h3')).toBeNull();
  expect(document.querySelector('#gwos details')).toBeNull();
  const customs = missionPanel('Таможенный склад');
  expect(customs.tagName).toBe('TR');
  expect(customs.querySelector('[rowspan]').getAttribute('rowspan')).toBe('2');
  expect(customs.textContent).toContain('2 : 50% успіху');
  expect(customs.querySelector('.gwos-per-ap').textContent.trim()).toBe('~5,984');
  expect(customs.querySelectorAll('.gwos-per-ap')[1].textContent.trim()).toBe('~323\u00a0Гб');
  expect(state().missionCosts).toBeUndefined();
  expect(missionPanel('Частный грузовой аэродром').textContent).toContain('3 : 33% успіху');
});

test('mission-name hover lists every recorded outcome with AP and combat experience, newest first', () => {
  document.querySelector('#opdossier').insertAdjacentHTML('afterbegin', costCard('Склад', 9));
  document.querySelector('.oparch').innerHTML += line('10:01', 'Склад', 'отступление', 'Боевой опыт: +40') +
    line('10:02', 'Склад', 'наводка сгорела', '') + line('10:03', 'Інша місія', 'Успех', 'Боевой опыт: +999');
  OpsStats.init();
  selectView('missions');
  const tooltip = () => missionPanel('Склад').querySelector('.gwos-mission-name').getAttribute('title');
  expect(tooltip()).toBe('- AP — 0 exp — наводка сгорела\n- AP — 40 exp — отступление\n25 AP — 100 exp — Успех');
  OpsStats.destroy();
  OpsStats.init();
  expect(tooltip().split('\n')).toHaveLength(3);
  selectPeriod('custom');
  const from = document.querySelector('[data-rng="from"]');
  from.value = '2099-01-01';
  from.dispatchEvent(new Event('change', { bubbles: true }));
  selectView('missions');
  expect(tooltip()).toBe('Немає записів за вибраний період.');
});

test('mission-name hover safely displays unknown AP and result text containing markup', () => {
  document.querySelector('.oparch').innerHTML = line('10:00', 'Склад', 'відступ &quot;&lt;test&gt;&quot;', 'Боевой опыт: -10');
  OpsStats.init();
  selectView('missions');
  expect(missionPanel('Склад').querySelector('.gwos-mission-name').title).toBe('- AP — -10 exp — відступ "<test>"');
  expect(document.querySelector('#gwos test')).toBeNull();
});

test('reads AP directly from the supplied success tooltip and uses it everywhere without action tracking', () => {
  document.querySelector('.oparch').innerHTML = line('10:00', 'Склад', 'Успех',
    'Опыт операции: +33\nКвестовый опыт: +33\nБоевой опыт: +215,622\nСтоимость груза: +7,402&amp;nbsp;Гб\nПолучено: Уран +50');
  const fetch = vi.spyOn(window, 'fetch');
  const send = vi.spyOn(XMLHttpRequest.prototype, 'send');
  OpsStats.init();
  selectPeriod('all');
  const saved = Object.values(state().entries)[0];
  expect(saved.g['Квестовый опыт']).toBe(33);
  expect(saved.ap).toBeUndefined(); // AP is derived from the stored source field, not duplicated.
  const values = document.querySelectorAll('.gwos-per-ap');
  expect(values[0].textContent).toContain('~6,534');
  expect(values[1].textContent).toContain('~224');
  expect(document.querySelector('#gwos').textContent).toContain('Витрати AP33');
  selectView('missions');
  expect(missionPanel('Склад').querySelector('.gwos-mission-name').title).toBe('33 AP — 215,622 exp — Успех');
  OpsStats.destroy();
  OpsStats.init();
  expect(missionPanel('Склад').querySelector('.gwos-per-ap').textContent.trim()).toBe('~6,534');
  expect(fetch).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test('recalculates historical AP from saved quest values and removes obsolete estimates and tracker state', () => {
  OpsStats.init();
  const legacy = state();
  legacy.apVersion = 2;
  legacy.apTracking = {runs: {old: {ap: 20}}, pending: {}, search: {}};
  legacy.missionCosts = {'["warehouse","Склад"]': 9};
  const entry = Object.values(legacy.entries)[0];
  entry.ap = 9;
  entry.g['Квестовый опыт'] = 25;
  const history = structuredClone(legacy.entries);
  delete Object.values(history)[0].ap;
  localStorage.setItem(KEY, JSON.stringify(legacy));
  sessionStorage.setItem('gwOpsStats_tabId', 'old-tab');
  OpsStats.destroy();
  OpsStats.init();
  expect(state().entries).toEqual(history);
  for (const key of ['apVersion', 'apTracking', 'missionCosts']) expect(state()[key]).toBeUndefined();
  expect(sessionStorage.getItem('gwOpsStats_tabId')).toBeNull();
  selectView('missions');
  expect(missionPanel('Склад').querySelector('.gwos-mission-name').title).toBe('25 AP — 100 exp — Успех');
  expect(missionPanel('Склад').querySelector('.gwos-per-ap').textContent.trim()).toBe('~4');
});

test('per-AP calculations use only successful results with positive quest AP, excluding other outcomes and missing costs', () => {
  document.querySelector('.oparch').innerHTML +=
    line('10:01', 'Склад', 'Успех', 'Квестовый опыт: +5<br>Боевой опыт: +50<br>Стоимость груза: +300') +
    line('10:02', 'Склад', 'отступление', 'Квестовый опыт: +7<br>Боевой опыт: +900<br>Стоимость груза: +900') +
    line('10:03', 'Склад', 'критический провал', 'Квестовый опыт: +10<br>Боевой опыт: -90') +
    line('10:04', 'Склад', 'Успех', 'Боевой опыт: +999<br>Стоимость груза: +999') +
    line('10:05', 'Склад', 'Успех', 'Квестовый опыт: +0<br>Боевой опыт: +999');
  OpsStats.init();
  selectPeriod('all');
  const values = document.querySelectorAll('.gwos-per-ap');
  expect(values[0].textContent).toContain('~5'); // (100 + 50) / (25 + 5)
  expect(values[1].textContent).toContain('~50'); // (1200 + 300) / (25 + 5)
  expect(values[0].title).toContain('Враховано: 2; без відомої вартості AP: 2');
  selectView('missions');
  expect(missionPanel('Склад').querySelector('.gwos-mission-name').title).toContain('7 AP — 900 exp — отступление');
  selectPeriod('custom');
  const from = document.querySelector('[data-rng="from"]');
  from.value = '2099-01-01';
  from.dispatchEvent(new Event('change', {bubbles: true}));
  selectView('missions');
  expect(missionPanel('Склад').querySelector('.gwos-per-ap').textContent.trim()).toBe('-');
});

