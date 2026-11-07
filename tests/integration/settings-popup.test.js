import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent } from '@testing-library/dom';

let values;
let write;
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../src/assets/popup.html'), 'utf8');
  values = {};
  write = vi.fn(async (update) => Object.assign(values, update));
  vi.stubGlobal('chrome', { storage: { local: {
    get: vi.fn(async () => values), set: write,
  } } });
  await import('../../src/popup.js');
  await vi.runAllTimersAsync();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('one salary persists and loads in both the popup and cost calculation settings', async () => {
  const salary = document.querySelector('[name="resources.hours"]');
  expect(salary.value).toBe('275');
  expect(document.querySelector('[name="premium"]')).toBeNull();
  salary.value = '383';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.resources.hours).toBe(383);
  expect(values.gwSettings.premium).toBeUndefined();
  vi.resetModules();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../src/assets/popup.html'), 'utf8');
  await import('../../src/popup.js');
  await vi.runAllTimersAsync();
  expect(document.querySelector('[name="resources.hours"]').value).toBe('383');
  const { Settings } = await import('js/settings');
  await Settings.load();
  expect(Settings.resources.hours).toBe(383);
  const { Storage } = await import('js/storage');
  const before = Storage.getCost('acehelmet');
  Settings.resources.hours = 400;
  expect(Storage.getCost('acehelmet') - before).toBe(49 * 17);
});

test.each(['', '199', '-1', '383.5'])('invalid salary %s retains the saved value', async (value) => {
  values.gwSettings = { premium: 383 };
  document.querySelector('[name="resources.hours"]').value = value;
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.resources.hours).toBe(383);
});

test('refreshed sectors have independent salary overrides that can revert to the default', async () => {
  values.gwProductionSectors = ['Outdated'];
  chrome.tabs = {
    query: vi.fn(async () => [{ id: 3 }]),
    sendMessage: vi.fn(async () => ({ sectors: { 101: 'North', 102: 'St. Mary', 103: 'North' } })),
  };
  values.gwSettings = { sectorSalaries: { North: 380, Former: 320 } };
  vi.resetModules();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../src/assets/popup.html'), 'utf8');
  await import('../../src/popup.js');
  await vi.runAllTimersAsync();

  expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(3, { type: 'production-registry', cachedOnly: true });
  expect(document.querySelectorAll('[name^="sectorSalaries."]')).toHaveLength(2);
  const north = document.querySelector('[name="sectorSalaries.North"]');
  const south = document.querySelector('[name="sectorSalaries.St. Mary"]');
  const enableNorth = document.querySelector('[name="sectorSalaryEnabled.North"]');
  const enableSouth = document.querySelector('[name="sectorSalaryEnabled.St. Mary"]');
  expect(north.value).toBe('380');
  expect(south.value).toBe('');
  expect(enableNorth.checked).toBe(true);
  expect(enableSouth.checked).toBe(false);
  enableNorth.checked = false;
  enableSouth.checked = true;
  south.value = '420';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.sectorSalaryEnabled).toEqual({ North: false, 'St. Mary': true, Former: true });
  expect(values.gwSettings.sectorSalaries).toEqual({ North: 380, 'St. Mary': 420, Former: 320 });

  north.value = '';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.sectorSalaries).toEqual({ 'St. Mary': 420, Former: 320 });
});

test('production adjustment checkboxes persist while the action lives on the realty page', async () => {
  const salary = document.querySelector('[name="productionAdjust.hours"]');
  const steel = document.querySelector('[name="productionAdjust.steel"]');
  expect(salary.checked).toBe(false);
  salary.checked = true;
  steel.checked = true;
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.productionAdjust).toMatchObject({ hours: true, steel: true, uranium: false });
  expect(document.getElementById('adjust-production')).toBeNull();
});

test('migrates saved premium and its checkbox to the shared salary, then saves only the new keys', async () => {
  values.gwSettings = { premium: 402, resources: { hours: 275, steel: 25 },
    productionAdjust: { premium: true, hours: false, steel: true } };
  vi.resetModules();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../src/assets/popup.html'), 'utf8');
  await import('../../src/popup.js');
  await vi.runAllTimersAsync();
  expect(document.querySelector('[name="resources.hours"]').value).toBe('402');
  expect(document.querySelector('[name="productionAdjust.hours"]').checked).toBe(true);
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.resources).toMatchObject({ hours: 402, steel: 25 });
  expect(values.gwSettings.premium).toBeUndefined();
  expect(values.gwSettings.productionAdjust.premium).toBeUndefined();
  const { mergeOverrides } = await import('js/settingsConfig');
  expect(mergeOverrides({ resources: { hours: 350 } }).resources.hours).toBe(350);
});

test('defaults the continuous interval to five minutes and persists edits', async () => {
  const interval = document.querySelector('[name="shopBumpIntervalMinutes"]');
  expect(interval.value).toBe('5');
  interval.value = '2';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(write).toHaveBeenCalledOnce();
  expect(values.gwSettings.shopBumpIntervalMinutes).toBe(2);
});

test('replaces price bands with one saved daily-income minimum and the existing multiplier', async () => {
  const input = document.querySelector('[name="requiredDailyProfit"]');
  expect(input.value).toBe('50000');
  expect(document.querySelector('[name^="requiredProfit."]')).toBeNull();
  input.value = '60000';
  document.querySelector('[name="multiplyRequiredProfit"]').checked = true;
  document.querySelector('[name="requiredProfitMultiplier"]').value = '1.5';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings).toMatchObject({ requiredDailyProfit: 60000,
    multiplyRequiredProfit: true, requiredProfitMultiplier: 1.5 });
  expect(values.gwSettings.requiredProfit).toBeUndefined();
  vi.resetModules();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../src/assets/popup.html'), 'utf8');
  await import('../../src/popup.js');
  await vi.runAllTimersAsync();
  expect(document.querySelector('[name="requiredDailyProfit"]').value).toBe('60000');
});

test.each(['', '-1'])('invalid daily income %s retains the saved minimum', async (value) => {
  values.gwSettings = { requiredDailyProfit: 65000 };
  document.querySelector('[name="requiredDailyProfit"]').value = value;
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.requiredDailyProfit).toBe(65000);
});

test('night time update defaults on, persists disabling, and resets on', async () => {
  const checkbox = document.querySelector('[name="nightTimeUpdate"]');
  expect(checkbox.checked).toBe(true);
  checkbox.checked = false;
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.nightTimeUpdate).toBe(false);
  fireEvent.click(document.getElementById('reset'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.nightTimeUpdate).toBe(true);
  expect(checkbox.checked).toBe(true);
});

test('friends editor persists trimmed unique player names and restores them when reopened', async () => {
  const friends = document.querySelector('[name="friends"]');
  expect(friends.value).toBe('');
  friends.value = '  cyberkid  \nДоменатор\n\ncyberkid\nSeller With Spaces';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.friends).toEqual(['cyberkid', 'Доменатор', 'Seller With Spaces']);
  vi.resetModules();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../src/assets/popup.html'), 'utf8');
  await import('../../src/popup.js');
  await vi.runAllTimersAsync();
  expect(document.querySelector('[name="friends"]').value).toBe('cyberkid\nДоменатор\nSeller With Spaces');
});

test('friends list may be emptied and resets to the default', async () => {
  document.querySelector('[name="friends"]').value = '';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  const { mergeOverrides } = await import('js/settingsConfig');
  expect(mergeOverrides(values.gwSettings).friends).toEqual([]);
  fireEvent.click(document.getElementById('reset'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.friends).toEqual([]);
  expect(document.querySelector('[name="friends"]').value).toBe('');
});

test('content settings load the friends array and apply edits without reloading', async () => {
  values.gwSettings = { friends: ['cyberkid', 'Доменатор'] };
  let changed;
  chrome.storage.onChanged = { addListener: (handler) => { changed = handler; } };
  const { Settings } = await import('js/settings');
  await Settings.load();
  expect(Settings.friends).toEqual(['cyberkid', 'Доменатор']);
  changed({ gwSettings: { newValue: { friends: ['BSAU'] } } }, 'local');
  expect(Settings.friends).toEqual(['BSAU']);
});

test.each(['', '0', '-1', '1.5'])('invalid interval %s retains the previous saved interval', async (value) => {
  values.gwSettings = { shopBumpIntervalMinutes: 3 };
  document.querySelector('[name="shopBumpIntervalMinutes"]').value = value;
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.shopBumpIntervalMinutes).toBe(3);
});


test('manuflevel persists as one shared input and restores with its adjustment checkbox', async () => {
  const input = document.querySelector('[name="manuflevel"]');
  expect(document.querySelectorAll('[name="manuflevel"]')).toHaveLength(1);
  expect(input.value).toBe('0');
  input.value = '12';
  document.querySelector('[name="productionAdjust.manuflevel"]').checked = true;
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings).toMatchObject({ manuflevel: 12, productionAdjust: { manuflevel: true } });
  vi.resetModules();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../../src/assets/popup.html'), 'utf8');
  await import('../../src/popup.js');
  await vi.runAllTimersAsync();
  expect(document.querySelector('[name="manuflevel"]').value).toBe('12');
  expect(document.querySelector('[name="productionAdjust.manuflevel"]').checked).toBe(true);
  document.querySelector('[name="manuflevel"]').value = '-1';
  fireEvent.submit(document.getElementById('settings'));
  await vi.runAllTimersAsync();
  expect(values.gwSettings.manuflevel).toBe(12);
});
