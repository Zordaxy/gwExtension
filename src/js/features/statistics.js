import { Storage } from "js/storage";
import { Http } from "js/http";
import { Settings } from "js/settings";
import { Parse } from "js/parsers";
import { Fetcher } from "js/fetchers";
import { AddLine } from "js/addLine";
import { App } from "js/app";
import { Ordinal } from "data/ordinal";
import { Profit } from "js/profit";

const compactNumber = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const formatNumber = (value) =>
  typeof value === "number" && Number.isFinite(value)
    ? compactNumber.format(value).toLowerCase()
    : value;

export class Statistics {
  // TODO: fix manual adverticements in statistics
  // TODO: fix layout
  findStatistic = async (event) => {
    // event.preventDefault();
    Storage.getItems();

    App.result.open();
    App.blacker.show();
    this.totals = { cost: 0, shopPrice: 0, quantity: 0, dailyProfit: 0 };

    // Stored quantities across the storage houses, fetched before populating.
    this.availability = await this.#fetchAvailability();

    // Map each developed item to a property that develops it (for the ✓ link).
    this.developedBy = {};
    for (const [propertyId, items] of Object.entries(
      Storage.getPropertyResources()
    )) {
      (items || []).forEach((id) => {
        if (!this.developedBy[id]) {
          this.developedBy[id] = propertyId;
        }
      });
    }

    let groups = Ordinal.getGroupedElements();
    const itemIds = Object.values(groups).flatMap((items) =>
      items.map((item) => item.id)
    );
    this.totalItems = itemIds.length;
    this.renderedItems = 0;
    this.advertisementPrices = new Map();
    App.result.setProgress("rows", 0, itemIds.length);

    for (const [key, value] of Object.entries(groups)) {
      const items = value.map((x) => x.id);
      await this.#renderStatisticsSection(items, key);
    }
    this.#renderTotals();

    await this.#populateAdvertisementPrices(itemIds);
    await this.#populateResourcePrices(itemIds);
    App.result.setProgress("done", itemIds.length, itemIds.length);
  };

  // Sum how many of each item is stored across houses linked as "ДІМ"
  // in the nav. Returns { itemId: total }.
  async #fetchAvailability() {
    const links = [...document.querySelectorAll("a")].filter((a) =>
      a.textContent.trim() === "ДІМ"
    );
    App.result.setProgress("availability", 0, links.length);

    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const totals = {};
    let completed = 0;

    for (const link of links) {
      const doc = await Http.fetchGet(link.href);
      // Each resource row carries input[name="resource"]; its quantity is the
      // second <td> ("#") of the row.
      doc.querySelectorAll('input[name="resource"]').forEach((input) => {
        const id = input.value;
        const qty = Number(input.closest("tr")?.cells[1]?.textContent.trim());
        if (id && Number.isFinite(qty)) {
          totals[id] = (totals[id] || 0) + qty;
        }
      });
      completed += 1;
      App.result.setProgress("availability", completed, links.length);
      await delay(200);
    }

    return totals;
  }

  async #renderStatisticsSection(items, key) {
    const island = Parse.parseIsland();
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const sectionText = `<th colspan="10">${key} <a href="#" class="item-finder__search-results-close section-toggle">закрити</a></th>`;
    const headerRow = AddLine.addItemLine(sectionText);
    headerRow.classList.add("section-header");
    headerRow.querySelector(".section-toggle").onclick = (event) => {
      event.preventDefault();
      this.#toggleSection(headerRow);
    };
    App.result.applySort();

    return Http.processWithDelay(
      items,
      async (itemId) => {
        const shopsDoc = await Fetcher.shopsList(itemId);

        const parsedShops = Parse.shopPriceFromShopsList(shopsDoc);
        const shopData = parsedShops[island];
        let { minPrice } = shopData;
        if (shopData.isNoOffers) {
          await delay(200);
          const marketDoc = await Fetcher.adverticementsList(itemId);
          minPrice = Parse.gosPrice(marketDoc);
          this.advertisementPrices.set(itemId, minPrice);
        }

        const manufacturingCost = Storage.getCost(itemId);
        const cost = Math.round(manufacturingCost);
        const difference = +minPrice - cost;
        const shopPriceUrl = shopData.isNoOffers
          ? `${Settings.domain}/market.php?buy=1&item_id=${itemId}`
          : `${Settings.domain}/statlist.php?r=${itemId}&type=i`;
        const shopPrice = minPrice
          ? `<a href="${shopPriceUrl}">${formatNumber(Number(minPrice))}</a>`
          : "-";
        const differenceText = minPrice ? difference : "-";
        const dailyProfit = minPrice
          ? Profit.perDay(itemId, Number(minPrice) - manufacturingCost)
          : null;
        const profitPerDay = dailyProfit === null ? "-" : Math.round(dailyProfit);
        const availability = this.availability?.[itemId] || 0;
        if (availability > 0) {
          this.totals.quantity += availability;
          if (Number.isFinite(cost)) this.totals.cost += cost * availability;
          if (Number.isFinite(Number(minPrice))) this.totals.shopPrice += Number(minPrice) * availability;
        }
        const hasProduction = Boolean(this.developedBy?.[itemId]);
        if (hasProduction && Number.isFinite(dailyProfit)) this.totals.dailyProfit += dailyProfit;
        const highlightProfit = dailyProfit !== null && dailyProfit >= Profit.requiredPerDay()
          && availability <= 3 && !hasProduction;
        const availabilityClass = this.#availabilityClass(
          cost,
          availability,
          hasProduction
        );

        let text = `
            <td class="wb smallBox"><input type="checkbox" id="${itemId}"></td>
            <td class="wb">${this.#getItemLink(itemId, parsedShops.title)}</td>
            <td class="wb" id="${itemId}ShopPrice">${shopPrice}</td>
            <td class="wb">${formatNumber(cost)}</td>
            <td class="wb" id="${itemId}AdvertisementPrice">...</td>
            <td class="wb ${
              highlightProfit
                ? "green"
                : ""
            }" id="${itemId}Difference">${formatNumber(differenceText)}</td>
            <td class="wb ${
              highlightProfit
                ? "green"
                : ""
            }" id="${itemId}ProfitPerDay">${formatNumber(profitPerDay)}</td>
            <td id="${itemId}ResourcePrice">...</td>
            <td class="wb ${availabilityClass}">${formatNumber(availability)}</td>
            <td class="wb">${
              hasProduction
                ? `<a class="green" target="_blank" href="${Settings.domain}/object.php?id=${this.developedBy[itemId]}">✓</a>`
                : "<span class='red'>x</span>"
            }</td>`;

        AddLine.addItemLine(text, itemId, [
          null, null, minPrice ? Number(minPrice) : null, cost, null,
          minPrice ? difference : null, profitPerDay, null, availability,
          Number(hasProduction),
        ]);
        this.renderedItems += 1;
        App.result.setProgress("rows", this.renderedItems, this.totalItems);
      },
      200
    );
  }

  #availabilityClass(cost, availability, hasProduction) {
    if (!hasProduction) {
      return "";
    }

    let thresholds;
    if (cost > 200000) {
      thresholds = { low: 10, medium: 15, high: 20 };
    } else if (cost >= 100000) {
      thresholds = { low: 15, medium: 20, high: 25 };
    } else if (cost >= 60000) {
      thresholds = { low: 20, medium: 30, high: 40 };
    } else {
      thresholds = { low: 30, medium: 50, high: 70 };
    }

    if (availability >= thresholds.high) {
      return "availability-high";
    }
    if (availability >= thresholds.medium) {
      return "availability-medium";
    }
    if (availability >= thresholds.low) {
      return "availability-low";
    }
    return "";
  }

  #renderTotals() {
    const table = App.result.content.closest('table');
    const row = table.createTFoot().insertRow();
    row.setAttribute('data-test-statistics-totals', '');
    ['', 'Разом', formatNumber(this.totals.shopPrice), formatNumber(this.totals.cost), '', '',
      formatNumber(Math.round(this.totals.dailyProfit)), '',
      formatNumber(this.totals.quantity), ''].forEach((value) => {
      const cell = document.createElement('th');
      cell.textContent = value;
      row.append(cell);
    });
  }

  async #populateAdvertisementPrices(itemIds) {
    App.result.setProgress("advertisements", 0, itemIds.length);
    let completed = 0;
    return Http.processWithDelay(
      itemIds,
      async (itemId) => {
        let advertisementPrice;
        if (this.advertisementPrices.has(itemId)) {
          advertisementPrice = this.advertisementPrices.get(itemId);
        } else {
          const marketDoc = await Fetcher.adverticementsList(itemId);
          advertisementPrice = Parse.gosPrice(marketDoc);
        }
        const cell = document.getElementById(`${itemId}AdvertisementPrice`);
        if (cell) {
          const link = document.createElement("a");
          link.href = `${Settings.domain}/market.php?buy=1&item_id=${itemId}`;
          link.textContent = advertisementPrice
            ? formatNumber(Math.round(advertisementPrice - Storage.getCost(itemId)))
            : "-";
          cell.replaceChildren(link);
          cell.dataset.sortValue = advertisementPrice
            ? String(Math.round(advertisementPrice - Storage.getCost(itemId)))
            : '';
          App.result.applySort();
        }

        completed += 1;
        App.result.setProgress("advertisements", completed, itemIds.length);
      },
      200
    );
  }

  async #populateResourcePrices(itemIds) {
    App.result.setProgress("resources", 0, itemIds.length);
    let completed = 0;
    return Http.processWithDelay(
      itemIds,
      async (itemId) => {
        const resourceDoc = await Fetcher.resourceList(itemId);
        const resourcePrice = Parse.resourcePrice(resourceDoc, itemId);
        const cell = document.getElementById(`${itemId}ResourcePrice`);
        if (cell) {
          const link = document.createElement("a");
          link.href = `${Settings.domain}/statlist.php?r=${itemId}`;
          link.textContent =
            typeof resourcePrice === "number"
              ? formatNumber(Math.round(resourcePrice))
              : resourcePrice;
          cell.replaceChildren(link);
          cell.dataset.sortValue = Number.isFinite(resourcePrice)
            ? String(Math.round(resourcePrice))
            : '';
          App.result.applySort();
        }

        completed += 1;
        App.result.setProgress("resources", completed, itemIds.length);
      },
      200
    );
  }

  // Collapse/expand the rows under a section header (up to the next header).
  #toggleSection(headerRow) {
    const collapsed = headerRow.classList.toggle("is-collapsed");
    headerRow.querySelector(".section-toggle").textContent = collapsed
      ? "показати"
      : "закрити";

    let row = headerRow.nextElementSibling;
    while (row && !row.classList.contains("section-header")) {
      row.classList.toggle("is-hidden", collapsed);
      row = row.nextElementSibling;
    }
  }

  #getItemLink(itemId, title) {
    return `<b><a href="${Settings.domain}/item.php?item_id=${itemId}">${title}</a></b>`;
  }
}
