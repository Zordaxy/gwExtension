chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (['start-production-adjust', 'retry-production-adjust', 'stop-production-adjust', 'production-adjust-status', 'production-adjust-ready'].includes(message?.type)) {
        const operation = message.type === 'production-adjust-ready'
            ? queueProductionReady(message, sender)
            : ['production-adjust-status', 'stop-production-adjust'].includes(message.type) ? handleProductionAdjust(message, sender)
                : queueProductionTask(() => handleProductionAdjust(message, sender));
        operation.then(sendResponse,
            async (error) => {
                if (message.type === 'production-adjust-ready') await stopProductionAdjust(error.message);
                sendResponse({ ok: false, error: error.message });
            });
        return true;
    }
    if (['start-continuous-shop-bump', 'stop-continuous-shop-bump'].includes(message?.type)) {
        handleContinuousBump(message, sender).then(sendResponse,
            (error) => sendResponse({ ok: false, error: error.message }));
        return true;
    }
    if (['open-shop-bump', 'shop-bump-ready', 'shop-bump-failed', 'shop-bump-progress', 'shop-bump-stats'].includes(message?.type)) {
        handleShopBumpMessage(message, sender).then(sendResponse,
            (error) => sendResponse({ ok: false, error: error.message }));
        return true;
    }
    if (message?.type !== 'reactivate-realty-tab') {
        return;
    }
    if (!Number.isInteger(sender.tab?.id)) {
        sendResponse({ ok: false });
        return;
    }
    // Use the sender's tab, never a caller-supplied id. Changing activation
    // and window focus leaves the existing document and URL untouched.
    chrome.tabs.update(sender.tab.id, { active: true })
        .then(() => chrome.windows.update(sender.tab.windowId, { focused: true }))
        .then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
});

const questRegistrations = new Map();
const questKey = (tabId) => `quest-set-tab-${tabId}`;

chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
    const target = new URL(details.url);
    if (target.protocol !== 'https:' ||
        !(target.hostname === 'gwars.io' || target.hostname.endsWith('.gwars.io')) ||
        target.pathname !== '/home.do.php' || !['7', '2'].includes(target.searchParams.get('putset'))) {
        return;
    }
    const registration = (async () => {
        const source = await chrome.webNavigation.getFrame({
            tabId: details.sourceTabId, frameId: details.sourceFrameId,
        });
        if (!source?.url) return;
        const sourceUrl = new URL(source.url);
        if (sourceUrl.origin !== target.origin ||
            !['/ops.php', '/questlog.php'].includes(sourceUrl.pathname)) return;
        await chrome.storage.session.set({
            [questKey(details.tabId)]: {
                sourceTabId: details.sourceTabId, setId: target.searchParams.get('putset'),
            },
        });
    })();
    questRegistrations.set(details.tabId, registration);
    registration.catch((error) => console.error('Could not track quest-set tab', error))
        .finally(() => questRegistrations.delete(details.tabId));
});

chrome.webNavigation.onCompleted.addListener(async (details) => {
    if (details.frameId !== 0) return;
    const key = questKey(details.tabId);
    try {
        // Wait if a fast navigation completes while its source is being checked.
        await questRegistrations.get(details.tabId);
        const stored = await chrome.storage.session.get(key);
        const action = stored[key];
        if (!action) return;
        const sourceTab = await chrome.tabs.update(action.sourceTabId, { active: true });
        await chrome.windows.update(sourceTab.windowId, { focused: true });
        await chrome.tabs.sendMessage(action.sourceTabId, {
            type: 'equipment-set-completed', setId: action.setId,
        });
        await chrome.storage.session.remove(key);
    } catch (error) {
        console.error('Could not return from quest-set tab', error);
    }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
    const production = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
    if (production?.running && production.sourceTabId === tabId) {
        await stopProductionAdjust('A production adjustment tab was closed.');
    } else if (production?.running && production.tabId === tabId) {
        await queueProductionTask(() => failProductionProperty('Property tab was closed.', production));
    }
    await clearContinuousBump(tabId);
    await chrome.storage.session.remove(questKey(tabId));
    const { [shopBumpKey]: action } = await chrome.storage.session.get(shopBumpKey);
    if (action?.tabId === tabId) await finishShopBump(action, { ok: false, error: 'Shop tab was closed' });
    else if (action?.sourceTabId === tabId) {
        await chrome.storage.session.remove(shopBumpKey);
        await chrome.alarms.clear(shopBumpKey);
        await chrome.tabs.remove(action.tabId).catch(() => {});
    }
});

const shopBumpKey = 'active-shop-bump';
const continuousBumpKey = (tabId) => `continuous-shop-bump-${tabId}`;
const continuousBoundaryKey = (tabId) => `continuous-shop-bump-boundary-${tabId}`;
let openingShop = false;
const finishingShopTabs = new Set();
const gameUrl = (url) => {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' &&
            (parsed.hostname === 'gwars.io' || parsed.hostname.endsWith('.gwars.io')) ? parsed : null;
    } catch { return null; }
};

async function clearContinuousBump(tabId) {
    const key = continuousBumpKey(tabId);
    await chrome.storage.session.remove(key);
    await chrome.alarms.clear(key);
    await chrome.alarms.clear(continuousBoundaryKey(tabId));
}

async function scheduleContinuousBump(action) {
    const now = new Date();
    const hour = now.getHours();
    const minutes = action.nightTimeUpdate && hour >= 15 && hour < 21 ? action.minutes * 2 : action.minutes;
    const lastRunAt = Number.isFinite(action.lastRunAt) ? action.lastRunAt : now.getTime();
    const nextRunAt = Math.max(now.getTime() + 1, lastRunAt + minutes * 60000);
    await chrome.alarms.create(continuousBumpKey(action.sourceTabId), {
        delayInMinutes: (nextRunAt - now.getTime()) / 60000, periodInMinutes: minutes,
    });
    const boundaryKey = continuousBoundaryKey(action.sourceTabId);
    if (action.nightTimeUpdate) {
        const boundary = new Date(now);
        boundary.setHours(hour < 15 ? 15 : hour < 21 ? 21 : 15, 0, 0, 0);
        if (hour >= 21) boundary.setDate(boundary.getDate() + 1);
        await chrome.alarms.create(boundaryKey, { when: boundary.getTime() });
    } else await chrome.alarms.clear(boundaryKey);
    const alarm = await chrome.alarms.get(continuousBumpKey(action.sourceTabId));
    return alarm?.scheduledTime ?? nextRunAt;
}

async function handleContinuousBump(message, sender) {
    const source = gameUrl(sender.url || sender.tab?.url);
    if (!source || source.pathname !== '/info.realty.php' ||
        !Number.isInteger(sender.tab?.id) || (sender.frameId ?? 0) !== 0) {
        return { ok: false, error: 'Invalid continuous bump source' };
    }
    const key = continuousBumpKey(sender.tab.id);
    if (message.type === 'stop-continuous-shop-bump') {
        await clearContinuousBump(sender.tab.id);
    } else {
        if (!Number.isInteger(message.minutes) || message.minutes < 1) {
            return { ok: false, error: 'Bump interval must be a whole number of minutes, at least 1' };
        }
        const action = { sourceTabId: sender.tab.id, minutes: message.minutes,
            nightTimeUpdate: message.nightTimeUpdate !== false, lastRunAt: Date.now() };
        await chrome.storage.session.set({ [key]: action });
        // Chrome alarms keep working when the property-list tab is inactive.
        return { ok: true, nextRunAt: await scheduleContinuousBump(action) };
    }
    return { ok: true };
}

async function finishShopBump(action, result) {
    if (finishingShopTabs.has(action.tabId)) return;
    finishingShopTabs.add(action.tabId);
    try {
        const stored = await chrome.storage.session.get(shopBumpKey);
        if (stored[shopBumpKey]?.runId !== action.runId) return;
        await chrome.storage.session.remove(shopBumpKey);
        await chrome.alarms.clear(shopBumpKey);
        // Close only the background tab created for this action, before notifying
        // the source page that it may open the next property.
        await chrome.tabs.remove(action.tabId).catch(() => {});
        await chrome.tabs.sendMessage(action.sourceTabId, {
            type: 'realty-shop-bump-result', runId: action.runId,
            result: { ...result, ...(action.stats && !result.stats ? { stats: action.stats } : {}) },
        }).catch(() => {});
    } finally { finishingShopTabs.delete(action.tabId); }
}

async function handleShopBumpMessage(message, sender) {
    const source = gameUrl(sender.url || sender.tab?.url);
    if (!source || !Number.isInteger(sender.tab?.id) || (sender.frameId ?? 0) !== 0) {
        return { ok: false, error: 'Invalid shop action source' };
    }
    if (message.type === 'open-shop-bump') {
        const production = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
        if (production?.running || startingProductionAdjust) return { ok: false, error: 'Production prices are being adjusted' };
        if (source.pathname !== '/info.realty.php' || !/^\d+$/.test(message.propertyId) ||
            typeof message.runId !== 'string' || message.runId.length > 100) {
            return { ok: false, error: 'Invalid shop property' };
        }
        if (openingShop) return { ok: false, error: 'Another shop update is running' };
        openingShop = true;
        let tab;
        try {
            const stored = await chrome.storage.session.get(shopBumpKey);
            if (stored[shopBumpKey]) return { ok: false, error: 'Another shop update is running' };
            // Register the tab before navigating so a fast content script cannot
            // announce readiness before its ownership is recorded.
            tab = await chrome.tabs.create({ url: 'about:blank', active: false, windowId: sender.tab.windowId });
            const action = { tabId: tab.id, sourceTabId: sender.tab.id, origin: source.origin,
                propertyId: message.propertyId, runId: message.runId, phase: 'loading',
                ...(message.priceCache ? { priceCache: message.priceCache } : {}) };
            await chrome.storage.session.set({ [shopBumpKey]: action });
            await chrome.alarms.create(shopBumpKey, { delayInMinutes: 15 });
            await chrome.tabs.update(tab.id, { url: `${source.origin}/objectedit.php?id=${message.propertyId}` });
            return { ok: true };
        } catch (error) {
            if (tab) {
                await chrome.storage.session.remove(shopBumpKey);
                await chrome.alarms.clear(shopBumpKey);
                await chrome.tabs.remove(tab.id).catch(() => {});
            }
            throw error;
        } finally { openingShop = false; }
    }
    const { [shopBumpKey]: action } = await chrome.storage.session.get(shopBumpKey);
    if (!action || action.tabId !== sender.tab.id || action.origin !== source.origin) return { ok: false };
    if (['shop-bump-progress', 'shop-bump-stats'].includes(message.type) && message.stats &&
        action.phase === 'running' && message.propertyId === action.propertyId &&
        ['fetched', 'reused', 'updates'].every((key) => Number.isInteger(message.stats[key]) && message.stats[key] >= 0)) {
        action.stats = message.stats;
        await chrome.storage.session.set({ [shopBumpKey]: action });
    }
    if (message.type === 'shop-bump-stats') return { ok: true };
    if (message.type === 'shop-bump-progress') {
        const { checked, total } = message.progress || {};
        if (action.phase !== 'running' || message.propertyId !== action.propertyId ||
            !Number.isInteger(checked) || !Number.isInteger(total) || checked < 0 || total < checked) {
            return { ok: false };
        }
        await chrome.tabs.sendMessage(action.sourceTabId, {
            type: 'realty-shop-bump-progress', runId: action.runId, progress: { checked, total },
        }).catch(() => {});
        return { ok: true };
    }
    if (message.type === 'shop-bump-failed') {
        await finishShopBump(action, { ok: false, error: message.error || 'Shop update failed',
            ...(message.stats ? { stats: message.stats } : {}),
            ...(message.priceCache ? { priceCache: message.priceCache } : {}) });
        return { ok: true };
    }
    if (action.phase === 'running') {
        const sameShop = source.pathname === '/objectedit.php' && message.propertyId === action.propertyId;
        await finishShopBump(action, sameShop && message.result ? message.result :
            { ok: false, error: 'The shop save could not be confirmed' });
    } else if (!message.available || source.pathname !== '/objectedit.php' ||
        message.propertyId !== action.propertyId) {
        await finishShopBump(action, { ok: false, error: 'Bump prices is unavailable on this page' });
    } else {
        action.phase = 'running';
        await chrome.storage.session.set({ [shopBumpKey]: action });
        try {
            const started = await chrome.tabs.sendMessage(action.tabId, { type: 'run-shop-bump',
                ...(action.priceCache ? { priceCache: action.priceCache } : {}) });
            if (!started?.ok) throw new Error(started?.error || 'Could not start shop update');
        } catch (error) {
            await finishShopBump(action, { ok: false, error: error.message });
        }
    }
    return { ok: true };
}

chrome.alarms?.onAlarm.addListener(async (alarm) => {
    if (alarm.name === productionAdjustKey) {
        const action = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
        if (action?.running && Date.now() >= action.timeoutAt) {
            await queueProductionTask(() => failProductionProperty('Property update timed out.', action));
        }
        return;
    }
    if (alarm.name.startsWith('continuous-shop-bump-')) {
        const boundary = alarm.name.startsWith('continuous-shop-bump-boundary-');
        const key = boundary ? alarm.name.replace('continuous-shop-bump-boundary-', 'continuous-shop-bump-') : alarm.name;
        const stored = await chrome.storage.session.get(key);
        const action = stored[key];
        if (!action) {
            await chrome.alarms.clear(alarm.name);
            return;
        }
        try {
            if (!boundary) {
                action.lastRunAt = Date.now();
                await chrome.storage.session.set({ [key]: action });
            }
            const nextRunAt = await scheduleContinuousBump(action);
            const response = await chrome.tabs.sendMessage(action.sourceTabId, {
                type: boundary ? 'continuous-shop-bump-schedule' : 'continuous-shop-bump-tick', nextRunAt,
            });
            if (!response?.ok) await clearContinuousBump(action.sourceTabId);
        } catch {
            await clearContinuousBump(action.sourceTabId);
        }
        return;
    }
    if (alarm.name !== shopBumpKey) return;
    const { [shopBumpKey]: action } = await chrome.storage.session.get(shopBumpKey);
    if (action) await finishShopBump(action, { ok: false, error: 'Shop update timed out' });
});

chrome.webNavigation.onErrorOccurred?.addListener(async (details) => {
    if (details.frameId !== 0) return;
    const production = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
    if (production?.running && production.tabId === details.tabId) {
        await queueProductionTask(() => failProductionProperty('Could not load the property page.', production));
    }
    const { [shopBumpKey]: action } = await chrome.storage.session.get(shopBumpKey);
    if (action?.tabId === details.tabId) await finishShopBump(action, { ok: false, error: 'Could not load the shop page' });
});

// The worker owns the batch so closing the popup does not interrupt a save.
const productionAdjustKey = 'production-price-adjustment';
const productionStopKey = 'production-price-adjustment-stop';
const productionDelay = (milliseconds = 2000) => new Promise((resolve) => setTimeout(resolve, milliseconds));
let productionQueue = Promise.resolve();
function queueProductionTask(task) {
    const operation = productionQueue.catch(() => {}).then(task);
    productionQueue = operation;
    return operation;
}
function queueProductionReady(message, sender) {
    return queueProductionTask(async () => {
        const stored = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
        const expected = stored && { running: stored.running, runId: stored.runId, propertyId: stored.propertyId, tabId: stored.tabId };
        try { return await handleProductionAdjust(message, sender); }
        catch (error) {
            if (error.productionStopped) {
                await stopProductionAdjust(null, true);
                return { ok: true };
            }
            if (expected?.running && expected.tabId === sender.tab?.id) {
                await failProductionProperty(error.message, expected, error.productionDetails);
                return { ok: false, error: error.message };
            }
            throw error;
        }
    });
}
let startingProductionAdjust = false;
const productionStatus = (action) => action ? {
    ok: !action.error, running: action.running, completed: action.completed,
    total: action.ids.length, skipped: action.skipped, error: action.error,
    skippedProperties: action.skippedProperties || [],
    failed: (action.failedProperties || []).length,
    failedProperties: action.failedProperties || [],
    stopped: !!action.stopped,
    unverifiedProperty: action.unverifiedProperty,
} : { ok: true, running: false };

async function restoreProductionSource(action) {
    await chrome.tabs.update(action.sourceTabId, { active: true });
    await chrome.windows.update(action.windowId, { focused: true });
}

async function stopProductionAdjust(error, stopped = false) {
    const action = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
    if (!action?.running) return;
    action.running = false;
    action.error = stopped ? undefined : error;
    action.stopped = stopped;
    if (stopped && ['saving', 'reloading', 'awaiting-verification', 'verifying'].includes(action.phase) &&
        action.submittedIds?.includes(action.propertyId)) {
        action.unverifiedProperty = action.propertyId;
    }
    await chrome.storage.session.set({ [productionAdjustKey]: action });
    await chrome.alarms.clear(productionAdjustKey);
    await restoreProductionSource(action).catch(() => {});
}

function recordProductionFailure(action, reason, details = []) {
    action.failedProperties = [...(action.failedProperties || []), {
        id: action.propertyId, name: action.propertyName || '', phase: action.phase,
        reason, details,
    }];
    action.index++;
    action.tabId = null;
    action.phase = 'advancing';
}

async function failProductionProperty(reason, expected, details) {
    const action = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
    // A late event from the last property must not fail the next property.
    if (!action?.running || action.runId !== expected.runId || action.propertyId !== expected.propertyId ||
        action.tabId !== expected.tabId) return;
    recordProductionFailure(action, reason, details);
    await chrome.storage.session.set({ [productionAdjustKey]: action });
    await chrome.alarms.clear(productionAdjustKey);
    try { await nextProductionProperty(action); }
    catch (error) { await stopProductionAdjust(error.message, !!error.productionStopped); }
}

async function nextProductionProperty(action) {
    if (action.index > 0) action.phase = 'advancing';
    await chrome.storage.session.set({ [productionAdjustKey]: action });
    await restoreProductionSource(action);
    while (action.index < action.ids.length) {
        // Space navigation from the previous property's save/verification.
        await productionDelay();
        await requireProductionRun(action);
        action.tabId = null;
        action.phase = 'loading';
        action.propertyId = action.ids[action.index];
        action.propertyName = '';
        action.names = [];
        action.documentId = null;
        action.saveResponseDocumentId = null;
        try {
            const tab = await chrome.tabs.create({ url: 'about:blank', active: false, windowId: action.windowId });
            action.tabId = tab.id;
            action.timeoutAt = Date.now() + 60000;
            await chrome.storage.session.set({ [productionAdjustKey]: action });
            await chrome.alarms.create(productionAdjustKey, { when: action.timeoutAt });
            await chrome.tabs.update(tab.id, { url: `${action.origin}/objectedit.php?id=${action.propertyId}` });
        } catch (error) {
            recordProductionFailure(action, `Could not open the property: ${error.message}`);
            await chrome.storage.session.set({ [productionAdjustKey]: action });
            await chrome.alarms.clear(productionAdjustKey);
            continue;
        }
        await restoreProductionSource(action);
        return;
    }
    action.running = false;
    await chrome.storage.session.set({ [productionAdjustKey]: action });
    await chrome.alarms.clear(productionAdjustKey);
}

async function requireProductionRun(action) {
    const current = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
    const stopRunId = (await chrome.storage.session.get(productionStopKey))[productionStopKey];
    if (!current?.running || current.runId !== action.runId || stopRunId === action.runId) {
        const error = new Error('Production adjustment stopped.');
        error.productionStopped = current?.stopped || stopRunId === action.runId;
        throw error;
    }
}

async function handleProductionAdjust(message, sender) {
    const sourcePage = gameUrl(sender.url || sender.tab?.url);
    const fromRealty = sourcePage?.pathname === '/info.realty.php' &&
        Number.isInteger(sender.tab?.id) && (sender.frameId ?? 0) === 0;
    if (message.type === 'stop-production-adjust') {
        if (!fromRealty) return { ok: false, error: 'Stop production adjustment from the realty page.' };
        const action = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
        if (!action || action.sourceTabId !== sender.tab.id) return { ok: false, error: 'No production batch belongs to this page.' };
        if (!action.running) return productionStatus(action);
        // Store the stop request outside the action snapshot, so an in-flight
        // handler cannot overwrite it while finishing a storage update.
        await chrome.storage.session.set({ [productionStopKey]: action.runId });
        return queueProductionTask(async () => {
            const current = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
            if (current?.runId === action.runId) await stopProductionAdjust(null, true);
            return productionStatus((await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey]);
        });
    }
    if (message.type === 'production-adjust-status') {
        if (!fromRealty) return { ok: false };
        const action = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
        return productionStatus(action?.sourceTabId === sender.tab.id ? action : null);
    }
    if (message.type === 'start-production-adjust' || message.type === 'retry-production-adjust') {
        if (!fromRealty) return { ok: false, error: 'Start production adjustment from the realty page.' };
        if (startingProductionAdjust) return { ok: false, error: 'A production adjustment is already running.' };
        startingProductionAdjust = true;
        try {
            const previous = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
            if (previous?.running) return productionStatus(previous);
            if (openingShop || (await chrome.storage.session.get(shopBumpKey))[shopBumpKey]) {
                return { ok: false, error: 'A shop update is running. Wait for it to finish first.' };
            }
            const tab = sender.tab;
            const source = sourcePage;
            const retry = message.type === 'retry-production-adjust';
            let candidates;
            let sectors;
            if (retry) {
                if (previous?.sourceTabId !== tab.id || previous?.origin !== source.origin) {
                    return { ok: false, error: 'No failed properties from this realty page.' };
                }
                candidates = (previous.failedProperties || []).map(({ id }) => id);
                sectors = previous.sectors || {};
            } else {
                const registry = await chrome.tabs.sendMessage(tab.id, { type: 'production-registry' });
                if (registry?.error) return { ok: false, error: registry.error };
                candidates = registry?.ids || [];
                sectors = registry?.sectors || {};
            }
            const ids = [...new Set(candidates.filter((id) => typeof id === 'string' && /^\d+$/.test(id)))];
            if (retry && !ids.length) return { ok: false, error: 'There are no failed properties to retry.' };
            if (!ids.length) return { ok: false, error: 'No registered production properties. Refresh properties on the realty page first.' };
            const { gwSettings = {} } = await chrome.storage.local.get('gwSettings');
            const values = {};
            const resources = ['hours', 'uranium', 'ganjium', 'steel', 'aluminium', 'solomka', 'weed', 'boxites', 'oil', 'seaweed', 'plastic', 'rubber', 'battery'];
            for (const key of resources) {
                // Accept the old salary keys until settings are saved again.
                const selected = key === 'hours'
                    ? (gwSettings.productionAdjust?.premium ?? gwSettings.productionAdjust?.hours)
                    : gwSettings.productionAdjust?.[key];
                if (selected !== true) continue;
                const value = key === 'hours' ? (gwSettings.premium ?? gwSettings.resources?.hours) : gwSettings.resources?.[key];
                if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
                    (key === 'hours' && (!Number.isInteger(value) || value < 200))) {
                    return { ok: false, error: `Invalid saved value for ${key}.` };
                }
                values[key === 'hours' ? 'premium' : key] = value;
            }
            if (gwSettings.productionAdjust?.manuflevel === true) {
                const value = gwSettings.manuflevel;
                if (!Number.isInteger(value) || value < 0) {
                    return { ok: false, error: 'Invalid saved value for manuflevel.' };
                }
                values.manuflevel = value;
            }
            if (!Object.keys(values).length) return { ok: false, error: 'Select at least one resource, salary, or production level.' };
            const salaries = {};
            if (values.premium !== undefined) {
                const sectorSalaries = gwSettings.sectorSalaries || {};
                for (const id of ids) {
                    const sector = sectors[id];
                    if (!sector || !Object.hasOwn(sectorSalaries, sector)) continue;
                    if (gwSettings.sectorSalaryEnabled?.[sector] === false) continue;
                    const salary = sectorSalaries[sector];
                    if (!Number.isInteger(salary) || salary < 200) {
                        return { ok: false, error: `Invalid saved salary for ${sector}.` };
                    }
                    salaries[id] = salary;
                }
            }
            const action = { running: true, runId: crypto.randomUUID(), sourceTabId: tab.id, windowId: tab.windowId,
                origin: source.origin, ids, values, sectors, salaries, index: 0, completed: 0, skipped: 0,
                submittedIds: [], skippedProperties: [], failedProperties: [] };
            await chrome.storage.session.set({ [productionAdjustKey]: action });
            try { await nextProductionProperty(action); }
            catch (error) {
                await stopProductionAdjust(error.message, !!error.productionStopped);
                if (!error.productionStopped) throw error;
            }
            return productionStatus(action);
        } finally { startingProductionAdjust = false; }
    }
    const action = (await chrome.storage.session.get(productionAdjustKey))[productionAdjustKey];
    const source = gameUrl(sender.url || sender.tab?.url);
    if (!action?.running || action.tabId !== sender.tab?.id || (sender.frameId ?? 0) !== 0) return { ok: false };
    if (sender.documentId && sender.documentId === action.saveResponseDocumentId) return { ok: true };
    if (['saving', 'awaiting-verification'].includes(action.phase) && source?.origin === action.origin && source.pathname === '/objectedit.php' &&
        sender.documentId && sender.documentId !== action.documentId && typeof message.serverError === 'string' && message.serverError) {
        throw new Error(`Game response: ${message.serverError.slice(0, 400)}`);
    }
    if (action.phase === 'saving' && source?.origin === action.origin && source.pathname === '/objectedit.php' &&
        !message.propertyId && sender.documentId && sender.documentId !== action.documentId) {
        // Some POST responses contain only a status message and no property ID
        // or form. Reload the known edit URL with GET, never repeat the POST.
        action.phase = 'reloading';
        action.saveResponseDocumentId = sender.documentId;
        await chrome.storage.session.set({ [productionAdjustKey]: action });
        await productionDelay();
        await requireProductionRun(action);
        action.phase = 'awaiting-verification';
        await chrome.storage.session.set({ [productionAdjustKey]: action });
        await chrome.tabs.update(action.tabId, { url: `${action.origin}/objectedit.php?id=${action.propertyId}` });
        await restoreProductionSource(action);
        return { ok: true };
    }
    if (!source || source.origin !== action.origin || source.pathname !== '/objectedit.php' || message.propertyId !== action.propertyId) {
        throw new Error(`Unexpected page ${source?.origin || '(unknown origin)'}${source?.pathname || ''} ` +
            `(page property ID: ${message.propertyId || 'missing'}).`);
    }
    const salary = action.salaries?.[action.propertyId];
    const values = salary === undefined ? action.values : { ...action.values, premium: salary };
    if (action.phase === 'loading') {
        if (!sender.documentId) throw new Error('Could not identify the production page document.');
        action.documentId = sender.documentId;
        // Inspect the exact production form before committing to a submission.
        action.phase = 'preparing';
        await chrome.storage.session.set({ [productionAdjustKey]: action });
        const inspection = await chrome.tabs.sendMessage(action.tabId, {
            type: 'inspect-production-adjust', propertyId: action.propertyId, values,
        }, { documentId: action.documentId });
        action.propertyName = inspection?.propertyName || '';
        await chrome.storage.session.set({ [productionAdjustKey]: action });
        if (!inspection?.ok) throw new Error(`Property #${action.propertyId}: ${inspection?.error || 'Production settings unavailable. Shops are not updated.'}`);
        if (!inspection.names.length) {
            // Service properties have no production form; others may not use
            // any selected resource. Neither requires a save.
            action.index++;
            action.skipped++;
            action.skippedProperties = [...(action.skippedProperties || []), {
                id: action.propertyId, name: inspection.propertyName,
                reason: inspection.skipReason || 'No selected fields',
            }];
            await nextProductionProperty(action);
            return { ok: true };
        }
        action.names = inspection.names;
        // Keep the required request gap between opening the edit page and saving.
        await productionDelay();
        await requireProductionRun(action);
        if (action.submittedIds?.includes(action.propertyId)) {
            throw new Error('This property has already been submitted in this batch.');
        }
        action.submittedIds = [...(action.submittedIds || []), action.propertyId];
        action.phase = 'saving';
        await chrome.storage.session.set({ [productionAdjustKey]: action });
        const result = await chrome.tabs.sendMessage(action.tabId,
            { type: 'apply-production-adjust', values }, { documentId: action.documentId });
        if (!result?.ok) throw new Error(result?.error || 'Could not submit production settings.');
    } else if (action.phase === 'saving' || action.phase === 'awaiting-verification') {
        // Repeated readiness from the original document is not a save result.
        if (!sender.documentId || sender.documentId === action.documentId) return { ok: true };
        action.phase = 'verifying';
        await chrome.storage.session.set({ [productionAdjustKey]: action });
        const result = await chrome.tabs.sendMessage(action.tabId, {
            type: 'verify-production-adjust', values, names: action.names,
        }, { documentId: sender.documentId });
        if (!result?.ok) {
            const error = new Error(result?.error || 'Saved values do not match the requested settings.');
            error.productionDetails = result?.mismatches || [];
            throw error;
        }
        action.completed++;
        action.index++;
        await nextProductionProperty(action);
    }
    return { ok: true };
}
