import { beforeEach, afterEach, expect, test, vi } from 'vitest';
import { loadPage } from '../helpers/loadPage';
import { RealtyShopBump } from 'js/features/realtyShopBump';
import { RealtyProductionAdjust } from 'js/features/realtyProductionAdjust';

let send;
beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState({}, '', '/info.realty.php?id=1736883');
  loadPage('realty-shops');
  send = vi.fn(async () => ({ ok: true, running: false }));
  vi.stubGlobal('chrome', { runtime: {
    sendMessage: send, onMessage: { addListener: vi.fn() },
  }, storage: { onChanged: { addListener: vi.fn() } } });
});
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.useRealTimers();
  vi.unstubAllGlobals();
  history.replaceState({}, '', '/objectedit.php?id=100001');
});

test('places one production action immediately after continuously bump on the realty page', () => {
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  RealtyProductionAdjust.init();
  const continuous = document.querySelector('[data-test-continuously-bump]');
  const button = document.querySelector('[data-test-adjust-production]');
  expect(continuous.nextElementSibling).toBe(button);
  expect(button.textContent).toBe('adjust resources');
  expect(button.type).toBe('button');
  expect(document.querySelectorAll('[data-test-adjust-production]')).toHaveLength(1);
});

test('starts from the realty tab and shows batch progress through completion', async () => {
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  await vi.advanceTimersByTimeAsync(0);
  send.mockImplementation(async (message) => message.type === 'start-production-adjust'
    ? { ok: true, running: true, completed: 0, total: 3 }
    : { ok: true, running: false, completed: 3, total: 3 });
  const button = document.querySelector('[data-test-adjust-production]');
  await button.onclick();
  expect(send).toHaveBeenCalledWith({ type: 'start-production-adjust' });
  expect(button.disabled).toBe(true);
  expect(document.querySelector('[data-test-production-adjust-status]').textContent).toContain('0/3');
  await vi.advanceTimersByTimeAsync(1000);
  expect(button.disabled).toBe(false);
  expect(document.querySelector('[data-test-production-adjust-status]').textContent).toContain('Finished: 3/3');
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(false);
});

test('shows errors next to the page button and allows retrying', async () => {
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  await vi.advanceTimersByTimeAsync(0);
  send.mockResolvedValue({ ok: false, error: 'Select at least one resource or salary.' });
  const button = document.querySelector('[data-test-adjust-production]');
  await button.onclick();
  expect(button.disabled).toBe(false);
  expect(document.querySelector('[data-test-production-adjust-status]').textContent).toBe('Select at least one resource or salary.');
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(true);
});

test('does not add the production button to another player’s realty page', () => {
  document.querySelector('div > a[href="/info.php?id=1736883"] b').textContent = 'Other player';
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  expect(document.querySelector('[data-test-adjust-production]')).toBeNull();
});

test('shows skipped service properties with links and the reason for skipping', async () => {
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  await vi.advanceTimersByTimeAsync(0);
  send.mockResolvedValue({ running: false, completed: 1, total: 2, skipped: 1,
    skippedProperties: [{ id: '168985', name: 'Бар', reason: 'No production settings' }] });
  await document.querySelector('[data-test-adjust-production]').onclick();
  const skipped = document.querySelector('[data-test-production-adjust-skipped]');
  expect(skipped.querySelector('a').getAttribute('href')).toBe('/objectedit.php?id=168985');
  expect(skipped.textContent).toContain('No production settings');
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(false);
});

test('a refreshed page hides old completed results, skipped links, and the completion check', async () => {
  send.mockResolvedValue({ ok: true, running: false, completed: 33, total: 34, skipped: 1,
    skippedProperties: [{ id: '168985', reason: 'No production settings' }] });
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('[data-test-production-adjust-status]').textContent).toBe('');
  expect(document.querySelector('[data-test-production-adjust-skipped]').textContent).toBe('');
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(true);
  expect(document.querySelector('[data-test-adjust-production]').disabled).toBe(false);
});

test('a refreshed page resumes observing an active batch and shows a check when it finishes', async () => {
  send.mockResolvedValue({ ok: true, running: true, completed: 1, total: 3 });
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('[data-test-adjust-production]').disabled).toBe(true);
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(true);
  send.mockResolvedValue({ ok: true, running: false, completed: 3, total: 3 });
  await vi.advanceTimersByTimeAsync(1000);
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(false);
});

test('stop is available during a batch and shows a stopped result without a success check', async () => {
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  await vi.advanceTimersByTimeAsync(0);
  const stop = document.querySelector('[data-test-stop-production-adjust]');
  expect(stop.hidden).toBe(true);
  send.mockResolvedValue({ ok: true, running: true, completed: 1, total: 3 });
  await document.querySelector('[data-test-adjust-production]').onclick();
  expect(stop.hidden).toBe(false);
  expect(stop.disabled).toBe(false);
  send.mockResolvedValue({ ok: true, running: false, stopped: true, completed: 1, total: 3, unverifiedProperty: '185361' });
  await stop.onclick();
  expect(send).toHaveBeenCalledWith({ type: 'stop-production-adjust' });
  expect(stop.hidden).toBe(true);
  expect(document.querySelector('[data-test-adjust-production]').disabled).toBe(false);
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(true);
  expect(document.querySelector('[data-test-production-adjust-status]').textContent).toContain('Stopped: 1/3');
  expect(document.querySelector('[data-test-production-adjust-status]').textContent).toContain('#185361 was submitted but not verified');
});

test('failed properties show their stage and mismatched values, and retry targets only failures', async () => {
  RealtyShopBump.init();
  RealtyProductionAdjust.init();
  await vi.advanceTimersByTimeAsync(0);
  const failedProperties = [{ id: '185361', name: 'Factory', phase: 'verifying',
    reason: 'Some production settings were not saved.', details: [{ field: 'Salary ($/hour)', expected: 400, actual: '383' }] }];
  send.mockImplementation(async (message) => message.type === 'start-production-adjust'
    ? { ok: true, running: true, completed: 0, total: 2 }
    : { ok: true, running: false, completed: 1, total: 2, failed: 1, failedProperties });
  await document.querySelector('[data-test-adjust-production]').onclick();
  expect(document.querySelector('[data-test-retry-production-adjust]').hidden).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  const failures = document.querySelector('[data-test-production-adjust-failures]');
  expect(failures.hidden).toBe(false);
  expect(failures.querySelector('a').getAttribute('href')).toBe('/object.php?id=185361');
  expect(failures.textContent).toContain('Verifying saved values');
  expect(failures.textContent).toContain('Salary ($/hour): requested 400, returned 383');
  expect(document.querySelector('[data-test-production-adjust-status]').textContent).toContain('1 failed');
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(true);
  const retry = document.querySelector('[data-test-retry-production-adjust]');
  expect(retry.hidden).toBe(false);
  expect(retry.textContent).toBe('retry failed (1)');
  send.mockImplementation(async (message) => message.type === 'retry-production-adjust'
    ? { ok: true, running: true, completed: 0, total: 1 }
    : { ok: true, running: false, completed: 1, total: 1, failedProperties: [] });
  await retry.onclick();
  expect(send).toHaveBeenCalledWith({ type: 'retry-production-adjust' });
  expect(retry.disabled).toBe(true);
  expect(document.querySelector('[data-test-adjust-production]').disabled).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  expect(failures.hidden).toBe(true);
  expect(retry.hidden).toBe(true);
  expect(document.querySelector('[data-test-production-adjust-done]').hidden).toBe(false);
});
