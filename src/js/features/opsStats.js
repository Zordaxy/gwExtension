/*
 * Архив в игре показывает только 5 последних налётов, поэтому скрипт ведёт свою историю:
 *  - при загрузке страницы забирает всё, что есть в «Архиве объектов»;
 *  - после каждого налёта ловит обновление архива в DOM (MutationObserver);
 *  - дубликаты отсекаются по ключу «дата время | объект | результат».
 * Данные хранятся в localStorage этого браузера (телефон и компьютер считают отдельно).
 */

// Keep history clearing available for future development, disabled in this build.
const HISTORY_CLEAR_ENABLED = false;

export const OpsStats = {
  init() {
    'use strict';

    var root = window,
        doc = root.document,
        KEY = 'gwOpsStats_v1',
        ARCHIVE_SIZE = 5,
        DAY = 86400000;

    var dossier = doc.getElementById('opdossier');
    if (root.location.pathname !== '/ops.php' || !dossier || doc.getElementById('gwos')) {
        return;
    }

    // Подписи строк берутся из подсказки игры как есть; здесь только переименования.
    var LABELS = {
        'Стоимость груза': 'Гроші (вантаж)',
        'Боевой опыт': 'Бойовий досвід',
        'Квестовый опыт': 'Витрати AP',
        'Опыт операции': 'Досвід операції'
    };
    var ORDER = ['Боевой опыт', 'Стоимость груза', 'Квестовый опыт', 'Опыт операции'];
    var WITH_AVG = {'Боевой опыт': 1, 'Стоимость груза': 1};
    var UNITS = {'Стоимость груза': 'Гб', 'Квестовый опыт': 'AP'};

    var PERIODS = [
        ['session', 'Сесія'],
        ['today', 'Сьогодні'],
        ['yesterday', 'Учора'],
        ['d7', '7 днів'],
        ['d30', '30 днів'],
        ['custom', 'Період']
    ];

    // ---------- хранилище ----------

    function fresh() {
        var now = Date.now();
        return {
            v: 1,
            seq: 0,
            sessionSeq: 0,
            sessionAt: now,
            entries: {},
            gaps: [],
            sections: {},
            ui: {period: 'session', from: '', to: '', collapsed: false}
        };
    }

    function load() {
        try {
            var d = JSON.parse(root.localStorage.getItem(KEY));
            if (d && d.v === 1 && d.entries) {
                // Remove unused fields from older builds without touching history.
                ['startedAt', 'units', 'missionResets'].forEach(function (key) { delete d[key]; });
                ['missionPeriod', 'missionFrom', 'missionTo'].forEach(function (key) { delete d.ui[key]; });
                d.sections = d.sections || {};
                // AP is authoritative in g['Квестовый опыт']; discard old estimates/trackers.
                ['apVersion', 'apTracking', 'missionCosts'].forEach(function (key) { delete d[key]; });
                Object.values(d.entries).forEach(function (entry) { delete entry.ap; });
                d.ui.periodAllTime = d.ui.periodAllTime ?? d.ui.period === 'all';
                if (d.ui.view === 'reference') d.ui.view = 'missions';
                return d;
            }
        } catch (e) {
            // повреждённые данные — стартуем с нуля
        }
        return null;
    }

    function save() {
        try {
            root.localStorage.setItem(KEY, JSON.stringify(st));
        } catch (e) {
            console.warn('[GW Ops Stats] не вдалося зберегти', e);
        }
    }

    // Перед каждым изменением перечитываем хранилище, чтобы две открытые вкладки не затирали друг друга.
    function mutate(fn) {
        st = load() || st;
        fn();
        save();
        render();
    }

    var st = load(),
        firstRun = !st;
    if (!st) {
        st = fresh();
    }

    root.sessionStorage.removeItem('gwOpsStats_tabId');

    // ---------- разбор ----------

    function num(s) {
        return parseFloat(String(s).replace(/[,\s]/g, '')) || 0;
    }

    function decode(raw) {
        var d = new root.DOMParser().parseFromString(
            '<body>' + raw.replace(/<br\s*\/?>/gi, '\n') + '</body>', 'text/html');
        return (d.body.textContent || '').replace(/\u00a0/g, ' ');
    }

    function toTs(m) {
        var now = new Date(),
            y = m[3] ? +m[3] : now.getFullYear();
        if (y < 100) {
            y += 2000;
        }
        var d = new Date(y, +m[2] - 1, +m[1], +m[4], +m[5]);
        // в архиве нет года: запись «из будущего» значит прошлый год (переход 31.12 -> 01.01)
        if (!m[3] && d.getTime() - now.getTime() > 2 * DAY) {
            d.setFullYear(y - 1);
        }
        return d.getTime();
    }

    var NUM_RE = '(\\d+(?:,\\d{3})*(?:\\.\\d+)?)';

    function parseRes(val, res) {
        var re = new RegExp('([^,+]+?)\\s*\\+\\s*' + NUM_RE, 'g'),
            m,
            rest = val;
        while ((m = re.exec(val)) !== null) {
            var name = m[1].trim();
            res[name] = (res[name] || 0) + num(m[2]);
            rest = rest.replace(m[0], '');
        }
        // предметы без количества: «Получено: Динамит»
        rest.split(',').forEach(function (x) {
            x = x.trim();
            if (x) {
                res[x] = (res[x] || 0) + 1;
            }
        });
    }

    function parseInfo(raw) {
        var out = {g: {}, res: {}, ev: []},
            numRe = new RegExp('^([+-])\\s*' + NUM_RE + '\\s*(.*)$');
        decode(raw).split(/\r?\n/).forEach(function (line) {
            line = line.trim();
            if (!line) {
                return;
            }
            var i = line.indexOf(':');
            if (i < 0) {
                out.ev.push(line);
                return;
            }
            var label = line.slice(0, i).trim(),
                val = line.slice(i + 1).trim();
            if (/^Получено/i.test(label)) {
                parseRes(val, out.res);
                return;
            }
            var m = numRe.exec(val);
            if (m) {
                out.g[label] = (out.g[label] || 0) + (m[1] === '-' ? -1 : 1) * num(m[2]);
                return;
            }
            if (/^Здоровье/i.test(label)) {
                return;
            }
            out.ev.push(label + ': ' + val);
        });
        return out;
    }

    function parseLine(el) {
        var t = el.querySelector('.opsm'),
            b = el.querySelector('b');
        if (!t || !b) {
            return null;
        }
        var when = t.textContent.trim(),
            m = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?\s+(\d{1,2}):(\d{2})/.exec(when);
        if (!m) {
            return null;
        }
        var nm = /«([^»]+)»/.exec(el.textContent),
            name = nm ? nm[1].trim() : '?',
            verdict = b.textContent.trim(),
            cls = /\bopok\b/.test(b.className) ? 'ok' : (/\bopbad\b/.test(b.className) ? 'bad' : ''),
            info = parseInfo(b.getAttribute('jstitle') || b.getAttribute('title') || '');
        return {
            key: when + '|' + name + '|' + verdict,
            t: toTs(m),
            n: name,
            r: verdict,
            c: cls,
            g: info.g,
            res: info.res,
            ev: info.ev
        };
    }

    function archiveCls(scope) {
        var inp = scope.querySelector('input[name="cls"]');
        if (inp && inp.value) {
            return inp.value;
        }
        var m = /[?&]cls=([^&#]+)/.exec(root.location.search);
        return m ? m[1] : '';
    }

    // ---------- сбор ----------

    function missionKey(entry) {
        return JSON.stringify([entry.k, entry.n]);
    }

    function missionAP(entry) {
        var value = entry.g['Квестовый опыт'];
        return Number.isFinite(value) && value > 0 ? value : null;
    }

    // The archive is shared across families; only current cards prove membership.
    function learnSections() {
        var params = new URLSearchParams(root.location.search),
            cls = archiveCls(dossier),
            fam = params.get('fam') || dossier.querySelector('[name="fam"]')?.value;
        if (!cls || !fam) return false;
        var link = Array.from(doc.querySelectorAll('#optabs a[href]')).find(function (el) {
            var url = new URL(el.href, root.location.href);
            return url.searchParams.get('cls') === cls && url.searchParams.get('fam') === fam;
        });
        var label = link ? link.textContent.replace(/\s*\(\d+\)\s*$/, '').trim() : fam;
        var names = Array.from(dossier.querySelectorAll('.opcardname')).map(function (el) {
            var match = /«([^»]+)»/.exec(el.textContent);
            return match ? match[1].trim() : '';
        }).filter(Boolean);
        st = load() || st;
        var key = JSON.stringify([cls, fam]), previous = st.sections[key];
        var missions = Array.from(new Set((previous?.missions || []).concat(names))).sort();
        if (previous && previous.label === label && JSON.stringify(previous.missions) === JSON.stringify(missions)) return false;
        st.sections[key] = {cls: cls, fam: fam, label: label, missions: missions};
        save();
        return true;
    }

    function ingest(lines, cls) {
        var parsed = [];
        Array.prototype.forEach.call(lines, function (el) {
            var p = parseLine(el);
            if (p) {
                parsed.push(p);
            }
        });
        if (!parsed.length) {
            return false;
        }
        var cur = load() || st,
            added = parsed.filter(function (p) {
                return !cur.entries[p.key];
            });
        if (!added.length) {
            return false;
        }

        st = cur;

        // Архив хранит только 5 записей: если все 5 новые и новее всего известного
        // из этого архива — между визитами могли быть налёты, которых скрипт не видел.
        var known = Object.keys(st.entries).map(function (k) {
            return st.entries[k];
        }).filter(function (e) {
            return e.k === cls;
        });
        if (known.length && added.length === parsed.length && parsed.length >= ARCHIVE_SIZE) {
            var lastKnown = Math.max.apply(null, known.map(function (e) {
                return e.t;
            }));
            var oldestNew = Math.min.apply(null, added.map(function (p) {
                return p.t;
            }));
            if (oldestNew > lastKnown) {
                st.gaps.push({a: lastKnown, b: oldestNew});
            }
        }

        added.sort(function (x, y) {
            return x.t - y.t;
        });
        added.forEach(function (p) {
            st.seq += 1;
            st.entries[p.key] = {s: st.seq, t: p.t, n: p.n, r: p.r, c: p.c, k: cls, g: p.g, res: p.res, ev: p.ev};
        });
        save();
        return true;
    }

    function scanPage() {

        var added = ingest(dossier.querySelectorAll('.oparch .oparchline'), archiveCls(dossier));
        var learned = learnSections();
        if (added || learned) {
            render();
        }
    }

    // ---------- подсчёт ----------

    function dayStart(ts) {
        var d = new Date(ts);
        d.setHours(0, 0, 0, 0);
        return d.getTime();
    }

    function parseDateInput(v, endOfDay) {
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
        if (!m) {
            return null;
        }
        var d = new Date(+m[1], +m[2] - 1, +m[3]);
        if (endOfDay) {
            d.setHours(23, 59, 59, 999);
        }
        return d.getTime();
    }

    // возвращает {test(entry), from, to} для выбранного периода
    function periodFilter(ui = st.ui) {
        var p = ui.period,
            today = dayStart(Date.now());
        if (p === 'session') {
            return {
                test: function (e) {
                    return e.s > st.sessionSeq;
                },
                from: st.sessionAt,
                to: Infinity
            };
        }
        var from = -Infinity,
            to = Infinity;
        if (p === 'today') {
            from = today;
        } else if (p === 'yesterday') {
            from = today - DAY;
            to = today - 1;
        } else if (p === 'd7') {
            from = today - 6 * DAY;
        } else if (p === 'd30') {
            from = today - 29 * DAY;
        } else if (p === 'custom') {
            var f = parseDateInput(ui.from, false),
                t = parseDateInput(ui.to, true);
            if (f !== null) {
                from = f;
            }
            if (t !== null) {
                to = t;
            }
        }
        return {
            test: function (e) {
                return e.t >= from && e.t <= to;
            },
            from: from,
            to: to
        };
    }

    function aggregate(include, filterUI) {
        var f = periodFilter(filterUI),
            a = {n: 0, ok: 0, verdicts: {}, g: {}, okVals: {}, res: {}, ev: {}, ap: 0, apG: {}, apRaids: 0, unknownAP: 0, first: Infinity, last: -Infinity};
        Object.keys(st.entries).forEach(function (k) {
            var e = st.entries[k];
            if (!f.test(e) || (include && !include(e))) {
                return;
            }
            a.n += 1;
            if (e.c === 'ok') {
                var ap = missionAP(e);
                if (ap !== null) {
                    a.ap += ap;
                    a.apRaids += 1;
                    Object.keys(WITH_AVG).forEach(function (label) { a.apG[label] = (a.apG[label] || 0) + (e.g[label] || 0); });
                } else a.unknownAP += 1;
            }
            if (e.c === 'ok') {
                a.ok += 1;
                // значения только с успешных налётов — для среднего/медианы
                Object.keys(WITH_AVG).forEach(function (l) {
                    (a.okVals[l] = a.okVals[l] || []).push(e.g[l] || 0);
                });
            }
            var vk = e.c + '|' + e.r;
            a.verdicts[vk] = (a.verdicts[vk] || 0) + 1;
            Object.keys(e.g).forEach(function (l) {
                a.g[l] = (a.g[l] || 0) + e.g[l];
            });
            Object.keys(e.res).forEach(function (r) {
                a.res[r] = (a.res[r] || 0) + e.res[r];
            });
            e.ev.forEach(function (x) {
                a.ev[x] = (a.ev[x] || 0) + 1;
            });
            a.first = Math.min(a.first, e.t);
            a.last = Math.max(a.last, e.t);
        });
        a.gaps = st.gaps.filter(function (g) {
            return g.b >= f.from && g.a <= f.to;
        });
        return a;
    }

    // ---------- отображение ----------

    function esc(s) {
        return String(s).replace(/[&<>"]/g, function (c) {
            return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c];
        });
    }

    function mean(arr) {
        return arr.reduce(function (x, y) {
            return x + y;
        }, 0) / arr.length;
    }

    function median(arr) {
        var s = arr.slice().sort(function (x, y) {
                return x - y;
            }),
            m = Math.floor(s.length / 2);
        return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }

    function fmt(n) {
        return (Math.round(n * 100) / 100).toLocaleString('en-US', {maximumFractionDigits: 2});
    }

    function signed(n) {
        return (n < 0 ? '−' : '+') + fmt(Math.abs(n));
    }

    function pad(n) {
        return n < 10 ? '0' + n : String(n);
    }

    function hTime(ts) {
        var d = new Date(ts);
        return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    function isoDate(ts) {
        var d = new Date(ts);
        return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }

    function unit(label) {
        return UNITS[label] ? '&nbsp;' + esc(UNITS[label]) : '';
    }

    var css = doc.createElement('style');
    css.textContent =
        '#gwos .ophead{cursor:pointer;user-select:none;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}' +
        '#gwos .gwos-sum{font-weight:normal;opacity:.8}' +
        '#gwos .gwos-per{display:flex;flex-wrap:wrap;gap:1px;margin:0 0 8px}' +
        '#gwos .gwos-per .opb{flex:1 1 auto;text-align:center;padding:3px 8px}' +
        '#gwos .gwos-range{margin:0 0 8px}' +
        '#gwos .gwos-range input{font:inherit;margin:0 4px}' +
        '#gwos table{border-collapse:collapse;width:100%}' +
        '#gwos td{padding:2px 0;vertical-align:top}' +
        '#gwos td.gwos-l{width:1%;white-space:nowrap;padding-right:12px}' +
        '#gwos td b{white-space:nowrap}' +
        '#gwos .gwos-foot{margin:8px 0 2px}' +
        '#gwos .gwos-foot a{cursor:pointer;border-bottom:1px dotted;text-decoration:none}' +
        '#gwos .gwos-warn{color:#b36b00;margin-top:4px}';
    doc.head.appendChild(css);
    css.textContent += '#gwos .gwos-table-scroll{overflow-x:auto}#gwos button{font:inherit}' +
        '#gwos .gwos-reference th{text-align:left}#gwos .gwos-reference td{padding:5px 12px 5px 0}' +
        '#gwos .gwos-success{white-space:nowrap}#gwos .gwos-mission-name{cursor:help}';

    var panel = doc.createElement('div');
    panel.className = 'oppanel';
    panel.id = 'gwos';
    // Архив — последний блок внутри #opdossier, а игра после каждого налёта
    // перезаписывает содержимое #opdossier. Поэтому панель ставим сразу ПОСЛЕ контейнера:
    // визуально это отдельный блок под архивом, и подмена его не затрагивает.
    dossier.parentNode.insertBefore(panel, dossier.nextSibling);

    function row(label, valueHtml) {
        return '<tr><td class="gwos-l">' + label + '</td><td>' + valueHtml + '</td></tr>';
    }

    function perAP(a, label, compact = false) {
        if (!WITH_AVG[label]) return '';
        var title = 'AP з поля «Квестовый опыт» в архіві гри. Лише успішні місії. Враховано: ' + a.apRaids +
            '; без відомої вартості AP: ' + a.unknownAP + '. Місії без AP, невдалі нальоти, відступи та згорілі наводки не враховуються.';
        var value = a.ap ? '~' + fmt(Math.trunc(a.apG[label] / a.ap)) + unit(label) : '-';
        return ' <span class="opsm gwos-per-ap" title="' + esc(title) + '">' +
            (compact ? value : '(на 1 AP: ' + value + ')') + '</span>';
    }

    function renderMissions() {
        var filterUI = st.ui.period === 'custom' ? st.ui : {period: 'all'};
        return '<div class="opsm">Статистика за назвами місій ' +
            (filterUI.period === 'custom' ? 'за вибраний період.' : 'за весь час.') + '</div>' + renderReference(filterUI);
    }

    function renderReference(filterUI) {
        var familyOrder = ['abandoned', 'ports', 'periphery', 'terminals', 'shadow', 'cartel', 'military'];
        var tabOrder = new Map(Array.from(doc.querySelectorAll('#optabs a[href]')).map(function (link, index) {
            var params = new URL(link.href, root.location.href).searchParams;
            return [JSON.stringify([params.get('cls'), params.get('fam')]), index];
        }));
        function rank(section) {
            var key = JSON.stringify([section.cls, section.fam]);
            if (tabOrder.has(key)) return tabOrder.get(key);
            var index = familyOrder.indexOf(section.fam);
            return index < 0 ? Infinity : index;
        }
        var sections = Object.values(st.sections).sort(function (a, b) {
            return a.cls.localeCompare(b.cls) || rank(a) - rank(b) || a.label.localeCompare(b.label);
        });
        var known = new Set();
        sections.forEach(function (section) {
            section.missions.forEach(function (name) { known.add(missionKey({k: section.cls, n: name})); });
        });
        // Preserve statistics for archived missions whose section has not been learned yet.
        var unknown = new Map();
        Object.values(st.entries).forEach(function (entry) {
            if (known.has(missionKey(entry))) return;
            if (!unknown.has(entry.k)) unknown.set(entry.k, new Set());
            unknown.get(entry.k).add(entry.n);
        });
        unknown.forEach(function (names, cls) {
            sections.push({cls: cls, label: 'Розділ ще не визначено', missions: Array.from(names).sort()});
        });
        var totals = new Map();
        var histories = new Map(), filter = periodFilter(filterUI);
        Object.values(st.entries).filter(function (entry) { return filter.test(entry); })
            .sort(function (a, b) { return b.t - a.t || b.s - a.s; })
            .forEach(function (entry) {
                var key = missionKey(entry);
                if (!histories.has(key)) histories.set(key, []);
                histories.get(key).push((missionAP(entry) !== null ? fmt(missionAP(entry)) : '-') +
                    ' AP — ' + fmt(entry.g['Боевой опыт'] || 0) + ' exp — ' + entry.r);
            });
        var h = ['<div class="opsm">Список поповнюється з карток місій під час відвідування розділів. Одна місія може бути в кількох розділах.</div>',
            '<div class="gwos-table-scroll"><table class="gwos-reference"><thead><tr><th>Розділ</th><th>Місії</th><th>Успішність</th><th>exp/AP</th><th>гб/АР</th></tr></thead><tbody>'];
        sections.forEach(function (section) {
            var href = '/ops.php?cls=' + encodeURIComponent(section.cls) + '&fam=' + encodeURIComponent(section.fam);
            var sectionHtml = (section.fam ? '<a href="' + esc(href) + '">' + esc(section.label) + '</a>' : esc(section.label)) +
                ' <span class="opsm">(' + esc(section.cls) + ')</span>';
            if (!section.missions.length) {
                h.push('<tr><td>' + sectionHtml + '</td><td>no missions met</td><td colspan="3">—</td></tr>');
                return;
            }
            section.missions.forEach(function (name, index) {
                var key = missionKey({k: section.cls, n: name});
                if (!totals.has(key)) totals.set(key, aggregate(function (entry) { return missionKey(entry) === key; }, filterUI));
                var a = totals.get(key);
                var history = histories.get(key);
                var tooltip = history ? history.join('\n') : 'Немає записів за вибраний період.';
                h.push('<tr class="gwos-mission" data-mission="' + esc(key) + '">');
                if (index === 0) h.push('<td rowspan="' + section.missions.length + '">' + sectionHtml + '</td>');
                h.push('<td><span class="gwos-mission-name" title="' + esc(tooltip) + '">«' + esc(name) + '»</span></td><td class="gwos-success"><b>' + a.n + '</b> : ' + (a.n ? Math.round(a.ok / a.n * 100) : 0) + '% успіху</td>',
                    '<td>' + perAP(a, 'Боевой опыт', true) + '</td><td>' + perAP(a, 'Стоимость груза', true) + '</td></tr>');
            });
        });
        if (!sections.length) h.push('<tr><td colspan="5">Відвідайте розділ із картками місій.</td></tr>');
        h.push('</tbody></table></div>');
        return h.join('');
    }

    function render() {
        var a = aggregate(),
            ui = st.ui,
            perName = '',
            h = [];

        PERIODS.forEach(function (p) {
            if (p[0] === ui.period) {
                perName = p[1];
            }
        });
        if (ui.period === 'all') perName = 'За весь час';

        // шапка: в свёрнутом виде — краткий итог
        var sum = '';
        if (ui.collapsed) {
            sum = perName + ': ' + a.n + ' оп.';
            if (a.g['Боевой опыт']) {
                sum += ' · ' + signed(a.g['Боевой опыт']) + ' БД';
            }
            if (a.g['Стоимость груза']) {
                sum += ' · ' + signed(a.g['Стоимость груза']) + unit('Стоимость груза');
            }
        }
        h.push('<div class="ophead"><span>Статистика операцій ' + (ui.collapsed ? '▸' : '▾') +
            '</span><span class="gwos-sum">' + sum + '</span></div>');

        if (!ui.collapsed) {
            h.push('<div class="oparch">');
            h.push('<div class="gwos-per">');
            PERIODS.forEach(function (p) {
                h.push('<a class="opb' + ((p[0] === ui.period || (p[0] === 'custom' && ui.period === 'all')) && (!ui.view || ui.view === 'total') ? ' oppri' : '') + '" data-per="' + p[0] + '">' + p[1] + '</a>');
            });
            [['missions', 'За місіями']].forEach(function (tab) {
                h.push('<button type="button" class="opb' + (ui.view === tab[0] ? ' oppri' : '') + '" data-view="' + tab[0] + '">' + tab[1] + '</button>');
            });
            h.push('</div>');

            if (ui.period === 'custom' || ui.period === 'all') {
                var allTime = ui.period === 'all';
                h.push('<div class="gwos-range"><label><input type="checkbox" data-period-all-time' + (allTime ? ' checked' : '') +
                    '>За весь час</label> | з<input type="date" data-rng="from" value="' + esc(ui.from) + '"' + (allTime ? ' disabled' : '') +
                    '>до<input type="date" data-rng="to" value="' + esc(ui.to) + '"' + (allTime ? ' disabled' : '') + '></div>');
            }

            if (ui.view === 'missions') {
                h.push(renderMissions(), '</div>');
                panel.innerHTML = h.join('');
                return;
            }

            if (!a.n) {
                h.push('<div class="opsm">За цей період нальотів немає.' +
                    (ui.period === 'session' ? ' Дані з’являться після наступного нальоту.' : '') + '</div>');
            } else {
                h.push('<table>');

                var vparts = [];
                Object.keys(a.verdicts).sort(function (x, y) {
                    return a.verdicts[y] - a.verdicts[x];
                }).forEach(function (vk) {
                    var i = vk.indexOf('|'),
                        c = vk.slice(0, i),
                        cls = c === 'ok' ? 'opok' : (c === 'bad' ? 'opbad' : '');
                    vparts.push('<span class="' + cls + '">' + esc(vk.slice(i + 1)) + ' ' + a.verdicts[vk] + '</span>');
                });
                h.push(row('Нальотів', '<b>' + a.n + '</b> · ' + vparts.join(' · ') +
                    ' <span class="opsm">(' + Math.round(a.ok / a.n * 100) + '% успіху)</span>'));

                var labels = ORDER.filter(function (l) {
                    return l in a.g;
                }).concat(Object.keys(a.g).filter(function (l) {
                    return ORDER.indexOf(l) < 0;
                }));
                labels.forEach(function (l) {
                    var v = '<b>' + (l === 'Квестовый опыт' ? fmt(a.g[l]) : signed(a.g[l])) + unit(l) + '</b>';
                    v += perAP(a, l);
                    var ok = a.okVals[l];
                    if (WITH_AVG[l] && ok && ok.length > 1) {
                        v += ' <span class="opsm">(за успіх: ~' + fmt(Math.round(mean(ok))) +
                            ', медіана ' + fmt(Math.round(median(ok))) + ')</span>';
                    }
                    h.push(row(esc(LABELS[l] || l), v));
                });

                var res = Object.keys(a.res).sort(function (x, y) {
                    return a.res[y] - a.res[x];
                });
                if (res.length) {
                    h.push(row('Ресурси', res.map(function (r) {
                        return '<b>' + esc(r) + ' +' + fmt(a.res[r]) + '</b>';
                    }).join(', ')));
                }

                var ev = Object.keys(a.ev);
                if (ev.length) {
                    h.push(row('Інше', ev.map(function (x) {
                        return '<span class="opbad">' + esc(x) + (a.ev[x] > 1 ? ' ×' + a.ev[x] : '') + '</span>';
                    }).join('<br>')));
                }

                h.push('</table>');
            }

            if (a.gaps.length) {
                h.push('<div class="opsm gwos-warn">⚠ Можливо, пропущено нальоти: ' + a.gaps.map(function (g) {
                    return hTime(g.a) + ' – ' + hTime(g.b);
                }).join(', ') + '. Архів гри показує лише 5 останніх, а сторінку між ними не відкривали.</div>');
            }

            var total = Object.keys(st.entries).length;
            h.push('<div class="opsm gwos-foot">Сесія з ' + hTime(st.sessionAt) +
                ' · в історії: ' + total + ' · <a data-act="reset">скинути сесію</a>' +
                ' · <button type="button" data-act="wipe"' + (HISTORY_CLEAR_ENABLED ? '' : ' disabled') +
                '>очистити історію</button></div>');

            h.push('</div>');
        }

        panel.innerHTML = h.join('');
    }

    panel.addEventListener('click', function (e) {
        var t = e.target;
        if (t.closest && t.closest('.ophead')) {
            mutate(function () {
                st.ui.collapsed = !st.ui.collapsed;
            });
            return;
        }
        var per = t.getAttribute('data-per');
        var view = t.getAttribute('data-view');
        if (view) {
            mutate(function () { st.ui.view = view; });
            return;
        }
        if (per) {
            mutate(function () {
                st.ui.period = per === 'custom' && st.ui.periodAllTime ? 'all' : per;
                st.ui.view = 'total';
                if (per === 'custom' && !st.ui.from) {
                    st.ui.from = isoDate(Date.now() - 6 * DAY);
                    st.ui.to = isoDate(Date.now());
                }
            });
            return;
        }
        var act = t.getAttribute('data-act');
        if (act === 'reset' && root.confirm('Скинути сесію? Історія для інших періодів збережеться.')) {
            mutate(function () {
                st.sessionSeq = st.seq;
                st.sessionAt = Date.now();
            });
        } else if (act === 'wipe' && HISTORY_CLEAR_ENABLED && root.confirm('Видалити всю зібрану історію нальотів?')) {
            st = fresh();
            save();
            ingest(dossier.querySelectorAll('.oparch .oparchline'), archiveCls(dossier));
            st.sessionSeq = st.seq;
            st.sessionAt = Date.now();
            save();
            render();
        }
    });

    panel.addEventListener('change', function (e) {
        if (e.target.matches('[data-period-all-time]')) {
            var allTime = e.target.checked;
            mutate(function () {
                st.ui.periodAllTime = allTime;
                st.ui.period = allTime ? 'all' : 'custom';
            });
            return;
        }
        var which = e.target.getAttribute('data-rng');
        if (which) {
            var v = e.target.value;
            mutate(function () {
                st.ui[which] = v;
            });
        }
    });

    // другая вкладка обновила данные — перерисовать
    function onStorage(e) {
        if (e.key === KEY) {
            st = load() || st;
            render();
        }
    }
    root.addEventListener('storage', onStorage);

    // ---------- запуск ----------

    ingest(dossier.querySelectorAll('.oparch .oparchline'), archiveCls(dossier));
    learnSections();
    if (firstRun) {
        // «сессия» стартует сейчас: налёты, которые уже были в архиве, идут только в историю
        st.sessionSeq = st.seq;
        st.sessionAt = Date.now();
    }
    // Persist migration cleanup even when the current archive has no new entries.
    save();
    render();

    // игра после налёта подменяет содержимое #opdossier — ловим новый архив
    var timer = null;
    var observer = new root.MutationObserver(function () {
        clearTimeout(timer);
        timer = setTimeout(scanPage, 300);
    });
    observer.observe(dossier, {childList: true, subtree: true});
    var tabs = doc.getElementById('optabs');
    if (tabs) observer.observe(tabs, {childList: true, subtree: true, attributes: true});

    this.destroy = function () {
        observer.disconnect();
        clearTimeout(timer);
        root.removeEventListener('storage', onStorage);
        panel.remove();
        css.remove();
    };
  },
};
