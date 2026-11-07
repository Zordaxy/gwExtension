// Shared between the content script (settings.js) and the extension popup (popup.js).
// These are the only settings the user can edit through the popup menu.
// The popup writes overrides to chrome.storage.local[STORAGE_KEY]; the content
// script merges them over these defaults at startup via Settings.load().

export const STORAGE_KEY = "gwSettings";
export const PRODUCTION_SECTORS_KEY = "gwProductionSectors";

export const EDITABLE_DEFAULTS = {
  friends: [],
  resources: {
    hours: 275, // Salary per labor hour; recipe.hours remains the labor quantity.
    uranium: 195,
    ganjium: 197,
    steel: 20,
    aluminium: 292,
    solomka: 45,
    weed: 42,
    boxites: 34,
    oil: 37,
    seaweed: 33,
    plastic: 360,
    rubber: 288,
    battery: 238,
  },
  funnyDigit: "",
  sectorSalaries: {},
  sectorSalaryEnabled: {},
  productionAdjust: {
    hours: false, uranium: false, ganjium: false, steel: false,
    aluminium: false, solomka: false, weed: false, boxites: false,
    oil: false, seaweed: false, plastic: false, rubber: false,
    battery: false, manuflevel: false,
  },
  manuflevel: 0,
  productionBalance: 1000000,
  shopBumpIntervalMinutes: 5,
  nightTimeUpdate: true,
  requiredDailyProfit: 50000,
  multiplyRequiredProfit: false,
  requiredProfitMultiplier: 1.2,
  showButtons: {
    prices: true,
    bag: true,
    advertisement: true,
    countShop: true,
    eco: true,
    sortProperties: true,
  },
  eco: 1.9,
};

// objectedit.php names its resource price inputs (pricer[<code>]) with the
// game's internal codes, two of which differ from the keys in
// EDITABLE_DEFAULTS.resources above. List those exceptions here; every other
// code matches a resource key directly, so callers fall back to the code itself.
export const RESOURCE_PAGE_CODES = {
  metal: "steel", // Сталь
  uran: "uranium", // Уран
};

// Deep clone helper — the editable defaults are JSON-safe (numbers/strings/booleans/plain objects).
export const cloneDefaults = () => JSON.parse(JSON.stringify(EDITABLE_DEFAULTS));

// Merge persisted overrides over fresh defaults and return a new object.
// Shared by Settings.load() (content script) and the popup so the merge
// semantics stay in one place. Nested defaults keep sub-keys the user never
// overrode, so adding a new resource/button later is forward-compatible.
export function mergeOverrides(overrides) {
  const values = cloneDefaults();
  for (const key of Object.keys(values)) {
    if (overrides[key] === undefined) continue;
    const def = values[key];
    if (Array.isArray(def)) {
      if (Array.isArray(overrides[key])) {
        values[key] = [...new Set(overrides[key].filter((value) => typeof value === 'string')
          .map((value) => value.trim()).filter(Boolean))];
      }
      continue;
    }
    values[key] =
      def && typeof def === "object" ? { ...def, ...overrides[key] } : overrides[key];
  }
  // Old per-item price bands have different units and cannot be reused here.
  // Existing installations start at the daily default, keeping their multiplier.
  if (!Number.isFinite(values.requiredDailyProfit) || values.requiredDailyProfit < 0) {
    values.requiredDailyProfit = EDITABLE_DEFAULTS.requiredDailyProfit;
  }
  // The former premium setting becomes the hourly cost used everywhere.
  // Prefer it when migrating: it was the salary actually applied to the game.
  if (overrides.premium !== undefined) values.resources.hours = overrides.premium;
  if (overrides.productionAdjust?.premium !== undefined) {
    values.productionAdjust.hours = overrides.productionAdjust.premium;
  }
  delete values.productionAdjust.premium;
  // Rates saved before sector checkboxes were added were enabled.
  values.sectorSalaryEnabled = {
    ...Object.fromEntries(Object.keys(values.sectorSalaries).map((sector) => [sector, true])),
    ...values.sectorSalaryEnabled,
  };
  // Preserve the old halving option until the replacement is saved.
  if (overrides.multiplyRequiredProfit === undefined && overrides.halveRequiredProfit === true) {
    values.multiplyRequiredProfit = true;
    values.requiredProfitMultiplier = 0.5;
  }
  return values;
}

// Read persisted overrides from chrome.storage.local. Returns {} outside the
// extension context or on any error, so callers always get a usable object.
export async function readOverrides() {
  try {
    const data = await chrome.storage.local.get(STORAGE_KEY);
    return data?.[STORAGE_KEY] || {};
  } catch {
    return {};
  }
}

// Persist the editable subset (resources, funnyDigit, showButtons, eco).
export async function writeOverrides(overrides) {
  await chrome.storage.local.set({ [STORAGE_KEY]: overrides });
}
