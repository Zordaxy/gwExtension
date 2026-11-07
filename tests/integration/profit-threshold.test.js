import { beforeEach, expect, test, vi } from 'vitest';
import { Settings } from 'js/settings';
import { cloneDefaults, mergeOverrides } from 'js/settingsConfig';
import { Storage } from 'js/storage';
import { Ordinal } from 'data/ordinal';
import { Profit } from 'js/profit';
import { AddLine } from 'js/addLine';
import { Http } from 'js/http';

vi.mock('js/app', () => ({ App: {} }));

beforeEach(() => {
  Object.assign(Settings, cloneDefaults());
  localStorage.clear();
});

test.each([40000, 90000, 160000, 260000, 400000])(
  'a 10k margin at selling price %s passes for fast production and fails for slow production', (price) => {
    vi.spyOn(Storage, 'getCost').mockReturnValue(price - 10000);
    const recipe = vi.spyOn(Ordinal, 'get').mockReturnValue({ hours: 10 });
    const fetch = vi.spyOn(Http, 'fetchGet');
    const offer = { minPrice: price, seller: 'Competitor', isNoOffers: false };
    expect(AddLine.shopRecommendation(offer, 'item', '1')).toMatchObject({
      profit: 10000, dailyProfit: 100000, isThin: false, price: price - 2,
    });
    recipe.mockReturnValue({ hours: 40 });
    expect(AddLine.shopRecommendation(offer, 'item', '1')).toMatchObject({
      profit: 10000, dailyProfit: 25000, isThin: true,
      price: Math.ceil((price - 10000 + 100000) / 100000) * 100000,
    });
    expect(fetch).not.toHaveBeenCalled();
  }
);

test('the daily minimum includes equality and uses full precision before display rounding', () => {
  vi.spyOn(Ordinal, 'get').mockReturnValue({ hours: 40 });
  vi.spyOn(Storage, 'getCost').mockReturnValue(100000);
  expect(AddLine.shopRecommendation({ minPrice: 120000 }, 'item', '1').isThin).toBe(false);
  expect(AddLine.shopRecommendation({ minPrice: 119999.99 }, 'item', '1').isThin).toBe(true);
});

test.each([[1, 12000], [5, 12000], [100 / 12, 12000], [10, 10000], [40, 2500]])(
  'caps daily output at twelve items for %s production hours', (hours, expected) => {
    vi.spyOn(Ordinal, 'get').mockReturnValue({ hours });
    expect(Profit.perDay('item', 1000)).toBeCloseTo(expected, 7);
    expect(Profit.perDay('item', -1000)).toBeCloseTo(-expected, 7);
  }
);

test('fast production cannot pass the minimum using more than twelve items per day', () => {
  vi.spyOn(Ordinal, 'get').mockReturnValue({ hours: 1 });
  vi.spyOn(Storage, 'getCost').mockReturnValue(100000);
  expect(AddLine.shopRecommendation({ minPrice: 104000 }, 'item', '1'))
    .toMatchObject({ dailyProfit: 48000, isThin: true });
  expect(AddLine.shopRecommendation({ minPrice: 105000 }, 'item', '1'))
    .toMatchObject({ dailyProfit: 60000, isThin: false });
});

test('daily settings and the optional multiplier are read fresh, while overrides retain priority', () => {
  vi.spyOn(Ordinal, 'get').mockReturnValue({ hours: 40 });
  vi.spyOn(Storage, 'getCost').mockReturnValue(100000);
  const offer = { minPrice: 120000, seller: 'Competitor', maxAllowedPrice: 200000 };
  const recommend = (overrides) => AddLine.shopRecommendation(offer, 'item', '1', overrides);
  expect(recommend().isThin).toBe(false);
  Settings.multiplyRequiredProfit = true;
  expect(Profit.requiredPerDay()).toBe(60000);
  expect(recommend().isThin).toBe(true);
  expect(recommend({ ignoreProfit: true }).price).toBe(119998);
  expect(recommend({ ignoreProfit: true, useMaxPrice: true }).price).toBe(199000);
  Settings.requiredDailyProfit = 40000;
  expect(recommend().isThin).toBe(false);
  Settings.requiredDailyProfit = 0;
  expect(Profit.requiredPerDay()).toBe(0);
});

test.each([undefined, 0, -1, NaN])('unknown or invalid production hours %s cannot pass the daily minimum', (hours) => {
  vi.spyOn(Ordinal, 'get').mockReturnValue(hours === undefined ? undefined : { hours });
  vi.spyOn(Storage, 'getCost').mockReturnValue(100000);
  expect(Profit.perDay('item', 50000)).toBeNull();
  expect(AddLine.shopRecommendation({ minPrice: 150000 }, 'item', '1').isThin).toBe(true);
});

test('batch-output recipes use the same hours formula as the daily-income column', () => {
  // Броня 5 класса: 25 recipe hours and output of 3. Cost is already per item.
  expect(Ordinal.get('bronik5')).toMatchObject({ hours: 25, power: 3 });
  expect(Profit.perDay('bronik5', 12500)).toBe(50000);
});

test('legacy profit bands give way to the daily default while preserving the saved multiplier', () => {
  expect(mergeOverrides({ requiredProfit: { below60000: 1234 },
    multiplyRequiredProfit: true, requiredProfitMultiplier: 1.5 }))
    .toMatchObject({ requiredDailyProfit: 50000, multiplyRequiredProfit: true, requiredProfitMultiplier: 1.5 });
  expect(mergeOverrides({ requiredProfit: {} }).requiredProfit).toBeUndefined();
  expect(mergeOverrides({ halveRequiredProfit: true }))
    .toMatchObject({ requiredDailyProfit: 50000, multiplyRequiredProfit: true, requiredProfitMultiplier: 0.5 });
  expect(mergeOverrides({ requiredDailyProfit: 0 }).requiredDailyProfit).toBe(0);
  expect(mergeOverrides({ requiredDailyProfit: -1 }).requiredDailyProfit).toBe(50000);
});
