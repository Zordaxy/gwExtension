import {
  PRODUCTION_SECTORS_KEY,
  cloneDefaults,
  mergeOverrides,
  readOverrides,
  writeOverrides,
} from "./js/settingsConfig";

const form = document.getElementById("settings");
const status = document.getElementById("status");

function productionPriceRow(label, price, checkboxName, checkboxLabel) {
  const row = document.createElement('div');
  row.className = 'field production-price-field';
  label.replaceWith(row);
  label.className = '';
  label.htmlFor = price.id;
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.name = checkboxName;
  checkbox.setAttribute('aria-label', checkboxLabel);
  checkbox.title = checkboxLabel;
  row.append(label, price, checkbox);
  return row;
}

for (const key of Object.keys(cloneDefaults().productionAdjust)) {
  const name = key === 'manuflevel' ? key : `resources.${key}`;
  const price = form.querySelector(`[name="${name}"]`);
  const label = price.closest('label');
  price.id = `production-price-${key}`;
  productionPriceRow(label, price, `productionAdjust.${key}`,
    `Adjust ${key === 'hours' ? 'salary' : key}`);
}

// Split only at the first dot because a sector name can contain dots.
function pathOf(name) {
  const dot = name.indexOf('.');
  return dot < 0 ? [name] : [name.slice(0, dot), name.slice(dot + 1)];
}

function valueAt(obj, name) {
  const [group, key] = pathOf(name);
  if (!key) return obj[group];
  return Object.hasOwn(obj[group], key) ? obj[group][key] : undefined;
}

function setAt(obj, name, value) {
  const [group, key] = pathOf(name);
  if (key) obj[group][key] = value;
  else obj[group] = value;
}

// Defaults overlaid with persisted overrides.
async function currentValues() {
  return mergeOverrides(await readOverrides());
}

async function readSectorNames() {
  // The content script can read the game origin's localStorage.
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id != null) {
      const saved = await chrome.tabs.sendMessage(tab.id, { type: 'production-registry', cachedOnly: true });
      if (saved) return [...new Set(Object.values(saved.sectors ?? {}))];
    }
  } catch {
    // The active tab may not be running the game content script.
  }
  const stored = await globalThis.chrome?.storage?.local?.get(PRODUCTION_SECTORS_KEY);
  return stored?.[PRODUCTION_SECTORS_KEY];
}

async function addSectorFields() {
  const sectors = await readSectorNames();
  if (!sectors?.length) return;

  const fields = document.getElementById('sector-salaries');
  for (const [index, sector] of [...sectors].sort((a, b) => a.localeCompare(b)).entries()) {
    const label = document.createElement('label');
    label.textContent = sector;
    const input = document.createElement('input');
    input.id = `sector-salary-${index}`;
    input.type = 'number';
    input.min = '200';
    input.step = '1';
    input.name = `sectorSalaries.${sector}`;
    input.placeholder = 'Default';
    fields.append(productionPriceRow(label, input, `sectorSalaryEnabled.${sector}`,
      `Use the salary for ${sector}`));
  }
  document.getElementById('sector-salary-hint').textContent =
    'Enable Adjust salary to update salaries. Unchecked or blank sectors use the default rate.';
}

function fillForm(values) {
  for (const input of form.elements) {
    if (!input.name) continue;
    const value = valueAt(values, input.name);
    if (input.name === 'friends') input.value = value.join('\n');
    else if (input.type === "checkbox") input.checked = Boolean(value);
    else input.value = value ?? '';
  }
}

const isRequiredProfit = (name) => name === 'requiredDailyProfit' || name === 'requiredProfitMultiplier';
const isBumpInterval = (name) => name === 'shopBumpIntervalMinutes';
const isSectorSalary = (name) => name.startsWith('sectorSalaries.');
const isSalary = (name) => name === 'resources.hours' || isSectorSalary(name);

function readForm(current) {
  const result = cloneDefaults();
  result.sectorSalaries = Object.assign(Object.create(null), current.sectorSalaries);
  result.sectorSalaryEnabled = Object.assign(Object.create(null), current.sectorSalaryEnabled);
  for (const input of form.elements) {
    if (!input.name) continue;

    if (input.name === 'friends') {
      result.friends = [...new Set(input.value.split(/\r?\n/).map((name) => name.trim()).filter(Boolean))];
    } else if (input.type === "checkbox") {
      setAt(result, input.name, input.checked);
    } else if (input.type === "number") {
      if (isSectorSalary(input.name) && input.validity.badInput) continue;
      if (isSectorSalary(input.name) && input.value === '') {
        delete result.sectorSalaries[pathOf(input.name)[1]];
        continue;
      }
      // Blank or non-numeric input keeps the default rather than persisting
      // 0/NaN, which would silently corrupt cost/price calculations.
      const n = Number(input.value);
      if (
        input.value.trim() === "" ||
        !Number.isFinite(n) ||
        (isRequiredProfit(input.name) && n < 0) ||
        (isSalary(input.name) && (!Number.isInteger(n) || n < 200)) ||
        (input.name === 'manuflevel' && (!Number.isInteger(n) || n < 0)) ||
        (isBumpInterval(input.name) && (!Number.isInteger(n) || n < 1))
      ) {
        // Required-profit validation is stricter: an invalid edit must not
        // replace the last valid saved (or merged default) value.
        if (isRequiredProfit(input.name) || isBumpInterval(input.name) || input.name === 'resources.hours' || input.name === 'manuflevel') {
          setAt(result, input.name, valueAt(current, input.name));
        }
        continue;
      }
      setAt(result, input.name, n);
    } else {
      setAt(result, input.name, input.value);
    }
  }
  return result;
}

function flash(message) {
  status.textContent = message;
  status.classList.add("status--show");
  setTimeout(() => status.classList.remove("status--show"), 1500);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await writeOverrides(readForm(await currentValues()));
    flash("Saved");
  } catch {
    flash("Save failed");
  }
});

document.getElementById("reset").addEventListener("click", async () => {
  try {
    await writeOverrides(cloneDefaults());
    fillForm(await currentValues());
    flash("Reset to defaults");
  } catch {
    flash("Reset failed");
  }
});

Promise.all([currentValues(), addSectorFields().catch(() => {})]).then(([values]) => fillForm(values));
