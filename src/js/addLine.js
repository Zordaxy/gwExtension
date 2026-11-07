import { Storage } from './storage';
import { Http } from './http';
import { Settings } from './settings';
import { App } from './app';
import { Scroll } from './scroll';
import { Profit } from './profit';

export const AddLine = {
    shopRecommendation(minShop, itemId, shopId, overrides = {}) {
        shopId ||= new URLSearchParams(window.location.search).get('id')
            || document.querySelector('input[name="id"]')?.value;
        const ignoreProfit = overrides.ignoreProfit ?? (!!shopId && Storage.getShopProfitOverrides()[shopId]?.[itemId] === true);
        const useMaxPrice = overrides.useMaxPrice ?? (!!shopId && Storage.getShopMaxPriceOverrides()[shopId]?.[itemId] === true);
        const maximumPrice = Number.isFinite(minShop.maxAllowedPrice) ? this._maximumShopPrice(minShop.maxAllowedPrice) : null;
        const cost = Storage.getCost(itemId) || 0;
        const hasMaxAllowedPrice = minShop.isNoOffers && Number.isFinite(minShop.maxAllowedPrice);
        const minPrice = useMaxPrice && maximumPrice !== null ? maximumPrice : hasMaxAllowedPrice
            ? this._adjustedPrice(Number(minShop.minPrice), minShop)
            : Number(minShop.minPrice);
        const profit = minPrice - cost;
        const dailyProfit = Profit.perDay(itemId, profit);

        // Thin margins are red. The base-price fallback takes precedence over
        // cost-plus pricing when no eligible shop offers exist.
        const isThin = cost > 0 && (dailyProfit === null || dailyProfit < Profit.requiredPerDay());
        const expected = (useMaxPrice && maximumPrice !== null) || hasMaxAllowedPrice ? minPrice : isThin
            ? Math.ceil((cost + 100000) / 100000) * 100000
            : this._adjustedPrice(minPrice, minShop);

        return { shopId, ignoreProfit, useMaxPrice, maximumPrice, minPrice, profit, dailyProfit, isThin, expected,
            price: useMaxPrice && maximumPrice !== null ? maximumPrice
                : ignoreProfit ? this._adjustedPrice(minPrice, minShop) : expected };
    },

    appendShopCount(row, minShop, itemId, recommendation) {
        const { shopId, ignoreProfit, useMaxPrice, maximumPrice, minPrice, profit, isThin, price } =
            recommendation || this.shopRecommendation(minShop, itemId);

        const priceClass = isThin ? 'red' : minShop.isNoOffers ? 'brown' : 'green';
        const profitText =
            profit > 0
                ? `<span class='green'>+${profit}</span>`
                : `<span class='red'>${profit}</span>`;

        const countTd = document.createElement('td');
        countTd.setAttribute('data-test-edit-price-in-property', '');
        countTd.setAttribute('seller', minShop.seller);
        countTd.setAttribute('newPrice', minPrice);
        countTd.setAttribute('isNoOffers', minShop.isNoOffers);
        countTd.dataset.expected = price;
        countTd.onclick = this._changeShopPrice;
        countTd.innerHTML = `<span class='${priceClass}'>${minPrice}</span>(${profitText})`;

        const overrideLabel = document.createElement('label');
        const override = document.createElement('input');
        override.type = 'checkbox';
        override.checked = ignoreProfit;
        override.setAttribute('data-test-ignore-profit-treshold', '');
        override.setAttribute('aria-label', 'Ignore profit threshold');
        overrideLabel.append(override);
        // Label clicks also trigger a checkbox click; only the change event
        // should apply the newly selected recommendation.
        overrideLabel.onclick = (event) => event.stopPropagation();
        const maximumLabel = document.createElement('label');
        const maximum = document.createElement('input');
        maximum.type = 'checkbox';
        maximum.checked = useMaxPrice;
        maximum.disabled = maximumPrice === null;
        maximum.setAttribute('data-test-max-price-treshold', '');
        maximum.setAttribute('aria-label', 'Use maximum shop price');
        maximumLabel.title = maximumPrice === null ? 'Maximum shop price is unavailable' : `Maximum shop price: ${maximumPrice}`;
        maximumLabel.append(maximum);
        maximumLabel.onclick = (event) => event.stopPropagation();
        const applyOverride = () => {
            const selected = this.shopRecommendation(minShop, itemId, shopId,
                { ignoreProfit: override.checked, useMaxPrice: maximum.checked });
            countTd.dataset.expected = selected.price;
            countTd.querySelector('span').textContent = selected.minPrice;
            countTd.setAttribute('newPrice', selected.minPrice);
            const profitSpan = countTd.querySelectorAll('span')[1];
            profitSpan.textContent = selected.profit > 0 ? `+${selected.profit}` : String(selected.profit);
            profitSpan.className = selected.profit > 0 ? 'green' : 'red';
            this._changeShopPrice({ target: countTd });
        };
        override.onchange = () => {
            Storage.setShopProfitOverride(shopId, itemId, override.checked);
            applyOverride();
        };
        maximum.onchange = () => {
            Storage.setShopMaxPriceOverride(shopId, itemId, maximum.checked);
            applyOverride();
        };
        countTd.append(` ${minShop.seller}`);

        const overrideTd = document.createElement('td');
        overrideTd.append(overrideLabel, ' ', maximumLabel);

        row.append(countTd, overrideTd);
        this._markShopRow(countTd);
    },

    // No offers: use the base-price limit when available, otherwise undercut
    // the gos offer by 1001. Round competitors down to 2; leave friends as-is.
    _adjustedPrice(minPrice, minShop) {
        if (minShop.isNoOffers) {
            if (Number.isFinite(minShop.maxAllowedPrice)) {
                return this._maximumShopPrice(minShop.maxAllowedPrice);
            }
            return minPrice - 1001;
        }
        if (!Settings.friends.includes(minShop.seller)) {
            return Math.floor((minPrice - 1) / 2) * 2;
        }
        return minPrice;
    },

    _maximumShopPrice(limit) {
        return Math.floor((limit - 900) / 1000) * 1000;
    },

    _changeShopPrice(event) {
        const cell = event.target.closest('td');
        cell.closest('tr').querySelectorAll('td input')[2].value = Number(cell.dataset.expected);
        AddLine._markShopRow(cell);
    },

    // Show a green check on the offer cell when the sell price already equals
    // the recommended price; remove it otherwise.
    _markShopRow(cell) {
        cell.querySelector('.saved-price--ok')?.remove();

        const sellInput = cell.closest('tr').querySelectorAll('td input')[2];
        if (sellInput && Number(sellInput.value) === Number(cell.dataset.expected)) {
            const ok = document.createElement('span');
            ok.className = 'saved-price--ok';
            ok.textContent = ' ✓';
            ok.title = 'Sell price matches the recommended price';
            cell.appendChild(ok);
        }
    },

    // Build the shop-table header controls: "countShop" on top, "apply all"
    // below, stacked in one cell. Both buttons (and a checkmark to the right of
    // each) keep their space from the start, so nothing jumps when offers load
    // or buttons are clicked. Returns refs so the caller can flip state later.
    //  - countShop ✓ shows when every offer has been fetched.
    //  - apply all is disabled until then; its ✓ shows once clicked.
    buildShopControls(table, onCountShop) {
        const header = [...table.rows].find((r) => r.textContent.includes('Цена продажи'));
        if (!header) {
            return null;
        }

        const makeCheck = () => {
            const check = document.createElement('span');
            check.className = 'green';
            check.textContent = ' ✓';
            check.style.visibility = 'hidden'; // reserve the space, no jump
            return check;
        };

        // countShop (top)
        const countButton = document.createElement('button');
        countButton.type = 'button';
        countButton.textContent = 'countShop';
        countButton.setAttribute('data-test-count-ship', '');
        countButton.className = 'apply-all apply-all--shop';
        const countCheck = makeCheck();
        const controls = { countButton, countCheck };
        countButton.onclick = (options = {}) => {
            countButton.disabled = true; // prevent a second run
            if (options.scroll !== false) Scroll.toElement(countButton, 0.1);
            controls.countPromise = Promise.resolve(onCountShop(options));
            controls.countPromise.catch((error) => {
                countButton.disabled = false;
                console.error('countShop failed', error);
            });
        };

        // apply all (bottom)
        const applyButton = document.createElement('button');
        applyButton.type = 'button';
        applyButton.textContent = 'apply all';
        applyButton.className = 'apply-all apply-all--shop';
        applyButton.disabled = true; // enabled once all offers are fetched
        const applyCheck = makeCheck();
        applyButton.onclick = (options = {}) => {
            (options.recommendations || controls.recommendations || []).forEach(({ row, input, price }) => {
                const cell = row.querySelector('[data-test-edit-price-in-property]');
                input.value = Number(cell ? cell.dataset.expected : price);
                if (cell) this._markShopRow(cell);
            });
            applyCheck.style.visibility = 'visible';
            if (options.scroll === false) return;
            const saveButton = table.closest('form')?.querySelector(
                'input[type="submit"][value="Сохранить настройки магазина"]'
            );
            Scroll.toElement(saveButton, 0.9, () => {
                saveButton.focus({ preventScroll: true });
            }, 'bottom');
        };

        const countLine = document.createElement('div');
        countLine.append(countButton, countCheck);
        const applyLine = document.createElement('div');
        applyLine.append(applyButton, applyCheck);

        const td = document.createElement('td');
        td.style.whiteSpace = 'nowrap'; // keep each check to the right of its button
        td.append(countLine, applyLine);
        header.appendChild(td);

        controls.applyAll = applyButton;
        return controls;
    },

    appendAdvertisementData(lineId, price, seller, cost) {
        let describtionText = document.getElementById(lineId).getElementsByTagName('td')[4].textContent;
        let startIndex = describtionText.indexOf("Предмет выставлен на продажу за $");
        let isSellerFriend = Settings.friends.includes(seller);

        let lessPrice = Math.floor((price - 1) / 10) * 10;
        let nameTd = document.getElementById(lineId).getElementsByTagName('td')[2];
        let describtionTd = document.getElementById(lineId).getElementsByTagName('td')[4];

        let describtionSpan = document.createElement('span');
        let nameSpan1 = document.createElement('span');
        let nameSpan2 = document.createElement('span');
        let setLess, setSame;

        if (startIndex > 0) {
            let myPrice = describtionText.substring((startIndex + 33), (describtionText.indexOf("\n")));
            let more = "[" + cost + "] More than " + seller + " on " + (myPrice - price) + " (" + price + ")";
            let same = "[" + cost + "] Same as " + seller + " (" + price + ")";
            setLess = "Set less(" + (myPrice - lessPrice) + ") " + lessPrice + "<br>";
            setSame = "Set same(" + (myPrice - price) + ") " + price;

            if (!isSellerFriend) {
                describtionSpan.innerHTML = more;
                nameSpan1.innerHTML = setLess;
                nameSpan1.setAttribute("set-price", lessPrice);
            } else if (myPrice > price) {
                describtionSpan.innerHTML = more;
                nameSpan1.innerHTML = setSame;
                nameSpan1.setAttribute("set-price", price);
            } else {
                describtionSpan.innerHTML = same;
            }
        } else {
            setLess = "Set less() " + lessPrice + "<br>";
            setSame = "Set same() " + price + "<br>";
            describtionSpan.innerHTML = "[" + cost + "]";
            if (!isSellerFriend) {
                nameSpan1.innerHTML = setLess;
                nameSpan1.setAttribute("set-price", lessPrice);
            } else {
                nameSpan1.innerHTML = setSame;
                nameSpan1.setAttribute("set-price", price);
            }
        }

        nameSpan1.onclick = _changePrice;
        describtionTd.insertBefore(describtionSpan, describtionTd.firstChild);
        nameTd.appendChild(nameSpan1);
        nameTd.appendChild(nameSpan2);
    },

    _changePrice(event) {
        let price = event.target.getAttribute("set-price");
        let url = event.target.parentNode.parentNode.parentNode.parentNode.parentNode.parentNode.getElementsByTagName('td')[4].getElementsByTagName('a')[0].href;
        Storage.setPrice(price);

        if (url.indexOf("market-i") > 0) {
            Http.get(url);
        }

        setTimeout(() => {
            let middleClick = new MouseEvent("click", { "button": 1, "which": 1 });
            let link = [].filter.call(document.getElementsByTagName('a'), elem => {
                return elem.innerHTML === "sell";
            })[0];

            link.dispatchEvent(middleClick);
        }, 800);
    },

    addItemLine(text, itemId, sortValues = []) {
        let itemLine = document.createElement('tr');
        itemLine.innerHTML = text;
        sortValues.forEach((value, column) => {
            itemLine.cells[column].dataset.sortValue = Number.isFinite(value) ? String(value) : '';
        });

        App.result.content.appendChild(itemLine);

        if (itemId) {
            const checkBox = itemLine.querySelector('input[type="checkbox"]');
            // Keep the original position even while the row lives in the bottom group.
            const position = document.createComment(`item: ${itemId}`);
            itemLine.before(position);
            const section = [...App.result.content.querySelectorAll('.section-header')].at(-1);
            const updateRow = () => {
                itemLine.classList.toggle('row--selected', checkBox.checked);
                if (checkBox.checked) {
                    itemLine.classList.remove('is-hidden');
                    App.result.checkedContent.appendChild(itemLine);
                } else {
                    position.after(itemLine);
                    itemLine.classList.toggle('is-hidden', section?.classList.contains('is-collapsed') || false);
                }
                App.result.updateCheckedSection();
                App.result.applySort();
            };
            checkBox.checked = Storage.hasItem(itemId);
            checkBox.onchange = () => {
                if (checkBox.checked) Storage.saveItem(itemId);
                else Storage.removeItem(itemId);
                updateRow();
            };
            updateRow();
        }

        return itemLine;
    },
}
