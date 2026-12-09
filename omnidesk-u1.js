try {
(function () {
  'use strict';

  if (window.__timetrack && window.__timetrack.active) {
    try { console.warn('[timetrack] уже запущен'); } catch (e) { }
    return;
  }

  var SEND_URL = 'https://umschool.net/_jts/api/s/track';
  var IDLE_MS = 2 * 60 * 1000;
  var LEAVE_DELAY_MS = 200;
  var POLL_MS = 1000;
  var DIALOG_HEADING = 'Выберите статус, который получит обращение по чату';
  var LOG_LIMIT = 200;
  var CASE_URL_RE = /\/cases\/record\/(\d+-\d+)/;
  var LAST_KEY = 'timetrack.lastCase';
  var CLOSE_KEY = 'timetrack.pendingClose';
  var TAB_CLOSE_KEY = 'timetrack.pendingTabClose';
  var LAST_CLOSE_KEY = 'timetrack.lastClose';

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function hhmmss(d) {
    d = d || new Date();
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }

  function safe(fn, label) {
    try { return fn(); } catch (e) {
      try { console.warn('[timetrack] ошибка в ' + label + ':', e); } catch (_) { }
      return undefined;
    }
  }

  function rid() {
    return Math.random().toString(36).slice(2, 8) + '-' + Date.now().toString(36);
  }

  function readStore(key) {
    try {
      var raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeStore(key, value) {
    try {
      if (value === null) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(value));
    } catch (e) { }
  }

  function readGlobals() {
    var g = {};
    try { g.CurrentCaseId = CurrentCaseId; } catch (e) { g.CurrentCaseId = undefined; }
    try { g.CurrentStaffId = CurrentStaffId; } catch (e) { g.CurrentStaffId = undefined; }
    return g;
  }

  function present(v) {
    return !(v === undefined || v === null || String(v) === '' || String(v) === '0');
  }

  function getCaseInfo() {
    var g = readGlobals();
    var number = null;
    try {
      var m = CASE_URL_RE.exec(location.pathname + location.hash);
      if (m) number = m[1];
    } catch (e) { }
    if (present(g.CurrentCaseId)) return { id: String(g.CurrentCaseId), number: number };
    if (number) return { id: number, number: number };
    return { id: null, number: number };
  }

  function staffId() {
    var g = readGlobals();
    return present(g.CurrentStaffId) ? String(g.CurrentStaffId) : null;
  }

  function tabId() {
    try {
      var id = sessionStorage.getItem('timetrack.tabId');
      if (!id) {
        id = rid();
        sessionStorage.setItem('timetrack.tabId', id);
      }
      return id;
    } catch (e) {
      return 'no-storage';
    }
  }

  var state = {
    tabId: tabId(),
    startedAt: new Date().toISOString(),
    events: [],
    lastInput: Date.now(),
    activity: 'active',
    away: null,
    lastCaseId: null,
    tabCloseQueued: false,
    caseClosedId: null,
    closedByButton: null,
    chosenStatus: null,
    appLeaveTimer: null,
    tabLeaveTimer: null
  };

  function pageVisibility() {
    try { return document.visibilityState || 'unknown'; } catch (e) { return 'unknown'; }
  }

  function flags() {
    var focused = false;
    try { focused = document.hasFocus(); } catch (e) { }
    return { visibility: pageVisibility(), focused: focused, activity: state.activity };
  }

  function statusLabel(kind) {
    return kind === 'waiting' ? 'в ожидании' : 'закрытое';
  }

  function selectedText(select) {
    if (!select || !select.options || select.selectedIndex < 0) return null;
    var text = String(select.options[select.selectedIndex].textContent || '').replace(/\s+/g, ' ').trim();
    if (!text || text === 'не назначен') return null;
    return text.slice(0, 80);
  }

  function labelTitle(label) {
    var span = label.querySelector('span.lbl');
    var raw = span ? (span.childNodes[0] && span.childNodes[0].textContent) || span.textContent : '';
    return String(raw || '').replace(/\s+/g, ' ').trim();
  }

  /* Тему берём только у поля с точной подписью «Тема диалога». */
  function readMarkup() {
    var topic = null;
    var labels = document.querySelectorAll('label.rlt.select-lbl');
    var i;
    for (i = 0; i < labels.length; i++) {
      if (labelTitle(labels[i]) === 'Тема диалога') {
        topic = selectedText(labels[i].querySelector('select'));
      }
    }
    return { topic: topic };
  }

  function payload(eventName, extra) {
    var info = getCaseInfo();
    var f = flags();
    var markup = readMarkup();
    var row = {
      event: eventName,
      event_ts: new Date().toISOString(),
      ts: hhmmss(),
      case_id: info.id,
      case_number: info.number,
      staff_id: staffId(),
      tab_id: state.tabId,
      visibility: f.visibility,
      focused: f.focused,
      activity: f.activity,
      omnidesk_host: location.hostname,
      topic: markup.topic
    };
    if (extra) {
      Object.keys(extra).forEach(function (k) { row[k] = extra[k]; });
    }
    return row;
  }

  function remember(row) {
    state.events.push(row);
    while (state.events.length > LOG_LIMIT) state.events.shift();
    try { console.log('[timetrack]', row.ts, row.event, row); } catch (e) { }
  }

  function jitsuBody(row) {
    var data = {
      event_ts: row.event_ts,
      case_id: row.case_id,
      case_number: row.case_number,
      staff_id: row.staff_id,
      tab_id: row.tab_id,
      visibility: row.visibility,
      focused: row.focused,
      activity: row.activity,
      omnidesk_host: row.omnidesk_host || null,
      reason: row.reason || null,
      previous_case_id: row.previous_case_id || null,
      next_case_id: row.next_case_id || null,
      mark_id: row.mark_id || null,
      void_mark_id: row.void_mark_id || null,
      topic: row.topic || null
    };
    return {
      type: 'track',
      event: row.event,
      timestamp: row.event_ts,
      sentAt: new Date().toISOString(),
      properties: { event_type: 'event', event_data: JSON.stringify(data) }
    };
  }

  function dispatch(row) {
    remember(row);
    if (!SEND_URL || typeof fetch !== 'function' || row.dispatched) return;
    row.dispatched = true;
    try {
      fetch(SEND_URL, {
        method: 'POST',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(jitsuBody(row))
      }).catch(function () { });
    } catch (e) { }
  }

  function track(eventName, extra) {
    dispatch(payload(eventName, extra));
  }

  function saveLastCase(info) {
    info = info || getCaseInfo();
    if (!info.id) return;
    writeStore(LAST_KEY, {
      tab_id: state.tabId,
      case_id: info.id,
      case_number: info.number,
      topic: readMarkup().topic || null
    });
    state.lastCaseId = info.id;
  }

  function savedTopic(saved, caseId) {
    if (!saved || saved.case_id !== caseId) return null;
    return saved.topic || null;
  }

  function sameTab(saved) {
    return !!(saved && saved.tab_id === state.tabId && saved.case_id);
  }

  /* Обновление той же страницы не начинает новую сессию.
     Другой case_id — закрытие старого обращения и открытие нового. */
  function openFromStorage() {
    var info = getCaseInfo();
    var saved = readStore(LAST_KEY);
    if (!info.id) return;
    if (sameTab(saved) && saved.case_id === info.id) {
      state.lastCaseId = info.id;
      return;
    }
    if (sameTab(saved) && saved.case_id !== info.id) {
      if (state.closedByButton !== saved.case_id) {
        track('omnidesk_case_close', {
          reason: 'switch',
          case_id: saved.case_id,
          case_number: saved.case_number,
          next_case_id: info.id,
          topic: savedTopic(saved, saved.case_id)
        });
      }
      track('omnidesk_case_open', { reason: 'switch', previous_case_id: saved.case_id });
    } else {
      track('omnidesk_case_open', { reason: 'first' });
    }
    saveLastCase(info);
  }

  function onCasePoll() {
    var info = getCaseInfo();
    var next = info.id;
    var prev = state.lastCaseId;
    if (String(next) === String(prev)) {
      if (next) saveLastCase(info);
      return;
    }
    if (prev) {
      var saved = readStore(LAST_KEY);
      track('omnidesk_case_close', {
        reason: 'switch',
        case_id: prev,
        case_number: saved && saved.case_id === prev ? saved.case_number : null,
        next_case_id: next,
        topic: savedTopic(saved, prev)
      });
    }
    state.lastCaseId = next;
    state.caseClosedId = null;
    if (next) {
      track('omnidesk_case_open', { reason: 'switch', previous_case_id: prev });
      saveLastCase(info);
    }
  }

  function cancelTimer(name) {
    if (!state[name]) return;
    clearTimeout(state[name]);
    state[name] = null;
  }

  function focusInIframe() {
    var active = null;
    try { active = document.activeElement; } catch (e) { return false; }
    return !!(active && active.tagName && String(active.tagName).toLowerCase() === 'iframe');
  }

  /* blur при сворачивании приходит раньше hidden. Ждём, чтобы не записать оба ухода. */
  function scheduleAppLeave() {
    cancelTimer('appLeaveTimer');
    state.appLeaveTimer = setTimeout(function () {
      state.appLeaveTimer = null;
      safe(function () {
        if (pageVisibility() !== 'visible' || state.away === 'tab' || state.away === 'app') return;
        if (focusInIframe()) return;
        state.away = 'app';
        track('omnidesk_case_app_leave');
      }, 'app leave');
    }, LEAVE_DELAY_MS);
  }

  /* Короткий hidden при перезагрузке отменяется в pagehide и не становится уходом. */
  function scheduleTabLeave() {
    cancelTimer('tabLeaveTimer');
    state.tabLeaveTimer = setTimeout(function () {
      state.tabLeaveTimer = null;
      safe(function () {
        if (pageVisibility() !== 'hidden' || state.away === 'tab') return;
        state.away = 'tab';
        track('omnidesk_case_tab_leave');
      }, 'tab leave');
    }, LEAVE_DELAY_MS);
  }

  function onHidden() {
    cancelTimer('appLeaveTimer');
    if (state.away === 'tab' || state.away === 'app') return;
    scheduleTabLeave();
  }

  function onVisible() {
    cancelTimer('tabLeaveTimer');
    if (state.away !== 'tab') return;
    state.away = null;
    track('omnidesk_case_tab_return');
  }

  function onBlur() {
    if (pageVisibility() !== 'visible' || state.away === 'tab' || state.away === 'app') return;
    scheduleAppLeave();
  }

  function onFocus() {
    cancelTimer('appLeaveTimer');
    if (state.away !== 'app') return;
    if (pageVisibility() !== 'visible') return;
    state.away = null;
    track('omnidesk_case_app_return');
  }

  function markInput() {
    state.lastInput = Date.now();
    if (state.activity !== 'active') {
      state.activity = 'active';
      track('omnidesk_case_active');
    }
  }

  function checkIdle() {
    if (state.away) return;
    if (state.activity === 'active' && Date.now() - state.lastInput >= IDLE_MS) {
      state.activity = 'idle';
      track('omnidesk_case_idle');
    }
  }

  function isFinishChat(text) {
    return /завершить\s*чат/i.test(text || '');
  }

  function isConfirmFinish(text) {
    return /завершить/i.test(text || '') && !/чат/i.test(text || '');
  }

  function isCancel(text) {
    return /отмен/i.test(text || '');
  }

  function statusKind(text) {
    text = text || '';
    if (/ожидани/i.test(text)) return 'waiting';
    if (/закрыт/i.test(text)) return 'closed';
    if (/открыт/i.test(text)) return 'open';
    return null;
  }

  function statusDialog() {
    var nodes = document.querySelectorAll('div, section, form, [role="dialog"]');
    var best = null;
    var bestLen = 1e9;
    var i;
    var t;
    for (i = 0; i < nodes.length && i < 3000; i++) {
      t = nodes[i].textContent || '';
      if (t.indexOf(DIALOG_HEADING) < 0) continue;
      if (t.indexOf('Завершить') < 0) continue;
      if (t.length < bestLen) {
        best = nodes[i];
        bestLen = t.length;
      }
    }
    return best;
  }

  function buttonLooksOn(node) {
    var pressed = '';
    try { pressed = node.getAttribute('aria-pressed') || node.getAttribute('aria-selected') || ''; } catch (e) { }
    if (pressed === 'true') return true;
    var cls = typeof node.className === 'string' ? node.className : '';
    return /active|selected|current|pressed|checked|btn-on|is-on/i.test(cls);
  }

  function chosenInDialog(dialog) {
    if (!dialog) return state.chosenStatus;
    var buttons = dialog.querySelectorAll('button, [role="button"], a, input[type="button"]');
    var statuses = [];
    var i;
    for (i = 0; i < buttons.length; i++) {
      var kind = statusKind(uiLabel(buttons[i]));
      if (!kind) continue;
      statuses.push({ node: buttons[i], kind: kind });
      if (buttonLooksOn(buttons[i])) return kind;
    }
    if (statuses.length >= 2) {
      var colors = [];
      for (i = 0; i < statuses.length; i++) {
        try { colors.push(window.getComputedStyle(statuses[i].node).backgroundColor || ''); }
        catch (e) { colors.push(''); }
      }
      for (i = 0; i < statuses.length; i++) {
        var n = 0;
        var j;
        for (j = 0; j < colors.length; j++) if (colors[j] && colors[j] === colors[i]) n++;
        if (colors[i] && n === 1) return statuses[i].kind;
      }
    }
    return state.chosenStatus;
  }

  function uiLabel(node) {
    var bits = [];
    try {
      if (node.getAttribute) {
        bits.push(node.getAttribute('aria-label') || '');
        bits.push(node.getAttribute('title') || '');
      }
    } catch (e) { }
    var text = node.innerText || node.textContent || node.value || '';
    bits.push(String(text).replace(/\s+/g, ' ').trim().slice(0, 80));
    return bits.join(' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  /* Метка пишется сразу. Если страница осталась — уходит отсюда.
     Если открылось другое обращение — уходит уже со следующей загрузки, один раз. */
  function queueCaseClose(reason, control) {
    var info = getCaseInfo();
    if (!info.id || state.caseClosedId === info.id) return;
    var mark = payload('omnidesk_case_close', {
      reason: reason,
      mark_id: rid(),
      control: control
    });
    state.caseClosedId = info.id;
    dispatch(mark);
    writeStore(CLOSE_KEY, mark);
    writeStore(LAST_CLOSE_KEY, mark);
  }

  function flushQueuedClose() {
    var pending = readStore(CLOSE_KEY);
    if (!pending) return;
    writeStore(CLOSE_KEY, null);
    state.closedByButton = pending.case_id;
    if (pending.dispatched) return;
    var now = getCaseInfo();
    if (!now.id || pending.case_id !== now.id) pending.reason = pending.reason || 'carried';
    dispatch(pending);
  }

  function replayLastClose() {
    var mark = readStore(LAST_CLOSE_KEY);
    if (!mark || !mark.mark_id) return;
    writeStore(LAST_CLOSE_KEY, null);
    var i;
    for (i = 0; i < state.events.length; i++) {
      if (state.events[i].mark_id === mark.mark_id) return;
    }
    remember(mark);
  }

  function closeControl(node, text) {
    return {
      tag: (node.tagName || '').toLowerCase(),
      id: node.id || '',
      text: text
    };
  }

  function shortLabel(node) {
    if (!node || node.nodeType !== 1) return '';
    var direct = '';
    var i;
    if (node.childNodes) {
      for (i = 0; i < node.childNodes.length; i++) {
        if (node.childNodes[i].nodeType === 3) direct += node.childNodes[i].textContent;
      }
    }
    direct = direct.replace(/\s+/g, ' ').trim();
    if (!direct) direct = String(node.value || '').replace(/\s+/g, ' ').trim();
    if (!direct && node.childNodes && node.childNodes.length === 1) {
      direct = String(node.innerText || '').replace(/\s+/g, ' ').trim();
    }
    if (direct.length > 48) return '';
    return direct;
  }

  function selectedStatusOnPage() {
    if (state.chosenStatus === 'waiting' || state.chosenStatus === 'closed') return state.chosenStatus;
    var nodes = document.querySelectorAll('button, a, span, label, div, input');
    var i;
    for (i = 0; i < nodes.length && i < 2500; i++) {
      var kind = statusKind(shortLabel(nodes[i]));
      if (kind !== 'waiting' && kind !== 'closed') continue;
      if (buttonLooksOn(nodes[i])) return kind;
    }
    return null;
  }

  function anchorStatus(node) {
    if (!node || !node.closest) return null;
    var a = node.closest('a.req-status-closed, a.req-status-waiting, a.req-status-wait, a.req-status-open, .req-status-action a.tab-title');
    if (!a) return null;
    var cls = typeof a.className === 'string' ? a.className : '';
    var text = String(a.textContent || '').replace(/\s+/g, ' ').trim();
    if (/req-status-closed/.test(cls) || /закрыт/i.test(text)) return 'closed';
    if (/req-status-wait/.test(cls) || /ожидани/i.test(text)) return 'waiting';
    if (/req-status-open/.test(cls) || /открыт/i.test(text)) return 'open';
    return null;
  }

  function activeBarStatus() {
    var a = document.querySelector('.req-status-action a.tab-title.active-item, .req-status-action a.tab-title.manual-active');
    return anchorStatus(a);
  }

  function selectedCaseStatus() {
    var fromBar = activeBarStatus();
    if (fromBar === 'waiting' || fromBar === 'closed') return fromBar;
    if (state.chosenStatus === 'waiting' || state.chosenStatus === 'closed') return state.chosenStatus;
    var selects = document.querySelectorAll('select');
    var i, j;
    for (i = 0; i < selects.length; i++) {
      var hasStatus = false;
      for (j = 0; j < selects[i].options.length; j++) {
        if (statusKind(selects[i].options[j].textContent || '')) hasStatus = true;
      }
      if (!hasStatus || selects[i].selectedIndex < 0) continue;
      var kind = statusKind(selects[i].options[selects[i].selectedIndex].textContent || '');
      if (kind === 'waiting' || kind === 'closed') return kind;
    }
    return selectedStatusOnPage();
  }

  function onCloseClick(ev) {
    var start = ev.target;
    if (start && start.nodeType !== 1) start = start.parentElement;
    if (!clickMightClose(start)) return;
    var dialog = statusDialog();
    var fromAnchor = anchorStatus(start);
    if (fromAnchor === 'open') {
      state.chosenStatus = 'open';
      return;
    }
    if (fromAnchor === 'waiting' || fromAnchor === 'closed') {
      state.chosenStatus = fromAnchor;
      if (!dialog) {
        queueCaseClose(fromAnchor, { tag: 'a', id: 'req-status-' + fromAnchor, text: statusLabel(fromAnchor) });
      }
      return;
    }
    var save = start && start.closest && start.closest('.req-form-action input, .req-form-action button, .req-form-action label');
    if (save) {
      var chosen = selectedCaseStatus();
      if (chosen === 'waiting' || chosen === 'closed') {
        queueCaseClose(chosen, { tag: 'input', id: 'req-form-action', text: statusLabel(chosen) });
      }
      return;
    }
    var n = start;
    var i;
    for (i = 0; n && n.nodeType === 1 && i < 8; i++) {
      var text = shortLabel(n);
      var kind = statusKind(text);
      if (isFinishChat(text)) {
        state.chosenStatus = null;
        return;
      }
      if (isCancel(text)) {
        state.chosenStatus = null;
        return;
      }
      if (kind === 'open') {
        state.chosenStatus = 'open';
        return;
      }
      if (kind === 'waiting' || kind === 'closed') {
        state.chosenStatus = kind;
        if (!dialog) queueCaseClose(kind, closeControl(n, text));
        return;
      }
      if (isConfirmFinish(text) && dialog) {
        var picked = chosenInDialog(dialog);
        if (picked !== 'waiting' && picked !== 'closed') return;
        var label = statusLabel(picked);
        state.chosenStatus = null;
        queueCaseClose(picked, closeControl(n, label));
        return;
      }
      if (/^сохранить\b/i.test(text)) {
        var chosenSave = selectedCaseStatus();
        if (chosenSave === 'waiting' || chosenSave === 'closed') {
          queueCaseClose(chosenSave, closeControl(n, statusLabel(chosenSave)));
        }
        return;
      }
      n = n.parentElement;
    }
  }

  function clickMightClose(node) {
    var n = node;
    var i;
    if (!n) return false;
    if (n.nodeType !== 1) n = n.parentElement;
    if (!n) return false;
    if (anchorStatus(n)) return true;
    try {
      if (n.closest && n.closest('.req-form-action')) return true;
    } catch (e) { }
    for (i = 0; n && n.nodeType === 1 && i < 8; i++) {
      var text = shortLabel(n);
      if (statusKind(text) || isFinishChat(text) || isConfirmFinish(text) || isCancel(text) || /^сохранить\b/i.test(text)) return true;
      n = n.parentElement;
    }
    return false;
  }

  function onCloseChange(ev) {
    var node = ev.target;
    if (!node || (node.tagName || '').toLowerCase() !== 'select') return;
    var text = '';
    try {
      if (node.options && node.selectedIndex >= 0 && node.options[node.selectedIndex]) {
        text = String(node.options[node.selectedIndex].textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      }
    } catch (e) { return; }
    var kind = statusKind(text);
    if (kind === 'open' || kind === 'waiting' || kind === 'closed') state.chosenStatus = kind;
  }

  /* pagehide бывает и при переходе, и при крестике.
     Событие уходит сразу. Следующая загрузка той же вкладки его отменяет. */
  function onPageHide() {
    cancelTimer('tabLeaveTimer');
    cancelTimer('appLeaveTimer');
    saveLastCase();
    if (state.tabCloseQueued) return;
    var info = getCaseInfo();
    if (!info.id) return;
    state.tabCloseQueued = true;
    var row = payload('omnidesk_case_tab_close', { reason: 'pagehide', mark_id: rid() });
    writeStore(TAB_CLOSE_KEY, row);
    dispatch(row);
  }

  function voidTabCloseIfReturned() {
    var pending = readStore(TAB_CLOSE_KEY);
    if (!pending || pending.tab_id !== state.tabId) return;
    writeStore(TAB_CLOSE_KEY, null);
    track('omnidesk_case_tab_close', {
      reason: 'void',
      mark_id: rid(),
      void_mark_id: pending.mark_id,
      case_id: pending.case_id,
      case_number: pending.case_number,
      event_ts: pending.event_ts
    });
  }

  function report() {
    return {
      generated_at: new Date().toISOString(),
      send_url: SEND_URL || null,
      idle_ms: IDLE_MS,
      tab_id: state.tabId,
      started_at: state.startedAt,
      href: location.pathname,
      events: state.events
    };
  }

  function copyReport() {
    var text = JSON.stringify(report(), null, 2);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { console.log(text); });
        return text;
      }
    } catch (e) { }
    console.log(text);
    return text;
  }

  function init() {
    ['keydown', 'pointerdown', 'mousemove', 'wheel', 'scroll'].forEach(function (name) {
      window.addEventListener(name, function () { safe(markInput, name); }, true);
    });
    document.addEventListener('visibilitychange', function () {
      safe(function () {
        if (document.visibilityState === 'hidden') onHidden();
        else onVisible();
      }, 'visibility');
    });
    window.addEventListener('blur', function () { safe(onBlur, 'blur'); });
    window.addEventListener('focus', function () { safe(onFocus, 'focus'); });
    document.addEventListener('click', function (ev) { safe(function () { onCloseClick(ev); }, 'close click'); }, true);
    document.addEventListener('submit', function () {
      safe(function () {
        var chosen = selectedCaseStatus();
        if (chosen === 'waiting' || chosen === 'closed') {
          queueCaseClose(chosen, { tag: 'form', id: '', text: statusLabel(chosen) });
        }
      }, 'close submit');
    }, true);
    document.addEventListener('change', function (ev) { safe(function () { onCloseChange(ev); }, 'close change'); }, true);
    window.addEventListener('pagehide', function () { safe(onPageHide, 'pagehide'); });

    state.idleTimer = setInterval(function () { safe(checkIdle, 'idle'); }, 1000);
    state.pollTimer = setInterval(function () { safe(onCasePoll, 'poll'); }, POLL_MS);

    voidTabCloseIfReturned();
    flushQueuedClose();
    replayLastClose();
    openFromStorage();
    saveLastCase();
  }

  window.__timetrack = {
    active: true,
    state: state,
    report: report,
    copy: copyReport
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { safe(init, 'init'); });
  } else {
    safe(init, 'init');
  }
})();
} catch (e) { }
try {
/*
 * «Подсказка ответа» (суфлёр ОА) - демо для страницы обращения Omnidesk U1.
 *
 * Включена всегда: флага включения нет, скрипт стартует на каждой странице обращения.
 *
 * Два режима данных:
 *   - демо (по умолчанию): данные карточки тестовые и зашиты в файл, сетевых запросов нет;
 *   - сервис (localStorage.csai_demo_api = адрес): карточка приходит из one-support-assistant
 *     (POST {адрес}/v1/panel/cases/{CurrentCaseId}/hint), туда же уходят события и отзывы
 *     (POST {адрес}/v1/panel/hints/{request_id}/events), список тем - GET {адрес}/v1/panel/topics.
 *     Сетевые запросы есть только в этом режиме и только по адресу из флага. В сервис уходят номер
 *     обращения, staff_id, триггер, ID ответа, выбранная тема, выбранное занятие, тип события, процент правки
 *     и причина «Плохо»; тексты поля ответа, переписки и значение «ID Умскул» не уходят.
 * Со страницы читается только: переменная CurrentCaseId, разметка (где правая колонка, поле ответа
 * и кнопка «Отправить», по тегам, id, классам и подписям кнопок), содержимое поля ответа - чтобы
 * спросить «Заменить?» и «Вернуть как было», и в состоянии «Нет ID Умскул» - пусто ли поле «ID Умскул»
 * в «Данных пользователя». Содержимое полей, текст черновика и значения фактов не логируются.
 *
 * Настройки (localStorage):
 *   csai_demo_layout = '2' | '1'       - карточка и полоса над полем ответа (по умолчанию) / кнопки в карточке, без полосы;
 *   csai_demo_send_cases = '[123,456]' - CurrentCaseId, где «Отправить» нажимает штатную кнопку;
 *   csai_demo_state = 'noid'           - (только демо) начать с «Нет ID Умскул» и ждать, когда заполнят поле «ID Умскул»;
 *   csai_demo_api = 'http://localhost:8000' - режим сервиса: адрес one-support-assistant, без «/» в конце;
 */
(function () {
  'use strict';

  function lsGet(k) {
    try { return window.localStorage.getItem(k); } catch (e) { return null; }
  }

  if (window.__csaiDemo && window.__csaiDemo.active) {
    try { console.warn('[csai-demo] уже запущен'); } catch (e) { /* без консоли */ }
    return;
  }

  try {
    start();
  } catch (e) {
    try { console.error('[csai-demo] не запустился', e); } catch (_) { /* без консоли */ }
  }

  function start() {
    const VERSION = '2026-12-09.2';
    const PREVIOUS_HINT_KEY = 'csai_demo_previous_hint';
    const PREVIOUS_HINT_TTL_MS = 30 * 60 * 1000;
    const WAITING_TITLE = 'Ждём ответ ученика';
    const LAYOUT_KEY = 'csai_demo_layout';
    const SEND_KEY = 'csai_demo_send_cases';
    const STATE_KEY = 'csai_demo_state';
    const API_KEY = 'csai_demo_api';
    const HINT_TIMEOUT_MS = 45000;
    const EVENT_TIMEOUT_MS = 8000;
    const POLL_MS = 1000;
    const ID_POLL_MS = 3000;
    const REBUILD_MS = 1300;
    const FLOAT_AFTER_MS = 5000;
    const T0 = Date.now();
    const RM = (() => {
      try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    })();

    /* ---------- тестовые данные карточки (как в макете sufler-mockups) ---------- */
    const MSG_TIME = '14:02';
    const SLOTS = 'Slots · 14:02';
    const PLAT = 'платформа · 14:02';
    const TOPIC = {name: 'Ссылка на занятие', sub: 'Математика · завтра', tpl: 'Ссылка на занятие', check: 'дата и время сверены'};
    const DRAFT = [
      'Здравствуйте, Анна! Занятие по ', {v: 'математике', what: 'Предмет занятия', src: SLOTS},
      ' завтра, ', {v: '19 ноября', what: 'Дата занятия', src: SLOTS, warn: true, note: 'на неделе 2 занятия - выбрано ближайшее, сверьте дату'},
      ', в ', {v: '18:00 МСК', what: 'Время занятия', src: SLOTS},
      '. Ссылку на подключение найдете в личном кабинете в расписании: ',
      {v: 'lk.umschool.one/schedule', what: 'Раздел ЛК «Расписание»', src: 'шаблон КС'},
      ' - там всегда актуальные ссылки. Если не получится подключиться - напишите, поможем.',
    ];
    const DRAFT_TEXT = DRAFT.map(p => (typeof p === 'string' ? p : p.v)).join('');
    // Вес ступени в карточке не показывается: только пункты ✓ и !, процент - их сумма.
    const CONF = [
      ['ok', 'тема определена однозначно', 35],
      ['ok', 'один вопрос', 20],
      ['ok', 'занятие найдено', 30],
      ['warn', 'на неделе 2 занятия - выбрано ближайшее', 0],
    ];
    const CONF_PCT = CONF.reduce((a, c) => a + c[2], 0);
    // ID ответа (request_id): у каждой подсказки свой, приходит с ответом сервиса. В демо первый - фиксированный, при пересборке - новый.
    const FIRST_RID = 'r-7f3a2c';
    function newRid() {
      let t = '';
      for (let i = 0; i < 6; i++) t += '0123456789abcdef'[Math.floor(Math.random() * 16)];
      return 'r-' + t;
    }
    const FACTS = [
      {k: 'lesson', l: 'Занятие', v: 'Математика, чт 19.11, 18:00 МСК', m: SLOTS, url: 'https://platform.example/admin/lessons/5000001'},
      {k: 'prods', l: 'Продукты', v: '2 активных', m: PLAT, url: 'https://platform.example/admin/customers/1000001/products'},
      {k: 'freeze', l: 'Заморозка', v: 'нет', m: PLAT, url: 'https://platform.example/admin/customers/1000001/freezes'},
    ];
    const WHY = {
      lead: 'Клиент спрашивает ссылку на завтрашнее занятие по математике.',
      items: [
        ['Слова темы', '«ссылка», «урок» в сообщении 14:02'],
        ['Шаблон КС', '«Ссылка на занятие», вариант «одно занятие» - завтра у ученика одно занятие'],
        ['Факты', 'занятие - Slots · 14:02; ссылка - раздел ЛК «Расписание» из шаблона КС'],
      ],
    };
    const WHY_NOID = {
      lead: 'Тема понятна, но клиент не найден на платформе.',
      items: [
        ['Слова темы', '«ссылка», «урок» в сообщении 14:02'],
        ['Клиент', 'у контакта ВКонтакте нет ID Умскул - факты не загружены'],
      ],
    };
    const BAD = ['не та тема', 'неверный факт', 'устарело', 'не тот вариант шаблона', 'тон или длина', 'ответ не нужен'];

    /* ---------- чистые функции: разбор ответа сервиса, тела запросов, процент правки ----------
     * Без DOM, сети и переменных снаружи блока: блок между метками вырезается и проверяется в node. */
    // csai-pure-begin
    function pad2(n) { return (n < 10 ? '0' : '') + n; }
    function norm(s) { return String(s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim(); }
    function lev(a, b) {
      const n = b.length;
      let prev = [];
      for (let j = 0; j <= n; j++) prev.push(j);
      for (let i = 1; i <= a.length; i++) {
        const row = [i];
        for (let j = 1; j <= n; j++) {
          row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = row;
      }
      return prev[n];
    }
    // Процент правки: расстояние Левенштейна к длине вставленного текста, минимум 1 при любой правке (контракт §6.4).
    function editPercent(text, base) {
      const d = lev(norm(text), norm(base));
      if (d === 0) return 0;
      return Math.max(1, Math.round(d / Math.max(base.length, 1) * 100));
    }
    function editLabel(text, base) {
      const p = editPercent(text, base);
      return p === 0 ? 'без правок' : 'правка ' + p + '%';
    }
    // Время ответа сервиса - по МСК (UTC+3 круглый год), как подписи «Slots · 14:02» в макете.
    function mskTime(iso) {
      const t = Date.parse(String(iso || ''));
      if (!isFinite(t)) return '';
      const d = new Date(t + 3 * 3600 * 1000);
      return pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
    }
    const SRC_LABEL = {slots: 'Slots', tutor: 'платформа', omnidesk: 'Омнидеск', derived: 'расчёт', template: 'шаблон КС'};
    function srcLine(source, asOf) {
      const s = SRC_LABEL[source] || (source ? String(source) : '');
      const t = asOf ? mskTime(asOf) : '';
      return [s, t].filter(Boolean).join(' · ');
    }
    const PICK_CODES = ['masking.failed', 'model.unavailable', 'model.invalid_output'];
    const HUMAN_CODES = ['guard.red_list', 'model.needs_human', 'topic.human_only'];
    const HINT_ACTIONS = new Map([
      ['lesson.ambiguous', {short: 'Уточните занятие', title: 'Уточните, какое занятие имеет в виду ученик',
        text: 'Спросите, по какому предмету занятие и на какие дату и время оно назначено.'}],
      ['subject.ambiguous', {short: 'Уточните предмет', text: 'Спросите, по какому предмету вопрос.'}],
      ['subject.missing', {short: 'Сверьте предмет',
        text: 'Названного предмета нет в расписании и покупках. Уточните у ученика предмет или пакет.'}],
      ['lesson.date_outside', {short: 'Уточните дату занятия',
        text: 'На указанную дату занятие не найдено. Сверьте с учеником дату и время исходного занятия.'}],
      ['topic.low_confidence', {short: 'Уточните вопрос',
        text: 'Спросите, что произошло и какая помощь нужна.'}],
      ['lesson.unknown', {short: 'Выберите занятие заново',
        text: 'Выбранного занятия больше нет в расписании. Сверьте расписание и выберите актуальное занятие.'}],
      ['facts.unavailable', {short: 'Проверьте данные платформы',
        text: 'Сверьте недостающие сведения в платформе перед ответом.'}],
      ['template.fill_failed', {short: 'Проверьте данные для ответа',
        text: 'В шаблоне не хватает данных платформы. Сверьте их и заполните ответ вручную.'}],
    ]);
    const ASSUMPTION_CODES = new Set(['lesson.assumed', 'lesson.date_missing', 'subject.assumed', 'freeze.assumed']);
    const BAD_REASON = {'не та тема': 'wrong_topic', 'неверный факт': 'wrong_fact', 'устарело': 'outdated',
      'не тот вариант шаблона': 'wrong_template_variant', 'тон или длина': 'tone_or_length', 'ответ не нужен': 'not_needed'};
    const FACT_STATUS = {empty: 'нет данных', unavailable: 'недоступно', ambiguous: 'неоднозначно'};
    function str(v) { return v === null || v === undefined ? '' : String(v); }
    function arr(v) { return Array.isArray(v) ? v : []; }
    // Ссылки из ответа - только абсолютные http(s): заглушки вида «<platform_admin>/...» и javascript: не рисуются.
    function safeUrl(u) { return typeof u === 'string' && /^https?:\/\/[^\s<>"]+$/i.test(u) ? u : null; }
    function hintKind(r, reason, draft) {
      if (r.status === 'preparing') return 'preparing';
      if (r.status === 'failed') return 'failed';
      if (reason) {
        if (reason.code === 'message.empty' && r.answered_message_at === null) return 'waiting';
        if (reason.code === 'client.no_umschool_id') return 'noid';
        if (reason.code === 'topic.low_confidence') return 'unsure';
        if (reason.code === 'client.out_of_pilot') return 'nopilot';
        if (PICK_CODES.indexOf(reason.code) >= 0) return 'pick';
        if (r.mode === 'human_only' || HUMAN_CODES.includes(reason.code) || reason.code.startsWith('sensitive.')) return 'human';
        return 'nohint';
      }
      if (r.mode === 'human_only') return 'human';
      return draft ? 'ready' : 'nohint';
    }
    function draftModel(d) {
      if (!d || typeof d.text !== 'string' || !d.text) return null;
      const parts = arr(d.parts).map(p => {
        if (!p || typeof p !== 'object') return '';
        if (p.type === 'sub') {
          return {v: str(p.value), what: str(p.what) || 'Подставлено', src: srcLine(p.source, p.as_of), warn: !!p.warn, note: str(p.note)};
        }
        if (p.type === 'fill') return {v: str(p.label), fill: true, what: 'Заполните сами', src: '', note: str(p.note)};
        return str(p.value);
      });
      const joined = parts.map(p => (typeof p === 'string' ? p : p.v)).join('');
      // Части не сложились в text - показываем text целиком: в поле вставится ровно то, что видно в карточке.
      return {parts: norm(joined) === norm(d.text) ? parts : [d.text], text: d.text, unfilled: !!d.has_unfilled,
        tpl: str(d.template && d.template.label), checks: arr(d.checks).map(c => ({ok: !!(c && c.passed), label: str(c && c.label)}))};
    }
    // Ответ POST .../hint → модель карточки (та же форма, что у демо-данных).
    function hintModel(r) {
      if (!r || typeof r !== 'object' || typeof r.request_id !== 'string' || !r.request_id) throw new Error('в ответе нет request_id');
      const reason = r.no_draft_reason && r.no_draft_reason.code
        ? {code: str(r.no_draft_reason.code), text: str(r.no_draft_reason.text)} : null;
      const failure = r.failure ? {code: str(r.failure.code), text: str(r.failure.text || r.failure.message)} : null;
      const draft = draftModel(r.draft);
      const t = r.topic && r.topic.topic_id ? r.topic : null;
      const c = r.confidence && typeof r.confidence === 'object' ? r.confidence : null;
      return {
        rid: r.request_id, kind: hintKind(r, reason, draft), mode: str(r.mode), reason, failure, draft,
        topic: t ? {id: str(t.topic_id), name: str(t.title) || str(t.topic_id), sub: str(t.subtitle), byManager: t.selected_by === 'manager',
          alts: arr(t.alternatives).filter(a => a && a.topic_id).map(a => ({id: str(a.topic_id), title: str(a.title) || str(a.topic_id)}))} : null,
        conf: c ? {pct: Math.max(0, Math.min(100, Math.round(Number(c.percent) || 0))),
          steps: arr(c.steps).filter(s => s && s.label).map(s => [s.status === 'warn' ? 'warn' : 'ok', str(s.label)])} : null,
        // Строки «!» под темой - только warnings[] (контракт §6.2), не пункты уверенности.
        warns: arr(r.warnings).filter(w => w && w.text).map(w => ({code: str(w.code), text: str(w.text)})),
        // Занятия на выбор: после пересборки по выбору менеджера сервис отдаёт пустой список, поэтому панель помнит его сама.
        cands: arr(r.candidates).filter(c => c && Number.isInteger(c.lesson_id) && c.lesson_id > 0)
          .map(c => ({id: c.lesson_id, label: str(c.label) || str(c.subject) || ('занятие ' + c.lesson_id)})),
        firstDo: arr(r.first_do).map(str).filter(Boolean),
        facts: arr(r.facts).filter(f => f && f.key).map(f => {
          const st = str(f.status) || 'found';
          const note = st !== 'found' ? FACT_STATUS[st] || st : '';
          return {k: str(f.key), l: str(f.label) || str(f.key), v: f.value !== null && f.value !== undefined ? str(f.value) : (str(f.empty_reason) || note || 'нет данных'),
            m: [srcLine(f.source, f.as_of), f.value !== null && f.value !== undefined ? note : ''].filter(Boolean).join(' · '),
            w: st !== 'found', url: safeUrl(f.url)};
        }),
        regs: arr(r.regulations).filter(g => g && g.title).map(g => ({title: str(g.title), url: safeUrl(g.url), section: str(g.section)})),
        handoff: r.handoff && r.handoff.title ? str(r.handoff.title) : '',
        why: {lead: str(r.why && r.why.lead), items: arr(r.why && r.why.items).filter(i => i && i.label).map(i => [str(i.label), str(i.text)])},
        msgTime: r.answered_message_at ? mskTime(r.answered_message_at) : '',
        fromCache: !!r.from_cache, stale: !!r.stale,
      };
    }
    const TRIGGERS = ['open', 'refresh', 'umskul_id_filled', 'topic_changed', 'client_appended'];
    // Тело POST .../hint: лишние поля сервис не принимает (422), parent_request_id обязателен при любом trigger кроме open.
    function hintBody(trigger, opts, staffId, version) {
      if (TRIGGERS.indexOf(trigger) < 0) throw new Error('неизвестный trigger ' + trigger);
      const o = opts || {};
      if (trigger !== 'open' && !o.parent) throw new Error('trigger ' + trigger + ' без parent_request_id');
      const body = {staff_id: staffId, trigger, topic_override: o.topicId ? {topic_id: String(o.topicId), scenario_id: null} : null,
        parent_request_id: trigger === 'open' ? null : String(o.parent), panel_version: version};
      // lesson_choice - только вместе с parent_request_id: по нему сервис берёт тему прошлой подсказки.
      if (o.lessonId !== undefined && o.lessonId !== null) {
        if (!(Number.isInteger(o.lessonId) && o.lessonId > 0)) throw new Error('lesson_choice: lesson_id не целое > 0');
        if (trigger === 'open' || !o.parent) throw new Error('lesson_choice без parent_request_id');
        body.lesson_choice = {lesson_id: o.lessonId};
      }
      return body;
    }
    const SENT_VIA = ['panel_button', 'native_after_insert'];
    // Тело POST .../events: только поля своего типа (лишние - 422).
    function eventBody(type, extra, eventId, occurredAt) {
      const e = extra || {};
      const b = {event_id: eventId, type, occurred_at: occurredAt};
      if (['shown', 'inserted', 'reverted', 'bad_cancelled'].indexOf(type) >= 0) return b;
      if (type === 'sent') {
        if (!(Number.isInteger(e.edit_percent) && e.edit_percent >= 0)) throw new Error('edit_percent не целое >= 0');
        if (SENT_VIA.indexOf(e.sent_via) < 0) throw new Error('sent_via ' + e.sent_via);
        b.edit_percent = e.edit_percent;
        b.sent_via = e.sent_via;
        return b;
      }
      if (type === 'bad') {
        const codes = Object.keys(BAD_REASON).map(k => BAD_REASON[k]);
        if (codes.indexOf(e.reason) < 0) throw new Error('reason ' + e.reason);
        b.reason = e.reason;
        return b;
      }
      if (type === 'fact_flagged') {
        if (!e.fact_key || typeof e.flagged !== 'boolean') throw new Error('fact_key или flagged');
        b.fact_key = String(e.fact_key);
        b.flagged = e.flagged;
        return b;
      }
      throw new Error('неизвестный тип события ' + type);
    }
    // csai-pure-end

    // Демо-данные в форме модели карточки: рендер один для демо и для ответа сервиса.
    const DEMO_MODEL = {
      rid: FIRST_RID, kind: 'ready', mode: 'action', reason: null, failure: null,
      draft: {parts: DRAFT, text: DRAFT_TEXT, unfilled: false, tpl: TOPIC.tpl, checks: [{ok: true, label: TOPIC.check}]},
      topic: {id: 'demo', name: TOPIC.name, sub: TOPIC.sub, byManager: false, alts: []},
      conf: {pct: CONF_PCT, steps: CONF.map(c => [c[0], c[1]])},
      warns: CONF_PCT < 100 ? CONF.filter(c => c[0] === 'warn').map(c => ({code: '', text: c[1]})) : [],
      firstDo: [], facts: FACTS, regs: [], handoff: '', why: WHY, msgTime: MSG_TIME, fromCache: false, stale: false, cands: [],
    };
    const DEMO_NOID = Object.assign({}, DEMO_MODEL, {why: WHY_NOID});
    const EMPTY_MODEL = {rid: '', kind: 'nohint', mode: '', reason: null, failure: null, draft: null, topic: null, conf: null,
      warns: [], firstDo: [], facts: [], regs: [], handoff: '', why: {lead: '', items: []}, msgTime: '', fromCache: false, stale: false, cands: []};

    /* ---------- режим сервиса: адрес и staff_id ---------- */
    function readApi() {
      const raw = String(lsGet(API_KEY) || '').trim();
      if (!raw) return {base: '', bad: ''};
      const v = raw.replace(/\/+$/, '');
      return /^https?:\/\/[^\s/?#]+$/i.test(v) ? {base: v, bad: ''} : {base: '', bad: raw.slice(0, 60)};
    }
    let API = readApi();
    function apiOn() { return !!API.base; }
    function readStaff() {
      const own = Number(typeof CurrentStaffId !== 'undefined' ? CurrentStaffId : NaN);
      return Number.isInteger(own) && own > 0 ? own : null;
    }

    /* ---------- состояние ---------- */
    const OPEN_DEFAULT = {conf: false, facts: false, why: false, fb: false, diag: false};
    const S = freshState();
    function freshState(keepDiag) {
      return {
        caseId: null, collapsed: false,
        open: Object.assign({}, OPEN_DEFAULT, {diag: !!keepDiag}),
        // ready | noid | rebuilding (демо); в режиме сервиса ещё loading | human | nohint | pick | error
        mode: 'ready',
        idBase: null, rebuildHow: '', builtAt: '', clickedAt: 0, busy: false, rid: apiOn() ? '' : FIRST_RID, ridShown: '',
        phase: 'idle', // idle | confirm | inserting | inserted | sending | sent
        confirmFor: null, notice: null, prev: null, insertedFor: null,
        sent: null, bad: null, badState: '', badSend: null, flags: {}, tok: 0,
        // режим сервиса: модель карточки из ответа, последний полученный ID ответа, номер запроса, ошибка
        hint: null, previousHint: null, lastRid: '', reqSeq: 0, loadHow: '', loadTopic: '', err: null,
        // занятия на выбор: список, запомненный панелью, и занятие, выбранное менеджером (сервис свой выбор не помечает)
        lessonOpts: [], lessonPicked: null,
      };
    }
    // Модель карточки: ответ сервиса или зашитые демо-данные.
    function cur() {
      if (apiOn()) return (S.mode === 'waiting' ? S.previousHint : S.hint) || EMPTY_MODEL;
      return S.mode === 'noid' ? DEMO_NOID : DEMO_MODEL;
    }
    function draftText() {
      const d = cur().draft;
      return d ? d.text : '';
    }
    function resetState() {
      const keep = S.open.diag;
      const tok = S.tok + 1;
      Object.assign(S, freshState(keep), {tok});
    }

    const R = {editor: null, send: null, composer: null, column: null, float: false, findAt: 0};
    const D = {
      started: hhmmss(), caseId: '-', caseSrc: '', layout: '', column: 'ещё не искали', editor: 'ещё не искали',
      send: 'ещё не искали', strip: '-', css: '-', redactor: '-', insert: '-', undo: '-', sendRes: '-',
      idField: 'не проверяется - нет csai_demo_state=noid', noidFlag: false,
      remounts: 0, remountTimes: [], pausedUntil: 0, csp: [], events: [],
      req: '-', ev: {ok: 0, fail: 0, last: '-'},
    };

    /* ---------- журнал ---------- */
    function hhmmss(d) {
      d = d || new Date();
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
    }
    function hhmm(d) {
      d = d || new Date();
      return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    }
    function log(msg) {
      D.events.push(hhmmss() + ' ' + msg);
      if (D.events.length > 40) D.events.shift();
      try { console.info('[csai-demo] ' + msg); } catch (e) { /* без консоли */ }
    }
    function warn(msg) {
      D.events.push(hhmmss() + ' ! ' + msg);
      if (D.events.length > 40) D.events.shift();
      try { console.warn('[csai-demo] ' + msg); } catch (e) { /* без консоли */ }
    }
    // Сбой пишется в консоль один раз, пока не изменится текст или пока не исправится: опрос раз в 1 с не спамит.
    const PROBLEMS = {};
    function problem(key, msg) {
      if (PROBLEMS[key] === msg) return;
      PROBLEMS[key] = msg;
      warn(msg);
    }
    function resolved(key, msg) {
      if (!PROBLEMS[key]) return;
      delete PROBLEMS[key];
      log(msg);
    }
    function safe(fn, label) {
      try { return fn(); } catch (e) {
        warn('ошибка в ' + label + ': ' + (e && e.message ? e.message : e));
        return undefined;
      }
    }

    /* ---------- настройки и обращение ---------- */
    function readLayout() {
      return String(lsGet(LAYOUT_KEY) || '2').trim() === '1' ? '1' : '2';
    }
    function wantStrip() { return D.layout === '2'; }
    function noidWanted() { return String(lsGet(STATE_KEY) || '').trim().toLowerCase() === 'noid'; }

    function readCaseVar() {
      let v;
      // Глобальная переменная Omnidesk может быть объявлена через let и не попасть в window.
      try { v = CurrentCaseId; } catch (e) { v = undefined; } // eslint-disable-line no-undef
      if (v === undefined || v === null || String(v) === '' || String(v) === '0') return null;
      return String(v);
    }
    function readCase() {
      const v = readCaseVar();
      if (v) return {id: v, src: 'CurrentCaseId'};
      const m = /\/cases\/record\/(\d+-\d+)/.exec(location.pathname + location.hash);
      if (m) return {id: 'url:' + m[1], src: 'адрес страницы'};
      return null;
    }
    function readSendList() {
      const raw = lsGet(SEND_KEY);
      if (!raw) return {list: [], err: ''};
      try {
        const v = JSON.parse(raw);
        if (!Array.isArray(v)) return {list: [], err: 'не JSON-массив'};
        return {list: v.map(x => String(x).trim()), err: ''};
      } catch (e) {
        return {list: [], err: 'не разбирается как JSON'};
      }
    }
    function sendAllowed() {
      const id = readCaseVar();
      const r = readSendList();
      if (!id) return {ok: false, why: 'нет CurrentCaseId на странице'};
      if (r.err) {
        problem('sendlist', SEND_KEY + ' ' + r.err + ' - отправка выключена во всех обращениях; нужен вид [123,456]');
        return {ok: false, why: SEND_KEY + ' ' + r.err};
      }
      resolved('sendlist', SEND_KEY + ' снова читается');
      if (r.list.indexOf(id) < 0) return {ok: false, why: 'обращения ' + id + ' нет в ' + SEND_KEY};
      return {ok: true, why: 'обращение ' + id + ' есть в ' + SEND_KEY};
    }

    /* ---------- DOM-помощники ---------- */
    const SVGNS = 'http://www.w3.org/2000/svg';
    const ICONS = {
      spark: [['path', {d: 'M7 1.8l1.45 3.75L12.2 7 8.45 8.45 7 12.2 5.55 8.45 1.8 7l3.75-1.45z', fill: 'currentColor', stroke: 'none'}],
        ['path', {d: 'M12.6 10.4l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z', fill: 'currentColor', stroke: 'none'}]],
      chevDown: [['path', {d: 'M4 6l4 4 4-4'}]],
      chevUp: [['path', {d: 'M4 10l4-4 4 4'}]],
      check: [['path', {d: 'M3.5 8.5l3 3 6-7'}]],
      warn: [['circle', {cx: 8, cy: 8, r: 6.2}], ['path', {d: 'M8 4.8v3.8M8 11v.2'}]],
      stop: [['circle', {cx: 8, cy: 8, r: 6.2}], ['path', {d: 'M3.6 3.6l8.8 8.8'}]],
      pencil: [['path', {d: 'M10.5 2.5l3 3L6 13H3v-3z'}]],
      undo: [['path', {d: 'M5 4L2.5 6.5 5 9'}], ['path', {d: 'M2.5 6.5H10a3.5 3.5 0 010 7H7'}]],
      send: [['path', {d: 'M14 2L7 9M14 2l-4.5 12-2.5-5-5-2.5z'}]],
      thumb: [['path', {d: 'M5.5 9.5V2.8M5.5 9.5l2.3 3.8c.9 0 1.5-.8 1.3-1.6L8.6 9.5h3.6a1.3 1.3 0 001.3-1.5l-.7-4a1.3 1.3 0 00-1.3-1.2H5.5M2.5 2.8h3v6.7h-3z'}]],
      flag: [['path', {d: 'M4 14V2.5'}], ['path', {class: 'fl', d: 'M4 3h7.5L9.7 5.8l1.8 2.7H4z'}]],
      idcard: [['rect', {x: 1.8, y: 3.2, width: 12.4, height: 9.6, rx: 1.5}], ['circle', {cx: 5.6, cy: 7.2, r: 1.4}],
        ['path', {d: 'M3.6 10.6c.4-1 1.1-1.5 2-1.5s1.6.5 2 1.5M9.5 6.6h3M9.5 9h2'}]],
      refresh: [['path', {d: 'M13 8a5 5 0 01-8.6 3.5M3 8a5 5 0 018.6-3.5'}], ['path', {d: 'M11.8 1.9v2.7H9.1M4.2 14.1v-2.7h2.7'}]],
      tool: [['circle', {cx: 8, cy: 8, r: 2.2}], ['path', {d: 'M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1'}]],
    };

    function h(tag, attrs) {
      const el = document.createElement(tag);
      if (attrs) {
        Object.keys(attrs).forEach(k => {
          const v = attrs[k];
          if (v === null || v === undefined || v === false) return;
          if (k === 'class') el.className = v;
          else el.setAttribute(k, v === true ? '' : String(v));
        });
      }
      for (let i = 2; i < arguments.length; i++) add(el, arguments[i]);
      return el;
    }
    function add(el, kid) {
      if (kid === null || kid === undefined || kid === false) return;
      if (Array.isArray(kid)) { kid.forEach(k => add(el, k)); return; }
      el.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid);
    }
    function setKids(el, kids) {
      while (el.firstChild) el.removeChild(el.firstChild);
      add(el, kids);
    }
    function icon(name, cls) {
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'ico' + (cls ? ' ' + cls : ''));
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('aria-hidden', 'true');
      (ICONS[name] || []).forEach(part => {
        const n = document.createElementNS(SVGNS, part[0]);
        Object.keys(part[1]).forEach(k => n.setAttribute(k, String(part[1][k])));
        svg.appendChild(n);
      });
      return svg;
    }
    function plural(n, one, few, many) {
      const m10 = n % 10, m100 = n % 100;
      if (m10 === 1 && m100 !== 11) return one;
      if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
      return many;
    }
    function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }

    /* ---------- поиск элементов страницы ---------- */
    function visible(el) {
      if (!el || !el.isConnected) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && cs.display !== 'none';
    }
    function describe(el) {
      if (!el || !el.tagName) return '-';
      let s = el.tagName.toLowerCase();
      if (el.id) s += '#' + el.id;
      const raw = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '');
      const cls = raw.trim().split(/\s+/).filter(c => c && c.indexOf('csai') < 0).slice(0, 3);
      if (cls.length) s += '.' + cls.join('.');
      const name = el.getAttribute('name');
      if (name) s += '[name=' + name + ']';
      if (el.getAttribute('contenteditable') !== null && el.tagName !== 'TEXTAREA') s += '[contenteditable]';
      return s;
    }
    function ancestors(el) {
      const out = [];
      for (let n = el; n; n = n.parentElement) out.push(n);
      return out;
    }
    function treeDist(a, b) {
      const pb = new Map();
      ancestors(b).forEach((n, i) => pb.set(n, i));
      const pa = ancestors(a);
      for (let i = 0; i < pa.length; i++) if (pb.has(pa[i])) return i + pb.get(pa[i]);
      return 999;
    }
    function lca(a, b) {
      if (!a || !b) return null;
      const pb = new Set(ancestors(b));
      for (let n = a; n; n = n.parentElement) if (pb.has(n)) return n;
      return null;
    }
    function isDisabled(el) {
      if (!el) return true;
      if (el.disabled) return true;
      if (el.getAttribute('aria-disabled') === 'true') return true;
      const cls = typeof el.className === 'string' ? el.className : '';
      return /(^|\s)(disabled|is-disabled|btn-disabled)(\s|$)/i.test(cls);
    }
    function ownText(el) {
      let t = '';
      for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) t += n.nodeValue;
      return norm(t);
    }
    function labelOf(el) {
      if (el.tagName === 'INPUT') return norm(el.value);
      return norm(el.textContent);
    }
    function findHeading(re) {
      if (!document.body) return null;
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n, i = 0;
      while ((n = w.nextNode()) && i++ < 30000) {
        const t = n.nodeValue;
        if (!t || t.length > 60) continue;
        if (!re.test(t.trim())) continue;
        const el = n.parentElement;
        if (el && visible(el)) return el;
      }
      return null;
    }
    function blockAncestor(el) {
      let n = el;
      while (n.parentElement && n.parentElement !== document.body) {
        const d = getComputedStyle(n).display;
        const p = getComputedStyle(n.parentElement);
        const parentRow = /flex/.test(p.display) && !/column/.test(p.flexDirection);
        if (!/^inline/.test(d) && d !== 'contents' && !parentRow) return n;
        n = n.parentElement;
      }
      return n;
    }

    const COLUMN_SELECTORS = ['#info_user_info_panel'];
    function findColumn() {
      for (const sel of COLUMN_SELECTORS) {
        const el = document.querySelector(sel);
        if (el) {
          return {parent: el, before: el.firstChild, how: sel + ' - вставка первым элементом', el,
            visible: visible(el)};
        }
      }
      const head = findHeading(/^данные пользователя$/i);
      if (head) {
        const blk = blockAncestor(head);
        return {parent: blk.parentNode, before: blk, how: 'по заголовку «Данные пользователя» - над ' + describe(blk),
          el: blk, visible: visible(blk)};
      }
      return null;
    }

    const SEND_RE = /^отправить(\s*\(.{0,24}\))?$/i;
    const FS = {hidden: 0, hiddenEls: [], similar: []};
    function noteSimilar(t) {
      if (/отправ/i.test(t) && FS.similar.length < 4 && FS.similar.indexOf(t) < 0) FS.similar.push(t);
    }
    function findSendButtons() {
      FS.hidden = 0;
      FS.hiddenEls = [];
      FS.similar = [];
      const out = [];
      const nodes = document.querySelectorAll('button, a, input[type="submit"], input[type="button"], [role="button"]');
      for (let i = 0; i < nodes.length && i < 6000; i++) {
        const el = nodes[i];
        const t = labelOf(el);
        if (t.length > 40) continue;
        // Похожие подписи - только у кнопок: в ссылках и тексте ленты бывают слова клиента.
        if (!SEND_RE.test(t)) { if (el.tagName !== 'A') noteSimilar(t); continue; }
        if (!visible(el)) { FS.hidden++; FS.hiddenEls.push({el, how: 'по подписи «' + t + '»'}); continue; }
        out.push({el, how: 'по подписи «' + t + '»'});
      }
      if (out.length) return out;
      const more = document.querySelectorAll('span, div, label');
      for (let i = 0; i < more.length && i < 15000; i++) {
        const el = more[i];
        const t = ownText(el);
        if (!t || t.length > 40 || !SEND_RE.test(t)) continue;
        if (!visible(el)) {
          FS.hidden++;
          FS.hiddenEls.push({el: el.closest('button, a, [role="button"], [onclick]') || el, how: 'по подписи «' + t + '» у ' + el.tagName.toLowerCase()});
          continue;
        }
        const target = el.closest('button, a, [role="button"], [onclick]') || el;
        out.push({el: target, how: 'по подписи «' + t + '» у ' + el.tagName.toLowerCase()});
      }
      return out;
    }
    function sendStats() {
      return 'видимой кнопки с подписью «Отправить» нет'
        + (FS.hidden ? '; скрытых с такой подписью ' + FS.hidden : '')
        + (FS.similar.length ? '; похожие подписи кнопок: «' + FS.similar.join('», «') + '»' : '; похожих подписей у кнопок нет')
        + '; искали button, a, input, [role=button], затем span, div, label';
    }
    const EDITOR_KNOWN = '.redactor-in, .redactor-editor, .redactor_editor, .redactor-layer, .ql-editor, .ProseMirror, .note-editable, .fr-element';
    const FE = {total: 0, readonly: 0, nested: 0, hidden: 0, panel: 0, narrow: 0, source: 0, sources: []};
    const CE_SEL = '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
    // Визуальный редактор (Redactor и т.п.) держит текст в textarea рядом с собой. Писать надо в видимый
    // contenteditable: обратно из textarea редактор текст не забирает и при отправке перезапишет его.
    function nearVisibleCe(ta) {
      let p = ta.parentElement;
      for (let i = 0; p && i < 3; i++, p = p.parentElement) {
        const ces = p.querySelectorAll(CE_SEL);
        for (let j = 0; j < ces.length; j++) {
          const ce = ces[j];
          if (!ce.closest('#info_user_info_panel') && visible(ce) && ce.getBoundingClientRect().width >= 120) return ce;
        }
      }
      return null;
    }
    // Видна ли textarea на самом деле: в её центре на экране - она сама, а не то, что её закрывает или обрезает.
    function hitTestable(el) {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 20);
      if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
      const hit = document.elementFromPoint(x, y);
      return !!hit && (hit === el || el.contains(hit));
    }
    function isEditorStore(ta) {
      return !ta.closest('#info_user_info_panel') && !hitTestable(ta) && !!nearVisibleCe(ta);
    }
    function findEditors() {
      Object.keys(FE).forEach(k => { FE[k] = k === 'sources' ? [] : 0; });
      const out = [];
      const nodes = document.querySelectorAll('textarea, ' + CE_SEL);
      FE.total = nodes.length;
      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (el.tagName === 'TEXTAREA' && isEditorStore(el)) { FE.source++; FE.sources.push(describe(el)); continue; }
        if (el.readOnly || el.disabled) { FE.readonly++; continue; }
        if (el.tagName !== 'TEXTAREA' && el.parentElement && el.parentElement.closest('[contenteditable="true"], [contenteditable=""]')) { FE.nested++; continue; }
        if (!visible(el)) { FE.hidden++; continue; }
        if (el.closest('#info_user_info_panel')) { FE.panel++; continue; }
        const r = el.getBoundingClientRect();
        if (r.width < 120) { FE.narrow++; continue; }
        let score = 0;
        const why = [];
        if (el.matches(EDITOR_KNOWN)) { score += 3; why.push('известный класс редактора'); }
        const ph = norm((el.getAttribute('placeholder') || '') + ' ' + (el.getAttribute('data-placeholder') || '') + ' ' + (el.getAttribute('aria-label') || ''));
        if (/ответ|сообщени|написать/i.test(ph)) { score += 2; why.push('подсказка «ответ»'); }
        out.push({el, kind: el.tagName === 'TEXTAREA' ? 'textarea' : 'ce', score, area: r.width * r.height,
          how: (el.tagName === 'TEXTAREA' ? 'textarea' : 'contenteditable') + (why.length ? ', ' + why.join(', ') : '')});
      }
      return out;
    }
    function editorStats() {
      return 'textarea и contenteditable на странице ' + FE.total
        + (FE.total ? ': скрытых ' + FE.hidden + ', только чтение ' + FE.readonly + ', в правой колонке ' + FE.panel
          + ', уже 120 px ' + FE.narrow + ', вложенных ' + FE.nested + ', хранилищ визуального редактора ' + FE.source : '');
    }
    function composerOf(editorEl, sendEl) {
      const edH = editorEl.getBoundingClientRect().height;
      let box = sendEl ? lca(editorEl, sendEl) : null;
      const tooBig = b => !b || b === document.body || b === document.documentElement
        || b.getBoundingClientRect().height > Math.max(edH + 160, 260);
      if (tooBig(box)) {
        box = editorEl;
        while (box.parentElement && box.parentElement !== document.body) {
          if (box.parentElement.getBoundingClientRect().height > edH + 120) break;
          box = box.parentElement;
        }
      }
      return box;
    }

    function refindReply(force) {
      if (!force && Date.now() - R.findAt < 800) return;
      R.findAt = Date.now();
      const sends = findSendButtons();
      const eds = findEditors();
      let best = null;
      if (sends.length && eds.length) {
        sends.forEach(s => eds.forEach(e => {
          const d = treeDist(s.el, e.el) - e.score;
          if (!best || d < best.d) best = {d, send: s, editor: e};
        }));
      } else if (eds.length) {
        eds.sort((a, b) => (b.score - a.score) || (b.area - a.area));
        best = {editor: eds[0], send: null};
      } else if (sends.length) {
        best = {editor: null, send: sends[0]};
      }
      const prevEd = R.editor && R.editor.el;
      const prevSend = R.send && R.send.el;
      R.editor = upgradeEditor(best ? best.editor : null);
      R.send = best ? best.send : null;
      // Omnidesk показывает «ОТПРАВИТЬ» только когда в поле есть текст: до вставки берём скрытую кнопку, ближайшую к полю.
      if (!R.send && FS.hiddenEls.length) {
        const near = R.editor ? FS.hiddenEls.slice().sort((a, b) => treeDist(a.el, R.editor.el) - treeDist(b.el, R.editor.el))[0] : FS.hiddenEls[0];
        R.send = {el: near.el, how: near.how, hidden: true};
      }
      R.composer = R.editor ? composerOf(R.editor.el, R.send && R.send.el) : null;
      if (R.editor) {
        const src = edSource(R.editor);
        D.editor = 'найден: ' + describe(R.editor.el) + ' (' + R.editor.how + ')'
          + (src ? '; хранилище ' + describe(src) : '') + (eds.length > 1 ? '; кандидатов ' + eds.length : '')
          + (FE.sources.length ? '; не трогаю скрытые textarea рядом: ' + FE.sources.slice(0, 2).join(', ') : '');
      } else {
        D.editor = 'не найден: ' + editorStats();
      }
      if (R.send && R.send.hidden) {
        D.send = 'найдена, сейчас скрыта: ' + describe(R.send.el) + ' ' + R.send.how + ' - Omnidesk покажет её, когда в поле будет текст';
      } else if (R.send) {
        D.send = 'найдена: ' + describe(R.send.el) + ' ' + R.send.how + (isDisabled(R.send.el) ? ', сейчас неактивна' : ', активна')
          + (sends.length > 1 ? '; кандидатов ' + sends.length : '');
      } else {
        D.send = 'не найдена: ' + sendStats();
      }
      const libs = ['$R', 'RedactorX', 'Redactor', 'tinymce', 'CKEDITOR', 'Jodit', 'Quill', 'FroalaEditor', 'Trumbowyg']
        .filter(n => { try { return typeof window[n] !== 'undefined'; } catch (e) { return false; } });
      if (window.jQuery && window.jQuery.fn && window.jQuery.fn.redactor) libs.push('jQuery.fn.redactor');
      const omni = R.editor ? omniEditor(R.editor) : null;
      D.redactor = (omni ? 'Omnidesk: редактор «' + omni.id + '» в RedactorManager, вставка через '
        + (typeof window.InsertRedactorHtml === 'function' ? 'InsertRedactorHtml' : 'editor.setContent')
        : 'RedactorManager Omnidesk не найден - вставка имитацией ввода')
        + (libs.length ? ' · есть: ' + libs.join(', ') : '');
      if ((R.editor && R.editor.el) !== prevEd || (R.send && R.send.el) !== prevSend) {
        log('поле ответа: ' + (R.editor ? describe(R.editor.el) : 'нет') + ' · кнопка: ' + (R.send ? describe(R.send.el) : 'нет'));
      }
      if (R.editor) resolved('editor', 'поле ответа найдено: ' + describe(R.editor.el));
      else problem('editor', 'поле ответа не найдено - ' + editorStats());
      if (R.send) resolved('send', 'кнопка «Отправить» найдена: ' + describe(R.send.el));
      else problem('send', 'кнопка «Отправить» не найдена - ' + sendStats());
      if (R.editor && R.send && best && best.d > 12) {
        problem('pair', 'поле ответа и кнопка «Отправить» далеко друг от друга в разметке (' + best.d + ' шагов) - возможно, выбраны не те элементы');
      } else {
        resolved('pair', 'поле ответа и кнопка «Отправить» рядом в разметке');
      }
    }
    // Redactor Omnidesk создаётся после загрузки страницы: textarea, найденная при старте, потом становится его хранилищем.
    // Если у textarea есть редактор Omnidesk или рядом появилось видимое поле - работаем с видимым полем.
    function omniNodeFor(id) {
      const eds = id && window.RedactorManager && window.RedactorManager.editors;
      const e = eds && eds[id];
      let node = null;
      try { node = e && typeof e.getEditor === 'function' ? e.getEditor() : null; } catch (err) { node = null; }
      if (node && node.nodeType !== 1 && typeof node.get === 'function') node = node.get();
      return node && node.nodeType === 1 && visible(node) ? node : null;
    }
    function upgradeEditor(cand) {
      if (!cand || cand.kind !== 'textarea') return cand;
      const node = omniNodeFor(cand.el.id);
      if (node) return {el: node, kind: 'ce', score: cand.score, area: cand.area, how: 'редактор Omnidesk для textarea#' + cand.el.id};
      if (isEditorStore(cand.el)) {
        const ce = nearVisibleCe(cand.el);
        if (ce) return {el: ce, kind: 'ce', score: cand.score, area: cand.area, how: 'видимое поле рядом с ' + describe(cand.el)};
      }
      return cand;
    }
    function editorStale() {
      const ed = R.editor;
      if (!ed || !ed.el.isConnected) return true;
      return ed.kind === 'textarea' && (!!omniNodeFor(ed.el.id) || isEditorStore(ed.el));
    }
    function liveEditor() {
      if (editorStale()) refindReply(true);
      return R.editor;
    }
    function liveSend() {
      if (!R.send || R.send.hidden || !R.send.el.isConnected || !visible(R.send.el)) refindReply(true);
      return R.send;
    }

    /* ---------- поле ответа: чтение и запись ---------- */
    function edRead(ed) {
      if (!ed || !ed.el) return '';
      return ed.kind === 'ce' ? (ed.el.innerText || '') : (ed.el.value || '');
    }
    // id редактора Omnidesk (= id его textarea-хранилища) по видимому полю.
    function omniIdFor(el) {
      const eds = window.RedactorManager && window.RedactorManager.editors;
      if (!eds || !el) return null;
      let id = null;
      Object.keys(eds).some(k => {
        let node = null;
        try { node = eds[k] && typeof eds[k].getEditor === 'function' ? eds[k].getEditor() : null; } catch (e) { node = null; }
        if (node && node.nodeType !== 1 && typeof node.get === 'function') node = node.get();
        if (node && node.nodeType === 1 && (node === el || node.contains(el))) { id = k; return true; }
        return false;
      });
      return id;
    }
    // Хранилище видимого поля. rx-source-textarea - служебное поле Redactor для режима «HTML-код»,
    // оно обновляется только при переключении в этот режим, поэтому хранилищем не считается.
    function edSource(ed) {
      if (!ed || ed.kind !== 'ce') return null;
      const oid = omniIdFor(ed.el);
      const own = oid ? document.getElementById(oid) : null;
      if (own && own.tagName === 'TEXTAREA') return own;
      let p = ed.el.parentElement;
      for (let i = 0; p && i < 5; i++, p = p.parentElement) {
        const tas = Array.prototype.filter.call(p.querySelectorAll('textarea'),
          t => !t.closest('#info_user_info_panel') && !t.classList.contains('rx-source-textarea'));
        if (!tas.length) continue;
        return tas.find(t => /response|content|reply|message|body/i.test(t.id + ' ' + t.name))
          || tas.find(t => /wysiwyg|redactor/i.test(t.className)) || tas[0];
      }
      return null;
    }
    function nativeSet(el, v) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const d = Object.getOwnPropertyDescriptor(proto, 'value');
      if (d && d.set) d.set.call(el, v);
      else el.value = v;
    }
    function fire(el, type) {
      let ev;
      try {
        ev = type === 'input' ? new InputEvent('input', {bubbles: true, inputType: 'insertText'}) : new Event(type, {bubbles: true});
      } catch (e) {
        ev = document.createEvent('Event');
        ev.initEvent(type, true, true);
      }
      el.dispatchEvent(ev);
    }
    function fireKeyup(el) {
      try { el.dispatchEvent(new KeyboardEvent('keyup', {bubbles: true, key: 'End', code: 'End'})); } catch (e) { /* старый браузер */ }
    }
    function focusEl(el) {
      try { el.focus({preventScroll: true}); } catch (e) { el.focus(); }
    }
    function caretToEnd(ed) {
      const omni = omniEditor(ed);
      if (omni && typeof omni.editor.focusEditor === 'function') {
        try { omni.editor.focusEditor({position: 'end'}); return; } catch (e) { /* ниже обычный путь */ }
      }
      try {
        if (ed.kind === 'ce') {
          const r = document.createRange();
          r.selectNodeContents(ed.el);
          r.collapse(false);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(r);
        } else {
          const n = ed.el.value.length;
          ed.el.setSelectionRange(n, n);
        }
      } catch (e) { /* не критично */ }
    }
    const STABLE_MS = 600;
    const escHtml = t => String(t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
    // Omnidesk держит редакторы ответа (Redactor 4) в RedactorManager.editors по id textarea-хранилища и вставляет
    // шаблоны через InsertRedactorHtml(id, html, withPre, clearPrevHtml). Этим путём редактор текст точно видит.
    // SetRedactorCode не подходит: дописывает к тому, что уже есть в поле.
    function omniEditor(ed) {
      try {
        const eds = ed && ed.kind === 'ce' && window.RedactorManager && window.RedactorManager.editors;
        if (!eds) return null;
        let id = omniIdFor(ed.el);
        if (!id) {
          const src = edSource(ed);
          if (src && src.id && eds[src.id]) id = src.id;
        }
        const editor = id ? eds[id] : null;
        return editor && typeof editor.setContent === 'function' ? {id, editor} : null;
      } catch (e) {
        return null;
      }
    }
    function omniSet(o, html) {
      if (typeof window.InsertRedactorHtml === 'function') {
        window.InsertRedactorHtml(o.id, html, true, true);
        return 'InsertRedactorHtml';
      }
      o.editor.setContent(html);
      return 'editor.setContent';
    }
    function omniHtml(o) {
      try {
        if (typeof window.GetRedactorHtml === 'function') return window.GetRedactorHtml(o.editor);
        return o.editor.getContent('html', {tidy: false});
      } catch (e) {
        return null;
      }
    }
    // Кадр отрисовки или 50 мс, что раньше: в фоновой вкладке requestAnimationFrame не приходит.
    function nextFrame() {
      return new Promise(res => {
        let done = false;
        const fin = () => { if (!done) { done = true; res(); } };
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(fin);
        setTimeout(fin, 50);
      });
    }
    function deepActive() {
      let a = document.activeElement;
      while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
      return a;
    }
    function hasFocusIn(el) {
      const a = document.activeElement;
      return !!a && (a === el || el.contains(a));
    }
    // Как клик менеджера в поле: часть редакторов включается только от мыши и фокуса, одного focus() им мало.
    // Фокус с нашей кнопки внутри Shadow DOM снимаем, иначе Safari может оставить выделение у нас.
    async function activateEditor(el) {
      try {
        const own = deepActive();
        if (own && own !== el && own.getRootNode && own.getRootNode() !== document && typeof own.blur === 'function') own.blur();
      } catch (e) { /* не критично */ }
      const r = el.getBoundingClientRect();
      const opts = {bubbles: true, cancelable: true, composed: true, view: window, button: 0,
        clientX: r.left + Math.min(24, r.width / 2), clientY: r.top + Math.min(16, r.height / 2)};
      ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(t => {
        try {
          const Ctor = t.indexOf('pointer') === 0 && typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
          el.dispatchEvent(new Ctor(t, opts));
        } catch (e) { /* старый браузер */ }
      });
      focusEl(el);
      await nextFrame();
      await nextFrame();
      return hasFocusIn(el);
    }
    function selectAllIn(el) {
      try {
        const sel = window.getSelection();
        const r = document.createRange();
        r.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(r);
      } catch (e) { /* ниже проверка покажет */ }
    }
    // Вставка «как из буфера обмена»: визуальные редакторы обрабатывают paste сами и кладут текст в свою модель.
    function pasteInto(el, text) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        const ev = new ClipboardEvent('paste', {clipboardData: dt, bubbles: true, cancelable: true, composed: true});
        if (!ev.clipboardData || ev.clipboardData.getData('text/plain') !== text) return 'paste: браузер не передал буфер';
        el.dispatchEvent(ev);
        return ev.defaultPrevented ? 'paste: редактор обработал' : 'paste: редактор не обработал';
      } catch (e) {
        return 'paste: не создалось (' + e.message + ')';
      }
    }
    function ceHas(el, text) { return norm(el.innerText) === norm(text); }
    function srcHas(src, text) {
      const plain = norm(String(src.value).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' '));
      return text ? plain.indexOf(norm(text).slice(0, 40)) >= 0 : plain === '';
    }
    // text - что должно оказаться в поле; html - для «Вернуть как было» у contenteditable.
    // ok - текст в поле и через STABLE_MS не откатился, а хранилище редактора (если есть) его тоже получило.
    async function edWrite(ed, text, html) {
      const el = ed.el;
      const steps = [];
      const res = {ok: false, steps, srcNote: '', focus: '', hint: ''};
      if (ed.kind !== 'ce') {
        focusEl(el);
        try {
          el.select();
          const ok = text === '' ? document.execCommand('delete') : document.execCommand('insertText', false, text);
          if (ok && el.value === text) steps.push('execCommand ' + (text === '' ? 'delete' : 'insertText'));
        } catch (e) { /* ниже запасной путь */ }
        if (el.value !== text) {
          nativeSet(el, text);
          fire(el, 'input');
          steps.push('value + событие input');
        }
        fire(el, 'change');
        fireKeyup(el);
        await sleep(STABLE_MS);
        res.ok = el.isConnected && el.value === text;
        if (!res.ok) { steps.push('через ' + STABLE_MS + ' мс текста в поле нет ✗'); res.hint = 'Поставьте курсор в поле ответа и нажмите кнопку ещё раз.'; }
        return res;
      }
      const useHtml = html !== undefined && html !== null;
      let stays = false;
      let focused = true;
      const omni = omniEditor(ed);
      if (omni) {
        try {
          steps.push('Omnidesk ' + omniSet(omni, useHtml ? (html || '') : (text ? '<p>' + escHtml(text) + '</p>' : '')) + '(«' + omni.id + '»)');
          res.focus = 'через функцию Omnidesk';
          await sleep(STABLE_MS / 2);
          if (!ceHas(el, text)) steps.push('текста нет');
          else {
            await sleep(STABLE_MS / 2);
            if (ceHas(el, text) && el.isConnected) stays = true;
            else steps.push('редактор откатил');
          }
        } catch (e) {
          steps.push('Omnidesk: ' + e.message);
        }
      }
      if (!stays) {
        focused = await activateEditor(el);
        res.focus = (omni ? 'функция Omnidesk не помогла, ' : '') + (focused ? 'фокус в поле' : 'фокус не встал (' + describe(deepActive()) + ')');
      }
      // Способы по очереди: после каждого ждём - редактор может откатить чужую правку не сразу.
      const methods = [
        ['execCommand', () => {
          try {
            let ok;
            if (useHtml) ok = document.execCommand('insertHTML', false, html || '');
            else if (text === '') ok = document.execCommand('delete');
            else ok = document.execCommand('insertText', false, text);
            return 'execCommand ' + (useHtml ? 'insertHTML' : (text === '' ? 'delete' : 'insertText')) + (ok ? '' : ' вернул false');
          } catch (e) { return 'execCommand: ' + e.message; }
        }],
        ['paste', () => pasteInto(el, text)],
        ['dom', () => {
          try {
            if (useHtml) el.innerHTML = html;
            else el.textContent = text;
            fire(el, 'input');
            return 'запись в DOM + input';
          } catch (e) { return 'запись в DOM: ' + e.message; }
        }],
      ];
      for (let m = 0; m < methods.length && !stays; m++) {
        if (methods[m][0] === 'paste' && text === '') continue;
        if (m > 0) { focusEl(el); await nextFrame(); }
        selectAllIn(el);
        steps.push(methods[m][1]());
        fire(el, 'change');
        fireKeyup(el);
        await sleep(STABLE_MS / 2);
        if (!ceHas(el, text)) { steps.push('текста нет'); continue; }
        await sleep(STABLE_MS / 2);
        if (ceHas(el, text) && el.isConnected) stays = true;
        else steps.push('редактор откатил');
      }
      if (!stays) steps.push('текст не удержался ✗');
      const src = edSource(ed);
      let srcOk = true;
      if (src) {
        srcOk = srcHas(src, text);
        if (!srcOk) { await sleep(STABLE_MS); srcOk = srcHas(src, text); }
        res.srcNote = (srcOk ? 'хранилище ' + describe(src) + ' обновилось ✓' : 'хранилище ' + describe(src) + ' не обновилось');
        if (!srcOk && omni) {
          const h = omniHtml(omni);
          srcOk = h !== null && srcHas({value: h}, text);
          res.srcNote += srcOk ? ', но в редакторе Omnidesk текст есть ✓' : ' ✗';
        } else if (!srcOk) {
          res.srcNote += ' ✗';
        }
      }
      res.ok = stays && srcOk;
      if (!res.ok) {
        res.hint = 'Поставьте курсор в поле ответа и нажмите кнопку ещё раз' + (focused ? '.' : ' - фокус в поле не встал.');
      }
      return res;
    }
    function hasForeignText(ed) {
      const t = norm(edRead(ed));
      return t !== '' && t !== norm(draftText());
    }
    function snapshot(ed) {
      const omni = omniEditor(ed);
      const omniH = omni ? omniHtml(omni) : null;
      return {kind: ed.kind, text: edRead(ed), html: ed.kind === 'ce' ? (omniH !== null ? omniH : ed.el.innerHTML) : null};
    }
    function editorEmptyNow() {
      const ed = liveEditor();
      if (!ed) return true;
      return norm(edRead(ed)) === '';
    }

    /* ---------- действия ---------- */
    function needEditor() {
      refindReply(true);
      const ed = liveEditor();
      if (!ed) {
        S.notice = {cls: 'bad', title: 'Поле ответа не найдено', text: 'Текст не вставлен. Подробности - в «Диагностике».'};
        warn('действие отменено: поле ответа не найдено - ' + editorStats());
        render();
      }
      return ed;
    }
    async function doInsert(ed, label) {
      if (S.phase !== 'inserted' || !S.prev) S.prev = snapshot(ed);
      const sendBtn = R.send && R.send.el;
      const wasDisabled = sendBtn ? isDisabled(sendBtn) || !visible(sendBtn) : null;
      const insertAt = Date.now();
      const text = draftText();
      const r = await edWrite(ed, text);
      D.insert = hhmmss() + ' · ' + label + ' · ' + describe(ed.el) + (r.focus ? ' · ' + r.focus : '') + ' · ' + (r.steps.join(' → ') || 'без шагов')
        + ' · ' + (r.ok ? 'поле видит текст ✓ (' + norm(edRead(ed)).length + ' знаков)' : 'текст в поле не принят ✗')
        + (r.srcNote ? ' · ' + r.srcNote : '');
      if (r.ok) {
        log('вставка (' + label + '): ок, ID ответа ' + S.rid + ', ' + (r.focus ? r.focus + ', ' : '') + 'способ: ' + r.steps.join(' → '));
      } else {
        warn('вставка (' + label + ') не принята редактором: ожидалось ' + norm(text).length + ' знаков, в поле '
          + norm(edRead(ed)).length + '; поле ' + describe(ed.el) + (r.focus ? '; ' + r.focus : '') + '; шаги: ' + (r.steps.join(' → ') || 'нет')
          + (r.srcNote ? '; ' + r.srcNote : ''));
      }
      if (!ed.el.isConnected) warn('поле ответа ' + describe(ed.el) + ' пропало со страницы во время вставки');
      if (r.ok && sendBtn && wasDisabled) {
        setTimeout(() => {
          // Скрипт уже нажал «Отправить» или черновика в поле уже нет - состояние кнопки ни о чём не говорит.
          if (S.clickedAt >= insertAt || !ed.el.isConnected || norm(edRead(ed)) !== norm(text)) return;
          let b = sendBtn;
          if (!b.isConnected || !visible(b)) { refindReply(true); if (R.send && !R.send.hidden) b = R.send.el; }
          const now = !b.isConnected || !visible(b) || isDisabled(b);
          D.insert += now ? ' · кнопка «Отправить» осталась скрытой или неактивной ✗' : ' · кнопка «Отправить» появилась и активна ✓';
          if (now) warn('после вставки кнопка «Отправить» ' + describe(b) + ' осталась скрытой или неактивной - редактор, похоже, не увидел текст');
          renderDiag();
        }, 300);
      }
      return r;
    }
    function failedInsert(ed, r) {
      S.notice = {cls: 'bad', title: 'Редактор не принял текст', text: r.hint || 'Подробности - в «Диагностике».'};
      S.phase = norm(edRead(ed)) && norm(edRead(ed)) !== norm(S.prev ? S.prev.text : '') ? 'inserted' : 'idle';
      S.insertedFor = cur().msgTime;
    }

    async function actEdit(force) {
      if (S.mode !== 'ready' || !cur().draft || S.busy || S.phase === 'sending' || S.phase === 'sent') return;
      S.notice = null;
      const ed = needEditor();
      if (!ed) return;
      if (!force && S.phase !== 'inserted' && hasForeignText(ed)) {
        S.phase = 'confirm';
        S.confirmFor = 'edit';
        render();
        return;
      }
      const tok = S.tok;
      S.busy = true;
      S.confirmFor = null;
      S.phase = 'inserting';
      render();
      let r;
      try { r = await doInsert(ed, '«Изменить»'); } finally { S.busy = false; }
      if (tok !== S.tok) return;
      if (!r.ok) {
        failedInsert(ed, r);
        render();
        return;
      }
      S.phase = 'inserted';
      S.insertedFor = cur().msgTime;
      sendEvent('inserted');
      caretToEnd(ed);
      render();
    }

    async function actSend(force) {
      if (S.mode !== 'ready' || !cur().draft || S.busy || S.phase === 'sending' || S.phase === 'sent') return;
      // В тексте есть места «заполните»: отправить без «Изменить» нельзя (контракт §6.2, has_unfilled).
      if (cur().draft.unfilled) {
        S.notice = {cls: 'warn', title: 'В тексте есть места «заполните»', text: 'Нажмите «Изменить», заполните их в поле ответа и отправьте сами.'};
        render();
        return;
      }
      S.notice = null;
      const tok = S.tok;
      const ed = needEditor();
      if (!ed) return;
      if (!force && hasForeignText(ed)) {
        S.phase = 'confirm';
        S.confirmFor = 'send';
        render();
        return;
      }
      S.confirmFor = null;
      const allowed = sendAllowed();
      S.busy = true;
      S.phase = 'inserting';
      render();
      let ins;
      try { ins = await doInsert(ed, '«Отправить»'); } finally { S.busy = false; }
      if (tok !== S.tok) return;
      if (!ins.ok) {
        failedInsert(ed, ins);
        S.notice.title = 'Редактор не принял текст - отправку не нажимаю';
        D.sendRes = hhmmss() + ' · не нажата: редактор не принял вставленный текст';
        warn('«Отправить»: штатную кнопку не нажимаю - редактор не принял вставленный текст');
        render();
        return;
      }
      if (!allowed.ok) {
        S.phase = 'inserted';
        S.insertedFor = cur().msgTime;
        S.notice = {cls: 'warn', title: 'Отправка выключена для этого обращения',
          text: 'Текст только вставлен. Проверьте и отправьте сами кнопкой Omnidesk.'};
        D.sendRes = hhmmss() + ' · не нажата: ' + allowed.why;
        log('отправка выключена: ' + allowed.why);
        sendEvent('inserted');
        caretToEnd(ed);
        render();
        return;
      }
      S.phase = 'sending';
      render();
      await sleep(250);
      if (tok !== S.tok) return;
      let btn = null;
      for (let i = 0; i < 15; i++) {
        const s = liveSend();
        if (s && !s.hidden && visible(s.el) && !isDisabled(s.el)) { btn = s; break; }
        await sleep(100);
        if (tok !== S.tok) return;
      }
      if (!btn) {
        const s = R.send;
        const why = !s ? 'не найдена' : (s.hidden || !visible(s.el) ? 'не появилась' : 'неактивна');
        S.phase = 'inserted';
        S.insertedFor = cur().msgTime;
        S.notice = {cls: 'warn', title: 'Кнопка «Отправить» ' + why, text: 'Текст вставлен. Отправьте сами кнопкой Omnidesk.'};
        D.sendRes = hhmmss() + ' · не нажата: ' + (s ? describe(s.el) + ' ' + why + ' за 1,5 с' : 'кнопки нет');
        warn('«Отправить»: штатную кнопку не нажимаю - ' + (s ? describe(s.el) + ' ' + why + ' за 1,5 с после вставки' : 'кнопка не найдена - ' + sendStats()));
        sendEvent('inserted');
        render();
        return;
      }
      const edNow = liveEditor();
      if (!edNow || norm(edRead(edNow)) !== norm(draftText())) {
        S.phase = 'inserted';
        S.notice = {cls: 'warn', title: 'Текст в поле изменился - отправку не нажимаю', text: 'Проверьте поле и отправьте сами.'};
        D.sendRes = hhmmss() + ' · не нажата: текст в поле изменился до нажатия';
        warn('«Отправить»: штатную кнопку не нажимаю - ' + (edNow ? 'текст в поле изменился после вставки' : 'поле ответа пропало после вставки'));
        sendEvent('inserted');
        render();
        return;
      }
      const btnDesc = describe(btn.el) + ' «' + labelOf(btn.el) + '»';
      S.clickedAt = Date.now();
      try {
        btn.el.click();
      } catch (e) {
        S.phase = 'inserted';
        S.notice = {cls: 'bad', title: 'Нажатие кнопки не удалось', text: e.message};
        D.sendRes = hhmmss() + ' · ошибка click(): ' + e.message;
        warn('«Отправить»: click() по ' + btnDesc + ' выбросил ошибку: ' + e.message);
        sendEvent('inserted');
        render();
        return;
      }
      D.sendRes = hhmmss() + ' · нажата ' + btnDesc + ' (click())';
      log('нажата штатная кнопка: ' + btnDesc);
      renderDiag();
      let cleared = false;
      for (let i = 0; i < 40; i++) {
        await sleep(100);
        if (tok !== S.tok) return;
        if (editorEmptyNow()) { cleared = true; break; }
      }
      if (cleared) {
        D.sendRes += ' · поле очистилось ✓';
        finishSent(draftText(), 'кнопку «Отправить» в подсказке', 'panel_button');
      } else {
        D.sendRes += ' · поле не очистилось за 4 с ✗';
        S.phase = 'inserted';
        S.notice = {cls: 'warn', title: 'Кнопка нажата, но поле ответа не очистилось',
          text: 'Проверьте ленту: ушло ли сообщение. Подробности - в «Диагностике».'};
        warn('«Отправить»: нажата ' + btnDesc + ', но поле ответа не очистилось за 4 с - сообщение могло не уйти, проверьте ленту');
        render();
      }
    }

    function finishSent(text, how, via) {
      const base = draftText();
      S.phase = 'sent';
      S.notice = null;
      S.sent = {time: hhmm(), edit: editLabel(text, base), how};
      sendEvent('sent', {edit_percent: editPercent(text, base), sent_via: via});
      if (apiOn()) {
        S.previousHint = S.hint;
        S.mode = 'waiting';
      }
      log('отправлено через ' + how + ', ' + S.sent.edit + ', ID ответа ' + S.rid);
      render();
      const tok = S.tok;
      setTimeout(() => {
        if (tok === S.tok && S.phase === 'sent' && !apiOn()) setCollapsed(true);
      }, RM ? 0 : 900);
    }

    async function actUndo() {
      if (S.busy) return;
      const ed = liveEditor();
      if (!ed || !S.prev) {
        warn('«Вернуть как было»: ' + (!ed ? 'поле ответа не найдено - ' + editorStats() : 'нет сохранённого прежнего текста'));
        S.phase = 'idle';
        render();
        return;
      }
      const p = S.prev;
      S.busy = true;
      let r;
      try { r = p.kind === 'ce' && ed.kind === 'ce' ? await edWrite(ed, p.text, p.html) : await edWrite(ed, p.text); } finally { S.busy = false; }
      D.undo = hhmmss() + ' · ' + (r.focus ? r.focus + ' · ' : '') + (r.steps.join(' → ') || 'без шагов') + ' · '
        + (r.ok ? 'поле вернулось ✓' : 'поле не совпало с прежним ✗') + (r.srcNote ? ' · ' + r.srcNote : '');
      if (r.ok) {
        log('возврат поля: ок');
        sendEvent('reverted');
        S.phase = 'idle';
        S.prev = null;
        S.notice = null;
      } else {
        // Прежний текст не теряем: «Вернуть как было» можно нажать ещё раз.
        warn('«Вернуть как было»: поле не совпало с прежним (было ' + norm(p.text).length + ' знаков, стало ' + norm(edRead(ed)).length + ')');
        S.phase = 'inserted';
        S.notice = {cls: 'warn', title: 'Поле вернулось не полностью', text: r.hint || 'Проверьте поле ответа.'};
      }
      render();
    }

    function canWatchNativeSend() {
      return S.phase === 'inserted' || (apiOn() && S.phase === 'idle' && S.hint &&
        S.mode !== 'waiting' && S.mode !== 'loading' && S.mode !== 'error');
    }
    function watchNativeSend(how) {
      const ed = R.editor;
      if (!ed) return;
      const text = edRead(ed);
      const {tok, reqSeq, phase} = S;
      setTimeout(() => {
        if (tok !== S.tok || reqSeq !== S.reqSeq || phase !== S.phase) return;
        if (!editorEmptyNow() || !norm(text)) {
          log('после нажатия (' + how + ') поле не очистилось за 1,5 с - отправку не засчитываю');
          return;
        }
        if (phase === 'inserted') finishSent(text, how, 'native_after_insert');
        else apiRefresh('ответ менеджера');
      }, 1500);
    }
    function onDocClick(e) {
      if (!e.isTrusted || !canWatchNativeSend() || !R.send) return;
      const b = R.send.el;
      if (e.target === b || (e.target instanceof Node && b.contains(e.target))) watchNativeSend('штатную кнопку Omnidesk');
    }
    function onDocKey(e) {
      if (e.key === 'Escape') { closePop(); hideTip(); }
      if (!e.isTrusted || !canWatchNativeSend() || !R.editor) return;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target instanceof Node && R.editor.el.contains(e.target)) {
        watchNativeSend('Ctrl+Enter');
      }
    }

    /* ---------- режим сервиса: запросы ----------
     * Все сетевые вызовы скрипта - только через apiFetch, и только когда задан csai_demo_api.
     * В журнал идут метод, путь, статус, код ошибки и время; тела запросов и ответов - нет. */
    function apiFetch(method, path, body, ms) {
      if (!API.base) return Promise.resolve({ok: false, status: 0, data: null, ms: 0, kind: 'off'});
      if (typeof window.fetch !== 'function') return Promise.resolve({ok: false, status: 0, data: null, ms: 0, kind: 'nofetch'});
      const t0 = Date.now();
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      let timer = 0;
      const timeout = new Promise(res => {
        timer = setTimeout(() => {
          try { if (ctrl) ctrl.abort(); } catch (e) { /* не критично */ }
          res({ok: false, status: 0, data: null, ms: Date.now() - t0, kind: 'timeout'});
        }, ms);
      });
      const call = (async () => {
        try {
          const res = await window.fetch(API.base + path, {
            method, mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
            headers: body ? {'Content-Type': 'application/json'} : {'Accept': 'application/json'},
            body: body ? JSON.stringify(body) : undefined, signal: ctrl ? ctrl.signal : undefined,
          });
          let data = null;
          try { data = await res.json(); } catch (e) { data = null; }
          return {ok: res.ok, status: res.status, data, ms: Date.now() - t0, kind: res.ok ? 'ok' : 'http'};
        } catch (e) {
          return {ok: false, status: 0, data: null, ms: Date.now() - t0, kind: 'network'};
        }
      })();
      return Promise.race([call, timeout]).then(r => { clearTimeout(timer); return r; });
    }
    function apiErrShort(r) {
      if (r.kind === 'timeout') return 'нет ответа за ' + Math.round(r.ms / 1000) + ' с';
      if (r.kind === 'network') return 'нет связи (сеть, CORS или доступ к локальной сети)';
      if (r.kind === 'nofetch') return 'в браузере нет fetch';
      if (r.kind === 'off') return 'режим сервиса выключен';
      return 'HTTP ' + r.status + (r.data && r.data.code ? ' ' + r.data.code : '');
    }
    // Текст для карточки: message сервиса - готовый текст для менеджера (контракт §6.3), без ПДн.
    function apiErrText(r) {
      if (r.kind === 'timeout') return 'Сервис не ответил вовремя.';
      if (r.kind === 'network') return 'Нет связи с сервисом ' + API.base + '. Подробности - в «Диагностике».';
      if (r.kind === 'http') return (r.data && r.data.message ? String(r.data.message).slice(0, 200) : 'Ответ ' + r.status + '.') + (r.data && r.data.code ? ' (' + r.data.code + ')' : '');
      return apiErrShort(r) + '.';
    }
    function newEventId() {
      try { if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID(); } catch (e) { /* ниже запасной путь */ }
      const b = new Uint8Array(16);
      try { window.crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256); }
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const x = Array.prototype.map.call(b, v => (v < 16 ? '0' : '') + v.toString(16)).join('');
      return x.slice(0, 8) + '-' + x.slice(8, 12) + '-' + x.slice(12, 16) + '-' + x.slice(16, 20) + '-' + x.slice(20);
    }
    // Номер обращения для сервиса - только числовой CurrentCaseId: номер из адреса вида 803-267443 сервис не знает.
    function apiCaseNum() {
      const v = readCaseVar();
      return v && /^\d+$/.test(v) ? v : null;
    }
    const TRIGGER_LABEL = {open: 'открытие обращения', refresh: '«Обновить»', umskul_id_filled: 'появился ID Умскул',
      topic_changed: 'другая тема', client_appended: 'клиент дописал'};

    async function requestHint(trigger, opts) {
      opts = opts || {};
      if (!apiOn() || !S.caseId || stopped) return;
      const caseNum = apiCaseNum();
      if (!caseNum) {
        S.mode = 'error';
        S.err = {cls: 'warn', title: 'Нет номера обращения', text: 'На странице нет CurrentCaseId - подсказку у сервиса не запрашиваю.'};
        problem('apicase', 'режим сервиса: нет числового CurrentCaseId - подсказку не запрашиваю');
        render();
        return;
      }
      const staff = readStaff();
      if (!staff) {
        S.mode = 'error';
        S.err = {cls: 'bad', title: 'Нет staff_id', text: 'Нет, сервис staff_id сам не получает: на странице нет CurrentStaffId - подсказку не запрашиваю.'};
        problem('apistaff', 'режим сервиса: нет числового CurrentStaffId - подсказку не запрашиваю');
        render();
        return;
      }
      let parent = opts.parent || null;
      if (trigger !== 'open' && !parent) {
        log('пересборка (' + trigger + ') без прежнего ID ответа - запрашиваю как открытие');
        trigger = 'open';
      }
      const tok = S.tok;
      const seq = ++S.reqSeq;
      const body = hintBody(trigger, {parent, topicId: opts.topicId, lessonId: opts.lessonId}, staff, VERSION);
      // Список занятий помнит панель: при выборе он остаётся, при любой другой пересборке - сбрасывается.
      if (!opts.lessonId) { S.lessonOpts = []; S.lessonPicked = null; }
      S.mode = 'loading';
      S.loadHow = trigger;
      S.loadTopic = opts.topicTitle || '';
      S.rebuildHow = opts.how || TRIGGER_LABEL[trigger] || trigger;
      S.notice = null;
      S.err = null;
      S.phase = 'idle';
      S.prev = null;
      S.sent = null;
      S.bad = null;
      S.badState = '';
      S.flags = {};
      S.confirmFor = null;
      closePop();
      D.req = hhmmss() + ' · ' + trigger + ' · обращение ' + caseNum + ' · жду ответа…';
      log('запрос подсказки: ' + trigger + ', обращение ' + caseNum + (parent ? ', прежний ID ответа ' + parent : '') + (opts.topicId ? ', тема ' + opts.topicId : ''));
      render();
      const r = await apiFetch('POST', '/v1/panel/cases/' + caseNum + '/hint', body, HINT_TIMEOUT_MS);
      if (stopped) return;
      if (tok !== S.tok || seq !== S.reqSeq) {
        log('ответ сервиса на прежний запрос (' + trigger + ', обращение ' + caseNum + ') пришёл поздно - отброшен');
        return;
      }
      D.req = hhmmss() + ' · ' + trigger + ' · обращение ' + caseNum + ' · ' + (r.ok ? r.status : apiErrShort(r)) + ' · ' + r.ms + ' мс';
      if (r.status === 403 && r.data && r.data.code === 'panel.not_allowed') {
        log('сервис: панель недоступна для этого сотрудника (panel.not_allowed)');
        S.mode = 'error';
        S.err = {cls: 'warn', title: 'Подсказки недоступны', text: 'Подсказки пока доступны не всем менеджерам - обратитесь к КС.'};
        render();
        return;
      }
      if (!r.ok || r.status === 202) {
        S.mode = 'error';
        S.err = r.status === 202
          ? {cls: 'warn', title: 'Подсказка ещё готовится', text: 'Нажмите «Обновить» через несколько секунд.'}
          : {cls: 'bad', title: 'Ошибка сервиса', text: apiErrText(r)};
        warn('сервис: подсказка не получена (' + trigger + ', обращение ' + caseNum + '): ' + apiErrShort(r) + ', ' + r.ms + ' мс');
        render();
        return;
      }
      let m;
      try { m = hintModel(r.data); } catch (e) {
        S.mode = 'error';
        S.err = {cls: 'bad', title: 'Ошибка сервиса', text: 'Ответ сервиса не разобран: ' + e.message + '.'};
        warn('сервис: ответ не разобран (' + trigger + '): ' + e.message);
        render();
        return;
      }
      if (m.kind === 'nopilot') {
        S.mode = 'error';
        S.err = {cls: 'info', title: 'Обращение не от клиента МЧП', text: ''};
        warn('сервис: обращение вне пилотной группы (' + trigger + ', обращение ' + caseNum + ')');
        render();
        return;
      }
      applyHint(m, r.ms);
    }
    const KIND_MODE = {waiting: 'waiting', ready: 'ready', noid: 'noid', human: 'human', nohint: 'nohint', unsure: 'unsure', pick: 'pick', failed: 'error', preparing: 'error'};
    function previousHintScope() {
      return [API.base, readStaff(), apiCaseNum()].join('|');
    }
    // Один предыдущий результат на вкладку нужен, чтобы показать подсказку после перезагрузки Омнидеска.
    function readPreviousHint() {
      try {
        const saved = JSON.parse(window.sessionStorage.getItem(PREVIOUS_HINT_KEY));
        if (!saved) return null;
        if (saved.expiresAt <= Date.now()) {
          window.sessionStorage.removeItem(PREVIOUS_HINT_KEY);
          return null;
        }
        return saved.scope === previousHintScope() && saved.hint && saved.hint.topic ? saved.hint : null;
      } catch (e) { return null; }
    }
    function rememberHint(m) {
      try {
        if (m.topic) {
          window.sessionStorage.setItem(PREVIOUS_HINT_KEY, JSON.stringify({
            scope: previousHintScope(), expiresAt: Date.now() + PREVIOUS_HINT_TTL_MS, hint: m,
          }));
        } else if (readPreviousHint()) {
          window.sessionStorage.removeItem(PREVIOUS_HINT_KEY);
        }
      } catch (e) { /* Вкладка может запрещать сохранение. */ }
    }
    function applyHint(m, ms) {
      if (m.kind === 'waiting') {
        S.previousHint = S.previousHint || (S.hint && S.hint.topic ? S.hint : readPreviousHint());
      } else if (m.kind !== 'failed' && m.kind !== 'preparing') {
        S.previousHint = null;
        rememberHint(m);
      }
      S.hint = m;
      S.builtAt = hhmmss();
      S.rid = m.rid;
      S.lastRid = m.rid;
      S.mode = KIND_MODE[m.kind] || 'nohint';
      S.idBase = null;
      // После пересборки по выбору менеджера сервис отдаёт пустой candidates: список остаётся прежним, выбор - закреплён.
      // S.lessonPicked непустой только у запроса с lesson_choice: у остальных его обнулил requestHint.
      if (m.cands.length > 0) S.lessonOpts = m.cands;
      else if (!S.lessonPicked) S.lessonOpts = [];
      if (m.kind === 'failed') {
        S.err = {cls: 'bad', title: 'Подсказка не собралась', text: (m.failure && m.failure.text) || 'Сбой при сборке подсказки.'};
      } else if (m.kind === 'preparing') {
        S.err = {cls: 'warn', title: 'Подсказка ещё готовится', text: 'Нажмите «Обновить» через несколько секунд.'};
      }
      log('подсказка от сервиса: ID ответа ' + m.rid + ', режим ' + (m.mode || '-') + ', состояние ' + m.kind
        + (m.reason ? ', причина ' + m.reason.code : '') + (m.failure ? ', сбой ' + m.failure.code : '')
        + ', тема ' + (m.topic ? m.topic.id + (m.topic.byManager ? ' (вручную)' : '') : '-')
        + (m.conf ? ', ' + m.conf.pct + '%' : '') + ', ' + ms + ' мс');
      if (S.mode === 'noid') {
        D.idField = 'ещё не проверяли';
        checkId('ответ сервиса');
      } else {
        D.idField = 'не проверяется - сервис не просил ID Умскул';
      }
      render();
      if (S.mode !== 'error') markShown();
    }
    // «Показана» - один раз на ID ответа, даже если карточку перерисовали или пересобрали тем же ответом.
    const SHOWN = new Set();
    function markShown() {
      if (!apiOn() || !S.hint || SHOWN.has(S.rid)) return;
      SHOWN.add(S.rid);
      sendEvent('shown');
    }
    function sendEvent(type, extra) {
      if (!apiOn() || !S.hint || !S.rid) return Promise.resolve(false);
      const rid = S.rid;
      let body;
      try { body = eventBody(type, extra, newEventId(), new Date().toISOString()); } catch (e) {
        warn('событие ' + type + ' для ' + rid + ' не собрано: ' + e.message);
        return Promise.resolve(false);
      }
      const path = '/v1/panel/hints/' + encodeURIComponent(rid) + '/events';
      // Повтор того же event_id сервис не пишет дважды, поэтому при сетевом сбое можно повторить один раз.
      return (async () => {
        for (let attempt = 1; attempt <= 2; attempt++) {
          const r = await apiFetch('POST', path, body, EVENT_TIMEOUT_MS);
          if (r.ok) {
            D.ev.ok++;
            D.ev.last = hhmmss() + ' ' + type + ' → ' + rid + ' · ' + r.status + (attempt > 1 ? ' со 2-й попытки' : '');
            log('событие ' + type + ' → ' + rid + ': ' + r.status + (r.data && r.data.accepted === false ? ', сервис не записал' : '') + (attempt > 1 ? ', со 2-й попытки' : ''));
            renderDiag(true);
            return true;
          }
          if (r.kind === 'http' || r.kind === 'off' || attempt === 2) {
            D.ev.fail++;
            D.ev.last = hhmmss() + ' ' + type + ' → ' + rid + ' · не принято: ' + apiErrShort(r) + ' ✗';
            warn('событие ' + type + ' → ' + rid + ' не принято: ' + apiErrShort(r));
            renderDiag(true);
            return false;
          }
        }
        return false;
      })();
    }
    // Список тем для «Другая тема» - один раз на адрес сервиса.
    const TOPICS = {base: '', list: null, err: '', loading: false};
    function loadTopics() {
      if (!apiOn()) return;
      if (TOPICS.base !== API.base) Object.assign(TOPICS, {base: API.base, list: null, err: '', loading: false});
      if (TOPICS.list || TOPICS.loading) return;
      TOPICS.loading = true;
      TOPICS.err = '';
      const base = API.base;
      apiFetch('GET', '/v1/panel/topics', null, EVENT_TIMEOUT_MS).then(r => {
        if (base !== API.base) return;
        TOPICS.loading = false;
        if (r.ok && r.data && Array.isArray(r.data.topics)) {
          TOPICS.list = r.data.topics.filter(t => t && t.topic_id).map(t => ({id: String(t.topic_id), title: String(t.title || t.topic_id)}));
          log('список тем от сервиса: ' + TOPICS.list.length);
        } else {
          TOPICS.err = apiErrShort(r);
          warn('список тем не получен: ' + TOPICS.err);
        }
        refreshTopicPop();
      });
    }
    // Пока скрипт вставляет или ждёт штатную отправку, пересборка подменила бы черновик и ID ответа под событием sent.
    function inFlight() { return S.busy || S.phase === 'sending' || S.phase === 'inserting'; }
    function chooseTopic(id) {
      if (!apiOn() || inFlight() || S.mode === 'loading') return;
      const all = (TOPICS.list || []).concat(cur().topic ? cur().topic.alts : []);
      const t = all.find(x => x.id === id);
      log('другая тема: ' + id);
      requestHint('topic_changed', {parent: S.rid || S.lastRid, topicId: id, topicTitle: t ? t.title : id});
    }
    // Выбор занятия кнопкой: пересборка по тому же ID ответа, модель второй раз не зовётся.
    function chooseLesson(id) {
      if (!apiOn() || inFlight() || S.mode === 'loading') return;
      if (!S.lessonOpts.some(x => x.id === id)) return;
      S.lessonPicked = id;
      log('занятие выбрано: ' + id);
      requestHint('refresh', {parent: S.rid || S.lastRid, lessonId: id, how: 'Пересобираю по выбранному занятию'});
    }
    function apiRefresh(how) {
      if (!apiOn() || inFlight() || S.mode === 'loading') return;
      const parent = S.rid || S.lastRid;
      requestHint(parent ? 'refresh' : 'open', {parent, how});
    }

    /* ---------- стили ---------- */
    const CSS_BASE = `
:host{all:initial;display:block;box-sizing:border-box;font-family:inherit;font-size:13px;line-height:1.4;color:#e8e8e8;
  -webkit-font-smoothing:antialiased;text-align:left;
  --accent:#8a92ff;--accent-btn:#5a63de;--accent-btn-h:#6971ec;--accent-soft:rgba(138,146,255,.16);
  --accent-line:rgba(138,146,255,.55);--accent-ring:rgba(138,146,255,.28);
  --ok:#5bd68e;--ok-bg:rgba(91,214,142,.13);--ok-line:rgba(91,214,142,.36);
  --warn:#f2c65c;--warn-bg:rgba(242,198,92,.11);--warn-line:rgba(242,198,92,.36);
  --bad:#ff7d70;--bad-bg:rgba(255,125,112,.12);--bad-line:rgba(255,125,112,.4);
  --wait:#b4b4b4;--wait-bg:rgba(255,255,255,.07);--link:#3d9bff}
*,*::before,*::after{box-sizing:border-box}
button{font:inherit;color:inherit;cursor:pointer;margin:0}
button:disabled{cursor:default}
[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ico{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex:none}
.spark{color:var(--accent)}
.lnk{color:var(--link);background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:none}
.lnk:hover{text-decoration:underline}
.btn{height:30px;border-radius:4px;border:1px solid #474747;background:#2e2e2e;padding:0 11px;font-size:12.5px;font-weight:600;
  display:inline-flex;align-items:center;justify-content:center;gap:5px;color:#ececec;white-space:nowrap;
  transition:background .15s,border-color .15s,opacity .15s}
.btn:hover:not(:disabled){background:#383838}
.btn .ico{width:13px;height:13px}
.btn.primary{background:var(--accent-btn);border-color:var(--accent-btn);color:#fff}
.btn.primary:hover:not(:disabled){background:var(--accent-btn-h)}
.btn:disabled{opacity:.45}
.btn.sm{height:26px;padding:0 9px;font-size:12px}
.btn.xs{height:26px;padding:0 10px;font-size:12px;border-radius:3px}
.spin{width:11px;height:11px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;display:inline-block;
  animation:rot .8s linear infinite;flex:none}
@keyframes rot{to{transform:rotate(360deg)}}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
.fade-in{animation:fadeIn .3s ease}
.reveal{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .36s cubic-bezier(.2,.7,.2,1),opacity .26s ease}
.reveal.open{grid-template-rows:1fr;opacity:1}
.reveal-in{min-height:0;overflow:hidden}
.plq{display:flex;gap:8px;align-items:flex-start;border-radius:5px;padding:8px 9px;margin-bottom:10px;font-size:12px;border:1px solid}
.plq .ico{margin-top:1px;width:14px;height:14px}
.plq b{display:block;font-weight:650;line-height:1.35}
.plq span{display:block;opacity:.85;font-size:11.5px;margin-top:2px}
.plq.bad{background:var(--bad-bg);border-color:var(--bad-line);color:var(--bad)}
.plq.warn{background:var(--warn-bg);border-color:var(--warn-line);color:var(--warn)}
.note-row{display:flex;align-items:center;gap:6px;background:var(--accent-soft);color:#c9cdff;border-radius:5px;padding:5px 5px 5px 8px;
  font-size:12px;margin-bottom:10px;flex-wrap:wrap;animation:fadeIn .25s}
.note-row>span{flex:1;min-width:120px}
.note-row.warn{background:var(--warn-bg);color:var(--warn)}
.note-row.ask{padding:7px 8px}
.note-row.ask>span{flex:1 1 calc(100% - 26px)}
.diag{font-size:11px;color:#bdbdbd;line-height:1.4}
.diag dl{margin:0;display:grid;grid-template-columns:76px minmax(0,1fr);gap:3px 6px}
.diag dt{color:#8e8e8e}
.diag dd{margin:0;overflow-wrap:anywhere;color:#d6d6d6}
.diag .ok{color:var(--ok)}.diag .no{color:var(--bad)}
.diag ol{margin:6px 0 0;padding:0 0 0 0;list-style:none;max-height:120px;overflow:auto;font-family:ui-monospace,Menlo,Consolas,monospace;
  font-size:10.5px;color:#a6a6a6;border-top:1px solid #2e2e2e;padding-top:5px}
.diag ol li{padding:1px 0;overflow-wrap:anywhere}
.diag-btns{display:flex;gap:6px;margin-top:7px;flex-wrap:wrap}
.demo{font-size:9.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#141414;background:var(--warn);
  border-radius:3px;padding:1px 4px;flex:none;border:0;line-height:1.4}
@media (prefers-reduced-motion: reduce){*,*::before,*::after{transition-duration:0s!important;animation-duration:0s!important;animation-iteration-count:1!important}}
`;
    const CSS_CARD = `
:host{margin:0 0 12px;padding-top:10px}
.hc{background:#232323;border:1px solid var(--accent-line);border-radius:6px;box-shadow:0 0 0 3px rgba(138,146,255,.06)}
.float .hc{box-shadow:0 12px 32px rgba(0,0,0,.55)}
.hc-top{display:flex;align-items:center;gap:6px;padding:8px 6px 6px 10px;cursor:pointer;user-select:none}
.hc-layers{display:grid;flex:1;min-width:0}
.hc-layer{grid-area:1/1;display:flex;align-items:center;gap:8px;min-width:0;transition:opacity .22s,visibility .22s,transform .28s}
.hc-tt{display:flex;flex-direction:column;min-width:0;flex:1}
.hc-tt b{font-size:13px;font-weight:700;color:#f2f2f2;white-space:nowrap}
.hc-tt small{font-size:10.5px;color:#8e8e8e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hc-layer.mini{opacity:0;visibility:hidden;transform:translateY(5px)}
.collapsed .hc-layer.full{opacity:0;visibility:hidden;transform:translateY(-5px)}
.collapsed .hc-layer.mini{opacity:1;visibility:visible;transform:none}
.mini-t{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:12.5px;color:#cfcfcf;min-width:0;flex:1}
.mini-t .k{font-weight:700}
.t-ok{color:var(--ok)}.t-warn{color:var(--warn)}.t-bad{color:var(--bad)}.t-wait{color:var(--wait)}.t-acc{color:var(--accent)}
.hc-tg{width:26px;height:26px;border:0;background:none;border-radius:4px;color:#a8a8a8;display:grid;place-items:center;
  transition:transform .32s,background .15s;flex:none;padding:0}
.hc-top:hover .hc-tg{background:#2f2f2f}
.collapsed .hc-tg{transform:rotate(180deg)}
.hc-body{padding:0 10px 4px}
.hc-st{display:flex;align-items:center;gap:8px;margin:2px 0 9px;font-size:11px;color:#8e8e8e;min-width:0}
.hc-st>span:not(.pill){white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pill{display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px 0 7px;border-radius:10px;font-size:11px;font-weight:700;white-space:nowrap;flex:none}
.pill i{width:6px;height:6px;border-radius:50%;background:currentColor}
.pill.ok{background:var(--ok-bg);color:var(--ok)}
.pill.acc{background:var(--accent-soft);color:var(--accent)}
.pill.wait,.pill.idle{background:var(--wait-bg);color:var(--wait)}
.pill.warn{background:var(--warn-bg);color:var(--warn)}
.pill.wait i{animation:pulse 1.2s infinite}
@keyframes pulse{50%{opacity:.35}}
.conf{margin-bottom:8px}
.tline{display:flex;align-items:center;justify-content:space-between;gap:2px;min-height:26px;margin:0 -4px}
.tname{font-size:12.5px;font-weight:700;color:#f2f2f2;padding:0 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;cursor:default}
.tconf{height:26px;border:0;background:none;border-radius:4px;padding:0 4px;display:inline-flex;align-items:center;gap:2px;
  white-space:nowrap;font-size:11.5px;color:#a6a6a6;transition:background .15s;flex:none}
.tconf:hover,.tconf[aria-expanded="true"]{background:#303030}
.tconf span{border-bottom:1px dotted #6b6b6b}
.tconf b{font-size:12.5px;color:var(--ok);font-variant-numeric:tabular-nums;margin-left:3px}
.cbd{padding:8px 9px;background:#1b1b1b;border:1px solid #2e2e2e;border-radius:5px;margin-top:5px}
.clist{list-style:none;margin:0;padding:0;font-size:12px}
.clist li{display:grid;grid-template-columns:14px 1fr;gap:6px;align-items:start;padding:2px 0;color:#d6d6d6}
.clist .ci{display:grid;place-items:center;height:17px}
.clist .ci .ico{width:12px;height:12px;stroke-width:2.2}
.clist li.ok .ci{color:var(--ok)}
.clist li.warn .ci{color:var(--warn)}
.topic-only{font-size:12px;color:#a6a6a6;margin:0 0 9px}
.topic-only b{color:#ececec}
.plq .btn{margin-top:7px}
.stages{display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:12px;color:#cfcfcf;margin-bottom:9px}
.st{display:inline-flex;align-items:center;gap:5px}
.st.run{color:var(--wait)}
.skel{display:grid;gap:8px;padding:11px 10px;border:1px dashed #3a3a3a;border-radius:5px;margin-bottom:10px}
.skel i{height:9px;border-radius:5px;background:linear-gradient(90deg,#2c2c2c 0%,#3a3a3a 50%,#2c2c2c 100%);background-size:200% 100%;animation:shimmer 1.5s linear infinite}
.skel i:nth-child(1){width:92%}.skel i:nth-child(3){width:74%}.skel i:nth-child(4){width:46%}
@keyframes shimmer{from{background-position:200% 0}to{background-position:-200% 0}}
.hint-sm{font-size:11px;color:#8e8e8e;margin:-4px 0 10px}
.draft{background:#1a1a1a;border:1px solid #333;border-radius:5px;padding:9px 10px 8px;margin-bottom:9px}
.draft-text{font-size:14px;line-height:1.5;color:#f2f2f2;overflow-wrap:anywhere}
.sub{background:rgba(138,146,255,.2);border-bottom:1px dotted #a3a9ff;border-radius:2px;padding:0 2px;cursor:help;color:#fff}
.sub:hover,.sub:focus{background:rgba(138,146,255,.34);outline:none}
.sub.warn{background:rgba(242,198,92,.16);border-bottom-color:#e0b040}
.sub.warn:hover,.sub.warn:focus{background:rgba(242,198,92,.28)}
.cwarn{list-style:none;margin:2px 0 7px;padding:0;font-size:11.5px;line-height:1.35;color:var(--warn)}
.cwarn li{display:flex;gap:5px;align-items:flex-start}
.cwarn .ico{width:13px;height:13px;flex:none;margin-top:1px}
.conf.open .cwarn{display:none}
.lpick-box{margin:0 0 9px}
.lpick-t{font-size:11.5px;color:#a6a6a6;margin:0 0 5px}
.lpick-row{display:flex;flex-wrap:wrap;gap:5px}
.lpick{max-width:100%;min-width:0}
.lpick-l{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.lpick.on,.lpick.on:hover:not(:disabled){background:var(--accent-soft);border-color:var(--accent-line);color:var(--accent)}
.rid-b{border:0;background:none;color:#a3a9ff;font:inherit;padding:0;cursor:pointer;text-decoration:underline dotted}
.draft-foot{margin-top:7px;font-size:11px;color:#8e8e8e}
.c-ok{color:var(--ok)}
.draft.sent{opacity:.7}
.actions{display:flex;gap:6px;margin-bottom:10px}
.actions .btn{flex:1;min-width:0}
.sent-line{display:flex;align-items:center;gap:5px;color:var(--ok);font-size:12.5px;margin-bottom:7px}
.sent-line .ico{stroke-width:2.2;width:14px;height:14px}
.sent-line span{color:#a6a6a6}
.fold{border-top:1px solid #333}
.fold-h{width:100%;display:flex;align-items:center;gap:4px;border:0;background:none;padding:8px 0;font-size:12px;font-weight:650;color:#dcdcdc;text-align:left}
.fold-h>span:first-child{flex:none}
.fold-s{flex:1;min-width:0;text-align:right;font-weight:500;font-size:10.5px;color:#8e8e8e;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fold-h>.ico{width:13px;height:13px;color:#9a9a9a;transition:transform .32s;margin-left:auto}
.fold.open .fold-h>.ico{transform:rotate(180deg)}
.fold-c{padding:0 0 9px}
.fact{display:grid;grid-template-columns:70px minmax(0,1fr) 22px;gap:6px;align-items:start;padding:3px 0;font-size:12px}
.fk{color:#9a9a9a}
.fv{color:#ececec;font-weight:600}
.fv small{display:block;font-size:10.5px;color:#868686;font-weight:400}
.fopen{color:#3d9bff;text-decoration:none;font-weight:700;margin-left:3px;font-size:12px}
.fopen:hover{text-decoration:underline}
.fv small.w{color:var(--warn)}
.flag{width:22px;height:20px;border:0;background:none;color:#6e6e6e;border-radius:4px;display:grid;place-items:center;opacity:.7;padding:0;
  transition:opacity .15s,background .15s,color .15s}
.flag .ico{width:13px;height:13px}
.fact:hover .flag,.flag:focus-visible{opacity:1}
.flag:hover{background:#303030;color:#bdbdbd}
.fact.flagged .flag{color:var(--bad);opacity:1}
.fact.flagged .flag .fl{fill:currentColor}
.fact.flagged .fv small{color:var(--bad)}
.why-lead{margin:0 0 5px;font-size:12px;color:#ececec}
.why{margin:0;padding:0;list-style:none;font-size:11.5px;color:#bdbdbd}
.why li{padding:2px 0}
.why b{color:#e6e6e6;font-weight:600}
.fb-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.fb-hint{font-size:11px;color:#8e8e8e;display:inline-flex;align-items:center;gap:3px}
.fb-hint .ico{width:11px;height:11px}
.tip{position:fixed;left:0;top:0;z-index:2147483000;max-width:240px;background:#f2f2f2;color:#1b1b1b;border-radius:5px;padding:6px 9px;
  font-size:11.5px;line-height:1.4;pointer-events:none;opacity:0;transform:translateY(4px);transition:opacity .15s,transform .15s;
  box-shadow:0 6px 20px rgba(0,0,0,.5)}
.tip.open{opacity:1;transform:none}
.tip b{display:block;font-weight:700}
.tip span{display:block;color:#555}
.tip em{display:block;font-style:normal;color:#8a5a00;margin-top:2px}
.tip.light{background:#2b2b2b;color:#f2f2f2;box-shadow:0 6px 20px rgba(0,0,0,.25)}
.tip.light span{color:#bdbdbd}
.tip.light em{color:#f2c65c}
.pop{position:fixed;left:0;top:0;z-index:2147483000;min-width:210px;background:#2a2a2a;border:1px solid #3e3e3e;border-radius:6px;
  box-shadow:0 12px 32px rgba(0,0,0,.55);padding:5px;opacity:0;visibility:hidden;transform:translateY(-4px);
  transition:opacity .15s,transform .15s,visibility 0s linear .15s}
.pop.open{opacity:1;visibility:visible;transform:none;transition:opacity .15s,transform .15s,visibility 0s}
.pop-t{font-size:10.5px;color:#9a9a9a;padding:4px 8px 5px;text-transform:uppercase;letter-spacing:.04em}
.pop-i{display:block;width:100%;text-align:left;border:0;background:none;padding:6px 8px;border-radius:4px;font-size:12.5px;color:#ececec}
.pop-i:hover,.pop-i:focus-visible{background:#363636;outline:none}
.pop.light{background:#fff;border-color:#dcdce2;box-shadow:0 12px 32px rgba(0,0,0,.15)}
.pop.light .pop-t{color:#888}
.pop.light .pop-i{color:#222}
.pop.light .pop-i:hover,.pop.light .pop-i:focus-visible{background:#f0f0f3}
.fb-done{display:flex;align-items:flex-start;gap:6px;font-size:11.5px;color:#d6d6d6;background:#1b1b1b;border-radius:5px;padding:6px 8px}
.fb-done>.ico{color:var(--ok);margin-top:1px;width:13px;height:13px;stroke-width:2.2}
.fb-done span{flex:1}
.pill.bad{background:var(--bad-bg);color:var(--bad)}
.plq.info{background:var(--wait-bg);border-color:#3a3a3a;color:#cfcfcf}
.hc-st .st-rf{margin-left:auto;width:22px;height:22px;border:0;background:none;border-radius:4px;color:#9a9a9a;display:grid;place-items:center;padding:0;flex:none}
.hc-st .st-rf:hover{background:#303030;color:#dcdcdc}
.hc-st .st-rf .ico{width:13px;height:13px}
.tname.tpick{border:0;background:none;font:inherit;font-size:12.5px;font-weight:700;color:#f2f2f2;cursor:pointer;display:inline-flex;align-items:center;gap:2px;
  border-radius:4px;height:26px}
.tname.tpick:hover{background:#303030}
.tname.tpick span{overflow:hidden;text-overflow:ellipsis;border-bottom:1px dotted #6b6b6b}
.tname.tpick .ico{width:12px;height:12px;color:#9a9a9a}
.tsub{font-size:11px;color:#8e8e8e;margin:-2px 0 4px}
.sub.fill{background:transparent;border:1px dashed var(--warn);border-radius:3px;color:var(--warn);font-weight:600}
.sub.fill:hover,.sub.fill:focus{background:var(--warn-bg)}
.first{font-size:12px;line-height:1.4;margin:0 0 9px;padding:7px 9px;border-radius:5px;background:var(--accent-soft);color:#d6d8ff}
.first b{display:block;font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--accent);margin-bottom:2px}
.first ul{margin:0;padding:0 0 0 15px}
.why.regs{margin-top:5px}
.why a{color:var(--link);text-decoration:none}
.why a:hover{text-decoration:underline}
.pop{max-height:min(60vh,360px);overflow:auto}
.pop-sep{height:1px;background:#3e3e3e;margin:4px 6px}
.pop-i:disabled{color:#8e8e8e;cursor:default;background:none}
.pop.light .pop-sep{background:#e6e6ea}
`;
    // Светлая тема карточки: тёмная - основная (U1), здесь только то, что отличается.
    const CSS_CARD_LIGHT = `
.wrap.light{color:#2b2b2b;--accent:#5a63de;--accent-soft:rgba(90,99,222,.1);--accent-line:rgba(90,99,222,.45);--accent-ring:rgba(90,99,222,.22);
  --ok:#1b7f45;--ok-bg:rgba(27,127,69,.1);--ok-line:rgba(27,127,69,.35);
  --warn:#8a6100;--warn-bg:#fff6dc;--warn-line:#ecd28a;
  --bad:#b0291c;--bad-bg:#fdecea;--bad-line:#f2b1aa;
  --wait:#666;--wait-bg:rgba(0,0,0,.06);--link:#1f6fd6}
.light .hc{background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.light.float .hc{box-shadow:0 12px 32px rgba(0,0,0,.18)}
.light .hc-tt b,.light .tname,.light .draft-text,.light .fv,.light .why-lead{color:#222}
.light .hc-tt small,.light .hc-st,.light .draft-foot,.light .fold-s,.light .hint-sm,.light .fb-hint,.light .fk{color:#777}
.light .mini-t{color:#444}
.light .hc-tg{color:#888}
.light .hc-top:hover .hc-tg,.light .tconf:hover,.light .tconf[aria-expanded="true"],.light .flag:hover{background:#f0f0f3}
.light .tconf{color:#666}
.light .tconf span{border-bottom-color:#aaa}
.light .cbd,.light .draft{background:#f7f7fa;border-color:#e2e2e8}
.light .clist li{color:#333}
.light .topic-only{color:#666}
.light .topic-only b{color:#222}
.light .stages{color:#555}
.light .skel{border-color:#ddd}
.light .skel i{background:linear-gradient(90deg,#eee 0%,#f7f7f7 50%,#eee 100%);background-size:200% 100%}
.light .sub{background:rgba(90,99,222,.12);border-bottom-color:#8a92ff;color:#1d1f4d}
.light .sub:hover,.light .sub:focus{background:rgba(90,99,222,.22)}
.light .sub.warn{background:#fff1c7;border-bottom-color:#d9a400;color:#4d3800}
.light .sub.warn:hover,.light .sub.warn:focus{background:#ffe79e}
.light .rid-b{color:#4a52c9}
.light .sent-line span{color:#777}
.light .fold{border-top-color:#e6e6ea}
.light .fold-h{color:#333}
.light .fold-h>.ico{color:#888}
.light .fv small{color:#888}
.light .flag{color:#aaa}
.light .flag:hover{color:#555}
.light .why{color:#555}
.light .why b{color:#333}
.light .fb-done{background:#f3f3f6;color:#333}
.light .note-row{color:#33378f}
.light .btn{background:#fff;border-color:#c8c8c8;color:#222}
.light .btn:hover:not(:disabled){background:#f0f0f0}
.light .btn.primary{background:var(--accent-btn);border-color:var(--accent-btn);color:#fff}
.light .btn.primary:hover:not(:disabled){background:var(--accent-btn-h)}
.light .lpick-t{color:#777}
.light .lpick.on,.light .lpick.on:hover:not(:disabled){background:var(--accent-soft);border-color:var(--accent-line);color:var(--accent)}
.light .diag{color:#555}
.light .diag dt{color:#888}
.light .diag dd{color:#333}
.light .diag ol{color:#666;border-top-color:#e6e6ea}
.light .demo{background:#f2c65c;color:#141414}
.light .plq.info{border-color:#dedee4;color:#555}
.light .hc-st .st-rf{color:#888}
.light .hc-st .st-rf:hover{background:#f0f0f3;color:#444}
.light .tname.tpick{color:#222}
.light .tname.tpick:hover{background:#f0f0f3}
.light .tname.tpick span{border-bottom-color:#aaa}
.light .tsub{color:#777}
.light .sub.fill{color:#8a6100;border-color:#d9a400;background:#fffaf0}
.light .first{color:#33378f}
`;
    const CSS_STRIP = `
:host{margin:0 0 6px}
.strip{border:1px solid;border-radius:3px;font-size:12.5px;animation:fadeIn .25s ease}
.sl{display:flex;align-items:center;gap:8px;min-height:34px;padding:3px 6px 3px 10px;min-width:0}
.sl>.ico{width:14px;height:14px}
.sl b{font-weight:650;white-space:nowrap}
.sl .dim{color:#a9a9a9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.sl .sp{flex:1}
.strip.ready,.strip.guard{background:var(--accent-soft);border-color:var(--accent-line);color:#c9cdff}
.strip.ok{background:var(--ok-bg);border-color:var(--ok-line);color:var(--ok)}
.strip.warn{background:var(--warn-bg);border-color:var(--warn-line);color:var(--warn)}
.strip.bad{background:var(--bad-bg);border-color:var(--bad-line);color:var(--bad)}
.strip.wait{background:#222;border-color:#333;color:#c8c8c8}
.strip.on-light.ready,.strip.on-light.guard{background:#eef0ff;border-color:#b9bdf5;color:#33378f}
.strip.on-light .dim{color:#55597a}
.strip.on-light.ok{background:#e8f7ee;border-color:#9fd8b5;color:#1b7340}
.strip.on-light.warn{background:#fff5d9;border-color:#e8cd82;color:#7d5900}
.strip.on-light.bad{background:#fdeceb;border-color:#f0b0a9;color:#a1261a}
.strip.on-light.wait{background:#f1f1f1;border-color:#dadada;color:#555}
.strip.on-light .btn{background:#fff;border-color:#c8c8c8;color:#222}
.strip.on-light .btn:hover:not(:disabled){background:#f0f0f0}
.strip.on-light .btn.primary{background:var(--accent-btn);border-color:var(--accent-btn);color:#fff}
`;
    function applyCss(root, css) {
      try {
        if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in root) {
          const sh = new CSSStyleSheet();
          sh.replaceSync(css);
          root.adoptedStyleSheets = [sh];
          return 'adoptedStyleSheets';
        }
      } catch (e) { /* запасной путь ниже */ }
      const st = document.createElement('style');
      st.textContent = css;
      root.appendChild(st);
      return '<style> в Shadow DOM';
    }

    /* ---------- карточка ---------- */
    let cardHost = null, cardRoot = null, cardWrap = null, cardEls = null;
    let stripHost = null, stripRoot = null, stripWrap = null;
    const M = {cardParent: null, cardFloat: false, stripParent: null, stripLight: false, cardLight: null};
    // Светлая тема Omnidesk узнаётся по тёмному тексту (в поле ответа, в колонке). Фон ненадёжен:
    // под полосой бывают прозрачные и тёмные слои, поэтому он - только запасной признак.
    function textIsDark(el) {
      try {
        const m = el && el.isConnected ? /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(getComputedStyle(el).color || '') : null;
        return m ? (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 < 0.5 : null;
      } catch (e) {
        return null;
      }
    }
    function pageIsLight(near) {
      const dark = textIsDark(R.editor && R.editor.el);
      if (dark !== null) return dark;
      return near ? onLightBg(near) : false;
    }
    // Тема карточки - по цвету текста колонки, куда она вставлена («Данные пользователя»).
    function cardIsLight() {
      const ref = M.cardFloat || !cardHost || !cardHost.parentElement ? document.body : cardHost.parentElement;
      const dark = textIsDark(ref);
      return dark !== null ? dark : pageIsLight(ref);
    }
    function onLightBg(el) {
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/.exec(getComputedStyle(n).backgroundColor || '');
        if (!m || (m[4] !== undefined && Number(m[4]) < 0.5)) continue;
        return (0.2126 * m[1] + 0.7152 * m[2] + 0.0722 * m[3]) / 255 > 0.6;
      }
      return false;
    }

    function makeHost(tag) {
      const host = document.createElement(tag);
      host.setAttribute('data-csai-demo', VERSION);
      host.style.display = 'block';
      const root = host.attachShadow({mode: 'open'});
      root.addEventListener('click', onUiClick);
      // Кнопки подсказки не забирают фокус: если курсор стоит в поле ответа, редактор остаётся активным.
      root.addEventListener('mousedown', e => {
        if (e.target && e.target.closest && e.target.closest('button')) e.preventDefault();
      });
      return {host, root};
    }
    function createCard() {
      const m = makeHost('csai-demo-card');
      cardHost = m.host;
      cardRoot = m.root;
      D.css = applyCss(cardRoot, CSS_BASE + CSS_CARD + CSS_CARD_LIGHT);
      const full = h('div', {class: 'hc-layer full'});
      const mini = h('div', {class: 'hc-layer mini'});
      const tg = h('button', {class: 'hc-tg', type: 'button', 'aria-label': 'Свернуть подсказку', 'aria-expanded': 'true'}, icon('chevUp'));
      const body = h('div', {class: 'hc-body'});
      const reveal = h('div', {class: 'reveal open'}, h('div', {class: 'reveal-in'}, body));
      const card = h('section', {class: 'hc', 'aria-label': 'Подсказка ответа'},
        h('div', {class: 'hc-top', 'data-act': 'toggle'}, h('div', {class: 'hc-layers'}, full, mini), tg), reveal);
      cardWrap = h('div', {class: 'wrap'}, card);
      cardRoot.appendChild(cardWrap);
      // Подсказка у подставленных значений и меню «Что не так» - как в макете, поверх страницы.
      const tip = h('div', {class: 'tip', role: 'tooltip'});
      const pop = h('div', {class: 'pop', role: 'menu'});
      cardRoot.appendChild(tip);
      cardRoot.appendChild(pop);
      cardEls = {full, mini, tg, body, reveal, card, tip, pop, popAnchor: null, tipFor: null};
      cardRoot.addEventListener('mouseover', e => { const sb = e.target.closest && e.target.closest('.sub'); if (sb) showTip(sb); });
      cardRoot.addEventListener('mouseout', e => {
        const sb = e.target.closest && e.target.closest('.sub');
        if (sb && !(e.relatedTarget && sb.contains(e.relatedTarget))) hideTip();
      });
      cardRoot.addEventListener('focusin', e => { if (e.target.classList && e.target.classList.contains('sub')) showTip(e.target); });
      cardRoot.addEventListener('focusout', e => { if (e.target.classList && e.target.classList.contains('sub')) hideTip(); });
    }
    function createStrip() {
      const m = makeHost('csai-demo-strip');
      stripHost = m.host;
      stripRoot = m.root;
      const how = applyCss(stripRoot, CSS_BASE + CSS_STRIP);
      if (D.css === '-') D.css = how;
      stripWrap = h('div', {class: 'strip ready'});
      stripRoot.appendChild(stripWrap);
    }
    function removeHost(host) {
      if (host && host.parentNode) host.parentNode.removeChild(host);
    }

    function hintAction() {
      if (S.mode !== 'nohint' && S.mode !== 'unsure') return null;
      const {reason, warns} = cur();
      if (!reason) return null;
      // Не подменяем сбой платформы уточнением к ученику. Неоднозначность предмета
      // объясняет отсутствие варианта, но сама по себе не отменяет другие причины.
      if (reason.code === 'variant.not_found' && warns.some(w => w.code === 'subject.ambiguous')) {
        return HINT_ACTIONS.get('subject.ambiguous');
      }
      return HINT_ACTIONS.get(reason.code) || null;
    }
    function pillData() {
      if (S.mode === 'noid') return ['wait', 'Нет ID Умскул'];
      if (S.mode === 'rebuilding' || S.mode === 'loading') return ['wait', 'Готовится'];
      if (S.mode === 'human') return ['warn', 'Ответьте сами'];
      if (S.mode === 'waiting') return ['idle', WAITING_TITLE];
      const action = hintAction();
      if (action) return ['warn', action.short];
      if (S.mode === 'nohint') return ['wait', 'Без подсказки'];
      if (S.mode === 'pick') return ['warn', 'Выберите тему'];
      if (S.mode === 'error' && S.err && S.err.cls === 'info') return ['wait', 'Нет подсказки'];
      if (S.mode === 'error') return [S.err && S.err.cls === 'warn' ? 'warn' : 'bad', S.err && S.err.cls === 'warn' ? 'Не готова' : 'Ошибка сервиса'];
      if (S.phase === 'sent') return ['ok', 'Отправлено'];
      if (S.phase === 'sending') return ['wait', 'Отправляю…'];
      if (S.phase === 'inserting') return ['wait', 'Вставляю…'];
      if (S.phase === 'inserted') return ['acc', 'Вставлено'];
      return ['ok', 'Готов'];
    }
    function miniLine() {
      if (S.mode === 'noid') return [h('span', {class: 'k t-warn'}, 'Нет ID Умскул'), ' · нужна почта'];
      if (S.mode === 'rebuilding') return [h('span', {class: 'k t-wait'}, 'Готовится'), ' · ID Умскул найден'];
      if (S.mode === 'loading') return [h('span', {class: 'k t-wait'}, 'Готовится'), ' · ' + S.rebuildHow];
      if (S.mode === 'human') return [h('span', {class: 'k t-warn'}, 'Ответьте сами'), cur().topic ? ' · ' + cur().topic.name : ''];
      if (S.mode === 'waiting') return [h('span', {class: 'k t-wait'}, WAITING_TITLE)];
      const action = hintAction();
      if (action) return [h('span', {class: 'k t-warn'}, action.short)];
      if (S.mode === 'nohint') return [h('span', {class: 'k t-wait'}, 'Без подсказки'), cur().topic ? ' · ' + cur().topic.name : ''];
      if (S.mode === 'pick') return [h('span', {class: 'k t-warn'}, 'Выберите тему сами')];
      if (S.mode === 'error') return [h('span', {class: 'k t-bad'}, S.err ? S.err.title : 'Ошибка сервиса')];
      if (S.phase === 'sent') return [h('span', {class: 'k t-ok'}, 'Отправлено ' + S.sent.time), ' · ' + S.sent.edit];
      if (S.phase === 'sending') return [h('span', {class: 'k t-wait'}, 'Отправляю…')];
      if (S.phase === 'inserting') return [h('span', {class: 'k t-wait'}, 'Вставляю…')];
      if (S.phase === 'inserted') return [h('span', {class: 'k t-acc'}, 'Вставлено'), ' · правьте в поле ответа'];
      return [h('span', {class: 'k t-ok'}, 'Готов'), ' · ' + topicPct()];
    }
    // «Ссылка на занятие · 85%» для свёрнутой карточки и полосы.
    function topicPct() {
      const m = cur();
      return [m.topic ? m.topic.name : '', m.conf ? m.conf.pct + '%' : ''].filter(Boolean).join(' · ');
    }
    function fold(key, title, inner, summary) {
      const o = !!S.open[key];
      return h('div', {class: 'fold' + (o ? ' open' : ''), 'data-fold': key},
        h('button', {class: 'fold-h', type: 'button', 'data-act': 'fold', 'data-k': key, 'aria-expanded': String(o)},
          h('span', null, title), summary ? h('span', {class: 'fold-s'}, summary) : null, icon('chevDown')),
        h('div', {class: 'reveal' + (o ? ' open' : '')}, h('div', {class: 'reveal-in'}, h('div', {class: 'fold-c'}, inner))));
    }
    function plaque(cls, ic, title, text, extra) {
      return h('div', {class: 'plq ' + cls, role: 'status'}, icon(ic),
        h('div', null, h('b', null, title), text ? h('span', null, text) : null, extra || null));
    }
    function statusRow() {
      const p = pillData();
      const t = cur().msgTime;
      // «Обновить» в строке статуса - только в режиме сервиса: пересобрать подсказку (trigger refresh).
      const rf = apiOn() && S.mode !== 'loading' && S.mode !== 'noid' && !inFlight()
        ? h('button', {class: 'st-rf', type: 'button', 'data-act': 'refresh', title: 'Обновить подсказку', 'aria-label': 'Обновить подсказку'}, icon('refresh'))
        : null;
      const built = apiOn() && S.mode !== 'waiting' && S.builtAt ? 'собрана в ' + S.builtAt : '';
      return h('div', {class: 'hc-st'}, h('span', {class: 'pill ' + p[0]}, h('i'), p[1]),
        t ? h('span', null, 'на сообщение ' + t) : null,
        built ? h('span', {title: 'Если клиент дописал после этого времени, нажмите «Обновить»'}, built) : null, rf);
    }
    function topicWarnings(m) {
      const action = hintAction();
      const items = m.warns.map(w => typeof w === 'string' ? {code: '', text: w} : w).filter(w => {
        if (!action) return true;
        // Предупреждения о предметах могут содержать названия из расписания и покупок.
        return w.code !== (m.reason && m.reason.code) || w.code.startsWith('subject.');
      });
      if (!items.length) return null;
      return h('ul', {class: 'cwarn'}, items.map(w => {
        const actionText = w.code === 'subject.ambiguous' && action !== HINT_ACTIONS.get(w.code)
          && (S.mode === 'ready' || S.mode === 'nohint') ? 'Уточните предмет. ' : '';
        const check = m.draft && (ASSUMPTION_CODES.has(w.code) || HINT_ACTIONS.has(w.code)) && !actionText;
        const text = w.code === 'question.secondary' ? w.text.charAt(0).toUpperCase() + w.text.slice(1) : w.text;
        return h('li', null, icon('warn'), h('span', null,
          check ? h('b', null, 'Проверьте предположение. ') : actionText, text));
      }));
    }
    function topicLine() {
      const m = cur();
      if (!m.topic) return null;
      const o = !!S.open.conf;
      const conf = m.conf;
      const list = conf ? h('ul', {class: 'clist'}, conf.steps.map(c => h('li', {class: c[0]},
        h('span', {class: 'ci'}, icon(c[0] === 'ok' ? 'check' : 'warn')), h('span', null, c[1])))) : null;
      const title = m.topic.name + (m.topic.sub ? ' · ' + m.topic.sub : '');
      // В режиме сервиса тема - кнопка меню «Другая тема».
      const name = apiOn() && S.rid && S.mode !== 'waiting'
        ? h('button', {class: 'tname tpick', type: 'button', 'data-act': 'topic-open', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
          title: title + ' - выбрать другую тему'}, h('span', null, m.topic.name), icon('chevDown'))
        : h('span', {class: 'tname', title}, m.topic.name);
      return h('div', {class: 'conf' + (o ? ' open' : ''), 'data-fold': 'conf'},
        h('div', {class: 'tline'}, name,
          conf ? h('button', {class: 'tconf', type: 'button', 'data-act': 'fold', 'data-k': 'conf', 'aria-expanded': String(o),
            title: 'Из чего сложилась уверенность'}, h('span', null, 'уверенность'), h('b', null, conf.pct + '%')) : null),
        m.topic.byManager ? h('div', {class: 'tsub'}, 'тема выбрана вручную') : null,
        // Неуверенность видна без клика; при раскрытой расшифровке строка прячется, чтобы не дублировать.
        topicWarnings(m),
        list ? h('div', {class: 'reveal' + (o ? ' open' : '')}, h('div', {class: 'reveal-in'}, h('div', {class: 'cbd'}, list))) : null);
    }
    function lessonNeedsClarification() {
      const reason = cur().reason;
      return S.mode === 'nohint' && !!reason && reason.code === 'lesson.ambiguous';
    }
    // Кнопки занятий: список помнит панель, подсвечено только то, что выбрал менеджер (свой выбор сервис не помечает).
    function lessonPick() {
      if (!apiOn() || !S.rid) return null;
      const amb = lessonNeedsClarification();
      if (!(S.lessonOpts.length > 1 || (amb && S.lessonOpts.length >= 1))) return null;
      const off = inFlight() || S.mode === 'loading';
      const row = h('div', {class: 'lpick-row'}, S.lessonOpts.map(o => h('button',
        {class: 'btn xs lpick' + (o.id === S.lessonPicked ? ' on' : ''), type: 'button', 'data-act': 'lesson', 'data-k': o.id,
          title: o.label, 'aria-pressed': String(o.id === S.lessonPicked), disabled: off},
        h('span', {class: 'lpick-l'}, o.label))));
      return h('div', {class: 'lpick-box'}, h('div', {class: 'lpick-t'}, amb ? 'Выберите занятие после уточнения' : 'Другое занятие'), row);
    }
    function firstDoBox() {
      const m = cur();
      const items = m.firstDo.slice();
      if (m.handoff && S.mode !== 'human') items.push('Передайте: ' + m.handoff);
      if (!items.length) return null;
      return h('div', {class: 'first'}, h('b', null, 'Сначала сделайте'), h('ul', null, items.map(t => h('li', null, t))));
    }
    function draftBox() {
      const d = cur().draft;
      if (!d) return null;
      const parts = d.parts.map(p => {
        if (typeof p === 'string') return p;
        return h('span', {class: 'sub' + (p.warn ? ' warn' : '') + (p.fill ? ' fill' : ''), tabindex: '0', 'data-what': p.what, 'data-src': p.src,
          'data-note': p.note || null, 'aria-label': p.v + ': ' + [p.what, p.src, p.note].filter(Boolean).join(', ')}, p.v);
      });
      const checks = d.checks.map((c, i) => [i ? ' · ' : '', h('span', {class: c.ok ? 'c-ok' : 't-warn'}, (c.ok ? '✓ ' : '! ') + c.label)]);
      return h('div', {class: 'draft'}, h('div', {class: 'draft-text'}, parts),
        h('div', {class: 'draft-foot'}, d.tpl ? 'Шаблон КС «' + d.tpl + '» · ' : '', checks, ' ',
          S.mode === 'waiting' ? h('span', {class: 'rid'}, '· ID ответа ' + cur().rid) : ridNode()));
    }
    function ridNode() {
      return h('span', {class: 'rid'}, '· ID ответа ', h('button', {class: 'rid-b', type: 'button', 'data-act': 'copy-rid',
        title: 'Скопировать ID ответа - приложите его к обратной связи'}, S.rid));
    }
    function confirmRow(compact) {
      const q = 'В поле ответа уже есть текст. Заменить?';
      const yes = h('button', {class: 'btn ' + (compact ? 'xs' : 'sm') + ' primary', type: 'button', 'data-act': 'confirm-yes'}, 'Заменить');
      const no = h('button', {class: 'btn ' + (compact ? 'xs' : 'sm'), type: 'button', 'data-act': 'confirm-no'}, 'Отмена');
      return {q, yes, no};
    }
    function stripLive() {
      return wantStrip() && !!stripHost && stripHost.isConnected;
    }
    // В тексте места «заполните» (has_unfilled): «Отправить» без «Изменить» недоступна.
    function sendBlocked() {
      const d = cur().draft;
      return !!(d && d.unfilled);
    }
    const UNFILLED_TITLE = 'В тексте есть места «заполните» - сначала «Изменить»';
    function actionsRow() {
      if (S.phase === 'confirm') {
        const c = confirmRow(false);
        return h('div', {class: 'note-row warn ask'}, icon('warn'), h('span', null, c.q), c.yes, c.no);
      }
      if (S.phase === 'inserted') {
        // В варианте 2 «Вернуть как было» - в полосе; если полоса не встала, кнопка остаётся в карточке.
        const undo = stripLive() ? null
          : h('button', {class: 'btn sm', type: 'button', 'data-act': 'undo'}, icon('undo'), 'Вернуть как было');
        return h('div', {class: 'note-row'}, icon('pencil'), h('span', null, 'Вставлено - правьте в поле ответа'), undo);
      }
      const sending = S.phase === 'sending' || S.phase === 'inserting';
      const editBtn = h('button', {class: 'btn', type: 'button', 'data-act': 'edit', title: 'Вставить в поле ответа', disabled: sending},
        S.phase === 'inserting' ? h('i', {class: 'spin'}) : icon('pencil'), S.phase === 'inserting' ? 'Вставляю…' : 'Изменить');
      if (wantStrip()) return h('div', {class: 'actions'}, editBtn);
      const sendBtn = h('button', {class: 'btn primary', type: 'button', 'data-act': 'send',
        title: sendBlocked() ? UNFILLED_TITLE : 'Отправить клиенту', disabled: sending || sendBlocked()},
        S.phase === 'sending' ? h('i', {class: 'spin'}) : icon('send'), S.phase === 'sending' ? 'Отправляю…' : 'Отправить');
      return h('div', {class: 'actions'}, sendBtn, editBtn);
    }
    function factsFold() {
      const blocked = lessonNeedsClarification();
      const facts = cur().facts.filter(f => !blocked || !f.w || f.k === 'lesson.summary'
        || !/^(lesson|reschedule_info|tutor_slots)\./.test(f.k));
      if (!facts.length) return null;
      const ok = facts.filter(f => !f.w).length, w = facts.length - ok;
      const summary = ok + ' ' + plural(ok, 'факт', 'факта', 'фактов') + ' ✓' + (w ? ' · ' + w + ' ' + plural(w, 'уточняется', 'уточняются', 'уточняются') : '');
      const rows = facts.map(f => {
        const fl = !!S.flags[f.k];
        const open = f.url ? h('a', {class: 'fopen', href: f.url, target: '_blank', rel: 'noopener noreferrer',
          title: 'Открыть в платформе для сверки', 'aria-label': 'Открыть в платформе - ' + f.l}, '↗') : null;
        return h('div', {class: 'fact' + (fl ? ' flagged' : '')}, h('span', {class: 'fk'}, f.l),
          h('span', {class: 'fv'}, f.v, open ? ' ' : null, open, h('small', {class: f.w ? 'w' : null}, fl ? 'отмечено: неверный факт' : f.m)),
          S.mode === 'waiting' ? null : h('button', {class: 'flag', type: 'button', 'data-act': 'flag', 'data-k': f.k,
            title: 'Отметить: неверный факт', 'aria-label': 'Отметить: неверный факт - ' + f.l, 'aria-pressed': String(fl)}, icon('flag')));
      });
      return fold('facts', 'Из платформы', rows, summary);
    }
    function whyFold(why, regs) {
      if (!why.lead && !why.items.length && !(regs && regs.length)) return null;
      const regList = regs && regs.length ? h('ul', {class: 'why regs'}, regs.map(g => h('li', null, h('b', null, 'Регламент'), ' - ',
        g.url ? h('a', {href: g.url, target: '_blank', rel: 'noopener noreferrer'}, g.title) : g.title, g.section ? ' · ' + g.section : ''))) : null;
      return fold('why', 'Почему так', [why.lead ? h('p', {class: 'why-lead'}, why.lead) : null,
        h('ul', {class: 'why'}, why.items.map(it => h('li', null, h('b', null, it[0]), ' - ' + it[1]))), regList]);
    }
    function fbDoneText() {
      if (!apiOn()) return 'Отмечено: ' + S.bad + '. Отзыв ушёл с ID ответа ' + S.rid + ' (в демо - только в консоль).';
      if (S.badState === 'ok') return 'Отмечено: ' + S.bad + '. Отзыв ушёл в сервис с ID ответа ' + S.rid + '.';
      if (S.badState === 'fail') return 'Отмечено: ' + S.bad + '. Отзыв в сервис не ушёл - подробности в «Диагностике». ID ответа ' + S.rid + '.';
      return 'Отмечено: ' + S.bad + '. Отправляю отзыв с ID ответа ' + S.rid + '…';
    }
    function fbFold() {
      if (!S.rid) return null;
      let inner;
      if (S.bad) {
        inner = h('div', {class: 'fb-done'}, icon('check'),
          h('span', null, fbDoneText()),
          h('button', {class: 'lnk', type: 'button', 'data-act': 'unbad'}, 'Отменить'));
      } else {
        inner = [h('div', {class: 'fb-row'},
          h('button', {class: 'btn sm', type: 'button', 'data-act': 'bad-open', 'aria-haspopup': 'menu', 'aria-expanded': 'false'}, icon('thumb'), 'Плохо', icon('chevDown')),
          h('span', {class: 'fb-hint'}, cur().facts.length ? ['или ', icon('flag'), ' у строки в «Из платформы» · '] : null, 'ID ответа ' + S.rid + ' приложится сам'))];
      }
      return fold('fb', 'Отзыв', inner, S.bad ? 'отмечено' : '');
    }
    function diagSummary() {
      const miss = [];
      if (!R.column) miss.push('колонки');
      if (!R.editor) miss.push('поля');
      if (!R.send) miss.push('кнопки');
      if (S.mode === 'noid' && /^не найдено/.test(D.idField)) miss.push('ID Умскул');
      return miss.length ? 'нет ' + miss.join(', ') : 'всё найдено ✓';
    }
    function modeLabel() {
      if (apiOn()) {
        const m = S.hint;
        const tail = m ? ' · ответ ' + m.rid + ', mode ' + (m.mode || '-') + (m.reason ? ', причина ' + m.reason.code : '') : '';
        if (S.mode === 'loading') return 'готовится: запрос ' + S.loadHow + (S.loadTopic ? ' (тема «' + S.loadTopic + '»)' : '');
        if (S.mode === 'noid') return 'Нет ID Умскул (сервис) - жду заполнения поля' + tail;
        if (S.mode === 'error') return 'ошибка: ' + (S.err ? S.err.title : '-') + tail;
        return ({waiting: 'ждём ответ ученика', ready: 'готов', human: 'ответьте сами', nohint: 'без подсказки', unsure: 'тема не определена', pick: 'выберите тему сами'}[S.mode] || S.mode) + tail;
      }
      if (S.mode === 'noid') return 'Нет ID Умскул (csai_demo_state=noid) - жду заполнения поля';
      if (S.mode === 'rebuilding') return 'пересборка после «ID Умскул» (' + S.rebuildHow + ')';
      return 'готов' + (D.noidFlag ? ' - ID Умскул найден (' + S.rebuildHow + ')' : '');
    }
    function diagRows() {
      const sl = readSendList();
      const allowed = sendAllowed();
      return [
        ['Версия', VERSION + ' · запущен ' + D.started],
        ['Обращение', D.caseId + (D.caseSrc ? ' (' + D.caseSrc + ')' : '')],
        ['ID ответа', apiOn() ? (S.rid || 'нет - ответа сервиса ещё нет') : (S.mode === 'ready' ? S.rid : 'нет - подсказка не собрана')],
        ['Данные', apiOn() ? 'сервис ' + API.base + ' · staff_id ' + (readStaff() || 'нет')
          : (API.bad ? 'демо: адрес в ' + API_KEY + ' не разобран (нужен вид http://localhost:8000) - сетевых запросов нет' : 'демо, зашиты в скрипт - сетевых запросов нет')],
        ['Вариант', D.layout === '1' ? '1 - кнопки в карточке, без полосы' : '2 - карточка и полоса над полем ответа'],
        ['Состояние', modeLabel()],
        ['Отправка', (allowed.ok ? 'разрешена: ' : 'выключена: ') + allowed.why + ' · список ' + (sl.err ? sl.err : '[' + sl.list.join(', ') + ']')],
        ['Колонка', D.column],
        ['Поле ответа', D.editor],
        ['Кнопка', D.send],
        ['Полоса', wantStrip() ? D.strip : 'не нужна в варианте 1'],
        ['ID Умскул', D.idField],
        ['Редактор API', D.redactor],
        ['Стили', D.css + (D.theme ? ' · тема ' + D.theme : '')],
        ['Вставка', D.insert],
        ['Возврат', D.undo],
        ['Нажатие', D.sendRes],
        ['Перевставки', D.remounts + (D.lastRemount ? ' · последняя ' + D.lastRemount : '') + (D.pausedUntil > Date.now() ? ' · пауза' : '')],
        ['CSP', D.csp.length ? D.csp.slice(-3).join('; ') : 'нарушений не было'],
      ].concat(apiOn() ? [
        ['Запрос', D.req],
        ['События', 'принято ' + D.ev.ok + ', не принято ' + D.ev.fail + ' · последнее ' + D.ev.last],
      ] : []);
    }
    function diagText() {
      return ['[csai-demo] диагностика ' + hhmmss()].concat(diagRows().map(r => r[0] + ': ' + r[1]))
        .concat(['Журнал:']).concat(D.events.slice(-15)).join('\n');
    }
    function diagInner() {
      const dl = h('dl', null);
      diagRows().forEach(r => {
        const v = String(r[1]);
        const cls = /^найден|разрешена|^перед|^#|^по заголовку|^готов/.test(v) ? 'ok' : (/^не найден|^выключена|✗/.test(v) ? 'no' : null);
        add(dl, [h('dt', null, r[0]), h('dd', {class: cls}, v)]);
      });
      return [dl,
        h('ol', null, D.events.slice(-8).reverse().map(e => h('li', null, e))),
        h('div', {class: 'diag-btns'},
          h('button', {class: 'btn xs', type: 'button', 'data-act': 'refind'}, 'Найти заново'),
          h('button', {class: 'btn xs', type: 'button', 'data-act': 'copy'}, 'Скопировать'))];
    }
    function diagFold() {
      return fold('diag', 'Диагностика', h('div', {class: 'diag', 'data-diag': '1'}, diagInner()), diagSummary());
    }
    let diagSig = '';
    function renderDiag(onlyIfChanged) {
      const sig = diagRows().map(r => r[1]).join('|') + '|' + D.events.length + D.events[D.events.length - 1];
      if (onlyIfChanged && sig === diagSig) return;
      diagSig = sig;
      if (!cardRoot) return;
      cardRoot.querySelectorAll('[data-diag]').forEach(box => setKids(box, diagInner()));
      cardRoot.querySelectorAll('[data-fold="diag"] .fold-s').forEach(s => { s.textContent = diagSummary(); });
    }

    function bodyNodes() {
      const out = [];
      if (M.cardFloat) {
        out.push(plaque('warn', 'warn', 'Правая колонка не найдена', 'Карточка показана поверх страницы. Подробности - в «Диагностике».'));
      }
      out.push(statusRow());
      if (S.mode === 'noid') {
        const refresh = h('button', {class: 'btn xs', type: 'button', 'data-act': 'refresh', title: 'Проверить поле «ID Умскул» сейчас'},
          icon('refresh'), 'Обновить');
        const m = cur();
        const title = apiOn() && m.reason && m.reason.text ? m.reason.text : 'Нет ID Умскул - заполните почту в карточке клиента, подсказка обновится сама';
        out.push(plaque('info', 'idcard', title, '', refresh));
        if (S.notice) out.push(plaque(S.notice.cls, S.notice.cls === 'bad' ? 'stop' : 'warn', S.notice.title, S.notice.text));
        out.push(m.topic ? h('p', {class: 'topic-only'}, 'Тема: ', h('b', null, m.topic.name)) : null, firstDoBox(), whyFold(m.why, m.regs), fbFold(), diagFold());
        return out;
      }
      if (S.mode === 'loading') {
        const how = S.lessonPicked && S.loadHow === 'refresh' ? (S.rebuildHow || 'Пересобираю по выбранному занятию')
          : ({open: 'Собираю подсказку', refresh: 'Обновляю подсказку', umskul_id_filled: 'В карточке появился ID Умскул - собираю подсказку',
            topic_changed: 'Пересобираю по теме «' + S.loadTopic + '»'}[S.loadHow] || 'Собираю подсказку');
        out.push(h('div', {class: 'stages'}, h('span', {class: 'st run'}, h('i', {class: 'spin'}), how)),
          h('div', {class: 'skel', 'aria-hidden': 'true'}, h('i'), h('i'), h('i'), h('i')),
          diagFold());
        return out;
      }
      if (S.mode === 'error') {
        const e = S.err || {cls: 'bad', title: 'Ошибка сервиса', text: ''};
        const refresh = h('button', {class: 'btn xs', type: 'button', 'data-act': 'refresh', title: 'Запросить подсказку ещё раз'}, icon('refresh'), 'Обновить');
        out.push(plaque(e.cls, 'stop', e.title, e.text, refresh), diagFold());
        return out;
      }
      if (S.mode === 'waiting') {
        const m = cur();
        if (S.sent) {
          out.push(h('div', {class: 'sent-line'}, icon('check'), h('b', null, 'Отправлено ' + S.sent.time), h('span', null, '· ' + S.sent.edit)));
        }
        if (m.topic) {
          out.push(h('p', {class: 'topic-only'}, 'Предыдущая подсказка'), topicLine(), draftBox(), firstDoBox(),
            factsFold(), whyFold(m.why, m.regs));
        }
        out.push(diagFold());
        return out;
      }
      if (S.mode === 'human' || S.mode === 'nohint' || S.mode === 'pick' || S.mode === 'unsure') {
        const m = cur();
        const rtext = m.reason ? m.reason.text : '';
        const action = hintAction();
        if (S.mode === 'human') {
          const parts = [rtext && rtext !== 'Ответьте сами' ? rtext : '', m.handoff ? 'Передайте: ' + m.handoff : ''].filter(Boolean);
          out.push(plaque('warn', 'stop', 'Ответьте сами', parts.join('. ') || 'Подсказки с текстом для этой темы нет.'));
        } else if (S.mode === 'pick') {
          const pickBtn = h('button', {class: 'btn xs', type: 'button', 'data-act': 'topic-open', 'aria-haspopup': 'menu', 'aria-expanded': 'false'},
            'Выбрать тему', icon('chevDown'));
          out.push(plaque('warn', 'warn', 'Выберите тему сами', rtext, pickBtn));
        } else if (action) {
          const alts = S.mode === 'unsure' && m.topic ? m.topic.alts : [];
          const altText = alts.length ? ' Возможные темы: ' + alts.map(t => t.title).join(', ') + '.' : '';
          const reschedule = m.reason.code === 'lesson.date_outside' && m.topic && m.topic.id === 'reschedule';
          const detail = reschedule ? ' Уточните также, на какую дату ученик хочет перенести занятие.' : '';
          const pickBtn = S.mode === 'unsure' && !m.topic
            ? h('button', {class: 'btn xs', type: 'button', 'data-act': 'topic-open', 'aria-haspopup': 'menu', 'aria-expanded': 'false'},
              'Выбрать тему', icon('chevDown')) : null;
          out.push(plaque('warn', 'warn', action.title || action.short, action.text + detail + altText, pickBtn));
        } else {
          const text = m.reason && m.reason.code === 'message.empty' ? 'В сообщении ученика нет текста.' : rtext;
          out.push(plaque('info', 'stop', 'Без подсказки', text || 'Для этого обращения текста подсказки нет.'));
        }
        if (S.notice) out.push(plaque(S.notice.cls, S.notice.cls === 'bad' ? 'stop' : 'warn', S.notice.title, S.notice.text));
        out.push(topicLine(), lessonPick(), firstDoBox(), factsFold(), whyFold(m.why, m.regs), fbFold(), diagFold());
        return out;
      }
      if (S.mode === 'rebuilding') {
        out.push(h('div', {class: 'stages'}, h('span', {class: 'st run'}, h('i', {class: 'spin'}), 'В карточке появился ID Умскул - собираю подсказку')),
          h('div', {class: 'skel', 'aria-hidden': 'true'}, h('i'), h('i'), h('i'), h('i')),
          h('div', {class: 'hint-sm'}, S.rebuildHow === 'кнопка «Обновить»' ? 'Обновляется по кнопке «Обновить»' : 'Обновилась сама после записи в карточку клиента'),
          diagFold());
        return out;
      }
      if (S.phase === 'sent') {
        out.push(h('div', {class: 'sent-line'}, icon('check'), h('b', null, 'Отправлено ' + S.sent.time), h('span', null, '· ' + S.sent.edit)));
        out.push(h('div', {class: 'draft sent'}, h('div', {class: 'draft-text'}, draftText()),
          h('div', {class: 'draft-foot'}, 'Ушло через ' + S.sent.how + (apiOn() ? ' ' : ' · демо '), ridNode())));
        out.push(factsFold(), whyFold(cur().why, cur().regs), fbFold(), diagFold());
        return out;
      }
      if (S.notice) out.push(plaque(S.notice.cls, S.notice.cls === 'bad' ? 'stop' : 'warn', S.notice.title, S.notice.text));
      out.push(topicLine(), lessonPick(), draftBox(), firstDoBox(), actionsRow(), factsFold(), whyFold(cur().why, cur().regs), fbFold(), diagFold());
      return out;
    }

    function morph(el, mutate) {
      if (RM || !el.isConnected || S.collapsed) { mutate(); return; }
      const h0 = el.offsetHeight;
      clearTimeout(el._csaiT);
      el.style.transition = 'none';
      el.style.height = '';
      el.style.overflow = '';
      mutate();
      const h1 = el.offsetHeight;
      el.classList.remove('fade-in');
      void el.offsetWidth;
      el.classList.add('fade-in');
      if (Math.abs(h1 - h0) < 2) { el.style.transition = ''; return; }
      el.style.height = h0 + 'px';
      el.style.overflow = 'hidden';
      void el.offsetHeight;
      el.style.transition = 'height .36s cubic-bezier(.2,.7,.2,1)';
      el.style.height = h1 + 'px';
      el._csaiT = setTimeout(() => { el.style.height = ''; el.style.overflow = ''; el.style.transition = ''; }, 400);
    }

    function showTip(sb) {
      const e = cardEls;
      if (!e || e.tipFor === sb) return;
      e.tipFor = sb;
      setKids(e.tip, [h('b', null, sb.getAttribute('data-what') || ''), h('span', null, sb.getAttribute('data-src') || ''),
        sb.getAttribute('data-note') ? h('em', null, sb.getAttribute('data-note')) : null]);
      e.tip.classList.add('open');
      const r = sb.getClientRects()[0] || sb.getBoundingClientRect();
      const tw = e.tip.offsetWidth, th = e.tip.offsetHeight;
      const left = Math.max(8, Math.min(r.left + r.width / 2 - tw / 2, window.innerWidth - tw - 8));
      let top = r.top - th - 8;
      if (top < 8) top = r.bottom + 8;
      e.tip.style.left = left + 'px';
      e.tip.style.top = top + 'px';
    }
    function hideTip() {
      if (!cardEls) return;
      cardEls.tip.classList.remove('open');
      cardEls.tipFor = null;
    }
    function openPop(anchor, kids, kind) {
      const e = cardEls;
      if (!e) return;
      if (e.popAnchor === anchor) { closePop(); return; }
      closePop();
      setKids(e.pop, kids);
      e.pop.classList.add('open');
      e.popAnchor = anchor;
      e.popKind = kind || '';
      anchor.setAttribute('aria-expanded', 'true');
      placePop(anchor);
    }
    function placePop(anchor) {
      const e = cardEls;
      const r = anchor.getBoundingClientRect();
      const pw = e.pop.offsetWidth, ph = e.pop.offsetHeight;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - pw - 8));
      let top = r.bottom + 6;
      if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
      e.pop.style.left = left + 'px';
      e.pop.style.top = top + 'px';
    }
    function closePop() {
      const e = cardEls;
      if (!e || !e.popAnchor) return;
      e.pop.classList.remove('open');
      if (e.popAnchor.isConnected) e.popAnchor.setAttribute('aria-expanded', 'false');
      e.popAnchor = null;
      e.popKind = '';
    }
    // Меню «Другая тема»: сверху альтернативы из ответа, ниже полный список из GET /v1/panel/topics.
    function topicItem(t) {
      return h('button', {class: 'pop-i', type: 'button', role: 'menuitem', 'data-act': 'topic', 'data-k': t.id}, t.title);
    }
    function topicPopKids() {
      const m = cur();
      const curId = m.topic ? m.topic.id : '';
      const alts = m.topic ? m.topic.alts.filter(t => t.id !== curId) : [];
      const seen = alts.map(t => t.id).concat([curId]);
      const rest = (TOPICS.list || []).filter(t => seen.indexOf(t.id) < 0);
      let tail;
      if (TOPICS.list) tail = rest.map(topicItem);
      else if (TOPICS.err) tail = h('button', {class: 'pop-i', type: 'button', disabled: true}, 'Список тем не загрузился: ' + TOPICS.err);
      else tail = h('button', {class: 'pop-i', type: 'button', disabled: true}, 'Загружаю список тем…');
      return [h('div', {class: 'pop-t'}, m.topic ? 'Другая тема' : 'Выберите тему'), alts.map(topicItem),
        alts.length && (rest.length || !TOPICS.list) ? h('div', {class: 'pop-sep'}) : null, tail];
    }
    function openTopicPop(anchor) {
      if (!apiOn() || !S.rid || inFlight() || S.mode === 'loading') return;
      loadTopics();
      openPop(anchor, topicPopKids(), 'topic');
    }
    function refreshTopicPop() {
      const e = cardEls;
      if (!e || !e.popAnchor || e.popKind !== 'topic' || !e.popAnchor.isConnected) return;
      setKids(e.pop, topicPopKids());
      placePop(e.popAnchor);
    }
    // Клик мимо меню, прокрутка, Esc - закрыть меню и подсказку.
    function onOutside(e) {
      const c = cardEls;
      if (!c || !c.popAnchor) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (path.indexOf(c.pop) < 0 && path.indexOf(c.popAnchor) < 0) closePop();
    }
    function onAnyScroll(e) {
      if (cardEls && e.target !== cardEls.pop) { closePop(); hideTip(); }
    }

    function renderCard() {
      if (!cardEls) return;
      const e = cardEls;
      closePop();
      hideTip();
      e.card.classList.toggle('collapsed', S.collapsed);
      cardWrap.classList.toggle('float', M.cardFloat);
      const light = cardIsLight();
      if (light !== M.cardLight) {
        M.cardLight = light;
        D.theme = light ? 'светлая (тёмный текст в колонке)' : 'тёмная';
      }
      cardWrap.classList.toggle('light', light);
      e.tip.classList.toggle('light', light);
      e.pop.classList.toggle('light', light);
      setKids(e.full, [icon('spark'), h('div', {class: 'hc-tt'}, h('b', null, 'Подсказка ответа'), h('small', null, 'текст КС · данные платформы')),
        apiOn() ? h('span', {class: 'demo', title: 'Демо: данные из сервиса ' + API.base}, 'сервис')
          : h('span', {class: 'demo', title: 'Демо на тестовых данных'}, 'демо')]);
      setKids(e.mini, [icon('spark'), h('span', {class: 'mini-t'}, miniLine())]);
      e.tg.setAttribute('aria-expanded', String(!S.collapsed));
      e.tg.setAttribute('aria-label', S.collapsed ? 'Развернуть подсказку' : 'Свернуть подсказку');
      e.reveal.classList.toggle('open', !S.collapsed);
      morph(e.body, () => setKids(e.body, bodyNodes()));
    }

    function stripSendBtn() {
      return h('button', {class: 'btn xs primary', type: 'button', 'data-act': 'send', title: sendBlocked() ? UNFILLED_TITLE : 'Отправить клиенту',
        disabled: sendBlocked()}, icon('send'), 'Отправить');
    }
    function renderStrip() {
      if (!stripWrap) return;
      let cls, kids;
      const action = hintAction();
      const undo = () => h('button', {class: 'btn xs', type: 'button', 'data-act': 'undo'}, icon('undo'), 'Вернуть как было');
      if (S.mode === 'noid') {
        cls = 'warn';
        kids = [icon('idcard'), h('b', null, 'Нет ID Умскул'), h('span', {class: 'dim'}, '· заполните почту в карточке клиента, подсказка обновится сама')];
      } else if (S.mode === 'rebuilding') {
        cls = 'wait';
        kids = [h('i', {class: 'spin'}), h('b', null, 'Подсказка готовится'), h('span', {class: 'dim'}, '· ID Умскул найден')];
      } else if (S.mode === 'loading') {
        cls = 'wait';
        kids = [h('i', {class: 'spin'}), h('b', null, 'Подсказка готовится'), h('span', {class: 'dim'}, '· ' + S.rebuildHow)];
      } else if (S.mode === 'error') {
        const e = S.err || {cls: 'bad', title: 'Ошибка сервиса', text: ''};
        cls = e.cls === 'warn' ? 'warn' : 'bad';
        kids = [icon('stop'), h('b', null, e.title), h('span', {class: 'dim'}, e.text ? '· ' + e.text : ''), h('span', {class: 'sp'}),
          h('button', {class: 'btn xs', type: 'button', 'data-act': 'refresh', title: 'Запросить подсказку ещё раз'}, icon('refresh'), 'Обновить')];
      } else if (S.mode === 'waiting') {
        cls = 'wait';
        kids = [h('b', null, WAITING_TITLE)];
      } else if (action) {
        cls = 'warn';
        kids = [icon('warn'), h('b', null, action.short)];
      } else if (S.mode === 'human' || S.mode === 'nohint' || S.mode === 'pick') {
        const m = cur();
        const title = {human: 'Ответьте сами', nohint: 'Без подсказки', pick: 'Выберите тему сами'}[S.mode];
        const dim = S.mode === 'pick' ? 'выберите тему в карточке справа' : (m.topic ? m.topic.name : '');
        cls = S.mode === 'nohint' ? 'wait' : 'warn';
        kids = [icon(S.mode === 'pick' ? 'warn' : 'stop'), h('b', null, title), h('span', {class: 'dim'}, dim ? '· ' + dim : '')];
      } else if (S.phase === 'sent') {
        cls = 'ok';
        kids = [icon('check'), h('b', null, 'Отправлено ' + S.sent.time), h('span', {class: 'dim'}, '· ' + S.sent.edit)];
      } else if (S.phase === 'confirm') {
        const c = confirmRow(true);
        cls = 'warn';
        kids = [icon('warn'), h('b', null, c.q), h('span', {class: 'sp'}), c.yes, c.no];
      } else if (S.phase === 'sending' || S.phase === 'inserting') {
        cls = 'wait';
        kids = [h('i', {class: 'spin'}), h('b', null, S.phase === 'inserting' ? 'Вставляю…' : 'Отправляю…')];
      } else if (S.phase === 'inserted' && S.notice) {
        cls = S.notice.cls === 'bad' ? 'bad' : 'warn';
        kids = [icon('warn'), h('b', null, S.notice.title), h('span', {class: 'dim'}, S.notice.text ? '· ' + S.notice.text : ''), h('span', {class: 'sp'}), undo()];
      } else if (S.phase === 'inserted') {
        cls = 'guard';
        const t = S.insertedFor || cur().msgTime;
        kids = [icon('pencil'), h('span', null, 'Вставлен черновик', t ? [' к сообщению ', h('b', null, t)] : null), h('span', {class: 'sp'}), undo()];
      } else if (S.notice) {
        cls = S.notice.cls === 'bad' ? 'bad' : 'warn';
        kids = [icon('stop'), h('b', null, S.notice.title), h('span', {class: 'dim'}, S.notice.text ? '· ' + S.notice.text : ''), h('span', {class: 'sp'}),
          stripSendBtn(),
          h('button', {class: 'btn xs', type: 'button', 'data-act': 'edit', title: 'Вставить в поле ответа'}, icon('pencil'), 'Изменить')];
      } else {
        cls = 'ready';
        kids = [icon('spark'), h('b', null, 'Подсказка готова'), h('span', {class: 'dim'}, '· ' + topicPct()),
          h('span', {class: 'sp'}),
          stripSendBtn(),
          h('button', {class: 'btn xs', type: 'button', 'data-act': 'edit', title: 'Вставить в поле ответа'}, icon('pencil'), 'Изменить')];
      }
      M.stripLight = pageIsLight(M.stripParent);
      stripWrap.className = 'strip ' + cls + (M.stripLight ? ' on-light' : '');
      setKids(stripWrap, h('div', {class: 'sl'}, kids));
    }

    function render() {
      safe(renderCard, 'renderCard');
      safe(renderStrip, 'renderStrip');
    }

    function setCollapsed(c) {
      closePop();
      hideTip();
      S.collapsed = c;
      if (!cardEls) return;
      cardEls.card.classList.toggle('collapsed', c);
      cardEls.reveal.classList.toggle('open', !c);
      cardEls.tg.setAttribute('aria-expanded', String(!c));
      cardEls.tg.setAttribute('aria-label', c ? 'Развернуть подсказку' : 'Свернуть подсказку');
      if (!c) render();
    }
    function toggleFold(k) {
      closePop();
      hideTip();
      S.open[k] = !S.open[k];
      [cardRoot, stripRoot].forEach(root => {
        if (!root) return;
        root.querySelectorAll('[data-fold="' + k + '"]').forEach(w => {
          w.classList.toggle('open', S.open[k]);
          const rv = w.querySelector('.reveal');
          if (rv) rv.classList.toggle('open', S.open[k]);
          w.querySelectorAll('[data-act="fold"]').forEach(b => b.setAttribute('aria-expanded', String(S.open[k])));
        });
      });
      if (k === 'diag' && S.open.diag) renderDiag();
    }
    function copyDiag() {
      const text = diagText();
      const done = ok => { if (ok) log('диагностика скопирована'); else warn('скопировать в буфер не удалось - текст диагностики выведен в консоль'); if (!ok) { try { console.info(text); } catch (e) { /* без консоли */ } } renderDiag(); };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(() => done(true), () => done(fallbackCopy(text)));
          return;
        }
      } catch (e) { /* запасной путь */ }
      done(fallbackCopy(text));
    }
    function copyRid(btn) {
      const id = S.rid;
      const done = ok => {
        if (ok) log('ID ответа скопирован: ' + id);
        else warn('скопировать ID ответа в буфер не удалось: ' + id);
        btn.textContent = ok ? 'скопировано' : id;
        setTimeout(() => { if (btn.isConnected) btn.textContent = S.rid; }, 1200);
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(id).then(() => done(true), () => done(fallbackCopy(id)));
          return;
        }
      } catch (e) { /* запасной путь */ }
      done(fallbackCopy(id));
    }
    function fallbackCopy(text) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        (cardRoot || stripRoot).appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch (e) { return false; }
    }

    function onSendError(e) {
      S.busy = false;
      warn('ошибка скрипта при вставке или отправке: ' + (e && e.message ? e.message : e));
      if (S.phase === 'sending' || S.phase === 'inserting') {
        S.phase = 'inserted';
        S.notice = {cls: 'bad', title: 'Ошибка скрипта при отправке', text: 'Проверьте поле ответа и отправьте сами. Подробности - в консоли.'};
        render();
      }
    }
    function actBad(label) {
      S.bad = label;
      log('отзыв «Плохо»: ' + label + ', ID ответа ' + S.rid);
      if (apiOn()) {
        S.badState = 'sending';
        const tok = S.tok, rid = S.rid;
        S.badSend = sendEvent('bad', {reason: BAD_REASON[label]});
        S.badSend.then(ok => {
          if (tok !== S.tok || S.rid !== rid || S.bad !== label) return;
          S.badState = ok ? 'ok' : 'fail';
          render();
        });
      }
      render();
    }
    function onUiClick(e) {
      const t = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
      if (!t || t.disabled) return;
      const act = t.getAttribute('data-act');
      const k = t.getAttribute('data-k');
      safe(() => {
        switch (act) {
          case 'toggle': setCollapsed(!S.collapsed); break;
          case 'fold': toggleFold(k); break;
          case 'refresh': actRefresh(); break;
          case 'send': actSend(false).catch(onSendError); break;
          case 'edit': actEdit(false).catch(onSendError); break;
          case 'confirm-yes': if (S.confirmFor === 'send') actSend(true).catch(onSendError); else actEdit(true).catch(onSendError); break;
          case 'confirm-no': S.phase = 'idle'; S.confirmFor = null; render(); break;
          case 'undo': actUndo().catch(onSendError); break;
          case 'flag':
            S.flags[k] = !S.flags[k];
            log('флажок «неверный факт»: ' + k + (S.flags[k] ? ' вкл' : ' выкл'));
            sendEvent('fact_flagged', {fact_key: k, flagged: !!S.flags[k]});
            render();
            break;
          case 'bad-open': openPop(t, [h('div', {class: 'pop-t'}, 'Что не так'),
            BAD.map(b => h('button', {class: 'pop-i', type: 'button', role: 'menuitem', 'data-act': 'bad', 'data-k': b}, b.charAt(0).toUpperCase() + b.slice(1)))]); break;
          case 'bad': closePop(); actBad(k); break;
          case 'copy-rid': copyRid(t); break;
          case 'unbad':
            if (S.bad) {
              // «Отменить» сразу после «Плохо»: отмена уходит после отзыва, иначе сервис может получить их наоборот.
              const rid = S.rid;
              (S.badSend || Promise.resolve()).then(() => { if (S.rid === rid) sendEvent('bad_cancelled'); });
            }
            S.badSend = null;
            S.bad = null;
            S.badState = '';
            render();
            break;
          case 'topic-open': openTopicPop(t); break;
          case 'topic': closePop(); chooseTopic(k); break;
          case 'lesson': chooseLesson(Number(k)); break;
          case 'refind': R.findAt = 0; refindReply(true); ensureAll(true, true); log('поиск заново по кнопке'); render(); break;
          case 'copy': copyDiag(); break;
          default: break;
        }
      }, 'click ' + act);
    }

    /* ---------- «Нет ID Умскул»: слежение за полем в «Данных пользователя» ---------- */
    const ID_LABEL_RE = /^id\s*умскул\s*:?$/i;
    const ID_EMPTY_RE = /^(-|\u2014|\u2013|нет|не указано|не задано|не заполнено)?$/i;
    let lastIdCheck = 0;

    function findIdField() {
      const col = R.column && R.column.parent && R.column.parent.isConnected ? R.column.parent : null;
      const scope = col || document.body;
      if (!scope) return null;
      const w = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
      let n, i = 0;
      while ((n = w.nextNode()) && i++ < 20000) {
        const t = n.nodeValue;
        if (!t || t.length > 40 || !ID_LABEL_RE.test(t.trim())) continue;
        let label = n.parentElement;
        if (!label) continue;
        // Подпись бывает обёрнута в span внутри блока подписи: поднимаемся до блока, у которого есть сосед-значение.
        while (!label.nextElementSibling && label.parentElement && label.parentElement !== scope
          && norm(label.parentElement.textContent) === norm(label.textContent)) label = label.parentElement;
        return {label, value: label.nextElementSibling, row: label.parentElement || label, scope: col ? 'правая колонка' : 'вся страница'};
      }
      return null;
    }
    function readIdValue(f) {
      let v = '';
      const box = f.value || f.row;
      const inp = box.matches && box.matches('input, textarea') ? box : box.querySelector('input, textarea');
      if (inp) v = inp.value;
      else if (f.value) v = f.value.textContent;
      else {
        v = norm(f.row.textContent);
        const lt = norm(f.label.textContent);
        if (v.indexOf(lt) === 0) v = v.slice(lt.length);
      }
      v = norm(v);
      return ID_EMPTY_RE.test(v) ? '' : v;
    }
    // Значение держим только в памяти для сравнения; в журнал и диагностику оно не попадает.
    function checkId(reason) {
      lastIdCheck = Date.now();
      if (S.mode !== 'noid' || !S.caseId) return;
      const f = findIdField();
      if (!f) {
        D.idField = 'не найдено: нет подписи «ID Умскул» (' + (R.column ? 'искали в правой колонке' : 'искали по всей странице') + ')';
        problem('idfield', 'поле «ID Умскул» не найдено в «Данных пользователя» - автообновление не сработает, осталась кнопка «Обновить»');
        renderDiag(true);
        return;
      }
      resolved('idfield', 'поле «ID Умскул» найдено: ' + describe(f.row));
      const v = readIdValue(f);
      D.idField = 'найдено: ' + describe(f.value || f.row) + ' (' + f.scope + '), ' + (v ? 'заполнено' : 'пусто') + ' · ' + hhmmss() + ', ' + reason;
      if (S.idBase === null) {
        S.idBase = v;
        log(v ? 'поле «ID Умскул» уже заполнено - подсказка обновится, когда значение изменится, или по кнопке «Обновить»'
          : 'поле «ID Умскул» пустое - жду, когда его заполнят');
        renderDiag(true);
        return;
      }
      if (v && v !== S.idBase) {
        log('в поле «ID Умскул» появилось значение (' + reason + ') - пересобираю подсказку');
        rebuild(reason);
        return;
      }
      if (!v && S.idBase) {
        S.idBase = '';
        log('поле «ID Умскул» очистили - жду нового значения');
      }
      renderDiag(true);
    }
    // trigger - для режима сервиса: umskul_id_filled, если в поле появилось значение; refresh, если поле не нашли.
    function rebuild(how, trigger) {
      if (S.mode !== 'noid') return;
      if (apiOn()) {
        requestHint(trigger || 'umskul_id_filled', {parent: S.rid || S.lastRid, how: how === 'кнопка «Обновить»' ? '«Обновить»' : 'ID Умскул найден (' + how + ')'});
        return;
      }
      const tok = S.tok;
      S.mode = 'rebuilding';
      S.rebuildHow = how;
      S.notice = null;
      render();
      setTimeout(() => {
        if (tok !== S.tok || S.mode !== 'rebuilding') return;
        S.mode = 'ready';
        S.rid = newRid();
        log('подсказка пересобрана: тема «' + TOPIC.name + '», ' + CONF_PCT + '%, новый ID ответа ' + S.rid);
        S.ridShown = S.rid;
        render();
      }, RM ? 0 : REBUILD_MS);
    }
    function actRefresh() {
      if (S.mode !== 'noid') {
        if (apiOn()) apiRefresh('«Обновить»');
        return;
      }
      const f = findIdField();
      if (!f) {
        warn('«Обновить»: поле «ID Умскул» не найдено - пересобираю подсказку без проверки поля');
        rebuild('кнопка «Обновить»', 'refresh');
        return;
      }
      if (readIdValue(f)) {
        log('«Обновить»: в поле «ID Умскул» есть значение - пересобираю подсказку');
        rebuild('кнопка «Обновить»');
        return;
      }
      S.notice = {cls: 'warn', title: 'ID Умскул пока пуст', text: 'Заполните почту в карточке клиента - подсказка обновится сама.'};
      warn('«Обновить»: поле «ID Умскул» ' + describe(f.value || f.row) + ' пустое - подсказку не пересобираю');
      render();
    }
    function announce() {
      if (S.mode !== 'ready' || S.ridShown === S.rid) return;
      S.ridShown = S.rid;
      log('подсказка показана: тема «' + TOPIC.name + '», ' + CONF_PCT + '%, ID ответа ' + S.rid);
    }
    function startMode() {
      if (apiOn()) {
        D.idField = 'не проверяется - ждём ответ сервиса';
        requestHint('open');
        return;
      }
      S.mode = noidWanted() ? 'noid' : 'ready';
      D.idField = S.mode === 'noid' ? 'ещё не проверяли' : 'не проверяется - нет csai_demo_state=noid';
      if (S.mode !== 'noid') { announce(); return; }
      log('режим «Нет ID Умскул» (csai_demo_state=noid): жду заполнения поля «ID Умскул»');
      checkId('открытие обращения');
    }
    let inputTimer = 0;
    function onDocInput() {
      if (S.mode !== 'noid' || inputTimer) return;
      inputTimer = setTimeout(() => {
        inputTimer = 0;
        safe(() => checkId('ввод на странице'), 'checkId');
      }, 300);
    }

    /* ---------- вставка блоков и устойчивость ---------- */
    function noteRemount(what) {
      const now = Date.now();
      D.remounts++;
      D.lastRemount = hhmmss() + ' (' + what + ')';
      D.remountTimes = D.remountTimes.filter(t => now - t < 10000);
      D.remountTimes.push(now);
      log(what + ' - вставляю заново');
      if (D.remountTimes.length >= 8) {
        D.pausedUntil = now + 10000;
        warn('страница удаляет блоки слишком часто - пауза 10 с');
      }
    }
    function ensureCard(fromPoll, force) {
      if (!cardHost) createCard();
      const placed = cardHost.isConnected && cardHost.parentNode === M.cardParent;
      if (placed && !M.cardFloat && !force) return;
      if (placed && M.cardFloat && !fromPoll && !force) return;
      const col = findColumn();
      R.column = col;
      if (col) {
        if (M.cardParent && !placed) noteRemount('карточка пропала со страницы');
        const wasFloat = M.cardFloat;
        cardHost.style.position = '';
        cardHost.style.right = '';
        cardHost.style.bottom = '';
        cardHost.style.width = '';
        cardHost.style.maxHeight = '';
        cardHost.style.overflow = '';
        cardHost.style.zIndex = '';
        col.parent.insertBefore(cardHost, col.before && col.before.parentNode === col.parent ? col.before : col.parent.firstChild);
        M.cardParent = col.parent;
        M.cardFloat = false;
        D.column = 'найдена: ' + col.how + (col.visible ? '' : ' (сейчас скрыта)');
        resolved('column', 'правая колонка найдена: ' + col.how + ' - карточка перенесена в неё');
        if (col.visible) resolved('column-hidden', 'правая колонка снова видна');
        else problem('column-hidden', 'правая колонка ' + describe(col.el) + ' найдена, но скрыта (другая вкладка или нулевой размер) - карточки не видно');
        if (wasFloat || !placed) {
          log('карточка вставлена: ' + col.how);
          renderCard();
        }
        return;
      }
      if (placed && M.cardFloat) return;
      if (Date.now() - T0 < FLOAT_AFTER_MS) { D.column = 'ищу…'; return; }
      if (M.cardParent && !placed && !M.cardFloat) noteRemount('колонка с карточкой пропала');
      const s = cardHost.style;
      s.position = 'fixed';
      s.right = '16px';
      s.bottom = '16px';
      s.width = '300px';
      s.maxHeight = '75vh';
      s.overflow = 'auto';
      s.zIndex = '2147482000';
      (document.body || document.documentElement).appendChild(cardHost);
      M.cardParent = cardHost.parentNode;
      M.cardFloat = true;
      D.column = 'не найдена: нет ' + COLUMN_SELECTORS.join(', ') + ' и заголовка «Данные пользователя» - карточка поверх страницы';
      problem('column', 'правая колонка не найдена за ' + (FLOAT_AFTER_MS / 1000) + ' с: нет ' + COLUMN_SELECTORS.join(', ')
        + ' и видимого заголовка «Данные пользователя» - карточка показана поверх страницы');
      renderCard();
    }
    function ensureStrip(fromPoll, force) {
      if (!wantStrip()) {
        if (stripHost && stripHost.parentNode) removeHost(stripHost);
        M.stripParent = null;
        return;
      }
      if (!stripHost) createStrip();
      const placed = stripHost.isConnected && stripHost.parentNode === M.stripParent;
      if (placed && !force && R.composer && R.composer.isConnected && R.editor && R.editor.el.isConnected) return;
      if (!fromPoll && !force && Date.now() - R.findAt < 800) return;
      refindReply(true);
      if (!R.composer || !R.composer.parentNode) {
        D.strip = 'не вставлена: поле ответа не найдено';
        problem('strip', 'полоса не вставлена: поле ответа не найдено - ' + editorStats());
        return;
      }
      if (placed && stripHost.nextSibling === R.composer) return;
      if (M.stripParent && !placed) noteRemount('полоса пропала со страницы');
      R.composer.parentNode.insertBefore(stripHost, R.composer);
      M.stripParent = R.composer.parentNode;
      M.stripLight = pageIsLight(M.stripParent);
      D.strip = 'перед ' + describe(R.composer);
      resolved('strip', 'полоса вставлена');
      const sw = stripHost.getBoundingClientRect().width;
      if (sw < 200) problem('strip-narrow', 'полоса вставлена перед ' + describe(R.composer) + ', но узкая (' + Math.round(sw) + ' px) - место выбрано неудачно');
      else resolved('strip-narrow', 'ширина полосы в норме');
      log('полоса вставлена перед ' + describe(R.composer));
      renderStrip();
      if (S.phase === 'inserted') renderCard();
    }
    function ensureAll(fromPoll, force) {
      if (stopped || !S.caseId) return;
      if (D.pausedUntil > Date.now() && !force) return;
      safe(() => ensureCard(fromPoll, force), 'ensureCard');
      safe(() => ensureStrip(fromPoll, force), 'ensureStrip');
      if (fromPoll && Date.now() - R.findAt > 3000 && (!R.editor || editorStale())) refindReply(true);
    }

    let moTimer = 0;
    let stopped = false;
    const mo = new MutationObserver(() => {
      if (moTimer) return;
      moTimer = setTimeout(() => {
        moTimer = 0;
        ensureAll(false, false);
        if (S.mode === 'noid') safe(() => checkId('изменение страницы'), 'checkId');
      }, 120);
    });

    function onCase(c) {
      const id = c ? c.id : null;
      if (id === S.caseId) return;
      const was = S.caseId;
      resetState();
      S.caseId = id;
      R.editor = null;
      R.send = null;
      R.composer = null;
      R.findAt = 0;
      D.caseId = id || '-';
      D.caseSrc = c ? c.src : '';
      D.insert = '-';
      D.undo = '-';
      D.sendRes = '-';
      if (!id) {
        removeHost(cardHost);
        removeHost(stripHost);
        M.cardParent = null;
        M.stripParent = null;
        if (was) log('обращения на странице нет - блоки убраны');
        return;
      }
      log(was ? 'смена обращения: ' + was + ' → ' + id + ', состояние очищено' : 'обращение ' + id + ' (' + D.caseSrc + ')');
      resolved('case', 'обращение на странице появилось');
      if (c.src !== 'CurrentCaseId') problem('caseid', 'нет переменной CurrentCaseId, номер обращения взят из адреса - «Отправить» будет только вставлять текст');
      else resolved('caseid', 'переменная CurrentCaseId появилась');
      ensureAll(true, true);
      startMode();
      render();
    }

    function noteApi() {
      if (API.base) log('режим сервиса: ' + API.base + ', staff_id ' + (readStaff() || 'нет') + ' - карточка и события через сервис');
      else if (API.bad) warn(API_KEY + ' не разобран (нужен вид http://localhost:8000, без пути) - демо-данные, сетевых запросов нет');
      else log('режим сервиса выключен - демо-данные, сетевых запросов нет');
    }
    let pollTimer = 0;
    function tick() {
      if (stopped) return;
      const lay = readLayout();
      if (lay !== D.layout) {
        const first = !D.layout;
        D.layout = lay;
        if (!first) log('вариант: ' + lay);
        ensureAll(true, true);
        render();
      }
      const api = readApi();
      if (api.base !== API.base || api.bad !== API.bad) {
        API = api;
        noteApi();
        if (S.caseId) { const c = readCase(); S.caseId = null; onCase(c); }
      }
      if (noidWanted() !== D.noidFlag) {
        D.noidFlag = noidWanted();
        // В режиме сервиса «Нет ID Умскул» решает сервис, флаг csai_demo_state не действует.
        if (!apiOn()) {
          log('режим «Нет ID Умскул» ' + (D.noidFlag ? 'включён' : 'выключен') + ' - состояние обращения сброшено');
          if (S.caseId) { const c = readCase(); S.caseId = null; onCase(c); }
        }
      }
      onCase(readCase());
      ensureAll(true, false);
      if (S.mode === 'noid' && Date.now() - lastIdCheck >= ID_POLL_MS) checkId('опрос раз в ' + ID_POLL_MS / 1000 + ' с');
      if (S.open.diag) renderDiag(true);
    }

    function onCsp(e) {
      D.csp.push(hhmmss() + ' ' + (e.violatedDirective || e.effectiveDirective || '?') + ' ' + String(e.blockedURI || '').slice(0, 60));
      if (D.csp.length > 10) D.csp.shift();
      warn('CSP заблокировала: ' + (e.violatedDirective || '?') + ' ' + String(e.blockedURI || '').slice(0, 60));
    }

    // Необработанные ошибки самого демо - в журнал; ошибки страницы не трогаем.
    function ownError(stackOrFile) { return /sufler-demo/.test(String(stackOrFile || '')); }
    function onGlobalError(e) {
      if (!ownError(e.filename) && !ownError(e.error && e.error.stack)) return;
      warn('необработанная ошибка скрипта: ' + e.message + ' (строка ' + e.lineno + ')');
    }
    function onRejection(e) {
      const r = e.reason;
      if (!ownError(r && r.stack)) return;
      warn('необработанная ошибка в асинхронном коде: ' + (r && r.message ? r.message : r));
    }

    function teardown(why) {
      stopped = true;
      clearInterval(pollTimer);
      clearTimeout(moTimer);
      mo.disconnect();
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onDocKey, true);
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('scroll', onAnyScroll, true);
      window.removeEventListener('resize', onAnyScroll);
      document.removeEventListener('input', onDocInput, true);
      document.removeEventListener('securitypolicyviolation', onCsp);
      window.removeEventListener('error', onGlobalError);
      window.removeEventListener('unhandledrejection', onRejection);
      removeHost(cardHost);
      removeHost(stripHost);
      api.active = false;
      log('остановлен: ' + why);
    }

    const api = {
      active: true,
      version: VERSION,
      state: S,
      diag: D,
      report: () => { const t = diagText(); try { console.info(t); } catch (e) { /* без консоли */ } return t; },
      refind: () => { refindReply(true); ensureAll(true, true); render(); return diagText(); },
      stop: () => teardown('вызван stop()'),
    };
    window.__csaiDemo = api;

    function init() {
      D.layout = readLayout();
      D.noidFlag = noidWanted();
      log('запущен, версия ' + VERSION + ', вариант ' + D.layout);
      if (API.base || API.bad) noteApi();
      document.addEventListener('click', onDocClick, true);
      document.addEventListener('keydown', onDocKey, true);
      document.addEventListener('pointerdown', onOutside, true);
      document.addEventListener('scroll', onAnyScroll, true);
      window.addEventListener('resize', onAnyScroll);
      document.addEventListener('securitypolicyviolation', onCsp);
      window.addEventListener('error', onGlobalError);
      window.addEventListener('unhandledrejection', onRejection);
      if (!window.jQuery) log('jQuery на странице нет');
      mo.observe(document.documentElement, {childList: true, subtree: true, characterData: true});
      document.addEventListener('input', onDocInput, true);
      onCase(readCase());
      if (!S.caseId) problem('case', 'на странице нет CurrentCaseId и номера обращения в адресе (/cases/record/…) - блоки не показываю, проверяю раз в секунду');
      pollTimer = setInterval(() => safe(tick, 'tick'), POLL_MS);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => safe(init, 'init'));
    else safe(init, 'init');
  }
})();
} catch (e) { }
