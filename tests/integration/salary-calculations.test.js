import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { Settings } from 'js/settings';
import { cloneDefaults } from 'js/settingsConfig';
import { Storage } from 'js/storage';
import { AddLine } from 'js/addLine';
import { Parse } from 'js/parsers';
import { ProductionOnG } from 'data/production-on-g';
import { ProductionOnZ } from 'data/production-on-z';

vi.mock('js/app', () => ({ App: {} }));

beforeEach(() => {
  Object.assign(Settings, cloneDefaults());
  localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

test.each([200, 402, 650])('salary %s is counted exactly once in every production recipe', (salary) => {
  const originalRecipes = JSON.stringify([ProductionOnG, ProductionOnZ]);
  Settings.resources.hours = salary;
  // Preserve the existing G-before-Z lookup for any shared item ids.
  const recipes = new Map();
  for (const item of [...ProductionOnG, ...ProductionOnZ]) {
    if (!recipes.has(item.id)) recipes.set(item.id, item);
  }
  for (const [id, item] of recipes) {
    const materials = Object.entries(Settings.resources)
      .filter(([key]) => key !== 'hours')
      .reduce((total, [key, price]) => total + (item[key] || 0) * price, 0);
    const expected = (materials + (item.hours || 0) * salary) / item.power;
    expect(Storage.getCost(id), id).toBeCloseTo(expected, 7);
  }
  expect(JSON.stringify([ProductionOnG, ProductionOnZ])).toBe(originalRecipes);
});

test('saved salary migration and live updates reach cost and shop-profit calculations', async () => {
  let changed;
  vi.stubGlobal('chrome', { storage: {
    local: { get: vi.fn(async () => ({ gwSettings: { premium: 402, resources: { hours: 275 } } })) },
    onChanged: { addListener: (handler) => { changed = handler; } },
  } });
  await Settings.load();
  const item = ProductionOnZ.find(({ id }) => id === 'acehelmet');
  const costBefore = Storage.getCost(item.id);
  const profitBefore = AddLine.shopRecommendation({ minPrice: 600000, seller: 'Seller' }, item.id, '123').profit;
  expect(Settings.resources.hours).toBe(402);

  changed({ gwSettings: { newValue: { resources: { hours: 450 } } } }, 'local');
  const delta = item.hours * (450 - 402) / item.power;
  expect(Storage.getCost(item.id) - costBefore).toBeCloseTo(delta, 7);
  expect(AddLine.shopRecommendation({ minPrice: 600000, seller: 'Seller' }, item.id, '123').profit)
    .toBeCloseTo(profitBefore - delta, 7);
});

test('resource-profit comparisons use the shared salary through the real cost calculator', () => {
  const doc = new DOMParser().parseFromString(`<div><a href="/stats.php">Stats</a>
    <table><tr><td>Header</td><td><table>
      <tr><td>Item</td><td>Stock</td><td> $600000$</td></tr>
    </table></td></tr></table></div>`, 'text/html');
  const item = ProductionOnZ.find(({ id }) => id === 'acehelmet');
  Settings.resources.hours = 300;
  const before = Parse.resourcePrice(doc, item.id);
  expect(before).toBe(600000 - Storage.getCost(item.id));
  Settings.resources.hours = 400;
  expect(Parse.resourcePrice(doc, item.id)).toBeCloseTo(before - item.hours * 100 / item.power, 7);
});
