import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { ProductionAdjustBridge, productionFields, productionPropertyId, productionResponseError } from 'js/productionAdjustBridge';
import { Storage } from 'js/storage';

vi.mock('js/storage', () => ({ Storage: {
  getPropertyResources: () => ({ '185368': ['tikka'] }),
  getProductionProperties: vi.fn(() => ['185368', '185369', '185370'].map((id) => [id, `https://www.gwars.io/object.php?id=${id}`])),
  setProductionProperties: vi.fn(),
} }));
let listener;
let submit;

test('captures literal rejection alerts from the POST response before its reload', () => {
  const message = 'Извините, заработную плату можно изменять не чаще, чем раз в два часа.';
  const doc = new DOMParser().parseFromString(`<script>alert("${message}"); location.href='/objectedit.php?id=185361';</script>`, 'text/html');
  expect(productionResponseError(doc)).toBe(message);
});

test('captures visible rejection banners but does not mistake normal salary instructions for errors', () => {
  const instructions = document.createElement('p');
  instructions.textContent = 'Заработную плату можно изменять не чаще, чем раз в два часа.';
  document.querySelector('form').append(instructions);
  expect(productionResponseError(document)).toBeNull();
  const banner = document.createElement('div');
  banner.className = 'error';
  banner.textContent = 'Извините, эту операцию можно выполнять не чаще одного раза в 2 секунд.';
  document.body.append(banner);
  expect(productionResponseError(document)).toBe(banner.textContent);
});
beforeEach(() => {
  document.title = 'Production adjustment test';
  delete document[Symbol.for('gw.productionAdjustBridge')];
  history.replaceState({}, '', '/objectedit.php?id=185368');
  document.body.innerHTML = `<form method="post" action="/objectedit.php">
    <input name="id" type="hidden" value="185368">
    <table><tr><td><input name="pricer[metal]" value="15"></td></tr>
    <tr><td><input name="pricer[uran]" value="126"></td></tr>
    <tr><td><input name="pricem[metal]" value="500"></td></tr>
    <tr><td><input name="pricep[tikka]" value="222551"></td></tr>
    <tr><td><input name="premium" value="383"></td></tr></table>
    <input type="submit" value="Сохранить настройки производства">
    </form><form><input name="money_out" value="500"></form>`;
  submit = vi.fn();
  document.querySelector('form').requestSubmit = submit;
  vi.stubGlobal('chrome', { runtime: {
    onMessage: { addListener: (handler) => { listener = handler; } },
    sendMessage: vi.fn(async () => ({ ok: true })),
  } });
  ProductionAdjustBridge.init();
});
afterEach(() => vi.unstubAllGlobals());

test('registry uses the full refresh list even when the produced-item cache has one entry', () => {
  const respond = vi.fn();
  listener({ type: 'production-registry' }, {}, respond);
  expect(respond).toHaveBeenCalledWith({ ids: ['185368', '185369', '185370'], sectors: {} });
});

test('the popup can read cached sectors from a game tab without changing the cache', () => {
  Storage.getProductionProperties.mockReturnValueOnce([
    ['185368', 'https://www.gwars.io/object.php?id=185368', 'North'],
    ['185369', 'https://www.gwars.io/object.php?id=185369'],
  ]);
  const respond = vi.fn();
  listener({ type: 'production-registry', cachedOnly: true }, {}, respond);
  expect(respond).toHaveBeenCalledWith({ ids: ['185368', '185369'], sectors: { 185368: 'North' } });
  expect(Storage.setProductionProperties).not.toHaveBeenCalled();
});

test('without a refresh cache, adjustment can still select properties from the realty page', () => {
  Storage.getProductionProperties.mockReturnValue(null);
  history.replaceState({}, '', '/info.realty.php?id=1736883');
  document.body.innerHTML = `<table class="withborders"><tbody>
    ${[['1', 'Завод'], ['2', 'Фабрика'], ['3', 'Шахта'], ['1', 'Завод'], ['4', 'Магазин оружия'], ['5', 'Частный дом'], ['6', 'Банк']]
      .map(([id, name]) => `<tr><td><a href="/object.php?id=${id}">${name}</a></td><td>Sector ${id}</td></tr>`).join('')}
  </tbody></table>`;
  const respond = vi.fn();
  listener({ type: 'production-registry' }, {}, respond);
  expect(respond).toHaveBeenCalledWith({ ids: ['1', '2', '3'], sectors: { 1: 'Sector 1', 2: 'Sector 2', 3: 'Sector 3' } });
  listener({ type: 'production-registry', cachedOnly: true }, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ error: expect.stringContaining('No saved production properties') });
  expect(Storage.setProductionProperties).not.toHaveBeenCalled();
  Storage.getProductionProperties.mockRestore();
});

test('reinitializing the bridge does not register another submission listener', () => {
  const previous = listener;
  ProductionAdjustBridge.init();
  expect(listener).toBe(previous);
  expect(chrome.runtime.sendMessage).toHaveBeenCalledOnce();
});

test('updates selected resources and salary and submits only the production form', () => {
  const respond = vi.fn();
  listener({ type: 'apply-production-adjust', values: { steel: 20, premium: 400 } }, {}, respond);
  expect(document.querySelector('[name="pricer[metal]"]').value).toBe('20');
  expect(document.querySelector('[name="premium"]').value).toBe('400');
  expect(document.querySelector('[name="pricer[uran]"]').value).toBe('126');
  expect(document.querySelector('[name="pricem[metal]"]').value).toBe('500');
  expect(document.querySelector('[name="pricep[tikka]"]').value).toBe('222551');
  expect(document.querySelector('[name="money_out"]').value).toBe('500');
  expect(submit).toHaveBeenCalledExactlyOnceWith(document.querySelector('[type="submit"]'));
});

test('shop forms are rejected even when they have matching resource inputs', () => {
  document.querySelector('[type="submit"]').value = 'Сохранить настройки магазина';
  expect(() => productionFields(document, { steel: 20 })).toThrow('Production settings are unavailable');
  listener({ type: 'apply-production-adjust', values: { steel: 20 } }, {}, vi.fn());
  expect(submit).not.toHaveBeenCalled();
});

test('duplicate apply messages never submit the same property document twice', () => {
  const respond = vi.fn();
  const message = { type: 'apply-production-adjust', values: { steel: 20, premium: 400 } };
  listener(message, {}, respond);
  listener(message, {}, respond);
  expect(submit).toHaveBeenCalledOnce();
  expect(respond).toHaveBeenLastCalledWith({ ok: true, alreadySubmitted: true });
});

test('verifies every submitted field after reload instead of accepting a mismatched save', () => {
  const respond = vi.fn();
  const message = { type: 'verify-production-adjust', values: { steel: 20, premium: 400 }, names: ['pricer[metal]', 'premium'] };
  listener(message, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ ok: false, error: 'Some production settings were not saved.', mismatches: [
    { field: 'steel', expected: 20, actual: '15' },
    { field: 'Salary ($/hour)', expected: 400, actual: '383' },
  ] });
  document.querySelector('[name="pricer[metal]"]').value = '20';
  document.querySelector('[name="premium"]').value = '400';
  listener(message, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ ok: true });
  document.querySelector('[name="premium"]').remove();
  listener(message, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ ok: false, error: 'Some production settings were not saved.', mismatches: [
    { field: 'Salary ($/hour)', expected: 400, actual: null },
  ] });
});

test('does not submit when no selected resource is present', () => {
  const respond = vi.fn();
  listener({ type: 'apply-production-adjust', values: { battery: 238 } }, {}, respond);
  expect(respond).toHaveBeenCalledWith({ ok: true, skipped: true });
  expect(submit).not.toHaveBeenCalled();
});

test('inspection refuses a production form belonging to another property', () => {
  const respond = vi.fn();
  listener({ type: 'inspect-production-adjust', propertyId: '123', values: { steel: 20 } }, {}, respond);
  expect(respond).toHaveBeenCalledWith({ ok: false, error: 'Unexpected production form.' });
  expect(submit).not.toHaveBeenCalled();
});

test('a bar edit page without production controls is skipped without submitting any form', () => {
  document.title = 'Управление объектом #168985 (Бар) | GWars.io';
  document.querySelector('[name="id"]').value = '168985';
  document.querySelector('[type="submit"]').value = 'Сохранить настройки бара';
  const respond = vi.fn();
  listener({ type: 'inspect-production-adjust', propertyId: '168985', values: { premium: 400 } }, {}, respond);
  expect(respond).toHaveBeenCalledWith({ ok: true, names: [], skipReason: 'No production settings', propertyName: document.title });
  expect(submit).not.toHaveBeenCalled();
});

test('an unrecognized or login page remains an error instead of being silently skipped', () => {
  document.body.innerHTML = '<form action="/login.php"><input type="submit" value="Войти"></form>';
  const respond = vi.fn();
  listener({ type: 'inspect-production-adjust', propertyId: '168985', values: { premium: 400 } }, {}, respond);
  expect(respond).toHaveBeenCalledWith({ ok: false, error: 'Production settings are unavailable; this property was not saved.' });
});

test('after POST, the production form identifies the property instead of unrelated hidden ids', () => {
  const unrelated = document.createElement('form');
  unrelated.innerHTML = '<input type="hidden" name="id" value="999">';
  document.body.prepend(unrelated);
  expect(productionPropertyId(document, 'https://www.gwars.io/objectedit.php')).toBe('185368');
});

test('the property title identifies service pages after POST without using an unrelated hidden id', () => {
  document.title = 'Управление объектом #168985 (Бар) | GWars.io';
  document.querySelector('[type="submit"]').remove();
  expect(productionPropertyId(document, 'https://www.gwars.io/objectedit.php')).toBe('168985');
});


test('applies and verifies manuflevel, including zero, only when selected', () => {
  document.querySelector('table').insertAdjacentHTML('beforeend', '<tr><td><input name="manuflevel" value="12"></td></tr>');
  expect(productionFields(document, { steel: 20 }).fields.map(({ input }) => input.name)).toEqual(['pricer[metal]']);
  const respond = vi.fn();
  const values = { manuflevel: 0 };
  listener({ type: 'inspect-production-adjust', propertyId: '185368', values }, {}, respond);
  expect(respond).toHaveBeenLastCalledWith(expect.objectContaining({ ok: true, names: ['manuflevel'] }));
  listener({ type: 'verify-production-adjust', values, names: ['manuflevel'] }, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ ok: false, error: 'Some production settings were not saved.', mismatches: [
    { field: 'manuflevel', expected: 0, actual: '12' },
  ] });
  listener({ type: 'apply-production-adjust', values }, {}, respond);
  expect(document.querySelector('[name="manuflevel"]').value).toBe('0');
  expect(submit).toHaveBeenCalledOnce();
  listener({ type: 'verify-production-adjust', values, names: ['manuflevel'] }, {}, respond);
  expect(respond).toHaveBeenLastCalledWith({ ok: true });
});
