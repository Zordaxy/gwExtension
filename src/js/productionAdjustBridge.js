import { Storage } from './storage';
import { RESOURCE_PAGE_CODES } from './settingsConfig';
import { PropertyInfo } from './propertyInfo';

const bridgeKey = Symbol.for('gw.productionAdjustBridge');

export function productionResponseError(doc) {
  // An edit form contains instructions (including the salary cooldown), not
  // necessarily an error. Read status-only responses before the worker reloads.
  const hasProductionForm = !!productionSave(doc);
  const errorPattern = /^(?:Извините[,!]?|Ошибка\s*:|Доступ запрещ[её]н)/i;
  for (const banner of doc.querySelectorAll('[role="alert"], .error, .red, font[color]')) {
    const message = banner.textContent.replace(/\s+/g, ' ').trim();
    if (errorPattern.test(message)) return message.slice(0, 400);
  }
  const copy = doc.body?.cloneNode(true);
  copy?.querySelectorAll('script, style, noscript').forEach((node) => node.remove());
  const text = (copy?.textContent || '').replace(/\s+/g, ' ').trim();
  const message = text.match(/(?:Извините[,!]?|Ошибка\s*:|Доступ запрещ[её]н)[\s\S]{0,400}/i)?.[0];
  if (message && !hasProductionForm) return message;
  // A server can return only a literal alert followed by a redirect. Never
  // execute page code or inspect general scripts defining unrelated alerts.
  for (const script of doc.scripts) {
    const alert = script.textContent.match(/^\s*(?:window\.)?alert\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1\s*\)\s*;?\s*(?:(?:window\.)?(?:location|history)\b[\s\S]*)?$/);
    if (alert) return alert[2].replace(/\\[nr]/g, ' ').replace(/\\(['"\\])/g, '$1').slice(0, 400);
  }
  return null;
}

function productionSave(doc) {
  return [...doc.querySelectorAll('input[type="submit"], button[type="submit"], button:not([type])')]
    .find((button) => (button.value || button.textContent).replace(/\s+/g, ' ').trim() === 'Сохранить настройки производства');
}

export function productionPropertyId(doc, url) {
  const queryId = new URL(url).searchParams.get('id');
  const formId = productionSave(doc)?.form?.querySelector('input[name="id"]')?.value;
  const titleId = doc.title.match(/Управление объектом\s*#(\d+)/)?.[1];
  // A POST response may have no ?id. Other forms can have unrelated hidden
  // id fields; only the production form or property title identifies it.
  return queryId || formId || titleId || null;
}

export function productionFields(doc, values) {
  const save = productionSave(doc);
  const form = save?.form;
  if (!form) throw new Error('Production settings are unavailable; this property was not saved.');
  const fields = [...form.querySelectorAll('input[name^="pricer["], input[name="premium"], input[name="manuflevel"]')]
    .map((input) => {
      const code = input.name.startsWith('pricer[') ? input.name.slice(7, -1) : input.name;
      const key = RESOURCE_PAGE_CODES[code] || code;
      return { input, value: values[key] };
    }).filter(({ value }) => value !== undefined);
  return { save, form, fields };
}

export const ProductionAdjustBridge = {
  init() {
    if (!globalThis.chrome?.runtime?.onMessage) return;
    if (document[bridgeKey]) return;
    const state = document[bridgeKey] = { submitted: false };
    chrome.runtime.onMessage.addListener((message, _sender, respond) => {
      if (message?.type === 'production-registry') {
        const saved = Storage.getProductionProperties();
        const properties = saved ?? (!message.cachedOnly && location.pathname === '/info.realty.php'
          ? PropertyInfo.productionProperties(document) : null);
        if (!properties) {
          respond({ error: 'No saved production properties. Use refresh properties on your realty page.' });
          return;
        }
        const entries = properties.filter(([id]) => /^\d+$/.test(id));
        respond({
          ids: entries.map(([id]) => id),
          sectors: Object.fromEntries(entries.filter(([, , sector]) => sector).map(([id, , sector]) => [id, sector])),
        });
      }
      if (message?.type === 'inspect-production-adjust') {
        try {
          // Refresh includes service properties too (e.g. bars). They have an
          // edit page but no production form; do not abort the entire batch.
          const editId = document.title.match(/Управление объектом\s*#(\d+)/)?.[1];
          if (!productionSave(document) && editId === message.propertyId &&
              [...document.forms].some((form) => new URL(form.action).pathname === '/objectedit.php' &&
                form.querySelector('input[name="id"]')?.value === message.propertyId)) {
            respond({ ok: true, names: [], skipReason: 'No production settings', propertyName: document.title });
            return;
          }
          const { form, fields } = productionFields(document, message.values);
          if (form.querySelector('input[name="id"]')?.value !== message.propertyId ||
              new URL(form.action).origin !== location.origin ||
              new URL(form.action).pathname !== '/objectedit.php' || form.method !== 'post') {
            throw new Error('Unexpected production form.');
          }
          respond({ ok: true, names: fields.map(({ input }) => input.name), propertyName: document.title });
        } catch (error) { respond({ ok: false, error: error.message }); }
      }
      if (message?.type === 'verify-production-adjust') {
        try {
          const { fields } = productionFields(document, message.values);
          if (!message.names.length) throw new Error('No submitted fields were recorded for verification.');
          const mismatches = message.names.flatMap((name) => {
            const field = fields.find(({ input }) => input.name === name);
            if (field && field.input.value.trim() !== '' && Number(field.input.value) === Number(field.value)) return [];
            const code = name.match(/^pricer\[(.+)\]$/)?.[1] || name;
            const key = RESOURCE_PAGE_CODES[code] || code;
            return [{ field: name === 'premium' ? 'Salary ($/hour)' : key || name,
              expected: name === 'premium' ? message.values.premium : message.values[key],
              actual: field?.input.value ?? null }];
          });
          respond(mismatches.length ? { ok: false, error: 'Some production settings were not saved.', mismatches } : { ok: true });
        } catch (error) { respond({ ok: false, error: error.message }); }
      }
      if (message?.type === 'apply-production-adjust') {
        if (state.submitted) { respond({ ok: true, alreadySubmitted: true }); return; }
        try {
          const { form, save, fields } = productionFields(document, message.values);
          if (!fields.length) { respond({ ok: true, skipped: true }); return; }
          fields.forEach(({ input, value }) => {
            input.value = value;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
          });
          if (!form.checkValidity()) throw new Error('Production form validation failed.');
          state.submitted = true;
          form.requestSubmit(save);
          respond({ ok: true, names: fields.map(({ input }) => input.name) });
        } catch (error) {
          respond({ ok: false, error: error.message });
        }
      }
    });
    chrome.runtime.sendMessage({ type: 'production-adjust-ready',
      propertyId: productionPropertyId(document, location.href),
      serverError: productionResponseError(document),
    }).catch(() => {});
  },
};
