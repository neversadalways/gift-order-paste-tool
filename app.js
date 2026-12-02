/*
 * Gift Order Paste Tool — DOM wiring.
 * Privacy: nothing is stored or sent anywhere. All data lives in the textarea and in memory.
 */
(function () {
  'use strict';

  const L = window.GiftLogic;
  const $ = (id) => document.getElementById(id);

  const tableInput = $('tableInput');
  const tableHint = $('tableHint');
  const clearBtn = $('clearBtn');
  const statusEl = $('status');
  const warningsEl = $('warnings');
  const columnsHint = $('columnsHint');
  const resetColumnsBtn = $('resetColumnsBtn');

  // Column order: shared by both tables and by the copied TSV. Starts from CONFIG.copyColumns.
  // The order (and ONLY the order — never any pasted data) is remembered in this browser's
  // localStorage. Storage may be unavailable (private window, blocked site data): then it
  // just resets on refresh.
  const COLUMN_DEFS = {
    code: { label: 'קוד פריט' },
    description: { label: 'תיאור' },
    qty: { label: 'כמות', num: true },
    price: { label: L.CONFIG.headerPriceMode === 'exVat' ? 'מחיר ליחידה (לפני מע"מ)' : 'מחיר ליחידה (ברוטו)', num: true },
    '': { label: '(עמודה ריקה)' },
  };
  const COLUMN_ORDER_KEY = 'giftOrderTool.columnOrder.v1';
  const defaultColumns = L.CONFIG.copyColumns.slice();
  const sameColumns = (a, b) => a.length === b.length && a.every((c, i) => c === b[i]);

  function loadColumns() {
    try {
      const saved = JSON.parse(localStorage.getItem(COLUMN_ORDER_KEY));
      // Accept only a reordering of the current default set (ignores stale/invalid values,
      // e.g. after CONFIG.copyColumns changes).
      if (Array.isArray(saved) && sameColumns(saved.slice().sort(), defaultColumns.slice().sort())) return saved;
    } catch (e) { /* storage unavailable or bad value */ }
    return defaultColumns.slice();
  }

  function saveColumns() {
    try {
      if (sameColumns(columns, defaultColumns)) localStorage.removeItem(COLUMN_ORDER_KEY);
      else localStorage.setItem(COLUMN_ORDER_KEY, JSON.stringify(columns));
    } catch (e) { /* storage unavailable: order lasts until refresh */ }
  }

  let columns = loadColumns();
  let dragFrom = null;
  const copyConfig = () => Object.assign({}, L.CONFIG, { copyColumns: columns });

  /** One copyable output table (section with title count, copy button, status, head row and tbody). */
  function makeOutput(sectionId) {
    const section = $(sectionId);
    const out = {
      section,
      count: section.querySelector('.count'),
      button: section.querySelector('.copy-btn'),
      status: section.querySelector('.copy-status'),
      headRow: section.querySelector('thead tr'),
      body: section.querySelector('tbody'),
      lines: [],
      timer: 0,
    };
    out.button.addEventListener('click', () => copy(out));
    wireColumnMoves(out);
    return out;
  }

  // Page order = paste order into SAP: all the rest first, header (0008227) lines last.
  const otherOutput = makeOutput('otherOutput');
  const headerOutput = makeOutput('headerOutput');

  let current = L.processInput('');
  let scheduled = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function update() {
    scheduled = false;
    current = L.processInput(tableInput.value);
    render(current);
  }

  function scheduleUpdate() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(update);
  }

  function render(res) {
    renderStatus(res);
    renderWarnings(res);
    const { headerLines, otherLines } = L.splitOutput(res.lines);
    renderOutput(otherOutput, otherLines);
    renderOutput(headerOutput, headerLines);
    columnsHint.hidden = res.lines.length === 0;
    resetColumnsBtn.hidden = columns.join('|') === defaultColumns.join('|');
  }

  // --- Column reordering (drag a header, or focus it and use the arrow keys) ---------------

  function renderHead(out) {
    out.headRow.textContent = '';
    columns.forEach((col, i) => {
      const def = COLUMN_DEFS[col] || { label: col };
      const th = el('th', 'movable' + (def.num ? ' num' : ''), def.label);
      th.draggable = true;
      th.tabIndex = 0;
      th.dataset.index = String(i);
      th.title = 'גררו כדי להזיז את העמודה (או חצים ימינה/שמאלה)';
      out.headRow.appendChild(th);
    });
  }

  function moveColumn(from, to, focusOut) {
    if (from === to || from < 0 || to < 0 || from >= columns.length || to >= columns.length) return;
    const [col] = columns.splice(from, 1);
    columns.splice(to, 0, col);
    saveColumns();
    render(current);
    if (focusOut) {
      const th = focusOut.headRow.children[to];
      if (th) th.focus();
    }
  }

  function clearDropTargets() {
    document.querySelectorAll('th.drop-target, th.dragging').forEach((th) => th.classList.remove('drop-target', 'dragging'));
  }

  function wireColumnMoves(out) {
    const row = out.headRow;
    row.addEventListener('dragstart', (e) => {
      const th = e.target.closest('th');
      if (!th) return;
      dragFrom = Number(th.dataset.index);
      th.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', th.textContent);
    });
    row.addEventListener('dragover', (e) => {
      const th = e.target.closest('th');
      if (!th || dragFrom === null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      document.querySelectorAll('th.drop-target').forEach((x) => { if (x !== th) x.classList.remove('drop-target'); });
      th.classList.add('drop-target');
    });
    row.addEventListener('drop', (e) => {
      const th = e.target.closest('th');
      if (!th || dragFrom === null) return;
      e.preventDefault();
      const from = dragFrom;
      dragFrom = null;
      clearDropTargets();
      moveColumn(from, Number(th.dataset.index));
    });
    row.addEventListener('dragend', () => {
      dragFrom = null;
      clearDropTargets();
    });
    row.addEventListener('keydown', (e) => {
      const th = e.target.closest('th');
      if (!th) return;
      const i = Number(th.dataset.index);
      // RTL: the column visually to the left is the next one.
      if (e.key === 'ArrowLeft') { e.preventDefault(); moveColumn(i, i + 1, out); }
      if (e.key === 'ArrowRight') { e.preventDefault(); moveColumn(i, i - 1, out); }
    });
  }

  resetColumnsBtn.addEventListener('click', () => {
    columns = defaultColumns.slice();
    saveColumns();
    render(current);
  });

  function renderStatus(res) {
    statusEl.textContent = '';
    tableHint.textContent = res.headerRow ? `שורת הכותרת זוהתה בשורה ${res.headerRow}` : '';

    if (!tableInput.value.trim()) {
      statusEl.textContent = 'ממתין להדבקה';
      return;
    }
    const s = res.stats;
    const parts = [
      ['שורות מוצר', s.itemRows],
      ['מתנות', s.gifts],
      ['שורות פלט', s.outputLines],
    ];
    if (s.ignoredRows) parts.push([`שורות ${L.CONFIG.ignoredItemCodes.join('/')} שדולגו`, s.ignoredRows]);
    parts.forEach(([label, value], i) => {
      if (i) statusEl.appendChild(document.createTextNode(' · '));
      statusEl.appendChild(document.createTextNode(label + ': '));
      statusEl.appendChild(el('b', '', String(value)));
    });
    statusEl.appendChild(document.createTextNode(' · '));
    const w = el('span', s.warnings ? 'has-warnings' : '');
    w.appendChild(document.createTextNode('אזהרות: '));
    w.appendChild(el('b', '', String(s.warnings)));
    statusEl.appendChild(w);
  }

  function renderWarnings(res) {
    warningsEl.textContent = '';
    if (!res.warnings.length) return;
    warningsEl.appendChild(el('h2', '', `אזהרות (${res.warnings.length}) — יש לבדוק לפני ההדבקה ב-SAP`));
    const ul = el('ul');
    res.warnings.forEach((w) => {
      const li = el('li', w.level === 'error' ? 'error' : 'warn');
      if (w.row != null) {
        li.dataset.row = String(w.row);
        li.title = 'הצג בתצוגה המקדימה';
        const where = `שורה ${w.row}` + (w.ref ? ` (מס' פנימי ${w.ref})` : '') + ': ';
        li.appendChild(el('span', 'where', where));
      }
      li.appendChild(document.createTextNode(w.message));
      ul.appendChild(li);
    });
    warningsEl.appendChild(ul);
  }

  function renderOutput(out, lines) {
    out.lines = lines;
    renderHead(out);
    out.body.textContent = '';
    out.section.classList.toggle('empty', lines.length === 0);
    out.count.textContent = lines.length ? `(${lines.length} שורות)` : '';
    out.button.disabled = lines.length === 0;
    setCopyStatus(out, '');

    const frag = document.createDocumentFragment();
    lines.forEach((line, i) => {
      const tr = el('tr');
      if (i > 0 && lines[i - 1].group !== line.group) tr.classList.add('block-start');
      const rows = line.sourceRows || (line.sourceRow == null ? [] : [line.sourceRow]);
      if (rows.length) tr.dataset.rows = rows.join(' ');
      columns.forEach((col) => tr.appendChild(renderCell(line, col)));
      frag.appendChild(tr);
    });
    out.body.appendChild(frag);
  }

  function renderCell(line, col) {
    const flags = line.flags || {};
    let td;
    switch (col) {
      case 'code':
        td = el('td', 'code', line.code);
        td.dir = 'ltr';
        break;
      case 'description':
        td = el('td', 'desc');
        td.dir = 'auto';
        if (line.description) td.textContent = line.description;
        else if (flags.description) td.appendChild(el('span', 'missing', 'חסר'));
        break;
      case 'qty':
        td = el('td', 'num', line.qty == null ? '' : String(line.qty));
        break;
      case 'price':
        td = el('td', 'num', L.formatPrice(line.price));
        break;
      default:
        td = el('td');
    }
    if (flags[col]) td.classList.add('flag');
    return td;
  }

  function setCopyStatus(out, text, failed) {
    clearTimeout(out.timer);
    out.status.textContent = text;
    out.status.classList.toggle('fail', !!failed);
    if (text) out.timer = setTimeout(() => { out.status.textContent = ''; }, 4000);
  }

  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  async function copy(out) {
    if (!out.lines.length) return;
    const n = current.warnings.length;
    if (n && !window.confirm(`יש ${n} אזהרות שדורשות בדיקה. להעתיק בכל זאת?`)) return;
    const text = L.formatTsv(out.lines, copyConfig());
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      ok = fallbackCopy(text);
    }
    if (ok) setCopyStatus(out, `הועתק ✓ (${out.lines.length} שורות)`);
    else setCopyStatus(out, 'ההעתקה נכשלה — נסו שוב', true);
  }

  function clearAll() {
    tableInput.value = '';
    update();
    tableInput.focus();
  }

  function showRow(row) {
    const rows = document.querySelectorAll(`.output tr[data-rows~="${row}"]`);
    if (!rows.length) return;
    rows[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    rows.forEach((r) => {
      r.classList.remove('flash');
      void r.offsetWidth; // restart animation
      r.classList.add('flash');
    });
  }

  tableInput.addEventListener('input', scheduleUpdate);
  clearBtn.addEventListener('click', clearAll);
  warningsEl.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-row]');
    if (li) showRow(li.dataset.row);
  });

  // Never let the browser restore pasted data (back/forward cache, form restore).
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) clearAll();
  });
  window.addEventListener('pagehide', () => {
    tableInput.value = '';
  });

  tableInput.value = '';
  update();
})();
