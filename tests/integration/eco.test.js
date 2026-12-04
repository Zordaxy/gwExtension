import { afterEach, expect, test, vi } from "vitest";

vi.mock("js/storage", () => ({
    Storage: { setPrice: vi.fn(), setLabel: vi.fn() },
}));
vi.mock("js/settings", () => ({ Settings: { eco: 1.9 } }));

import { Eco } from "js/features/eco";
import { Storage } from "js/storage";

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = "";
});

test("calculates every backpack entry beyond index 59 in either item row", () => {
    vi.useFakeTimers();
    // Include gaps in the indexes and sale links in both row types.
    const indexes = [...Array.from({ length: 200 }, (_, index) => index), 999];
    document.body.innerHTML = `<table>${indexes.map(index => {
        const sale = `<a href="#">Продать</a> [ $1,000 (+100 exp) ]
            <div>Прочность предмета: <b>3</b>/7</div>`;
        return `<tr id="item_tr1_${index}"><td>
            <span itemtype="simpleitem">Item ${index}</span>${index % 2 === 0 ? sale : ""}
            </td></tr>
            <tr id="item_tr2_${index}"><td>${index % 2 === 1 ? sale : ""}</td></tr>`;
    }).join("")}</table>`;
    // jsdom does not implement the browser's innerText property.
    document.querySelectorAll('a[href="#"]').forEach(link => {
        Object.defineProperty(link, "innerText", { value: link.textContent });
    });

    new Eco().ecoSale();

    expect(document.querySelectorAll(".sell-eco")).toHaveLength(indexes.length);
    for (const index of indexes) {
        const row = index % 2 === 0 ? 1 : 2;
        const label = document.querySelector(`#item_tr${row}_${index} .sell-eco`);
        expect(label).not.toBeNull();
        label.click();
        expect(Storage.setPrice).toHaveBeenLastCalledWith("1190");
        expect(Storage.setLabel).toHaveBeenLastCalledWith(`Item ${index} [3/7]`);
    }
});

test.each([
    ["7/7", true],
    ["1/7", true],
    ["1/1", true],
    ["8/8", false],
    ["1/8", false],
    ["7/8", false],
    ["1/20", false],
])("filters durability %s by its maximum (eligible: %s)", (durability, eligible) => {
    const [current, maximum] = durability.split("/");
    document.body.innerHTML = `<table>
        <tr id="item_tr1_80"><td><span itemtype="simpleitem">Item</span></td></tr>
        <tr id="item_tr2_80"><td>
            <a href="#">Продать</a> [ $1,000 (+100 exp) ]
            <div>Прочность предмета: <b>${current}</b>/${maximum}</div>
        </td></tr>
    </table>`;
    const link = document.querySelector('a[href="#"]');
    Object.defineProperty(link, "innerText", { value: link.textContent });

    new Eco().ecoSale();

    expect(document.querySelectorAll(".sell-eco")).toHaveLength(eligible ? 1 : 0);
});
