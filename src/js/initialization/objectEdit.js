import { Settings } from "js/settings";
import { RESOURCE_PAGE_CODES } from "js/settingsConfig";
import { Storage } from "js/storage";
import { PropertyInfo } from "js/propertyInfo";
import { Scroll } from "js/scroll";

// Decorates the object-edit page (objectedit.php):
//  - each resource row gets a saved-price cell (click to apply), plus an
//    "apply all" button on the header row;
//  - the money form is pre-filled so submitting leaves the object at the
//    optimal production balance.
export const ObjectEdit = {
    init() {
        const path = window.location.pathname;

        if (path.includes("/objectedit.php")) {
            this.markPrices();
            this.balanceMoney();
            this.recordShopSave();
            this.addSpecialSettingsTransfer();
        }

        // Learn property details only from the view page, where ownership can
        // be verified by the edit-information link.
        if (path.includes("/object.php")) {
            PropertyInfo.record(document, this.propertyId());
        }

        if (path.includes("/object.php")) {
            this.addRememberMissing();
            this.addRefillButton();
        }

        // Shop save cooldowns are shown everywhere (the nav bookmarks bar links
        // to each shop), so the timers persist across pages and refreshes.
        this.showShopTimers();
    },

    // --- Shop restock --------------------------------------------------------

    // On a shop page, "remember" parses the "Приобретаемые ресурсы" table and
    // stores { resourceId: missingCount } (full - available) so a storage house
    // can be drained to refill it. Overrides any previously remembered shop.
    addRememberMissing() {
        // The actual header cell: starts with the title and has no nested table
        // (so we skip the outer wrappers whose text also contains the title).
        const header = [...document.querySelectorAll("td")].find(
            (td) =>
                td.textContent.trim().startsWith("Приобретаемые ресурсы") &&
                !td.querySelector("table")
        );
        const table = header?.closest("table");
        if (!table) {
            return;
        }

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "remember";
        button.className = "apply-all";

        // Checkmark shown once "remember" has been clicked.
        const done = document.createElement("span");
        done.className = "green";
        done.textContent = " ✓";
        done.style.display = "none";

        button.onclick = () => {
            this.rememberMissing(table);
            done.style.display = "";
        };

        // A full-width row on top of the table, so the button lines up with the
        // table's right edge (checkmark to its left).
        const cell = document.createElement("td");
        cell.colSpan = table.rows[0]?.cells.length || 1;
        cell.style.textAlign = "right";
        cell.append(done, button);

        const row = document.createElement("tr");
        row.appendChild(cell);
        table.tBodies[0].prepend(row);
    },

    rememberMissing(table) {
        const missing = {};

        [...table.rows].forEach((row) => {
            const link = row.cells[0]?.querySelector('a[href*="statlist.php?r="]');
            const id = link?.href.match(/[?&]r=([^&]+)/)?.[1];
            // "Наличие, ед." is "available/full"; missing = full - available.
            const [available, full] = (row.cells[1]?.textContent || "")
                .split("/")
                .map((part) => Number(part.trim()));

            if (!id || !Number.isFinite(available) || !Number.isFinite(full)) {
                return;
            }
            const count = full - available;
            if (count > 0) {
                missing[decodeURIComponent(id)] = count;
            }
        });

        Storage.setMissing(missing);
    },

    // Load remembered withdrawals from the storage house title.
    addRefillButton() {
        const title = [...document.querySelectorAll("td")].find(
            (td) => !td.querySelector("table") && td.textContent.includes("Частный дом")
        );
        if (!title || !document.querySelector('input[name="am_out"]') ||
            document.querySelector("[data-test-fill-storage-counts]")) {
            return;
        }

        const button = document.createElement("a");
        button.href = "#";
        button.textContent = "load";
        button.className = "storage-load-link";
        button.setAttribute("data-test-fill-storage-counts", "");
        button.title = "Fill withdrawals with the remembered missing counts";

        const done = document.createElement("span");
        done.className = "green";
        done.textContent = " ✓";
        done.style.visibility = "hidden";
        button.onclick = (event) => {
            event.preventDefault();
            this.refillMissing();
            done.style.visibility = "visible";
        };

        const controls = document.createElement("span");
        controls.className = "storage-load-controls";
        const unload = document.createElement("a");
        unload.href = "#";
        unload.textContent = "unload";
        unload.className = "storage-load-link";
        unload.setAttribute("data-test-unload-storage-counts", "");
        const unloaded = document.createElement("span");
        unloaded.className = "green";
        unloaded.textContent = " ✓";
        unloaded.style.visibility = "hidden";
        unload.onclick = (event) => {
            event.preventDefault();
            this.unloadStorage();
            unloaded.style.visibility = "visible";
        };
        controls.append(done, button, unloaded, unload);
        (title.querySelector("center") || title).append(controls);
    },

    refillMissing() {
        const missing = Storage.getMissing();
        document.querySelectorAll('input[name="am_out"]').forEach((amOut) => {
            const row = amOut.closest("tr");
            row?.classList.remove("storage-count-changed");
            const id = row?.querySelector('input[name="resource"]')?.value;
            if (!id || id === "technite" || missing[id] == null) {
                return;
            }

            // Subtract what you already have ("У вас", the 3rd cell) from the
            // stored missing count; leave the field alone when nothing's needed.
            const youHave = Number(row.cells[2]?.textContent.trim()) || 0;
            const available = Number(row.cells[1]?.textContent.trim());
            if (!Number.isFinite(available) || available < 0) {
                return;
            }
            const result = Math.min(missing[id] - youHave, available);
            if (result > 0) {
                row.classList.toggle("storage-count-changed", Number(amOut.value) !== result);
                amOut.value = result;
            }
        });

        this.sortStorageRows("am_out");
    },

    unloadStorage() {
        document.querySelectorAll('input[name="am_in"]').forEach((input) => {
            const row = input.closest("tr");
            row?.classList.remove("storage-count-changed");
            if (row?.querySelector('input[name="resource"]')?.value === "technite") {
                return;
            }
            const count = Number(row?.cells[2]?.textContent.trim());
            if (!Number.isFinite(count) || count < 0) {
                return;
            }
            row.classList.toggle("storage-count-changed", Number(input.value) !== count);
            input.value = count;
        });
        this.sortStorageRows("am_in");
    },

    sortStorageRows(inputName) {
        const selector = `input[name="${inputName}"]`;
        const tables = new Set([...document.querySelectorAll(selector)]
            .map((input) => input.closest("table")).filter(Boolean));
        tables.forEach((table) => {
            // Reuse the resource-row slots so headers and totals stay in place.
            const rows = [...table.rows].filter((row) =>
                row.querySelector(selector) &&
                row.querySelector('input[name="resource"]')?.value !== "technite");
            const sorted = [...rows].sort((a, b) =>
                Number(Number(b.querySelector(selector).value) > 0) -
                Number(Number(a.querySelector(selector).value) > 0));
            const slots = rows.map((row) => {
                const slot = document.createComment("storage resource row");
                row.replaceWith(slot);
                return slot;
            });
            slots.forEach((slot, index) => slot.replaceWith(sorted[index]));
        });
        this.scrollToStorage(tables.values().next().value, inputName);
    },

    scrollToStorage(table, inputName) {
        Scroll.toElement(table, 0.2, () => {
            table.querySelector(`.storage-count-changed input[name="${inputName}"]`)
                ?.focus({ preventScroll: true });
        });
    },

    // --- Shop save cooldown --------------------------------------------------

    // A shop can save its prices once every 4 hours. Record the save time on
    // click and, next to the shop's object link, show a red "Xh Ym" countdown,
    // or a green check when the 4h have passed (or nothing was ever saved).
    // The object id — from the URL, or the hidden form field (the URL loses
    // ?id after the settings form POSTs it as a hidden field).
    propertyId() {
        return (
            new URLSearchParams(window.location.search).get("id") ||
            document.querySelector('input[name="id"]')?.value ||
            null
        );
    },

    // On a shop's edit page, store the save time when settings are saved.
    recordShopSave() {
        const saveButton = document.querySelector(
            'input[type="submit"][value="Сохранить настройки магазина"]'
        );
        const propertyId = this.propertyId();
        if (!saveButton || !propertyId) {
            return;
        }
        saveButton.addEventListener("click", () => {
            Storage.setShopSaveTime(propertyId, Date.now());
        });
    },

    // Copy/paste the three-column special-settings rows between properties.
    // The page has no stable ids for this section, so identify it by its row
    // shape (input sizes 2, 6, 6) within the edit form near the description.
    addSpecialSettingsTransfer() {
        const descriptionText = "Описание постройки: его увидят все игроки";
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let descriptionNode = null;
        while (walker.nextNode()) {
            if (walker.currentNode.textContent.includes(descriptionText)) {
                descriptionNode = walker.currentNode;
                break;
            }
        }
        if (!descriptionNode) {
            return;
        }

        const rows = this.specialSettingsRows(descriptionNode.parentElement);
        if (!rows.length) {
            return;
        }

        const controls = document.createElement("span");
        controls.className = "special-settings-transfer";

        const copy = document.createElement("button");
        copy.type = "button";
        copy.textContent = "copy";
        copy.className = "apply-all";

        const paste = document.createElement("button");
        paste.type = "button";
        paste.textContent = "paste";
        paste.className = "apply-all";

        const refreshPaste = () => {
            paste.disabled = !this.specialSettingsMatch(Storage.getSpecialSettings(), rows);
        };

        copy.onclick = () => {
            Storage.setSpecialSettings(
                rows.map((row) => [...row.querySelectorAll("input")].map((input) => input.value))
            );
            refreshPaste();
        };

        paste.onclick = () => {
            const values = Storage.getSpecialSettings();
            if (!this.specialSettingsMatch(values, rows)) {
                refreshPaste();
                return;
            }
            rows.forEach((row, rowIndex) => {
                [...row.querySelectorAll("input")].forEach((input, inputIndex) => {
                    input.value = values[rowIndex][inputIndex];
                });
            });
            Storage.clearSpecialSettings();
            refreshPaste();
        };

        controls.append(copy, paste);
        descriptionNode.after(controls);
        refreshPaste();
    },

    specialSettingsRows(anchor) {
        const forms = [...document.querySelectorAll("form")];
        const anchorForm = anchor.closest("form");
        const orderedForms = anchorForm
            ? [anchorForm, ...forms.filter((form) => form !== anchorForm)]
            : forms;

        for (const form of orderedForms) {
            const rows = [...form.querySelectorAll("tr")].filter((row) => {
                const inputs = [...row.querySelectorAll("input")];
                return (
                    inputs.length === 3 &&
                    inputs.map((input) => input.getAttribute("size")).join(",") === "2,6,6"
                );
            });
            if (rows.length) {
                return rows;
            }
        }
        return [];
    },

    specialSettingsMatch(values, rows) {
        return (
            Array.isArray(values) &&
            values.length === rows.length &&
            values.every(
                (row) =>
                    Array.isArray(row) &&
                    row.length === 3 &&
                    row.every((value) => typeof value === "string")
            )
        );
    },

    // On every page, show each shop's save cooldown next to its object link
    // (e.g. the nav bookmarks): a red "hh:mm" countdown, or a green check once
    // the 4h have passed. Only shops with a stored save time get a marker.
    showShopTimers() {
        const times = Storage.getShopSaveTimes();
        const fourHours = 4 * 60 * 60 * 1000;

        document.querySelectorAll('a[href*="object.php?id="]').forEach((link) => {
            const id = link.href.match(/id=(\d+)/)?.[1];
            if (!id || times[id] === undefined) {
                return;
            }

            const remaining = times[id] + fourHours - Date.now();
            const indicator = document.createElement("span");
            if (remaining > 0) {
                const hours = Math.floor(remaining / (60 * 60 * 1000));
                const minutes = Math.floor((remaining % (60 * 60 * 1000)) / (60 * 1000));
                const pad = (n) => String(n).padStart(2, "0");
                indicator.className = "shop-timer";
                indicator.textContent = ` ${pad(hours)}:${pad(minutes)}`;
            } else {
                indicator.className = "green";
                indicator.textContent = " ✓";
            }
            link.after(indicator);
        });
    },

    // --- Resource prices ---------------------------------------------------

    markPrices() {
        // Each resource row holds a "price per unit" input named pricer[<code>],
        // matched against the saved prices in Settings.resources.
        const entries = [...document.querySelectorAll('input[name^="pricer["]')]
            .map((input) => {
                const pageKey = input.name.slice("pricer[".length, -1); // pricer[metal] -> metal
                const settingsKey = RESOURCE_PAGE_CODES[pageKey] || pageKey;
                return {
                    input,
                    pageKey,
                    row: input.closest("tr"),
                    stored: Settings.resources[settingsKey],
                };
            })
            // Keep only resources we have a saved price for.
            .filter(({ row, stored }) => row && stored !== undefined);

        const premium = document.querySelector('input[name="premium"]');
        if (premium?.closest("tr") && Settings.resources.hours !== undefined) {
            const propertyId = premium.form?.querySelector('input[name="id"]')?.value || this.propertyId();
            const sector = Storage.getProductionProperties()?.find(([id]) => id === propertyId)?.[2];
            const sectorSalary = sector && Settings.sectorSalaryEnabled?.[sector] !== false
                ? Settings.sectorSalaries?.[sector]
                : undefined;
            entries.push({
                input: premium,
                row: premium.closest("tr"),
                stored: Number.isInteger(sectorSalary) && sectorSalary >= 200
                    ? sectorSalary
                    : Settings.resources.hours,
            });
        }

        const manuflevel = document.querySelector('input[name="manuflevel"]');
        if (manuflevel?.closest("tr") && Settings.manuflevel !== undefined) {
            entries.push({ input: manuflevel, row: manuflevel.closest("tr"), stored: Settings.manuflevel });
        }

        if (!entries.length) {
            return;
        }

        const render = () => entries.forEach((entry) => this.markRow(entry, render));

        this.addApplyAll(entries, render);
        render();

        // Prefer uran for the production-stop shortcut, falling back to metal
        // on properties that do not consume uran.
        const stopResource =
            entries.find((entry) => entry.pageKey === "uran") ||
            entries.find((entry) => entry.pageKey === "metal");
        if (stopResource) {
            this.addResourceMax(stopResource);
        }
    },

    // Append the trailing cell on a resource row: a clickable red saved price
    // when it differs from the current input, or a green check when they match.
    markRow({ input, row, stored }, render) {
        row.querySelector(".saved-price")?.remove();

        const cell = document.createElement("td");

        if (Number(input.value) === Number(stored)) {
            cell.className = "saved-price saved-price--ok";
            cell.textContent = "✓";
            cell.title = "Matches your saved price";
        } else {
            cell.className = "saved-price";
            cell.textContent = stored;
            cell.title = "Click to apply your saved price";
            cell.onclick = () => {
                input.value = stored;
                render();
            };
        }

        // Keep the saved-price cell before the production-stop button.
        const resourceMax = row.querySelector(".resource-max");
        if (resourceMax) {
            row.insertBefore(cell, resourceMax);
        } else {
            row.appendChild(cell);
        }
    },

    // Fill the selected resource's "Максимум" with the amount needed to cover
    // what the product will consume before production stops.
    addResourceMax({ pageKey, row }) {
        const cell = document.createElement("td");
        cell.textContent = "stop";
        cell.className = "money-reset resource-max";
        cell.title = `Fill the ${pageKey} maximum`;
        cell.onclick = () => this.setResourceMax(row);
        row.appendChild(cell);
    },

    setResourceMax(row) {
        const table = row.closest("table");
        const pricem = row.querySelector('input[name^="pricem["]');
        if (!pricem) {
            return;
        }

        // a — the cell right after the pricem input (Ед/ч for this resource).
        const a = Number(pricem.closest("td").nextElementSibling?.textContent);
        // c — this row's "Наличие" (current resource stock).
        const c = Number(row.cells[1]?.textContent);
        // b — fractional part of the first resource row's "Наличие" (the produced
        // item's stock), e.g. 4.32 -> 0.32.
        const header = [...table.rows].find((r) => r.textContent.includes("Наличие"));
        const stock = Number(header?.nextElementSibling?.cells[1]?.textContent);

        if (![a, stock, c].every(Number.isFinite)) {
            return;
        }

        const b = stock % 1;
        let sum = (1 - b) * a + 2;
        while (sum < c) {
            sum += a;
        }
        pricem.value = Math.floor(sum);
    },

    // Put an "apply all" button on the header row above the resource rows
    // (the one labelling the "Цена за единицу" column) so it lines up with the
    // per-row cells. Applying writes every saved price, then re-renders to checks.
    addApplyAll(entries, render) {
        const table = entries[0].row.closest("table");
        const header = [...table.rows].find((row) =>
            row.textContent.includes("Цена за единицу")
        );
        if (!header) {
            return;
        }

        const button = document.createElement("button");
        button.type = "button"; // inside a <form> — must not submit it
        button.textContent = "apply all";
        button.className = "apply-all";
        button.onclick = () => {
            entries.forEach(({ input, stored }) => {
                input.value = stored;
            });
            render();
        };

        const cell = document.createElement("td");
        cell.appendChild(button);
        header.appendChild(cell);
    },

    // --- Money balance -----------------------------------------------------

    // The money form ("Управление счетом") shows the object's current balance
    // after "на объекте" inside a <b>. Pre-fill money_in / money_out so
    // submitting the form leaves the object at the optimal production balance.
    balanceMoney() {
        const moneyIn = document.querySelector('[name="money_in"]');
        const moneyOut = document.querySelector('[name="money_out"]');
        if (!moneyIn || !moneyOut) {
            return;
        }

        // "на объекте <b>$500,057</b>" sits in the money_out row.
        const balanceNode = moneyOut.closest("tr")?.querySelector("b");
        if (!balanceNode) {
            return;
        }

        const balance = Number(balanceNode.textContent.replace(/[^0-9]/g, ""));
        const target = Settings.productionBalance;

        // Quick "x" shortcut: withdraw all but 10 so the object keeps a balance of 10.
        const reset = document.createElement("td");
        reset.textContent = "x";
        reset.className = "money-reset";
        reset.title = "Withdraw all but 10";
        reset.onclick = () => {
            moneyOut.value = balance - 10;
        };
        moneyOut.closest("tr").appendChild(reset);

        if (balance > target) {
            // Withdraw the excess so the object keeps exactly the target balance.
            moneyOut.value = balance - target;
        } else if (balance < target) {
            // Top up the difference to reach the target balance.
            moneyIn.value = target - balance;
        }
    },
};
