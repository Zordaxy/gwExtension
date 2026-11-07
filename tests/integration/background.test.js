import { afterEach, beforeEach, expect, test, vi } from "vitest";

let listener;
let updateTab;
let updateWindow;
let created;
let completed;
let removed;
let removeTab;
let getFrame;
let session;
let notifyTab;
let createTab;
let alarm;
let navigationError;

const productionSender = { tab: { id: 202 }, url: 'https://www.gwars.io/objectedit.php?id=185368', frameId: 0, documentId: 'edit-1' };
const productionRealtySender = { url: 'https://www.gwars.io/info.realty.php?id=1736883', tab: { id: 101, windowId: 7 }, frameId: 0 };
async function productionMessage(message, sender = productionRealtySender) {
    let response;
    listener(message, sender, (result) => { response = result; });
    await vi.runAllTimersAsync();
    await vi.waitFor(() => expect(response).toBeDefined());
    return response;
}
function configureProduction(sectors = {}, sectorSalaries = {}, sectorSalaryEnabled = {}) {
    vi.useFakeTimers();
    chrome.tabs.get = vi.fn(async () => ({ id: 101, windowId: 7, url: 'https://www.gwars.io/info.realty.php' }));
    chrome.storage.local = { get: vi.fn(async () => ({ gwSettings: {
        resources: { steel: 20, uranium: 195, hours: 400 },
        productionAdjust: { steel: true, hours: true, uranium: false },
        sectorSalaries,
        sectorSalaryEnabled,
    } })) };
    notifyTab.mockImplementation(async (_id, message) => {
        if (message.type === 'production-registry') return { ids: ['185368', '185369'], sectors };
        if (message.type === 'inspect-production-adjust') return { ok: true, names: ['pricer[metal]', 'premium'] };
        return { ok: true };
    });
}

beforeEach(async () => {
    vi.resetModules();
    updateTab = vi.fn().mockResolvedValue({});
    updateWindow = vi.fn().mockResolvedValue({});
    removeTab = vi.fn().mockResolvedValue();
    notifyTab = vi.fn().mockResolvedValue({ ok: true });
    createTab = vi.fn().mockResolvedValue({ id: 202 });
    getFrame = vi.fn().mockResolvedValue({ url: "https://www.gwars.io/ops.php" });
    session = {};
    const alarms = new Map();
    vi.stubGlobal("chrome", {
        runtime: { getURL: (path) => `chrome-extension://test/${path}`,
            onMessage: { addListener: (callback) => { listener = callback; } } },
        tabs: { create: createTab, update: updateTab, remove: removeTab, sendMessage: notifyTab,
            onRemoved: { addListener: (callback) => { removed = callback; } } },
        windows: { update: updateWindow },
        webNavigation: {
            getFrame,
            onCreatedNavigationTarget: { addListener: (callback) => { created = callback; } },
            onCompleted: { addListener: (callback) => { completed = callback; } },
            onErrorOccurred: { addListener: (callback) => { navigationError = callback; } },
        },
        alarms: {
            create: vi.fn(async (name, options) => alarms.set(name, { scheduledTime: options.when ?? Date.now() + options.delayInMinutes * 60000 })),
            get: vi.fn(async (name) => alarms.get(name)),
            clear: vi.fn(async (name) => alarms.delete(name)),
            onAlarm: { addListener: (callback) => { alarm = callback; } } },
        storage: { session: {
            set: vi.fn(async (values) => Object.assign(session, values)),
            get: vi.fn(async (key) => ({ [key]: session[key] })),
            remove: vi.fn(async (key) => { delete session[key]; }),
        } },
    });
    await import("../../src/assets/background.js");
});

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test.each([
    ['default salary', {}, {}, {}, 400, 400],
    ['saved sector salaries', { 185368: 'North', 185369: 'South' }, { North: 380, South: 420 }, {}, 380, 420],
    ['the default salary for an unchecked sector', { 185368: 'North', 185369: 'South' },
        { North: 380, South: 420 }, { North: true, South: false }, 380, 400],
])('production batch uses %s for saving and verification', async (_label, sectors, sectorSalaries, enabled, firstSalary, secondSalary) => {
    configureProduction(sectors, sectorSalaries, enabled);
    expect((await productionMessage({ type: 'start-production-adjust', sourceTabId: 101 })).running).toBe(true);
    expect(createTab).toHaveBeenCalledOnce();
    expect(updateTab).toHaveBeenCalledWith(202, { url: 'https://www.gwars.io/objectedit.php?id=185368' });
    const beforeSubmit = Date.now();
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    expect(Date.now() - beforeSubmit).toBeGreaterThanOrEqual(2000);
    expect(Date.now() - beforeSubmit).toBeLessThan(2500);
    expect(notifyTab).toHaveBeenCalledWith(202, { type: 'apply-production-adjust', values: { steel: 20, premium: firstSalary } }, { documentId: 'edit-1' });
    expect(createTab).toHaveBeenCalledOnce();
    const beforeNext = Date.now();
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, documentId: 'saved-1' });
    expect(Date.now() - beforeNext).toBeGreaterThanOrEqual(2000);
    expect(createTab).toHaveBeenCalledTimes(2);
    expect(updateTab).toHaveBeenCalledWith(202, { url: 'https://www.gwars.io/objectedit.php?id=185369' });
    const secondSender = { ...productionSender, url: 'https://www.gwars.io/objectedit.php?id=185369', documentId: 'edit-2' };
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185369' }, secondSender);
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185369' }, { ...secondSender, documentId: 'saved-2' });
    expect(notifyTab).toHaveBeenCalledWith(202, { type: 'apply-production-adjust', values: { steel: 20, premium: secondSalary } }, { documentId: 'edit-2' });
    for (const [documentId, premium] of [['saved-1', firstSalary], ['saved-2', secondSalary]]) {
        expect(notifyTab).toHaveBeenCalledWith(202, {
            type: 'verify-production-adjust', values: { steel: 20, premium }, names: ['pricer[metal]', 'premium'],
        }, { documentId });
    }
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'apply-production-adjust')).toHaveLength(2);
    expect(await productionMessage({ type: 'production-adjust-status' })).toMatchObject({ running: false, completed: 2, total: 2 });
    expect(updateTab).toHaveBeenLastCalledWith(101, { active: true });
    expect(updateWindow).toHaveBeenLastCalledWith(7, { focused: true });
    expect(removeTab).not.toHaveBeenCalled();
});

test('overlapping readiness messages cannot submit twice or verify the original document', async () => {
    configureProduction();
    // Chrome storage returns independent snapshots, unlike the simple shared
    // object mocks. This reproduces two handlers reading the same loading phase.
    chrome.storage.session.get.mockImplementation(async (key) => structuredClone({ [key]: session[key] }));
    chrome.storage.session.set.mockImplementation(async (values) => Object.assign(session, structuredClone(values)));
    await productionMessage({ type: 'start-production-adjust', sourceTabId: 101 });
    const responses = [];
    listener({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender, (result) => responses.push(result));
    listener({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender, (result) => responses.push(result));
    await vi.runAllTimersAsync();
    expect(responses).toHaveLength(2);
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'apply-production-adjust')).toHaveLength(1);
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'verify-production-adjust')).toHaveLength(0);
    expect(session['production-price-adjustment']).toMatchObject({ completed: 0, phase: 'saving', submittedIds: ['185368'] });
    expect(createTab).toHaveBeenCalledOnce();
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, documentId: 'saved-1' });
    expect(createTab).toHaveBeenCalledTimes(2);
});

test('service properties are skipped and the batch continues to the next property without saving', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    notifyTab.mockResolvedValue({ ok: true, names: [], skipReason: 'No production settings', propertyName: 'Бар' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    expect(session['production-price-adjustment']).toMatchObject({ running: true, skipped: 1, completed: 0,
        propertyId: '185369', skippedProperties: [{ id: '185368', name: 'Бар', reason: 'No production settings' }] });
    expect(createTab).toHaveBeenCalledTimes(2);
    expect(notifyTab.mock.calls.some(([, message]) => message.type === 'apply-production-adjust')).toBe(false);
});

test('production batch records unavailable forms and moves on without submitting them', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust', sourceTabId: 101 });
    notifyTab.mockResolvedValue({ ok: false, error: 'Production settings unavailable' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    expect(session['production-price-adjustment']).toMatchObject({ running: true, completed: 0, propertyId: '185369',
        failedProperties: [{ id: '185368', phase: 'preparing', reason: 'Property #185368: Production settings unavailable' }] });
    expect(createTab).toHaveBeenCalledTimes(2);
    expect(notifyTab.mock.calls.some(([, message]) => message.type === 'apply-production-adjust')).toBe(false);
});

test('a legacy premium selection still supplies the shared salary before the popup is saved again', async () => {
    configureProduction();
    chrome.storage.local.get.mockResolvedValue({ gwSettings: {
        premium: 402, resources: { hours: 275 }, productionAdjust: { premium: true, hours: false },
    } });
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    expect(notifyTab).toHaveBeenCalledWith(202, { type: 'apply-production-adjust', values: { premium: 402 } }, { documentId: 'edit-1' });
});

test('a POST response without a property id is followed by one read-only edit navigation and verification', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    updateTab.mockClear();
    const responseSender = { ...productionSender, url: 'https://www.gwars.io/objectedit.php', documentId: 'post-result' };
    const beforeReload = Date.now();
    await productionMessage({ type: 'production-adjust-ready', propertyId: null }, responseSender);
    expect(Date.now() - beforeReload).toBeGreaterThanOrEqual(2000);
    expect(Date.now() - beforeReload).toBeLessThan(2500);
    expect(updateTab).toHaveBeenCalledWith(202, { url: 'https://www.gwars.io/objectedit.php?id=185368' });
    expect(session['production-price-adjustment']).toMatchObject({ phase: 'awaiting-verification', completed: 0 });
    expect(createTab).toHaveBeenCalledOnce();
    // Repeated readiness from the POST response cannot reopen or resubmit it.
    await productionMessage({ type: 'production-adjust-ready', propertyId: null }, responseSender);
    expect(updateTab.mock.calls.filter(([, options]) => options.url)).toHaveLength(1);
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, documentId: 'verified-get' });
    expect(session['production-price-adjustment']).toMatchObject({ completed: 1, propertyId: '185369' });
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'apply-production-adjust')).toHaveLength(1);
    expect(notifyTab).toHaveBeenCalledWith(202, {
        type: 'verify-production-adjust', values: { steel: 20, premium: 400 }, names: ['pricer[metal]', 'premium'],
    }, { documentId: 'verified-get' });
});

test('a failed save after the verification GET advances without resubmitting', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    await productionMessage({ type: 'production-adjust-ready', propertyId: null },
        { ...productionSender, url: 'https://www.gwars.io/objectedit.php', documentId: 'post-result' });
    notifyTab.mockResolvedValue({ ok: false });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, documentId: 'verified-get' });
    expect(session['production-price-adjustment']).toMatchObject({ running: true, completed: 0, propertyId: '185369',
        failedProperties: [{ id: '185368', phase: 'verifying' }] });
    expect(createTab).toHaveBeenCalledTimes(2);
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'apply-production-adjust')).toHaveLength(1);
});

test('a missing id before any submission remains an error', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: null }, productionSender);
    expect(session['production-price-adjustment']).toMatchObject({ running: true, completed: 0, propertyId: '185369',
        failedProperties: [{ id: '185368', phase: 'loading' }] });
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'apply-production-adjust')).toHaveLength(0);
});

test('unconfirmed production save is recorded as failed while the batch continues', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust', sourceTabId: 101 });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    notifyTab.mockResolvedValue({ ok: false });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, documentId: 'saved-1' });
    expect(session['production-price-adjustment']).toMatchObject({ running: true, completed: 0, propertyId: '185369',
        failedProperties: [{ id: '185368', phase: 'verifying' }] });
    expect(createTab).toHaveBeenCalledTimes(2);
});

test('only realty pages may start production batches and only the tracked tab may advance them', async () => {
    configureProduction();
    expect((await productionMessage({ type: 'start-production-adjust', sourceTabId: 101 }, productionSender)).ok).toBe(false);
    expect((await productionMessage({ type: 'start-production-adjust' }, { url: 'chrome-extension://test/popup.html' })).ok).toBe(false);
    expect(createTab).not.toHaveBeenCalled();
    // Caller-supplied tab ids cannot redirect focus or choose the registry.
    await productionMessage({ type: 'start-production-adjust', sourceTabId: 999 });
    expect(notifyTab).toHaveBeenCalledWith(101, { type: 'production-registry' });
    notifyTab.mockClear();
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, tab: { id: 999 } });
    expect(notifyTab).not.toHaveBeenCalled();
});

test('production timeout and a closed property tab fail only their own item and restore the source', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust', sourceTabId: 101 });
    await vi.advanceTimersByTimeAsync(60000);
    const expired = alarm({ name: 'production-price-adjustment' });
    await vi.runAllTimersAsync();
    await expired;
    expect(session['production-price-adjustment']).toMatchObject({ running: true, propertyId: '185369',
        failedProperties: [{ id: '185368', reason: 'Property update timed out.' }] });
    const closed = removed(202);
    await vi.runAllTimersAsync();
    await closed;
    expect(session['production-price-adjustment'].running).toBe(false);
    expect(session['production-price-adjustment'].failedProperties).toHaveLength(2);
    expect(updateTab).toHaveBeenLastCalledWith(101, { active: true });
});

test('finishes the full list after a verification failure and retries only failed ids with current settings', async () => {
    configureProduction();
    createTab.mockResolvedValueOnce({ id: 202 }).mockResolvedValueOnce({ id: 203 }).mockResolvedValueOnce({ id: 204 });
    const mismatch = { field: 'Salary ($/hour)', expected: 400, actual: '383' };
    notifyTab.mockImplementation(async (tabId, message) => {
        if (message.type === 'production-registry') return { ids: ['185368', '185369'] };
        if (message.type === 'inspect-production-adjust') return {
            ok: true, names: ['premium'], propertyName: `Property ${tabId}`,
        };
        if (message.type === 'verify-production-adjust' && tabId === 202) return {
            ok: false, error: 'Some production settings were not saved.', mismatches: [mismatch],
        };
        return { ok: true };
    });
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, documentId: 'saved-1' });
    const second = { ...productionSender, tab: { id: 203 }, url: 'https://www.gwars.io/objectedit.php?id=185369', documentId: 'edit-2' };
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185369' }, second);
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185369' }, { ...second, documentId: 'saved-2' });
    expect(await productionMessage({ type: 'production-adjust-status' })).toMatchObject({
        running: false, completed: 1, total: 2, failed: 1,
        failedProperties: [{ id: '185368', phase: 'verifying', name: 'Property 202', details: [mismatch] }],
    });
    const registryReads = notifyTab.mock.calls.filter(([, message]) => message.type === 'production-registry').length;
    chrome.storage.local.get.mockResolvedValue({ gwSettings: { resources: { hours: 450 }, productionAdjust: { hours: true } } });
    await productionMessage({ type: 'retry-production-adjust', ids: ['185369'] });
    expect(session['production-price-adjustment'].ids).toEqual(['185368']);
    expect(session['production-price-adjustment'].submittedIds).toEqual([]);
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'production-registry')).toHaveLength(registryReads);
    const retry = { ...productionSender, tab: { id: 204 }, documentId: 'retry-edit' };
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, retry);
    expect(notifyTab).toHaveBeenCalledWith(204, { type: 'apply-production-adjust', values: { premium: 450 } }, { documentId: 'retry-edit' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, { ...retry, documentId: 'retry-saved' });
    expect(await productionMessage({ type: 'production-adjust-status' })).toMatchObject({ running: false, completed: 1, total: 1, failed: 0 });
    expect((await productionMessage({ type: 'retry-production-adjust' })).error).toBe('There are no failed properties to retry.');
});

test('failure to open a property is collected and the next property is opened after the request gap', async () => {
    configureProduction();
    createTab.mockRejectedValueOnce(new Error('Could not create tab'));
    const startedAt = Date.now();
    const result = await productionMessage({ type: 'start-production-adjust' });
    expect(result).toMatchObject({ running: true, failed: 1, total: 2 });
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(4000);
    expect(session['production-price-adjustment']).toMatchObject({ propertyId: '185369',
        failedProperties: [{ id: '185368', phase: 'loading', reason: 'Could not open the property: Could not create tab' }] });
});

test('duplicate navigation failures and late messages do not fail the next property', async () => {
    configureProduction();
    chrome.storage.session.get.mockImplementation(async (key) => structuredClone({ [key]: session[key] }));
    chrome.storage.session.set.mockImplementation(async (values) => Object.assign(session, structuredClone(values)));
    createTab.mockResolvedValueOnce({ id: 202 }).mockResolvedValueOnce({ id: 203 });
    await productionMessage({ type: 'start-production-adjust' });
    const first = navigationError({ tabId: 202, frameId: 0 });
    const duplicate = navigationError({ tabId: 202, frameId: 0 });
    await vi.runAllTimersAsync();
    await first;
    await duplicate;
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    expect(session['production-price-adjustment']).toMatchObject({ running: true, propertyId: '185369', tabId: 203 });
    expect(session['production-price-adjustment'].failedProperties).toHaveLength(1);
    expect(createTab).toHaveBeenCalledTimes(2);
});

test('closing the source tab still stops the batch instead of opening unattended properties', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    await removed(101);
    expect(session['production-price-adjustment'].running).toBe(false);
    expect(createTab).toHaveBeenCalledOnce();
});

test('stop during the pre-save pause prevents submission and further property openings', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    listener({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(session['production-price-adjustment'].phase).toBe('preparing');
    const result = await productionMessage({ type: 'stop-production-adjust' });
    expect(result).toMatchObject({ running: false, stopped: true, completed: 0, failed: 0 });
    expect(createTab).toHaveBeenCalledOnce();
    expect(notifyTab.mock.calls.some(([, message]) => message.type === 'apply-production-adjust')).toBe(false);
});

test('stop after submission warns about the unverified property and ignores late save responses', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    const result = await productionMessage({ type: 'stop-production-adjust' });
    expect(result).toMatchObject({ running: false, stopped: true, unverifiedProperty: '185368' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: null },
        { ...productionSender, url: 'https://www.gwars.io/objectedit.php', documentId: 'late-result' });
    expect(createTab).toHaveBeenCalledOnce();
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'apply-production-adjust')).toHaveLength(1);
});

test('stop between properties preserves a confirmed save and prevents the next opening', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    listener({ type: 'production-adjust-ready', propertyId: '185368' }, { ...productionSender, documentId: 'saved-1' }, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    const result = await productionMessage({ type: 'stop-production-adjust' });
    expect(result).toMatchObject({ running: false, stopped: true, completed: 1 });
    expect(result.unverifiedProperty).toBeUndefined();
    expect(createTab).toHaveBeenCalledOnce();
});

test('another realty tab cannot stop a batch it does not own', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    const result = await productionMessage({ type: 'stop-production-adjust' }, { ...productionRealtySender, tab: { id: 999, windowId: 7 } });
    expect(result.ok).toBe(false);
    expect(session['production-price-adjustment'].running).toBe(true);
});

test('a game rejection from the POST response is preserved as the failure reason', async () => {
    configureProduction();
    await productionMessage({ type: 'start-production-adjust' });
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    const serverError = 'Извините, заработную плату можно изменять не чаще, чем раз в два часа.';
    await productionMessage({ type: 'production-adjust-ready', propertyId: null, serverError },
        { ...productionSender, url: 'https://www.gwars.io/objectedit.php', documentId: 'rejected-post' });
    expect(session['production-price-adjustment']).toMatchObject({ running: true, propertyId: '185369',
        failedProperties: [{ id: '185368', phase: 'saving', reason: `Game response: ${serverError}` }] });
    expect(notifyTab.mock.calls.filter(([, message]) => message.type === 'apply-production-adjust')).toHaveLength(1);
});

test("reactivates the sender's existing tab and window without navigating", async () => {
    const respond = vi.fn();
    expect(listener({ type: "reactivate-realty-tab", tabId: 999 },
        { tab: { id: 101, windowId: 7 } }, respond)).toBe(true);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: true }));
    expect(updateTab).toHaveBeenCalledExactlyOnceWith(101, { active: true });
    expect(updateWindow).toHaveBeenCalledExactlyOnceWith(7, { focused: true });
});

test("doesn't activate anything when the message has no sender tab", () => {
    const respond = vi.fn();
    listener({ type: "reactivate-realty-tab", tabId: 999 }, {}, respond);
    expect(updateTab).not.toHaveBeenCalled();
    expect(updateWindow).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith({ ok: false });
});

test("reports failure if the original tab has been closed", async () => {
    updateTab.mockRejectedValue(new Error("No tab"));
    const respond = vi.fn();
    listener({ type: "reactivate-realty-tab" }, { tab: { id: 101, windowId: 7 } }, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledWith({ ok: false }));
    expect(updateWindow).not.toHaveBeenCalled();
});

test.each([
    ["/ops.php", "7"], ["/questlog.php?id=100001", "7"],
    ["/ops.php", "2"], ["/questlog.php?id=100001", "2"],
])("equipment action returns to %s for set %s and keeps the action tab open", async (sourcePath, setId) => {
    getFrame.mockResolvedValue({ url: `https://www.gwars.io${sourcePath}` });
    updateTab.mockResolvedValue({ windowId: 7 });
    created({ url: `https://www.gwars.io/home.do.php?putset=${setId}`,
        sourceTabId: 101, sourceFrameId: 0, tabId: 202 });
    expect(removeTab).not.toHaveBeenCalled();
    expect(notifyTab).not.toHaveBeenCalled();
    // A redirect can land on another page; completion still belongs to this tab.
    await completed({ tabId: 202, frameId: 0, url: "https://www.gwars.io/home.php" });
    expect(updateTab).toHaveBeenCalledExactlyOnceWith(101, { active: true });
    expect(updateWindow).toHaveBeenCalledExactlyOnceWith(7, { focused: true });
    expect(removeTab).not.toHaveBeenCalled();
    expect(notifyTab).toHaveBeenCalledExactlyOnceWith(101, { type: "equipment-set-completed", setId });
    expect(notifyTab.mock.invocationCallOrder[0]).toBeGreaterThan(updateWindow.mock.invocationCallOrder[0]);
    expect(session).toEqual({});
});

test.each([
    ["https://www.gwars.io/home.do.php?putset=8", "https://www.gwars.io/ops.php"],
    ["https://www.gwars.io/object.php?id=202", "https://www.gwars.io/ops.php"],
    ["https://www.gwars.io/home.do.php?putset=7", "https://www.gwars.io/home.php"],
])("does not close unrelated navigation from %s", async (url, sourceUrl) => {
    getFrame.mockResolvedValue({ url: sourceUrl });
    created({ url, sourceTabId: 101, sourceFrameId: 0, tabId: 202 });
    await completed({ tabId: 202, frameId: 0 });
    expect(updateTab).not.toHaveBeenCalled();
    expect(removeTab).not.toHaveBeenCalled();
});

test("ignores subframe completion and clears tracking when the user closes a tab", async () => {
    session["quest-set-tab-202"] = { sourceTabId: 101 };
    await completed({ tabId: 202, frameId: 1 });
    expect(removeTab).not.toHaveBeenCalled();
    await removed(202);
    expect(session).toEqual({});
});

const realtySender = { url: 'https://www.gwars.io/info.realty.php?id=1736883',
    tab: { id: 101, windowId: 7 }, frameId: 0 };
const shopSender = { url: 'https://www.gwars.io/objectedit.php?id=118340',
    tab: { id: 202, windowId: 7 }, frameId: 0 };
async function shopMessage(message, sender = realtySender) {
    if (message.type === 'shop-bump-ready') message = { propertyId: '118340', ...message };
    const respond = vi.fn();
    listener(message, sender, respond);
    await vi.waitFor(() => expect(respond).toHaveBeenCalledOnce());
    return respond.mock.calls[0][0];
}

test('creates an inactive shop tab and runs the bump only after content-script readiness', async () => {
    expect(await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run-1' })).toEqual({ ok: true });
    expect(createTab).toHaveBeenCalledExactlyOnceWith({ url: 'about:blank', active: false, windowId: 7 });
    expect(updateTab).toHaveBeenCalledExactlyOnceWith(202, { url: 'https://www.gwars.io/objectedit.php?id=118340' });
    expect(notifyTab).not.toHaveBeenCalled();
    expect(updateWindow).not.toHaveBeenCalled();
    expect(session['active-shop-bump'].phase).toBe('loading');
    expect(await shopMessage({ type: 'open-shop-bump', propertyId: '101661', runId: 'run-2' })).toMatchObject({ ok: false });
    expect(createTab).toHaveBeenCalledOnce();
    await shopMessage({ type: 'shop-bump-ready', available: true, result: null }, shopSender);
    expect(notifyTab).toHaveBeenCalledExactlyOnceWith(202, { type: 'run-shop-bump' });
    expect(session['active-shop-bump'].phase).toBe('running');
    expect(removeTab).not.toHaveBeenCalled();
});

test('worker retains lookup and save counts when a shop times out after submitting', async () => {
    await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run-1' });
    await shopMessage({ type: 'shop-bump-ready', available: true }, shopSender);
    const stats = { fetched: 3, reused: 2, updates: 1 };
    await shopMessage({ type: 'shop-bump-stats', propertyId: '118340', stats }, shopSender);
    await alarm({ name: 'active-shop-bump' });
    expect(notifyTab).toHaveBeenLastCalledWith(101, {
        type: 'realty-shop-bump-result', runId: 'run-1', result: { ok: false, error: 'Shop update timed out', stats },
    });
});

test('worker passes the batch price cache to the shop and returns updated data to the parent', async () => {
    const priceCache = { 'G:hkmg36': { minPrice: 100000, seller: 'Competitor', isNoOffers: false } };
    await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run-1', priceCache });
    await shopMessage({ type: 'shop-bump-ready', available: true }, shopSender);
    expect(notifyTab).toHaveBeenCalledWith(202, { type: 'run-shop-bump', priceCache });
    const result = { ok: true, changes: [], priceCache };
    await shopMessage({ type: 'shop-bump-ready', available: true, result }, shopSender);
    expect(notifyTab).toHaveBeenLastCalledWith(101, { type: 'realty-shop-bump-result', runId: 'run-1', result });
    expect(session).toEqual({});
});

test('unchanged shop result closes the tab without a save navigation and permits the next shop', async () => {
    await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run-1' });
    await shopMessage({ type: 'shop-bump-ready', available: true }, shopSender);
    const result = { ok: true, changes: [] };
    await shopMessage({ type: 'shop-bump-ready', available: true, result }, shopSender);
    expect(removeTab).toHaveBeenCalledExactlyOnceWith(202);
    expect(notifyTab).toHaveBeenLastCalledWith(101, { type: 'realty-shop-bump-result', runId: 'run-1', result });
    expect(session).toEqual({});
    expect(await shopMessage({ type: 'open-shop-bump', propertyId: '101661', runId: 'run-2' })).toEqual({ ok: true });
});

test('waits for confirmed saved prices across a worker restart, closes the child, and returns changes', async () => {
    await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run-1' });
    await shopMessage({ type: 'shop-bump-ready', available: true }, shopSender);
    vi.resetModules();
    await import('../../src/assets/background.js');
    const result = { ok: true, changes: [{ item: 'Mask', from: 110000, to: 99990, seller: 'Competitor' }] };
    // The native form posts to /objectedit.php; its returned URL has no ?id.
    await shopMessage({ type: 'shop-bump-ready', available: true, result },
        { ...shopSender, url: 'https://www.gwars.io/objectedit.php' });
    expect(removeTab).toHaveBeenCalledExactlyOnceWith(202);
    expect(notifyTab).toHaveBeenLastCalledWith(101, { type: 'realty-shop-bump-result', runId: 'run-1', result });
    expect(notifyTab.mock.invocationCallOrder.at(-1)).toBeGreaterThan(removeTab.mock.invocationCallOrder[0]);
    expect(session).toEqual({});
    expect(await shopMessage({ type: 'open-shop-bump', propertyId: '101661', runId: 'run-2' })).toEqual({ ok: true });
});

test.each(['unavailable', 'unconfirmed', 'lookup', 'closed', 'timeout', 'navigation'])(
    'reports %s shop failure without hanging the queue', async (failure) => {
        await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run-1' });
        if (failure === 'unavailable') await shopMessage({ type: 'shop-bump-ready', available: false }, shopSender);
        if (failure === 'unconfirmed') {
            await shopMessage({ type: 'shop-bump-ready', available: true }, shopSender);
            await shopMessage({ type: 'shop-bump-ready', available: true, result: null }, shopSender);
        }
        if (failure === 'lookup') await shopMessage({ type: 'shop-bump-failed', error: 'Lookup failed' }, shopSender);
        if (failure === 'closed') await removed(202);
        if (failure === 'timeout') await alarm({ name: 'active-shop-bump' });
        if (failure === 'navigation') await navigationError({ tabId: 202, frameId: 0 });
        expect(notifyTab).toHaveBeenLastCalledWith(101, {
            type: 'realty-shop-bump-result', runId: 'run-1', result: { ok: false, error: expect.any(String) },
        });
        expect(session).toEqual({});
    }
);

test('ignores unrelated tabs and rejects arbitrary URLs or property ids', async () => {
    expect(await shopMessage({ type: 'open-shop-bump', propertyId: '../ops.php', runId: 'run' })).toMatchObject({ ok: false });
    expect(await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run' },
        { ...realtySender, url: 'https://example.com/info.realty.php' })).toMatchObject({ ok: false });
    expect(createTab).not.toHaveBeenCalled();
    await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run' });
    await shopMessage({ type: 'shop-bump-ready', available: true }, { ...shopSender, tab: { id: 999 } });
    expect(notifyTab).not.toHaveBeenCalled();
    expect(removeTab).not.toHaveBeenCalled();
});

test('relays item progress only from the running shop without completing or closing it', async () => {
    await shopMessage({ type: 'open-shop-bump', propertyId: '118340', runId: 'run-1' });
    const message = { type: 'shop-bump-progress', propertyId: '118340', progress: { checked: 3, total: 7 } };
    expect(await shopMessage(message, shopSender)).toEqual({ ok: false });
    await shopMessage({ type: 'shop-bump-ready', available: true }, shopSender);
    expect(await shopMessage(message, shopSender)).toEqual({ ok: true });
    expect(notifyTab).toHaveBeenLastCalledWith(101, {
        type: 'realty-shop-bump-progress', runId: 'run-1', progress: { checked: 3, total: 7 },
    });
    expect(removeTab).not.toHaveBeenCalled();
    expect(session['active-shop-bump'].phase).toBe('running');
    const calls = notifyTab.mock.calls.length;
    expect(await shopMessage({ ...message, propertyId: '999' }, shopSender)).toEqual({ ok: false });
    expect(await shopMessage({ ...message, progress: { checked: 8, total: 7 } }, shopSender)).toEqual({ ok: false });
    expect(notifyTab).toHaveBeenCalledTimes(calls);
});

test('continuous bump uses recurring alarms, survives worker restart, and can be stopped', async () => {
    vi.useFakeTimers();
    expect(await shopMessage({ type: 'start-continuous-shop-bump', minutes: 5, nightTimeUpdate: false })).toEqual({ ok: true, nextRunAt: expect.any(Number) });
    expect(chrome.alarms.create).toHaveBeenCalledWith('continuous-shop-bump-101', {
        delayInMinutes: expect.closeTo(5, 2), periodInMinutes: 5,
    });
    vi.resetModules();
    await import('../../src/assets/background.js');
    await alarm({ name: 'continuous-shop-bump-101' });
    expect(notifyTab).toHaveBeenCalledExactlyOnceWith(101, { type: 'continuous-shop-bump-tick', nextRunAt: expect.any(Number) });
    expect(await shopMessage({ type: 'start-continuous-shop-bump', minutes: 2, nightTimeUpdate: false })).toEqual({ ok: true, nextRunAt: expect.any(Number) });
    expect(chrome.alarms.create).toHaveBeenLastCalledWith('continuous-shop-bump-101', {
        delayInMinutes: expect.closeTo(2, 2), periodInMinutes: 2,
    });
    expect(await shopMessage({ type: 'stop-continuous-shop-bump' })).toEqual({ ok: true });
    expect(chrome.alarms.clear).toHaveBeenCalledWith('continuous-shop-bump-101');
    expect(session).toEqual({});
});

test.each([
    [14, 59, true, 5], [15, 0, true, 10], [20, 59, true, 10],
    [21, 0, true, 5], [16, 0, false, 5],
])('local time %s:%s with night mode %s schedules %s minutes', async (hour, minute, enabled, expected) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 4, hour, minute));
    const result = await shopMessage({ type: 'start-continuous-shop-bump', minutes: 5, nightTimeUpdate: enabled });
    expect(result.nextRunAt).toBe(session['continuous-shop-bump-101'].lastRunAt + expected * 60000);
    expect(chrome.alarms.create).toHaveBeenCalledWith('continuous-shop-bump-101', {
        delayInMinutes: expect.closeTo(expected, 2), periodInMinutes: expected,
    });
});

test.each([[14, 15, 10], [20, 21, 5]])('boundary at %s changes the pending interval without starting a run', async (hour, boundaryHour, minutes) => {
    vi.useFakeTimers();
    const startedAt = new Date(2026, 9, 4, hour, 58).getTime();
    vi.setSystemTime(startedAt);
    await shopMessage({ type: 'start-continuous-shop-bump', minutes: 5 });
    expect(session['continuous-shop-bump-101'].nightTimeUpdate).toBe(true);
    expect(chrome.alarms.create).toHaveBeenCalledWith('continuous-shop-bump-boundary-101', {
        when: new Date(2026, 9, 4, boundaryHour).getTime(),
    });
    vi.setSystemTime(new Date(2026, 9, 4, boundaryHour));
    await alarm({ name: 'continuous-shop-bump-boundary-101' });
    expect(notifyTab).toHaveBeenCalledExactlyOnceWith(101, {
        type: 'continuous-shop-bump-schedule', nextRunAt: startedAt + minutes * 60000,
    });
    expect(createTab).not.toHaveBeenCalled();
    vi.setSystemTime(startedAt + minutes * 60000);
    await alarm({ name: 'continuous-shop-bump-101' });
    expect(notifyTab).toHaveBeenLastCalledWith(101, {
        type: 'continuous-shop-bump-tick', nextRunAt: Date.now() + minutes * 60000,
    });
    await shopMessage({ type: 'stop-continuous-shop-bump' });
    expect(chrome.alarms.clear).toHaveBeenCalledWith('continuous-shop-bump-boundary-101');
});

test.each([0, -1, 1.5, NaN])('rejects invalid continuous interval %s', async (minutes) => {
    expect(await shopMessage({ type: 'start-continuous-shop-bump', minutes })).toMatchObject({ ok: false });
    expect(chrome.alarms.create).not.toHaveBeenCalled();
    expect(session).toEqual({});
});

test.each(['closed', 'unavailable', 'inactive'])('clears recurring alarms when the source is %s', async (state) => {
    await shopMessage({ type: 'start-continuous-shop-bump', minutes: 5 });
    if (state === 'closed') await removed(101);
    else {
        if (state === 'unavailable') notifyTab.mockRejectedValue(new Error('No receiver'));
        else notifyTab.mockResolvedValue({ ok: false });
        await alarm({ name: 'continuous-shop-bump-101' });
    }
    expect(chrome.alarms.clear).toHaveBeenCalledWith('continuous-shop-bump-101');
    expect(session).toEqual({});
});


test('production adjustment can apply only the saved manuflevel', async () => {
    configureProduction();
    chrome.storage.local.get.mockResolvedValue({ gwSettings: {
        manuflevel: 12, productionAdjust: { manuflevel: true },
    } });
    expect((await productionMessage({ type: 'start-production-adjust' })).running).toBe(true);
    await productionMessage({ type: 'production-adjust-ready', propertyId: '185368' }, productionSender);
    expect(notifyTab).toHaveBeenCalledWith(202, {
        type: 'apply-production-adjust', values: { manuflevel: 12 },
    }, { documentId: 'edit-1' });
});
