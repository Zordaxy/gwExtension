import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent } from '@testing-library/dom';

vi.mock('js/app', () => ({ App: {} }));
vi.mock('js/storage', async (importOriginal) => ({ Storage: {
  ...(await importOriginal()).Storage,
  getPropertyResources: () => ({}),
  getCost: (id) => ({ hkmg36: 350760, available: 100, unavailable: 999999 })[id],
} }));
vi.mock('data/ordinal', () => ({ Ordinal: {
  get: (id) => ({ hours: { hkmg36: 57, available: 3, unavailable: 10 }[id] }),
  getGroupedElements: () => ({
  Weapons: [{ id: 'hkmg36' }], Other: [{ id: 'available' }, { id: 'unavailable' }],
}) } }));
vi.mock('js/settings', () => ({ Settings: { domain: 'https://www.gwars.io', requiredDailyProfit: 50000 } }));

import { App } from 'js/app';
import { Http } from 'js/http';
import { Parse } from 'js/parsers';
import { Result } from 'js/widgets/result';
import { Statistics } from 'js/features/statistics';
import { Ordinal } from 'data/ordinal';
import { Storage } from 'js/storage';
import { Settings } from 'js/settings';

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  Object.assign(Settings, { requiredDailyProfit: 50000, multiplyRequiredProfit: false, requiredProfitMultiplier: 1.2 });
  document.body.innerHTML = '<a href="/object.php?id=1">ДІМ</a><a href="/object.php?id=2">ДІМ</a>';
  App.blacker = { show: vi.fn(), hide: vi.fn() };
  App.result = new Result(App.blacker);
  vi.spyOn(Parse, 'parseIsland').mockReturnValue('G');
  vi.spyOn(Parse, 'shopPriceFromShopsList').mockImplementation((doc) => ({
    title: doc.documentElement.dataset.item, G: {
      minPrice: doc.documentElement.dataset.item === 'hkmg36' ? 400000 : 200,
      isNoOffers: doc.documentElement.dataset.item === 'available',
    },
  }));
  vi.spyOn(Parse, 'gosPrice').mockReturnValue(200);
  vi.spyOn(Parse, 'resourcePrice').mockReturnValue(100);
  vi.spyOn(Http, 'fetchGet').mockImplementation(async (url) => {
    const doc = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');
    if (url.includes('/object.php')) {
      const quantity = url.endsWith('id=1') ? 10 : 5;
      doc.body.innerHTML = `<table><tr><td>HK MG-36<input name="resource" value="hkmg36"></td><td>${quantity}</td></tr>
        <tr><td>Other<input name="resource" value="available"></td><td>1</td></tr></table>`;
    } else doc.documentElement.dataset.item = new URL(url, location.origin).searchParams.get('r');
    return doc;
  });
});
afterEach(() => vi.useRealTimers());

test('weights both price columns by stock across houses, includes fallback offers, and keeps totals visible', async () => {
  vi.spyOn(Storage, 'getPropertyResources').mockReturnValue({ 1: ['hkmg36', 'available'] });
  const statistics = new Statistics();
  const run = statistics.findStatistic();
  await vi.runAllTimersAsync();
  await run;
  const table = App.result.content.closest('table');
  const total = table.querySelector('[data-test-statistics-totals]');
  expect(total.parentElement).toBe(table.tFoot);
  expect([...total.cells].map((cell) => cell.textContent))
    .toEqual(['', 'Разом', '6m', '5.3m', '', '', '87.6k', '', '17', '']);
  const lastSection = [...table.querySelectorAll('.section-toggle')].at(-1);
  fireEvent.click(lastSection);
  expect(total.classList.contains('is-hidden')).toBe(false);
  const repeated = statistics.findStatistic();
  await vi.runAllTimersAsync();
  await repeated;
  expect(table.querySelectorAll('[data-test-statistics-totals]')).toHaveLength(1);
  expect(table.tFoot.rows[0].cells[8].textContent).toBe('17');
  expect(table.tFoot.rows[0].cells[6].textContent).toBe('87.6k');
});

test('no stored items produces zero quantity and zero weighted prices', async () => {
  document.querySelectorAll('a[href*="object.php"]').forEach((link) => link.remove());
  const run = new Statistics().findStatistic();
  await vi.runAllTimersAsync();
  await run;
  const cells = document.querySelector('[data-test-statistics-totals]').cells;
  expect([cells[2].textContent, cells[3].textContent, cells[6].textContent, cells[8].textContent]).toEqual(['0', '0', '0', '0']);
});

test('shows daily property profit for positive, negative, and fallback prices', async () => {
  const run = new Statistics().findStatistic();
  await vi.runAllTimersAsync();
  await run;
  expect(document.getElementById('hkmg36ProfitPerDay').textContent).toBe('86.4k');
  expect(document.getElementById('availableProfitPerDay').textContent).toBe('1.2k');
  expect(document.getElementById('unavailableProfitPerDay').textContent).toBe('-10m');
  expect(document.getElementById('hkmg36ShopPrice').textContent).toBe('400k');
  expect(document.getElementById('hkmg36ShopPrice').nextElementSibling.textContent).toBe('350.8k');
  expect(document.getElementById('hkmg36Difference').textContent).toBe('49.2k');
  expect(document.getElementById('hkmg36AdvertisementPrice').textContent).toBe('-350.6k');
  const table = App.result.content.closest('table');
  expect(table.querySelector('thead tr').cells[0].colSpan).toBe(10);
  expect(table.querySelector('tr.colspan').cells).toHaveLength(10);
  expect(table.querySelector('.section-header').cells[0].colSpan).toBe(10);
});

test.each([
  [10, 5100, false, true],
  [10, 5099.999, false, false],
  [1, 700, false, false],
  [1, 5100, false, true],
  [100, 20100, false, false],
  [10, 5100, true, false],
])('both profit highlights use the daily minimum (hours %s, price %s, production %s)', async (hours, price, production, green) => {
  vi.spyOn(Ordinal, 'get').mockReturnValue({ hours });
  vi.spyOn(Storage, 'getPropertyResources').mockReturnValue(production ? { 1: ['available'] } : {});
  Parse.shopPriceFromShopsList.mockReturnValue({ title: 'Item', G: { minPrice: price, isNoOffers: false } });
  const run = new Statistics().findStatistic();
  await vi.runAllTimersAsync();
  await run;
  expect(document.getElementById('availableDifference').classList.contains('green')).toBe(green);
  expect(document.getElementById('availableProfitPerDay').classList.contains('green')).toBe(green);
  // The 15 stocked machineguns still fail the stock restriction regardless of income.
  expect(document.getElementById('hkmg36ProfitPerDay').classList.contains('green')).toBe(false);
});

test.each([undefined, 0, -1])('omits daily profit when production hours are %s', async (hours) => {
  vi.spyOn(Ordinal, 'get').mockReturnValue({ hours });
  const run = new Statistics().findStatistic();
  await vi.runAllTimersAsync();
  await run;
  expect(document.getElementById('hkmg36ProfitPerDay').textContent).toBe('-');
  expect(document.querySelector('[data-test-statistics-totals]').cells[6].textContent).toBe('0');
});

test('omits daily profit when no price is available', async () => {
  Parse.shopPriceFromShopsList.mockReturnValue({ title: 'No offers', G: { minPrice: 0, isNoOffers: true } });
  Parse.gosPrice.mockReturnValue(0);
  const run = new Statistics().findStatistic();
  await vi.runAllTimersAsync();
  await run;
  expect(document.getElementById('hkmg36ProfitPerDay').textContent).toBe('-');
});

test('checked items move below all sections, persist on reopening, and return to their original position', async () => {
  const statistics = new Statistics();
  const run = statistics.findStatistic();
  await vi.runAllTimersAsync();
  await run;
  const checkbox = document.getElementById('hkmg36');
  fireEvent.click(checkbox);
  expect(checkbox.closest('tr').classList.contains('row--selected')).toBe(true);
  expect(App.result.checkedContent.contains(checkbox)).toBe(true);
  expect(App.result.checkedHeader.textContent).toContain('Skipped');
  expect(App.result.checkedHeader.classList.contains('is-hidden')).toBe(false);
  expect(JSON.parse(localStorage.getItem('item-price'))).toEqual(['hkmg36']);

  App.result.close();
  const reopened = statistics.findStatistic();
  await vi.runAllTimersAsync();
  await reopened;
  const restored = document.getElementById('hkmg36');
  expect(restored.checked).toBe(true);
  expect(App.result.checkedContent.rows).toHaveLength(2);
  expect(App.result.checkedContent.contains(restored)).toBe(true);
  expect(App.result.content.contains(document.getElementById('unavailable'))).toBe(true);
  fireEvent.click(App.result.checkedHeader.querySelector('.section-toggle'));
  expect(restored.closest('tr').classList.contains('is-hidden')).toBe(true);
  fireEvent.click(App.result.checkedHeader.querySelector('.section-toggle'));
  expect(restored.closest('tr').classList.contains('is-hidden')).toBe(false);

  const section = App.result.content.querySelector('.section-header');
  fireEvent.click(section.querySelector('.section-toggle'));
  expect(restored.closest('tr').classList.contains('is-hidden')).toBe(false);
  fireEvent.click(restored);
  expect(App.result.checkedContent.rows).toHaveLength(1);
  expect(App.result.checkedHeader.classList.contains('is-hidden')).toBe(true);
  expect(section.nextElementSibling).toBe(restored.closest('tr'));
  expect(restored.closest('tr').classList.contains('row--selected')).toBe(false);
  expect(restored.closest('tr').classList.contains('is-hidden')).toBe(true);
  expect(JSON.parse(localStorage.getItem('item-price'))).toEqual([]);
  fireEvent.click(section.querySelector('.section-toggle'));
  expect(restored.closest('tr').classList.contains('is-hidden')).toBe(false);
});

test.each(['invalid json', '{}'])('recovers from invalid saved checkbox data: %s', (saved) => {
  localStorage.setItem('item-price', saved);
  Storage.saveItem('hkmg36');
  Storage.saveItem('hkmg36');
  expect(Storage.getItems()).toEqual(['hkmg36']);
  expect(Storage.hasItem('hkmg36')).toBe(true);
  Storage.removeItem('hkmg36');
  expect(Storage.hasItem('hkmg36')).toBe(false);
});

const itemOrder = (body) => [...body.querySelectorAll('input[type="checkbox"]')].map((input) => input.id);
const sortHeader = (column) => App.result.columnHeaders[column].querySelector('button');

test('sorting during loading combines categories, includes collapsed rows, and keeps Skipped separate', async () => {
  vi.spyOn(Ordinal, 'getGroupedElements').mockReturnValue({
    Weapons: [{ id: 'hkmg36' }, { id: 'available' }], Other: [{ id: 'unavailable' }],
  });
  Parse.shopPriceFromShopsList.mockImplementation((doc) => ({
    title: doc.documentElement.dataset.item,
    G: { minPrice: doc.documentElement.dataset.item === 'hkmg36' ? 400000 : 20000, isNoOffers: false },
  }));
  const run = new Statistics().findStatistic();
  await vi.advanceTimersByTimeAsync(400);
  expect(itemOrder(App.result.content)).toEqual(['hkmg36']);
  const section = App.result.content.querySelector('.section-header');
  fireEvent.click(section.querySelector('.section-toggle'));
  expect(document.getElementById('hkmg36').closest('tr').classList.contains('is-hidden')).toBe(true);
  fireEvent.click(sortHeader(6));
  expect(App.result.columnHeaders[6].getAttribute('aria-sort')).toBe('descending');
  expect(section.classList.contains('is-hidden')).toBe(true);
  await vi.advanceTimersByTimeAsync(200);
  expect(itemOrder(App.result.content)).toEqual(['available', 'hkmg36']);
  expect(document.getElementById('available').closest('tr').classList.contains('is-hidden')).toBe(false);
  await vi.runAllTimersAsync();
  await run;
  expect(itemOrder(App.result.content)).toEqual(['available', 'hkmg36', 'unavailable']);
  fireEvent.click(document.getElementById('available'));
  fireEvent.click(document.getElementById('hkmg36'));
  expect(itemOrder(App.result.checkedContent)).toEqual(['available', 'hkmg36']);
  fireEvent.click(sortHeader(6));
  expect(itemOrder(App.result.checkedContent)).toEqual(['hkmg36', 'available']);
  fireEvent.click(document.getElementById('available'));
  fireEvent.click(document.getElementById('hkmg36'));
  expect(itemOrder(App.result.content)).toEqual(['unavailable', 'hkmg36', 'available']);
  expect(document.getElementById('hkmg36').closest('tr').classList.contains('is-hidden')).toBe(false);
  expect(App.result.content.querySelectorAll('.section-header')).toHaveLength(2);
  expect([...App.result.content.querySelectorAll('.section-header')].every((header) => header.classList.contains('is-hidden'))).toBe(true);
  expect(App.result.content.closest('table').tFoot.rows).toHaveLength(1);
});

test('sorts by exact numeric values despite identical compact labels, with missing prices last in both directions', async () => {
  vi.spyOn(Ordinal, 'getGroupedElements').mockReturnValue({
    Weapons: [{ id: 'available' }, { id: 'hkmg36' }, { id: 'unavailable' }],
  });
  Parse.shopPriceFromShopsList.mockImplementation((doc) => ({
    title: doc.documentElement.dataset.item,
    G: { minPrice: { available: 14523, hkmg36: 14524, unavailable: 0 }[doc.documentElement.dataset.item], isNoOffers: false },
  }));
  const run = new Statistics().findStatistic();
  await vi.runAllTimersAsync();
  await run;
  expect(document.getElementById('availableShopPrice').textContent).toBe('14.5k');
  expect(document.getElementById('hkmg36ShopPrice').textContent).toBe('14.5k');
  fireEvent.click(sortHeader(2));
  expect(itemOrder(App.result.content)).toEqual(['hkmg36', 'available', 'unavailable']);
  fireEvent.click(sortHeader(2));
  expect(itemOrder(App.result.content)).toEqual(['available', 'hkmg36', 'unavailable']);
  fireEvent.click(sortHeader(1));
  expect(itemOrder(App.result.content)).toEqual(['available', 'hkmg36', 'unavailable']);
  fireEvent.click(sortHeader(1));
  expect(itemOrder(App.result.content)).toEqual(['unavailable', 'hkmg36', 'available']);
});

test.each([4, 7])('reapplies sorting as delayed prices populate column %s', async (column) => {
  vi.spyOn(Ordinal, 'getGroupedElements').mockReturnValue({
    Weapons: [{ id: 'hkmg36' }, { id: 'available' }, { id: 'unavailable' }],
  });
  Parse.shopPriceFromShopsList.mockReturnValue({ title: 'Item', G: { minPrice: 400000, isNoOffers: false } });
  Parse.gosPrice.mockReturnValueOnce(350860).mockReturnValueOnce(300).mockReturnValueOnce(1000299);
  Parse.resourcePrice.mockImplementation((doc) => ({ hkmg36: 100, available: 200, unavailable: 300 })[doc.documentElement.dataset.item]);
  const run = new Statistics().findStatistic();
  await vi.advanceTimersByTimeAsync(400);
  fireEvent.click(sortHeader(column));
  await vi.runAllTimersAsync();
  await run;
  expect(itemOrder(App.result.content)).toEqual(['unavailable', 'available', 'hkmg36']);
  fireEvent.click(sortHeader(column));
  expect(itemOrder(App.result.content)).toEqual(['hkmg36', 'available', 'unavailable']);
});
