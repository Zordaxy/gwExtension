export class Result {
    constructor(blacker) {
        this.blacker = blacker;
        let html = '\
                    <table class="item-finder__table">\
                        <thead>\
                            <tr><th colspan="10">Результати пошуку <span class="item-finder__progress"></span><a href="#" id="closeResult" class="item-finder__search-results-close">закрити</a></th></tr>\
                            <tr class="colspan">\
                                <th class="smallBox"></th>\
                                <th class="item">Предмет</th>\
                                <th class="cost">Маг Ціна</th>\
                                <th class="cost">Собівартість</th>\
                                <th class="cost">Оголошення</th>\
                                <th class="dur">Різниця</th>\
                                <th class="cost" title="(Маг Ціна − Собівартість) × min(100 / години виробництва, 12)">Прибуток/день</th>\
                                <th class="cost">Ресурс</th>\
                                <th class="cost">Наявність</th>\
                                <th class="smallBox" title="Виробництво">✓</th>\
                            </tr>\
                        </thead>\
                        <tbody class="item-finder__search-results-holder">\
                        </tbody>\
                        <tbody class="item-finder__checked-results-holder">\
                            <tr class="section-header is-hidden"><th colspan="10">Skipped <a href="#" class="item-finder__search-results-close section-toggle">закрити</a></th></tr>\
                        </tbody>\
                    </table>\
                ';
        this._result = document.createElement('div');
        this._result.className = 'item-finder__search-results is-hidden';
        this._result.innerHTML = html;
        this.content = this._result.querySelector('.item-finder__search-results-holder');
        this.checkedContent = this._result.querySelector('.item-finder__checked-results-holder');
        this.checkedHeader = this.checkedContent.querySelector('.section-header');
        this.checkedHeader.querySelector('.section-toggle').onclick = (event) => {
            event.preventDefault();
            this.checkedHeader.classList.toggle('is-collapsed');
            this.updateCheckedSection();
        };
        this.progress = this._result.querySelector('.item-finder__progress');
        this.sortColumn = null;
        this.sortDirection = 'descending';
        this.columnHeaders = [...this._result.querySelector('tr.colspan').cells];
        this.columnHeaders.forEach((header, column) => {
            if (!header.textContent.trim()) return;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'item-finder__sort';
            button.textContent = header.textContent;
            header.replaceChildren(button);
            header.setAttribute('aria-sort', 'none');
            button.onclick = () => {
                this.sortDirection = this.sortColumn === column
                    ? (this.sortDirection === 'descending' ? 'ascending' : 'descending')
                    : (column === 1 ? 'ascending' : 'descending');
                this.sortColumn = column;
                this.columnHeaders.forEach((cell, index) => {
                    if (cell.hasAttribute('aria-sort')) {
                        cell.setAttribute('aria-sort', index === column ? this.sortDirection : 'none');
                    }
                });
                this.applySort();
            };
        });
        document.body.appendChild(this._result);
        document.getElementById("closeResult").onclick = (e) => {
            this.close(e);
        }
    }
    close(e) {
        if (e) e.preventDefault();
        this._result.classList.add('is-hidden');
        this.blacker.hide();
    }

    open() {
        this.content.innerHTML = '';
        this.checkedContent.replaceChildren(this.checkedHeader);
        this.checkedHeader.classList.remove('is-collapsed');
        this.updateCheckedSection();
        this.content.closest('table').tFoot?.remove();
        this.progress.textContent = '';
        this._result.classList.remove('is-hidden');
    }

    setProgress(phase, current, total) {
        this.progress.textContent = `${phase} (${current}/${total})`;
    }

    updateCheckedSection() {
        const collapsed = this.checkedHeader.classList.contains('is-collapsed');
        this.checkedHeader.classList.toggle('is-hidden', this.checkedContent.rows.length === 1);
        this.checkedHeader.querySelector('.section-toggle').textContent = collapsed ? 'показати' : 'закрити';
        [...this.checkedContent.rows].slice(1).forEach((row) => {
            row.classList.toggle('is-hidden', collapsed);
        });
    }

    applySort() {
        if (this.sortColumn === null) return;
        const column = this.sortColumn;
        const direction = this.sortDirection === 'ascending' ? 1 : -1;
        const valueOf = (row) => {
            const cell = row.cells[column];
            if (column === 1) return cell?.textContent.trim() || null;
            const raw = cell?.dataset.sortValue;
            return raw === undefined || raw === '' ? null : Number(raw);
        };
        const compare = (left, right) => {
            const a = valueOf(left);
            const b = valueOf(right);
            // Missing and still-loading values stay at the end in either direction.
            if (a === null) return b === null ? 0 : 1;
            if (b === null) return -1;
            return direction * (column === 1 ? a.localeCompare(b) : a - b);
        };
        for (const body of [this.content, this.checkedContent]) {
            const rows = [...body.rows].filter((row) => !row.classList.contains('section-header'));
            if (body === this.content) {
                // Category labels no longer describe the rows once sorting spans categories.
                body.querySelectorAll('.section-header').forEach((header) => header.classList.add('is-hidden'));
                rows.forEach((row) => row.classList.remove('is-hidden'));
            }
            rows.sort(compare).forEach((row) => body.appendChild(row));
        }
    }
};
