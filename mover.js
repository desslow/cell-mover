// ==UserScript==
// @name         Ozon Cell Mover
// @namespace    ozon-cell-mover
// @version      0.1.3
// @description  Быстрое перемещение ячеек.
// @match        https://turbo-pvz.ozon.ru/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(() => {
    'use strict';
    const KEY = Symbol.for('ozon-cell-mover');
    if (window[KEY]) return;
    window[KEY] = true;

    const QR = '#';
    const ROUTES = ['/search', '/outbound/selection'];
    const PUT = '/p-api/address-storage/AddressStorageApi/PutEntities';
    const ROW = 'tr[data-testid^="wms-transfer-row-"]';
    const TEST = name => `[data-testid="wms-transfer-row-${name}"]`;
    const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim();
    const txt = el => norm(el?.textContent);
    const visible = el => !!el?.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const enabled = el => visible(el) && !el.disabled && el.getAttribute('aria-disabled') !== 'true';
    const path = () => location.pathname.replace(/\/+$/, '') || '/';
    const active = () => ROUTES.includes(path());
    const VERSION = '0.1.3';
    const journal = [];
    let debugHost, debugUI, debugOpen = false, keyboardTrace = true, lastTraceAt = 0, traceCount = 0;
    const DEBUG_HOTKEY = 'Ctrl+Shift+M';
    let currentStatus = 'Запуск…';
    function log(...args) {
        const line = new Date().toLocaleTimeString('ru-RU', { hour12: false }) + ' ' + args.map(x => typeof x === 'string' ? x : JSON.stringify(x)).join(' ');
        console.info('[CellMover]', ...args);
        journal.push(line);
        if (journal.length > 150) journal.shift();
        if (debugUI && debugOpen) renderDebug();
    }
    function status(message) {
        currentStatus = message;
        if (debugOpen) renderDebug();
    }
    function toggleDebug(force) {
        debugOpen = typeof force === 'boolean' ? force : !debugOpen;
        mountDebug();
        renderDebug();
        if (debugOpen) log('Панель отладки открыта · '+DEBUG_HOTKEY);
        else log('Панель отладки скрыта · '+DEBUG_HOTKEY);
    }
    function renderDebug() {
        if (!debugUI || !debugHost) return;
        debugHost.hidden = !debugOpen;
        debugUI.panel.hidden = !debugOpen;
        if (!debugOpen) return;
        debugUI.out.textContent = journal.join('\n');
        debugUI.out.scrollTop = debugUI.out.scrollHeight;
    }
    function mountDebug() {
        if (!document.body || debugHost?.isConnected) return;
        debugHost = document.createElement('div');
        debugHost.id = 'cell-mover-debug';
        debugHost.hidden = true;
        Object.assign(debugHost.style, { position:'fixed', bottom:'8px', left:'8px', zIndex:'2147483647' });
        const shadow = debugHost.attachShadow({mode:'open'});
        shadow.innerHTML = `<style>
            :host{font:12px/1.4 Arial,sans-serif;color:#fff; color-scheme:dark} *{box-sizing:border-box}
            button{cursor:pointer;background:#334155;color:#fff;border:1px solid #64748b;border-radius:6px;padding:5px 8px;font:inherit}
            button:hover{background:#475569}
            #panel{width:min(560px,92vw);background:#17202e;border:1px solid #64748b;border-radius:8px;padding:8px;box-shadow:0 4px 18px #0005}
            #panel[hidden]{display:none} #out{height:220px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;background:#0f172a;margin:7px 0;padding:6px;color:#dbeafe}
            .bar{display:flex;flex-wrap:wrap;gap:5px;align-items:center} .hint{color:#cbd5e1;margin-top:5px}
            .title{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px}
            .title strong{font-size:13px}
        </style><section id="panel" hidden><div class="title"><strong>Cell Mover · отладка</strong><button id="hide">Скрыть</button></div><div class="bar"><button id="test">Тест # (открыть)</button><button id="copy">Копировать лог</button><button id="clear">Очистить</button><label><input id="trace" type="checkbox" checked> Клавиши</label></div><div class="hint">Панель скрыта по умолчанию. Горячая клавиша: `+DEBUG_HOTKEY+`.</div><pre id="out"></pre></section>`;
        const $ = id => shadow.getElementById(id);
        debugUI = { panel:$('panel'), out:$('out') };
        $('trace').checked = keyboardTrace;
        $('trace').addEventListener('change', e => {keyboardTrace = e.target.checked; log('Диагностика клавиш: '+keyboardTrace);});
        $('test').addEventListener('click', () => {log('Ручной тест из панели'); launch();});
        $('clear').addEventListener('click', () => {journal.length=0; renderDebug();});
        $('hide').addEventListener('click', () => toggleDebug(false));
        $('copy').addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(journal.join('\n')); log('Журнал скопирован'); }
            catch (err) { log('Не удалось скопировать: выделите журнал мышью.'); }
        });
        document.body.append(debugHost);
        renderDebug();
    }
    function traceKey(e) {
        if (!keyboardTrace || !active() || e.composedPath?.().includes(debugHost)) return;
        if (e.type !== 'keydown') return;
        const now = performance.now();
        if (now-lastTraceAt>600) traceCount=0;
        lastTraceAt=now;
        const printable = typeof e.key === 'string' && e.key.length === 1;
        if (printable) traceCount++;
        // Не записываем целые товарные/клиентские штрихкоды: только первый символ и длину серии.
        if (e.key==='Enter' || e.key==='Tab') {
            log(`key ${e.key} · символов в серии: ${traceCount} · фокус: ${e.target?.tagName || '?'}`); traceCount=0;
        } else if ((!printable && !['Shift','Control','Alt','Meta'].includes(e.key)) || (printable && (traceCount===1 || qrKey(e)))) {
            log(`key=${JSON.stringify(e.key)} code=${e.code || '?'} shift=${!!e.shiftKey} trusted=${e.isTrusted} focus=${e.target?.tagName || '?'}`);
        }
    }
    function simulateRealClick(el) {
        if (!enabled(el)) throw new Error('Элемент скрыт или недоступен');
        let rect=el.getBoundingClientRect();
        if (rect.bottom<=0 || rect.top>=innerHeight || rect.right<=0 || rect.left>=innerWidth) {
            el.scrollIntoView({block:'center', inline:'nearest', behavior:'instant'}); rect=el.getBoundingClientRect();
        }
        const clientX=Math.round((Math.max(0,rect.left)+Math.min(innerWidth,rect.right))/2);
        const clientY=Math.round((Math.max(0,rect.top)+Math.min(innerHeight,rect.bottom))/2);
        const hit=document.elementFromPoint(clientX,clientY);
        if (!hit || !el.contains(hit)) throw new Error('Элемент перекрыт или вне области видимости');
        const target=hit;
        const base={view:window,clientX,clientY,screenX:window.screenX+clientX,screenY:window.screenY+clientY,button:0,composed:true};
        const mouse=(type,buttons=0,bubbles=true)=>target.dispatchEvent(new MouseEvent(type,{...base,bubbles,cancelable:bubbles,buttons,detail:['mousedown','mouseup','click'].includes(type)?1:0}));
        const pointer=(type,buttons=0,bubbles=true)=>{
            if (typeof PointerEvent==='function') target.dispatchEvent(new PointerEvent(type,{...base,bubbles,cancelable:bubbles,buttons,pointerId:1,pointerType:'mouse',isPrimary:true,pressure:buttons?0.5:0}));
        };
        log(`simulateRealClick: ${txt(el)} · ${el.tagName} · ${clientX},${clientY}`);
        pointer('pointerover'); pointer('pointerenter',0,false); mouse('mouseover'); mouse('mouseenter',0,false);
        pointer('pointerdown',1); mouse('mousedown',1); pointer('pointerup'); mouse('mouseup');
        if (!target.isConnected) {log('Элемент исчез до click; повторный клик не отправлен.'); return;}
        mouse('click');
        log('simulateRealClick: click отправлен');
    }
    let route = '', rowStates = new Map(), lastRow = null, lastTransitionAt = -Infinity, s = null;
    let suffixUntil = 0, audio = null;
    let noticeTimer, notice;

    function say(message, error = false) {
        log(message); status(message);
        if (!document.body) return;
        if (!notice?.isConnected) {
            notice = document.createElement('div');
            notice.setAttribute('role', 'status');
            Object.assign(notice.style, {
                position: 'fixed', bottom: '20px', right: '20px', zIndex: '2147483647',
                maxWidth: '360px', padding: '12px 16px', borderRadius: '10px',
                color: '#fff', font: '14px/1.45 Arial,sans-serif', pointerEvents: 'none',
                boxShadow: '0 4px 18px #0003'
            });
            document.body.append(notice);
        }
        notice.style.background = error ? '#9a2530' : '#263746';
        notice.textContent = message;
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => notice?.remove(), 4200);
    }

    function unlockAudio() {
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            audio ||= new AC();
            if (audio.state === 'suspended') audio.resume().catch(() => {});
        } catch (_) {}
    }
    function successSound() {
        if (audio?.state !== 'running') return;
        try {
            const t = audio.currentTime;
            [740, 990].forEach((freq, i) => {
                const osc = audio.createOscillator(), gain = audio.createGain();
                const start = t + i * 0.105;
                osc.type = 'sine'; osc.frequency.value = freq;
                gain.gain.setValueAtTime(0.001, start);
                gain.gain.exponentialRampToValueAtTime(0.13, start + 0.012);
                gain.gain.exponentialRampToValueAtTime(0.001, start + 0.11);
                osc.connect(gain); gain.connect(audio.destination);
                osc.start(start); osc.stop(start + 0.12);
            });
        } catch (_) {}
    }

    function reset(message) {
        s = null;
        if (message) say(message, true);
        else status(active() ? 'Готов' : 'Вне рабочей страницы');
    }
    function syncRoute() {
        const next = path() + location.search + location.hash;
        if (next === route) return false;
        route = next;
        reset(); lastRow = null; lastTransitionAt = -Infinity; rowStates = new Map(); suffixUntil = 0; eatenSuffix = ''; qrCode = '';
        log('Маршрут: '+path()+' · '+(active()?'активен':'неактивен'));
        if (path() === '/outbound/selection') updateRows(true);
        return true;
    }
    function rowId(el) { return el.getAttribute('data-testid'); }
    function updateRows(baseline = false) {
        if (path() !== '/outbound/selection') return;
        const changed = [], currentStates = new Map();
        for (const row of document.querySelectorAll(ROW)) {
            const id = rowId(row), state = txt(row.querySelector(TEST('state-badge')));
            if (!id || !state) continue;
            const prev = rowStates.get(id);
            if (!baseline && prev === 'Не выполнено' && state === 'Выполнено') changed.push(id);
            currentStates.set(id, state);
            if (lastRow?.id === id && state !== 'Выполнено') lastRow = null;
        }
        rowStates = currentStates;
        if (lastRow && !rowStates.has(lastRow.id)) lastRow = null;
        if (changed.length > 1) {
            lastTransitionAt = performance.now();
            lastRow = null;
            log('Несколько строк завершены одновременно — цель неизвестна.');
        } else if (changed.length === 1) {
            const now = performance.now();
            // Соседние переходы в одном коротком пакете тоже считаем неоднозначными.
            if (now - lastTransitionAt < 350) {
                lastRow = null;
                log('Близкие переходы статусов — цель неизвестна.');
            } else {
                lastRow = { id: changed[0], time: now };
                log('Зафиксирован переход в «Выполнено»: '+changed[0]); status('Товар запомнен');
            }
            lastTransitionAt = now;
        }
    }
    function findRow(id) {
        const rows = [...document.querySelectorAll(ROW)].filter(r => rowId(r) === id && visible(r));
        return rows.length === 1 ? rows[0] : null;
    }
    function buttons(root, name) {
        return [...root.querySelectorAll('button')].filter(b => visible(b) && txt(b) === name);
    }
    function leaves(root, name) {
        return [...root.querySelectorAll('div,span,h1,h2,h3,label')].filter(el =>
            txt(el) === name && visible(el) && ![...el.children].some(c => txt(c) === name));
    }
    function findDrawer() {
        const matches = new Set();
        for (const h of leaves(document, 'Изменение ячейки')) {
            for (let p = h.parentElement; p && p !== document.body; p = p.parentElement) {
                if (buttons(p, 'Сохранить').length === 1 && buttons(p, 'Отмена').length === 1 &&
                    [...p.querySelectorAll('label')].some(l => visible(l) && txt(l) === 'Новая ячейка')) {
                    matches.add(p); break;
                }
            }
        }
        return matches.size === 1 ? [...matches][0] : null;
    }
    function cellInfo(drawer) {
        const labels = [...drawer.querySelectorAll('label')].filter(l => visible(l) && txt(l) === 'Новая ячейка');
        if (labels.length !== 1) return null;
        const input = labels[0].control || document.getElementById(labels[0].htmlFor);
        const container = input?.closest('[data-popover-reference="true"]');
        if (!container || !drawer.contains(container)) return null;
        // Используем только постоянный префикс компонента, а не CSS-хэш.
        const tags = [...container.querySelectorAll('[class*="ozi__input__tagWrapper__"]')].filter(visible);
        if (tags.length !== 1 || !txt(tags[0])) return null;
        return {
            address: txt(tags[0]),
            recommended: leaves(drawer, 'Выбрана рекомендованная').length > 0,
            expanded: container.closest('[aria-expanded]')?.getAttribute('aria-expanded') === 'true'
        };
    }
    function searchTarget() {
        const matches = new Map();
        for (const h of leaves(document, 'Ячейка')) {
            for (let p = h.parentElement; p && p !== document.body; p = p.parentElement) {
                const bs = buttons(p, 'Изменить');
                if (bs.length > 1 || p.querySelector('table') || txt(p).length >= 250) break;
                if (bs.length === 1) {
                    // Заголовок с кнопкой может находиться отдельно от адреса.
                    const rest = txt(p).replace('Ячейка', '').replace('Изменить', '').trim();
                    if (!matches.has(bs[0])) matches.set(bs[0], null);
                    if (rest && leaves(p, 'Ячейка').length === 1) {
                        matches.set(bs[0], rest); break;
                    }
                }
            }
        }
        if (matches.size !== 1) return null;
        const [button, oldAddress] = [...matches][0];
        return { button, oldAddress, entityId: getEntityId(location.href), barcode: null };
    }
    function getEntityId(url) {
        try {
            const filter = JSON.parse(new URL(url, location.href).searchParams.get('filter') || '{}');
            const e = filter.entity;
            return e?.type === 'PROTON_ENTITY_TYPE_WMS_INSTANCE' && e.id != null ? String(e.id) : null;
        } catch (_) { return null; }
    }
    // В отборе окно может показывать название товара вместо его штрихкода.
    // В присланной разметке название — первый элемент блока описания (3-я колонка).
    function rowProductName(row) {
        const description = row.cells?.[2]?.firstElementChild;
        return txt(description?.firstElementChild) || null;
    }
    function drawerSubtitle(drawer) {
        const titles = leaves(drawer, 'Изменение ячейки');
        if (titles.length !== 1) return '';
        const subtitle = titles[0].nextElementSibling;
        return visible(subtitle) ? txt(subtitle) : '';
    }
    function confirmDrawerTarget(st, drawer) {
        if (!st.target.rowId) return true; // /search: однозначная кнопка в блоке ячейки
        const subtitle = drawerSubtitle(drawer);
        if (!subtitle) return null; // заголовок ещё может загружаться
        const barcode = st.target.barcode;
        const name = st.target.productName;
        // Ищем штрихкод только в подзаголовке, не во всём окне.
        const barcodeMatch = barcode && subtitle.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(barcode.toLowerCase());
        const nameMatch = name && subtitle === name;
        if (barcodeMatch || nameMatch) {
            log('Товар подтверждён: '+(barcodeMatch ? 'по штрихкоду' : 'по названию')+
                ' · строка: '+st.target.rowId+' · entityId: '+(st.target.entityId || 'недоступен'));
            return true;
        }
        log('Товар не совпал · ожидалось название: '+(name || 'нет')+' · заголовок: '+subtitle);
        return false;
    }
    function selectionTarget() {
        if (!lastRow) return null;
        const row = findRow(lastRow.id);
        if (!row || txt(row.querySelector(TEST('state-badge'))) !== 'Выполнено') return null;
        const bs = [...row.querySelectorAll(TEST('dst-cell'))].filter(visible);
        if (bs.length !== 1 || !bs[0].closest('[class*="_clickableBadge_"]') &&
            !bs[0].className.includes('ozi__badge__clickable__')) return null;
        const barcode = row.querySelector(TEST('barcode'));
        const link = barcode?.closest('a[href]');
        return { button: bs[0], oldAddress: txt(bs[0]), entityId: link ? getEntityId(link.href) : null,
            barcode: txt(barcode) || null, productName: rowProductName(row), rowId: lastRow.id };
    }
    function launch() {
        syncRoute();
        if (!active()) return say('Страница не поддерживается.', true);
        log('Запуск операции на '+path());
        unlockAudio();
        if (s || findDrawer()) return say('Окно смены ячейки уже открыто.');
        if (path() === '/outbound/selection') updateRows();
        const target = path() === '/search' ? searchTarget() : selectionTarget();
        log('Поиск цели: '+(target?'найдена':'не найдена')+' · кнопок Изменить: '+buttons(document,'Изменить').length+' · строк: '+rowStates.size+' · последний товар: '+(lastRow?.id || 'нет'));
        if (!target || !enabled(target.button)) return say(path() === '/search'
            ? 'Не найдена однозначная кнопка «Изменить».'
            : 'Последний упакованный товар не определён. Упакуйте товар при включённом плагине.', true);
        if (target.rowId) {
            log('Цель отбора: '+(target.productName || 'название не найдено')+' · штрихкод: '+(target.barcode ? 'есть' : 'нет')+' · entityId: '+(target.entityId || 'недоступен'));
            if (!target.barcode && !target.productName) return say('Не удалось определить товар в строке. Измените ячейку вручную.', true);
        }
        s = { phase: 'opening', route, target, started: performance.now(), scanText: '', lastKey: 0 };
        status('Открываю окно…');
        try { simulateRealClick(target.button); } catch (err) { reset('Не удалось открыть окно: '+err.message); }
    }

    function tick() {
        if (syncRoute() || !s) return;
        const st = s, now = performance.now();
        if (st.phase === 'saving') {
            if (now - st.saveTime > 15000) reset('Нет подтверждения сервера. Проверьте ячейку вручную.');
            return;
        }
        if (st.phase === 'opening') {
            const drawer = findDrawer();
            if (drawer) {
                if (!st.drawerSeen) {st.drawerSeen=true; log('Окно «Изменение ячейки» найдено');}
                const info = cellInfo(drawer);
                if (info) {
                    const confirmed = confirmDrawerTarget(st, drawer);
                    if (confirmed === false) return reset('Не удалось подтвердить товар в открытом окне. Сохраните вручную.');
                    if (confirmed === null) {
                        if (now - st.started > 8000) reset('Подзаголовок товара не найден. Сохраните вручную.');
                        return;
                    }
                    st.drawer = drawer; st.initial = info; st.subtitle = st.target.rowId ? drawerSubtitle(drawer) : null; st.phase = 'waiting';
                    st.waitStart = now; log('Начальная ячейка: '+info.address+' · рекомендована: '+info.recommended);
                    say('Сканируйте нужную ячейку.');
                }
            }
            if (st.phase === 'opening' && now - st.started > 8000) reset('Окно или поле новой ячейки не найдено.');
            return;
        }
        if (st.phase !== 'waiting') return;
        if (!visible(st.drawer) || findDrawer() !== st.drawer) {log('Окно закрыто или заменено: операция сброшена'); return reset();}
        if (st.target.rowId && drawerSubtitle(st.drawer) !== st.subtitle) return reset('Товар в окне изменился. Автосохранение отменено.');
        if (now - st.waitStart > 60000) return reset('Время ожидания сканирования истекло. Сохраните вручную.');
        if (!st.scanDone || now - st.scanDone > 6000) return;
        const info = cellInfo(st.drawer);
        const changed = info && (info.address !== st.initial.address || (st.initial.recommended && !info.recommended));
        if (!changed || info.expanded || info.recommended) { st.candidate = null; return; }
        const signature = info.address + '|' + info.recommended;
        if (st.candidate?.signature !== signature) {
            st.candidate = { signature, time: now }; log('Подтверждён выбор новой ячейки: '+info.address); return;
        }
        if (now - st.candidate.time < 160) return;
        const save = buttons(st.drawer, 'Сохранить');
        if (save.length !== 1 || !enabled(save[0])) return;
        st.expected = info.address; st.phase = 'saving'; st.saveTime = now;
        status('Сохраняю '+st.expected+'…');
        try { simulateRealClick(save[0]); } catch (err) { reset('Не удалось нажать «Сохранить»: '+err.message); }
    }

    function stop(e) { if(e.cancelable) e.preventDefault(); e.stopImmediatePropagation(); }
    function qrKey(e) {
        return !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === QR || (e.key === '№' && e.code === 'Digit3'));
    }
    let lastQrAt = -Infinity, qrCode = '', eatenSuffix = '';
    function acceptQr(e, via) {
        stop(e);
        const now = performance.now();
        if (now-lastQrAt < 120 || e.repeat) return;
        lastQrAt = now; qrCode = e.code || ''; suffixUntil = now+650; eatenSuffix='';
        log('QR перехвачен через '+via+' · '+JSON.stringify(e.key ?? e.data ?? QR));
        // Не открываем окно в середине сканирования: ждём suffix либо короткую паузу.
        const stamp=now, launchRoute=route;
        setTimeout(() => { if (lastQrAt===stamp && route===launchRoute && active()) launch(); }, 90);
    }
    window.addEventListener('keydown', e => {
        syncRoute(); traceKey(e);
        if (e.code==='KeyM' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) { stop(e); toggleDebug(); return; }
        if (!active() || e.composedPath?.().includes(debugHost)) return;
        if (qrKey(e)) { acceptQr(e,'keydown'); return; }
        if ((e.key==='Enter' || e.key==='Tab') && performance.now()<suffixUntil) {
            stop(e); eatenSuffix=e.key; suffixUntil=0; log('Суффикс QR подавлен: '+e.key); return;
        }
        if (!['Shift','Alt','Control','Meta'].includes(e.key)) suffixUntil=0;
        if (!s || s.phase!=='waiting' || !e.isTrusted || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
        const now=performance.now();
        if (e.key==='Enter' || e.key==='Tab') {
            if(s.scanText && now-s.lastKey<500) {s.scanDone=now; s.candidate=null; log('Сканирование ячейки: '+s.scanText.length+' символов; '+e.key+' передан Ozon');}
            s.scanText=''; return;
        }
        if (typeof e.key==='string' && e.key.length===1) {
            if(now-s.lastKey>180) s.scanText='';
            s.scanText+=e.key; s.lastKey=now; s.scanDone=0; s.candidate=null;
        }
    },true);
    window.addEventListener('keypress', e => {
        if (!active() || e.composedPath?.().includes(debugHost)) return;
        if(qrKey(e)) {acceptQr(e,'keypress'); return;}
        if(e.key===eatenSuffix) stop(e);
    },true);
    window.addEventListener('keyup', e => {
        if (!active()) return;
        if(qrKey(e) || (qrCode && e.code===qrCode && performance.now()-lastQrAt<650)) {stop(e); qrCode='';}
        if(e.key===eatenSuffix) {stop(e); eatenSuffix='';}
    },true);
    window.addEventListener('beforeinput', e => {
        if(!active() || e.composedPath?.().includes(debugHost)) return;
        if(e.data===QR || e.data==='№') {
            if(e.cancelable) acceptQr(e,'beforeinput');
            else log('beforeinput QR не отменяемый: требуется проверить способ ввода сканера');
        }
    },true);
    window.addEventListener('paste', e => {
        if(!active() || e.composedPath?.().includes(debugHost)) return;
        if(e.clipboardData?.getData('text/plain')?.trim()===QR) acceptQr(e,'paste');
    },true);

    function isPut(url, method) {
        try { const u = new URL(url, location.href); return u.origin === location.origin && u.pathname === PUT && String(method).toUpperCase() === 'POST'; }
        catch (_) { return false; }
    }
    function currentSave() {
        return s?.phase === 'saving' && s.route === route && route === path() + location.search + location.hash ? s : null;
    }
    function asJson(value) {
        try { return typeof value === 'string' ? JSON.parse(value) : value; } catch (_) { return null; }
    }
    function verify(st, body, response, ok) {
        if (s !== st || currentSave() !== st) return;
        const p = asJson(body), r = asJson(response);
        const item = p?.entities?.[0]?.entityId;
        // Не связываем с операцией чужой запрос.
        if (p?.entities?.length !== 1 || !item || norm(p?.targetShelf?.address) !== st.expected ||
            (st.target.entityId && String(item.id) !== st.target.entityId)) {log('PutEntities: запрос не совпал с ожидаемой операцией'); return;}
        log('PutEntities: ответ получен · HTTP '+(ok?'OK':'ERROR'));
        if (!ok) return reset('Ozon вернул ошибку сохранения. Проверьте ячейку.');
        if (r?.positions?.length !== 1) return reset('Сервер не подтвердил точное перемещение. Проверьте ячейку.');
        const pos = r.positions[0];
        if (String(pos?.entity?.id) !== String(item.id) || pos?.entity?.type !== item.type ||
            String(pos?.shelf?.id) !== String(p.targetShelf.id) || norm(pos?.shelf?.address) !== st.expected ||
            pos?.shelf?.sourceType !== p.targetShelf.sourceType) {
            return reset('Ответ сервера не совпал с запросом. Проверьте ячейку.');
        }
        if (st.target.rowId && lastRow?.id === st.target.rowId) lastRow = null;
        s = null;
        if (st.target.oldAddress && st.target.oldAddress === st.expected) {
            say(`Ячейка ${st.expected} подтверждена, но не изменилась.`);
        } else {
            say(`Ячейка ${st.expected}: перемещение подтверждено.`);
            successSound();
        }
    }
    const originalFetch = window.fetch;
    if (typeof originalFetch === 'function') window.fetch = function(input, init) {
        const url = typeof input === 'string' || input instanceof URL ? input : input?.url;
        const method = init?.method || input?.method || 'GET';
        const st = isPut(url, method) ? currentSave() : null;
        let body = null;
        if (st) {
            log('PutEntities обнаружен (fetch)');
            try {
                body = init?.body !== undefined ? Promise.resolve(init.body) :
                    input instanceof Request ? input.clone().text() : Promise.resolve(null);
            } catch (_) { body = Promise.resolve(null); }
        }
        const result = originalFetch.apply(this, arguments);
        if (st) result.then(res => {
            try {
                const copy = res.clone();
                Promise.all([body, copy.text()]).then(([p, r]) => verify(st, p, r, res.ok)).catch(() => {});
            } catch (_) {}
        }, () => { if (s === st) reset('Ошибка сети при сохранении. Проверьте ячейку.'); });
        return result;
    };
    const xhrMeta = new WeakMap();
    const originalOpen = XMLHttpRequest.prototype.open, originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
        const result = originalOpen.apply(this, arguments);
        xhrMeta.set(this, { method, url }); return result;
    };
    XMLHttpRequest.prototype.send = function(body) {
        const meta = xhrMeta.get(this);
        const st = meta && isPut(meta.url, meta.method) ? currentSave() : null;
        if (st) {
            log('PutEntities обнаружен (XHR)');
            this.addEventListener('loadend', () => {
                try {
                    const response = this.responseType === 'json' ? this.response : this.responseText;
                    verify(st, body, response, this.status >= 200 && this.status < 300);
                } catch (_) {}
            }, { once: true });
        }
        return originalSend.apply(this, arguments);
    };

    let scheduled = false;
    const observer = new MutationObserver(() => {
        if (scheduled) return;
        scheduled = true;
        queueMicrotask(() => {
            scheduled = false;
            if (!syncRoute()) updateRows();
            if (s) tick();
        });
    });
    function start() {
        if (!document.documentElement) return setTimeout(start, 0);
        syncRoute();
        observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
        setInterval(() => { if (!syncRoute() && s) tick(); }, 120);
        mountDebug();
        setInterval(mountDebug, 1000);
        log('Версия '+VERSION+' запущена · '+document.readyState+' · перехват клавиш включён · панель: '+DEBUG_HOTKEY);
    }
    start();
})();
