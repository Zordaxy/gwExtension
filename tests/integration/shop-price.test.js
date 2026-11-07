import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fireEvent } from "@testing-library/dom";

vi.mock("js/settings", () => ({ Settings: {
  showButtons: { countShop: true },
  friends: [],
  requiredDailyProfit: 50000,
} }));
vi.mock("js/storage", () => ({ Storage: {
  getCost: vi.fn(() => 0),
  getShopProfitOverrides: () => ({}),
  setShopProfitOverride: vi.fn(),
  getShopMaxPriceOverrides: vi.fn(() => ({})),
  setShopMaxPriceOverride: vi.fn(),
} }));
vi.mock("js/app", () => ({ App: {} }));

import { Search } from "js/search";
import { Parse } from "js/parsers";
import { Http } from "js/http";
import { Storage } from "js/storage";
import { Settings } from 'js/settings';
import { aggregateShopRows } from 'js/parseUtils';

function marketPage() {
  const html = fs.readFileSync(path.resolve(__dirname,
    "../fixtures/pages/market-no-offers.html"), "utf8");
  const doc = new DOMParser().parseFromString(html, "text/html");
  // jsdom doesn't implement innerText, used by the existing gos parser.
  doc.querySelectorAll("b").forEach((b) => {
    Object.defineProperty(b, "innerText", { get: () => b.textContent });
  });
  return doc;
}

beforeEach(() => {
  Settings.friends = [];
  Storage.getShopMaxPriceOverrides.mockReturnValue({});
  vi.useFakeTimers();
  document.body.innerHTML = `<form action='/objectedit.php'>
    <input name='id' value='100001'>
    <table cellpadding='4'><tbody>
      <tr><td>Цена продажи</td></tr>
      <tr><td><input name='priceb[ulr338]' value='0'></td><td>1</td>
        <td><input value='1'></td><td><input value='12345'></td></tr>
    </tbody></table></form>`;
  Search.controls = null;
  document.querySelectorAll("td").forEach((td) => {
    Object.defineProperty(td, "innerText", { get: () => td.textContent });
  });
  vi.spyOn(Parse, "parseIsland").mockReturnValue("G");
  vi.mocked(Storage.getCost).mockReturnValue(0);
});

afterEach(() => vi.useRealTimers());

test("captured market page distinguishes base, private shop, and delivery prices", () => {
  const doc = marketPage();
  expect(doc.body.textContent).toContain("предложений других игроков не найдено");
  expect(Parse.basePrice(doc)).toBe(210000);
  expect(Parse.gosPrice(doc)).toBe(293760);
});

test.each(["<table><tr><td class='greengreenbg'>Нет цены</td></tr></table>",
  "<table><tr><td class='greengreenbg'>Базовая цена: <b>unknown</b></td></tr></table>"])
  ("missing or invalid base price doesn't become zero", (html) => {
    expect(Parse.basePrice(new DOMParser().parseFromString(html, "text/html")))
      .toBeUndefined();
  });

test.each([
  [210000, 0, 272000],
  [66548, 0, 85000],
  [66548, 80000, 85000],
])("no offers: base %s, cost %s recommends %s through every control", async (base, cost, expected) => {
  const doc = marketPage();
  [...doc.querySelectorAll("td.greengreenbg b")].find((b) =>
    b.previousSibling?.textContent.includes("Базовая цена:")
  ).textContent = `${base}$`;
  vi.mocked(Storage.getCost).mockReturnValue(cost);
  vi.spyOn(Parse, "shopPriceFromShopsList").mockReturnValue({
    G: { minPrice: null, seller: null, isNoOffers: true },
  });
  const fetch = vi.spyOn(Http, "fetchGet")
    .mockResolvedValueOnce(document).mockResolvedValueOnce(doc);
  Search.init();
  const pending = Search.findShopPrices();
  await vi.runAllTimersAsync();
  await pending;
  expect(Search.controls.countCheck.style.visibility).toBe("visible");
  expect(Search.controls.applyAll.disabled).toBe(false);
  expect(document.activeElement).toBe(Search.controls.applyAll);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    "/statlist.php?r=ulr338&type=i", "/market.php?buy=1&item_id=ulr338",
  ]);
  const cell = document.querySelector("[data-test-edit-price-in-property]");
  expect(cell.querySelector("span").textContent).toBe(String(expected));
  expect(cell.dataset.expected).toBe(String(expected));
  const input = cell.closest("tr").querySelectorAll("td input")[2];
  fireEvent.click(cell);
  expect(input.value).toBe(String(expected));
  input.value = "1";
  fireEvent.click([...document.querySelectorAll("button")].find((b) => b.textContent === "apply all"));
  expect(input.value).toBe(String(expected));
  const checkbox = document.querySelector("[data-test-ignore-profit-treshold]");
  fireEvent.click(checkbox);
  expect(input.value).toBe(String(expected));
});

test('maximum price checkbox uses the shared base-price limit and overrides the profit checkbox', async () => {
  vi.spyOn(Parse, 'shopPriceFromShopsList').mockReturnValue({
    G: { minPrice: 100000, seller: 'Competitor', isNoOffers: false },
  });
  vi.spyOn(Parse, 'gosPrice').mockReturnValue(293760);
  vi.spyOn(Parse, 'basePrice').mockReturnValue(210000);
  const requestTimes = [];
  vi.spyOn(Http, 'fetchGet').mockImplementation(async () => { requestTimes.push(Date.now()); return document; });
  Search.init();
  const pending = Search.findShopPrices();
  await vi.runAllTimersAsync();
  await pending;
  const maximum = document.querySelector('[data-test-max-price-treshold]');
  const profit = document.querySelector('[data-test-ignore-profit-treshold]');
  const price = document.querySelector('[data-test-edit-price-in-property]');
  const input = price.closest('tr').querySelectorAll('td input')[2];
  expect(maximum.disabled).toBe(false);
  expect(maximum.checked).toBe(false);
  expect(requestTimes[1] - requestTimes[0]).toBeGreaterThanOrEqual(200);
  fireEvent.click(maximum);
  expect(Storage.setShopMaxPriceOverride).toHaveBeenLastCalledWith('100001', 'ulr338', true);
  expect(price.dataset.expected).toBe('272000');
  expect(price.querySelector('span').textContent).toBe('272000');
  expect(input.value).toBe('272000');
  fireEvent.click(profit);
  expect(input.value).toBe('272000');
  input.value = '1';
  Search.controls.applyAll.onclick({ scroll: false });
  expect(input.value).toBe('272000');
  fireEvent.click(maximum);
  expect(input.value).toBe('99998');
  expect(Storage.setShopMaxPriceOverride).toHaveBeenLastCalledWith('100001', 'ulr338', false);
});

test('unavailable maximum price disables the checkbox without inventing a recommendation', async () => {
  vi.spyOn(Parse, 'shopPriceFromShopsList').mockReturnValue({
    G: { minPrice: 100000, seller: 'Competitor', isNoOffers: false },
  });
  vi.spyOn(Parse, 'gosPrice').mockReturnValue(undefined);
  vi.spyOn(Parse, 'basePrice').mockReturnValue(undefined);
  vi.spyOn(Http, 'fetchGet').mockResolvedValue(document);
  Search.init();
  const pending = Search.findShopPrices();
  await vi.runAllTimersAsync();
  const recommendations = await pending;
  expect(document.querySelector('[data-test-max-price-treshold]').disabled).toBe(true);
  expect(recommendations[0].price).toBe(99998);
});

test('maximum price override persists independently per shop and item', async () => {
  const { Storage: actual } = await vi.importActual('js/storage');
  localStorage.clear();
  actual.setShopMaxPriceOverride('1', 'a', true);
  actual.setShopMaxPriceOverride('2', 'a', true);
  actual.setShopMaxPriceOverride('1', 'b', true);
  expect(actual.getShopMaxPriceOverrides()).toEqual({ 1: { a: true, b: true }, 2: { a: true } });
  actual.setShopMaxPriceOverride('1', 'a', false);
  expect(actual.getShopMaxPriceOverrides()).toEqual({ 1: { b: true }, 2: { a: true } });
  actual.setShopMaxPriceOverride('1', 'b', false);
  actual.setShopMaxPriceOverride('2', 'a', false);
  expect(actual.getShopMaxPriceOverrides()).toEqual({});
  expect(localStorage.getItem('shop-max-price-overrides')).toBeNull();
});

test.each([false, true])('batch cache reuses raw offer data and recalculates shop-specific prices (fallback: %s)', async (fallback) => {
  vi.spyOn(Parse, 'shopPriceFromShopsList').mockReturnValue({
    G: { minPrice: fallback ? null : 100003, seller: fallback ? null : 'Competitor',
      sellerUrl: fallback ? null : '/info.php?id=321', isNoOffers: fallback },
  });
  vi.spyOn(Parse, 'gosPrice').mockReturnValue(100003);
  vi.spyOn(Parse, 'basePrice').mockReturnValue(100000);
  const fetch = vi.spyOn(Http, 'fetchGet').mockResolvedValue(document);
  const priceCache = {};
  const stats = { fetched: 0, reused: 0, updates: 0 };
  Search.init();
  const calculate = async (options) => {
    const pending = Search.findShopPrices({ render: false, scroll: false, ...options });
    await vi.runAllTimersAsync();
    return pending;
  };
  const first = await calculate({ priceCache, stats });
  expect(stats).toEqual({ fetched: 1, reused: 0, updates: 0 });
  const calls = fallback ? 2 : 1;
  expect(fetch).toHaveBeenCalledTimes(calls);
  expect(priceCache['G:ulr338']).toMatchObject({ minPrice: 100003, isNoOffers: fallback });
  if (fallback) expect(priceCache['G:ulr338'].maxAllowedPrice).toBe(130000);
  else {
    expect(first[0]).toMatchObject({ price: 100002, sellerUrl: '/info.php?id=321', sellerPrice: 100003 });
    Storage.getCost.mockReturnValue(95000);
  }
  const second = await calculate({ priceCache, stats });
  expect(stats).toEqual({ fetched: 1, reused: 1, updates: 0 });
  expect(fetch).toHaveBeenCalledTimes(calls);
  expect(second[0].price).toBe(fallback ? first[0].price : 200000);
  await calculate({ priceCache: {} });
  expect(fetch).toHaveBeenCalledTimes(calls * 2);
  await calculate({});
  expect(fetch).toHaveBeenCalledTimes(calls * 3);
});

test.each([false, true])('one item lookup is shared across islands without sharing their offers (fallback: %s)', async (fallback) => {
  vi.spyOn(Parse, 'shopPriceFromShopsList').mockReturnValue({
    G: { minPrice: fallback ? null : 100003, seller: 'G seller', isNoOffers: fallback },
    Z: { minPrice: fallback ? null : 200003, seller: 'Z seller', isNoOffers: fallback },
  });
  vi.spyOn(Parse, 'gosPrice').mockReturnValue(100003);
  vi.spyOn(Parse, 'basePrice').mockReturnValue(100000);
  const fetch = vi.spyOn(Http, 'fetchGet').mockResolvedValue(document);
  Search.init();
  const priceCache = {};
  for (const island of ['G', 'Z']) {
    Parse.parseIsland.mockReturnValue(island);
    const pending = Search.findShopPrices({ render: false, scroll: false, priceCache });
    await vi.runAllTimersAsync();
    const recommendations = await pending;
    expect(recommendations[0].price).toBe(fallback ? 129000 : island === 'G' ? 100002 : 200002);
  }
  expect(fetch).toHaveBeenCalledTimes(fallback ? 2 : 1);
});

test.each([true, false])('friend price is matched without rounding in rendered mode %s', async (render) => {
  Settings.friends = ['Competitor'];
  vi.spyOn(Parse, 'shopPriceFromShopsList').mockReturnValue({
    G: { minPrice: 100003, seller: 'Competitor', isNoOffers: false },
  });
  vi.spyOn(Http, 'fetchGet').mockResolvedValue(document);
  Search.init();
  const pending = Search.findShopPrices({ render, scroll: false });
  await vi.runAllTimersAsync();
  const recommendations = await pending;
  expect(recommendations[0].price).toBe(100003);
  Search.controls.applyAll.onclick({ recommendations, scroll: false });
  expect(recommendations[0].input.value).toBe('100003');
});

test.each([true, false])('daily-income threshold reaches rendered and silent recommendations without extra lookups (render: %s)', async (render) => {
  // ULR .338 takes 48 hours: 20k per item earns only 41.7k/day.
  Storage.getCost.mockReturnValue(80000);
  vi.spyOn(Parse, 'shopPriceFromShopsList').mockReturnValue({
    G: { minPrice: 100000, seller: 'Competitor', isNoOffers: false },
  });
  vi.spyOn(Parse, 'basePrice').mockReturnValue(undefined);
  const requestTimes = [];
  const fetch = vi.spyOn(Http, 'fetchGet').mockImplementation(async () => {
    requestTimes.push(Date.now());
    return document;
  });
  Search.init();
  const priceCache = {};
  const pending = Search.findShopPrices({ render, scroll: false, priceCache });
  await vi.runAllTimersAsync();
  const recommendations = await pending;
  expect(recommendations[0].price).toBe(200000);
  Search.controls.applyAll.onclick({ recommendations, scroll: false });
  expect(recommendations[0].input.value).toBe('200000');
  if (render) {
    expect(document.querySelector('[data-test-edit-price-in-property] > span').className).toBe('red');
    expect(requestTimes[1] - requestTimes[0]).toBeGreaterThanOrEqual(200);
  }
  const callCount = render ? 2 : 1;
  expect(fetch).toHaveBeenCalledTimes(callCount);
  // The same cached offer now has sufficient daily income after costs change.
  Storage.getCost.mockReturnValue(74000);
  const refreshed = Search.findShopPrices({ render: false, scroll: false, priceCache });
  await vi.runAllTimersAsync();
  expect((await refreshed)[0].price).toBe(99998);
  expect(fetch).toHaveBeenCalledTimes(callCount);
});

test.each([[100000, 99998], [100001, 100000], [100002, 100000], [100003, 100002]])(
  "eligible shop price %s rounds down to %s in steps of two", async (price, expected) => {
  vi.spyOn(Parse, "shopPriceFromShopsList").mockReturnValue({
    G: { minPrice: price, seller: "Competitor", isNoOffers: false },
  });
  const fetch = vi.spyOn(Http, "fetchGet").mockResolvedValue(document);
  Search.init();
  const pending = Search.findShopPrices();
  await vi.runAllTimersAsync();
  await pending;
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/statlist.php?r=ulr338&type=i', '/market.php?buy=1&item_id=ulr338',
  ]);
  expect(document.querySelector("[data-test-edit-price-in-property]").dataset.expected)
    .toBe(String(expected));
});

test.each([
  '<a href="/info.php?id=321"><b>Competitor</b></a>',
  '<b><a href="https://gwars.io/info.php?id=321">Competitor</a></b>',
  '<b><a href="http://www.gwars.io/info.php?id=321">Competitor</a></b>',
])('shop parsing retains the selected seller profile link: %s', (sellerHtml) => {
  const doc = new DOMParser().parseFromString(`<table><tr>
    <td><a href="/object.php?id=123">[G] Shop</a></td>
    <td>${sellerHtml}</td><td>$100000</td>
  </tr></table>`, 'text/html');
  doc.querySelectorAll('td, b').forEach((element) =>
    Object.defineProperty(element, 'innerText', { get: () => element.textContent }));
  expect(aggregateShopRows([...doc.querySelectorAll('tr')])).toMatchObject({
    seller: 'Competitor', sellerUrl: '/info.php?id=321', minPrice: '100000',
  });
});
