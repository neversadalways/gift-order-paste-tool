/*
 * Gift Order Paste Tool — pure logic (no DOM, no I/O).
 *
 * Classic script (no ES modules, so it works from file://).
 * Browser: exposes `window.GiftLogic`. Node: `module.exports`.
 *
 * All business rules live in CONFIG. Each open issue from the spec (OPEN-n)
 * is a single switch here.
 */
(function (root) {
  'use strict';

  const CONFIG = {
    // Price on the header (0008227) line:
    //   'gross' -> the unit price exactly as in the pasted table (ברוטו, incl. VAT), no calculation  [current]
    //   'exVat' -> unit price / (1 + vatRate), rounded to 2 decimals (original spec)
    headerPriceMode: 'gross',
    // OPEN-8: VAT rate, used only when headerPriceMode is 'exVat'.
    vatRate: 0.18,

    // OPEN-9: header ("page") item and packaging item.
    headerItemCode: '0008227',
    packagingItemCode: '0001397',
    packagingDescription: 'אריזה',

    // Where the header (0008227) lines go:
    //   'end'   -> all header lines at the very end of the output, after shipping, in item order
    //   'block' -> first line of each gift block (original spec; only when mergeDuplicateCodes is false)
    headerLinePosition: 'end',

    // Merge lines with the same item code into one line, quantities summed (כמות).
    // Output order: items (first appearance), packaging, shipping, header lines.
    // Header lines merge only when description and price are also identical.
    // A line whose quantity could not be read is never merged.
    mergeDuplicateCodes: true,

    // A line with this item code is added right after every line whose type is in
    // separatorAfterTypes ('component' = the item codes from the SKU cell). '' = off.
    separatorItemCode: '9999999',
    separatorDescription: '',
    separatorQty: 1,
    separatorAfterTypes: ['component'],

    // OPEN-3: header description. Placeholders: {internal}, {name}.
    headerDescriptionTemplate: '**{internal}**-{name}*',

    // Item codes in the SKU cell that are ignored (dropped). A row whose SKU contains only
    // ignored codes is skipped entirely (counted in stats.ignoredRows).
    ignoredItemCodes: ['9999999', '999999'],

    // OPEN-4: quantity N > 1 on a report row.
    //   'repeat' -> N separate blocks of qty 1  [pilot default]
    //   'single' -> one block: header qty N, components qty n*N, packaging qty N
    quantityMode: 'repeat',

    // OPEN-6: values of "סוג משלוח" that generate home-delivery shipping.
    shippingDeliveryValues: ['חייב'],

    // OPEN-5: shipping tiers by unit price incl. VAT (upper bound inclusive).
    // Output order = order of this list. First tier whose maxUnitPrice >= price wins.
    // '0018889' 'הובלה עד הבית ע"י קורקט' is never auto-assigned in the pilot.
    shippingTiers: [
      { code: '0014956', description: 'הובלה עד הבית עד 200₪', maxUnitPrice: 200 },
      { code: '0020303', description: 'הובלה עד הבית 200 עד 300₪', maxUnitPrice: 300 },
      { code: '0020304', description: 'הובלה עד הבית 300 עד 500₪', maxUnitPrice: 500 },
      { code: '0020305', description: 'הובלה עד הבית 500 עד 600₪', maxUnitPrice: 600 },
      { code: '0023185', description: 'הובלה עד הבית מעל ל 600₪', maxUnitPrice: Infinity },
    ],

    // OPEN-7: copied columns, in order. Allowed: 'code', 'description', 'qty', 'price',
    // or '' for an empty column (to skip a SAP column).
    copyColumns: ['code', 'description', 'qty', 'price'],
    // Drop empty cells at the end of each copied row (so a blank price never overwrites SAP's value).
    trimTrailingEmptyCells: true,
    // Row separator for the clipboard (Excel uses CRLF). No trailing separator.
    lineSeparator: '\r\n',

    // Component item codes must match this, otherwise warn (the code is still output).
    itemCodePattern: /^\d{7}$/,

    // Input columns, mapped by header name (compared after normalizing quotes/geresh/spaces,
    // so "מק''ט", 'מק"ט', "מק'ט", 'מקט' and 'מק״ט' all match).
    columns: {
      productName: { headers: ['שם המוצר'], required: true },
      internalNumber: { headers: ["מס' פנימי"], required: true },
      sku: { headers: ["מק''ט"], required: true },
      qty: { headers: ['כמות'], required: true },
      unitPrice: { headers: ['מחיר ליחידה'], required: true },
      lineTotal: { headers: ['מחיר*כמות'], required: false },
      category: { headers: ['קטגוריה'], required: false },
      deliveryType: { headers: ['סוג משלוח'], required: true },
      productGroup: { headers: ['קבוצת מוצרים'], required: false },
    },

    // A row with an empty SKU containing one of these (after normalization) is a totals row.
    totalsMarkers: ['סך הכל', 'סהכ'],
  };

  // ---------------------------------------------------------------------------
  // Text helpers
  // ---------------------------------------------------------------------------

  // Invisible bidi / zero-width marks that Excel or SAP sometimes carry.
  const INVISIBLE_RE = /[​-‏‪-‮⁦-⁩﻿]/g;
  const NBSP_RE = /[   ]/g;
  // Quote-like characters: ASCII ' and ", Hebrew geresh/gershayim, typographic quotes, backtick, acute.
  const QUOTES_RE = /['"׳״‘’“”„´`]/g;

  /** Clean a cell value: drop invisible marks, NBSP -> space, trim. Keeps everything else as-is. */
  function cleanCell(value) {
    return String(value == null ? '' : value).replace(INVISIBLE_RE, '').replace(NBSP_RE, ' ').trim();
  }

  /** Normalize for comparison: clean, remove quote-like chars, collapse spaces. */
  function normalizeText(value) {
    return cleanCell(value).replace(QUOTES_RE, '').replace(/\s+/g, ' ').trim();
  }

  /** Key used to compare header names: normalized text without any whitespace. */
  function headerKey(value) {
    return normalizeText(value).replace(/\s+/g, '');
  }

  /** Make a value safe for a TSV cell. */
  function tsvSafe(value) {
    return String(value == null ? '' : value).replace(/[\t\r\n]+/g, ' ');
  }

  // ---------------------------------------------------------------------------
  // TSV parsing (Excel clipboard format)
  // ---------------------------------------------------------------------------

  /**
   * Parse Excel clipboard text into rows of string cells.
   * Excel wraps a cell in double quotes when it contains a quote, tab or newline, and doubles
   * inner quotes. A field that starts with a quote but is not a well-formed quoted field is
   * taken literally (never swallows tabs/newlines by mistake).
   */
  function parseTsv(text) {
    const s = String(text == null ? '' : text);
    const n = s.length;
    const rows = [];
    let row = [];
    let field = '';
    let atStart = true;
    let i = 0;

    const endField = () => { row.push(field); field = ''; atStart = true; };
    const endRow = () => { endField(); rows.push(row); row = []; };

    while (i < n) {
      const ch = s[i];
      if (atStart && ch === '"') {
        let j = i + 1;
        let buf = '';
        let closed = false;
        while (j < n) {
          if (s[j] === '"') {
            if (s[j + 1] === '"') { buf += '"'; j += 2; continue; }
            closed = true;
            j++;
            break;
          }
          buf += s[j];
          j++;
        }
        const next = s[j];
        if (closed && (j >= n || next === '\t' || next === '\n' || next === '\r')) {
          field = buf;
          atStart = false;
          i = j;
          continue;
        }
        // Not a well-formed quoted field: take the quote literally and continue unquoted.
        field = '"';
        atStart = false;
        i++;
        continue;
      }
      if (ch === '\t') { endField(); i++; continue; }
      if (ch === '\r' || ch === '\n') {
        endRow();
        i += (ch === '\r' && s[i + 1] === '\n') ? 2 : 1;
        continue;
      }
      field += ch;
      atStart = false;
      i++;
    }
    if (!atStart || field !== '' || row.length > 0) endRow();
    return rows;
  }

  // ---------------------------------------------------------------------------
  // Numbers & prices
  // ---------------------------------------------------------------------------

  /** Parse a number cell ("100", "1,234.50", "₪ 100", "100 ש"ח"). Returns null if not a number. */
  function parseNumber(value) {
    let t = cleanCell(value).replace(/ש["'״]?ח/g, '').replace(/[₪\s]/g, '');
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
    return Number(t);
  }

  /** Round half-up to 2 decimals, robust to binary float noise. */
  function round2(x) {
    return Math.round(Number((x * 100).toPrecision(12))) / 100;
  }

  function toExVat(priceInclVat, vatRate) {
    return round2(priceInclVat / (1 + vatRate));
  }

  function formatPrice(x) {
    return x == null ? '' : round2(x).toFixed(2);
  }

  function shippingTierFor(unitPriceInclVat, config) {
    const cfg = config || CONFIG;
    return cfg.shippingTiers.find((t) => unitPriceInclVat <= t.maxUnitPrice) || null;
  }

  // ---------------------------------------------------------------------------
  // SKU grammar:  CODE[*n] [+ CODE[*n] ...]   (* may also be x / X / ×)
  // ---------------------------------------------------------------------------

  /**
   * Returns { components: [{code, qty, problem}], problems: [message] }.
   * qty is null when the multiplier could not be read (never guessed).
   */
  function parseSku(raw, config) {
    const cfg = config || CONFIG;
    const text = cleanCell(raw);
    const components = [];
    const problems = [];
    if (!text) {
      problems.push('שדה המק"ט ריק');
      return { components, problems };
    }
    text.split('+').forEach((part) => {
      const p = part.trim();
      if (!p) {
        problems.push(`חלק ריק בשדה המק"ט ("${text}")`);
        return;
      }
      const m = p.match(/^([^*x×X\s]+)\s*(?:[*x×X]\s*(\d+))?$/);
      if (!m) {
        problems.push(`לא ניתן לפענח את "${p}" בשדה המק"ט — הקוד הועתק כפי שהוא, יש לבדוק קוד וכמות`);
        components.push({ code: p, qty: null, problem: true });
        return;
      }
      const code = m[1];
      const qty = m[2] === undefined ? 1 : Number(m[2]);
      if (cfg.ignoredItemCodes.includes(code)) {
        // Ignored codes (e.g. 9999999 / 999999) are dropped without any validation.
        components.push({ code, qty, ignored: true });
        return;
      }
      let problem = false;
      if (!cfg.itemCodePattern.test(code)) {
        problem = true;
        const lostZeros = /^\d+$/.test(code) && code.length < 7;
        problems.push(`קוד פריט "${code}" אינו בן 7 ספרות` + (lostZeros ? ' — ייתכן שאפסים מובילים אבדו' : ''));
      }
      if (qty < 1) {
        problems.push(`כמות 0 לקוד "${code}" בשדה המק"ט`);
        components.push({ code, qty: null, problem: true });
        return;
      }
      components.push({ code, qty, problem });
    });
    return { components, problems };
  }

  // ---------------------------------------------------------------------------
  // Header detection & column mapping
  // ---------------------------------------------------------------------------

  function columnKeys(config) {
    const map = {};
    Object.keys(config.columns).forEach((name) => {
      map[name] = config.columns[name].headers.map(headerKey);
    });
    return map;
  }

  function isHeaderRow(cells, keys) {
    return cells.some((c) => keys.sku.includes(headerKey(c)));
  }

  /** Map logical column name -> index (first match), by header name. */
  function mapColumns(cells, keys) {
    const colMap = {};
    const cellKeys = cells.map(headerKey);
    Object.keys(keys).forEach((name) => {
      const idx = cellKeys.findIndex((k) => k !== '' && keys[name].includes(k));
      if (idx >= 0) colMap[name] = idx;
    });
    return colMap;
  }

  function fillTemplate(template, vars) {
    return template.replace(/\{(\w+)\}/g, (_, k) => (vars[k] == null ? '' : String(vars[k])));
  }

  // ---------------------------------------------------------------------------
  // Main
  // ---------------------------------------------------------------------------

  function emptyResult() {
    return {
      headerRow: null,
      items: [],
      lines: [],
      warnings: [],
      stats: { itemRows: 0, ignoredRows: 0, gifts: 0, outputLines: 0, warnings: 0, shippingUnits: 0 },
    };
  }

  /**
   * Turn pasted report text into SAP order lines.
   *
   * Line: { type: 'header'|'component'|'separator'|'packaging'|'shipping',
   *         code, description, qty (number|null), price (number|null),
   *         sourceRow (1-based row in the pasted text, or null), sourceRows (shipping),
   *         flags: { code?, description?, qty?, price? } }
   * Warning: { row (1-based or null), ref (internal number or ''), message, level: 'error'|'warn' }
   */
  function processInput(tableText, config) {
    const cfg = config || CONFIG;
    const result = emptyResult();
    const warnings = result.warnings;
    const addWarning = (row, ref, message, level) => warnings.push({ row, ref: ref || '', message, level: level || 'warn' });

    if (!String(tableText == null ? '' : tableText).trim()) return result;

    const rows = parseTsv(tableText);
    const keys = columnKeys(cfg);

    const headerIdx = rows.findIndex((r) => isHeaderRow(r, keys));
    if (headerIdx < 0) {
      addWarning(null, '', 'לא נמצאה שורת כותרת (עמודת מק"ט). יש להעתיק את הטבלה כולל שורת הכותרות.', 'error');
      result.stats.warnings = warnings.length;
      return result;
    }
    result.headerRow = headerIdx + 1;

    const checkColumns = (colMap, rowNo) => {
      const missing = Object.keys(cfg.columns).filter((name) => cfg.columns[name].required && colMap[name] == null);
      missing.forEach((name) => addWarning(rowNo, '', `לא נמצאה עמודת "${cfg.columns[name].headers[0]}" בשורת הכותרת`, 'error'));
      return missing.length === 0;
    };

    let colMap = mapColumns(rows[headerIdx], keys);
    let columnsOk = checkColumns(colMap, headerIdx + 1);
    let sectionQtySum = 0;
    let sectionHasItems = false;

    for (let r = headerIdx + 1; r < rows.length; r++) {
      const cells = rows[r].map(cleanCell);
      const rowNo = r + 1;
      if (cells.every((c) => c === '')) continue;

      if (isHeaderRow(cells, keys)) {
        // Repeated header (e.g. another category section): re-map columns.
        colMap = mapColumns(cells, keys);
        columnsOk = checkColumns(colMap, rowNo);
        sectionQtySum = 0;
        sectionHasItems = false;
        continue;
      }
      if (!columnsOk) continue;

      const get = (name) => (colMap[name] == null ? '' : (cells[colMap[name]] || ''));
      const skuRaw = get('sku');

      if (!skuRaw) {
        const isTotals = cells.some((c) => {
          const t = normalizeText(c);
          return cfg.totalsMarkers.some((m) => t.includes(normalizeText(m)));
        });
        if (isTotals) {
          const totalQty = parseNumber(get('qty'));
          if (sectionHasItems && totalQty !== null && totalQty !== sectionQtySum) {
            addWarning(rowNo, '', `סך הכמות בשורת הסיכום (${totalQty}) שונה מסכום הכמויות שנקלטו (${sectionQtySum}) — ייתכן ששורות חסרות או דולגו`, 'error');
          }
          sectionQtySum = 0;
          sectionHasItems = false;
          continue;
        }
        addWarning(rowNo, get('internalNumber'), 'שורה ללא מק"ט — השורה דולגה', 'error');
        continue;
      }

      const name = get('productName');
      const internal = get('internalNumber');
      const warn = (message, level) => addWarning(rowNo, internal, message, level);
      const qtyRaw = get('qty');
      const qty = parseNumber(qtyRaw);

      const sku = parseSku(skuRaw, cfg);
      const components = sku.components.filter((c) => !c.ignored);
      if (sku.components.length > 0 && components.length === 0 && sku.problems.length === 0) {
        // Only ignored codes (e.g. 9999999): skip the row, but keep it in the totals-row check.
        if (qty !== null) sectionQtySum += qty;
        sectionHasItems = true;
        result.stats.ignoredRows++;
        continue;
      }

      if (qty === null || !Number.isInteger(qty) || qty < 1) {
        warn(`כמות לא תקינה "${qtyRaw}" — השורה דולגה ולא נוצרו עבורה שורות`, 'error');
        continue;
      }
      sectionQtySum += qty;
      sectionHasItems = true;

      if (!name) warn('חסר שם מוצר', 'error');
      if (!internal) warn("חסר מס' פנימי", 'error');

      const priceRaw = get('unitPrice');
      const unitPrice = parseNumber(priceRaw);
      const priceOk = unitPrice !== null && unitPrice >= 0;
      if (!priceOk) warn(`מחיר ליחידה לא תקין "${priceRaw}" — מחיר שורת הכותרת נותר ריק`, 'error');
      else if (unitPrice === 0) warn('מחיר ליחידה הוא 0');

      const lineTotalRaw = get('lineTotal');
      if (lineTotalRaw) {
        const lineTotal = parseNumber(lineTotalRaw);
        if (lineTotal === null) warn(`ערך לא תקין בעמודת מחיר*כמות: "${lineTotalRaw}"`);
        else if (priceOk && Math.abs(lineTotal - qty * unitPrice) > 0.005) {
          warn(`מחיר*כמות (${lineTotal}) אינו שווה לכמות × מחיר ליחידה (${qty} × ${unitPrice})`);
        }
      }

      sku.problems.forEach((p) => warn(p, 'error'));

      const delivery = get('deliveryType');
      const isShipping = cfg.shippingDeliveryValues.some((v) => normalizeText(v) === normalizeText(delivery));
      let tier = null;
      if (!isShipping) {
        warn(delivery ? `סוג משלוח "${delivery}" אינו מוכר — לא נוספה שורת הובלה` : 'סוג משלוח ריק — לא נוספה שורת הובלה');
      } else if (!priceOk) {
        warn('לא ניתן לקבוע דרגת הובלה ללא מחיר תקין — לא נוספה שורת הובלה', 'error');
      } else {
        tier = shippingTierFor(unitPrice, cfg);
        if (!tier) warn(`לא נמצאה דרגת הובלה למחיר ${unitPrice} — לא נוספה שורת הובלה`, 'error');
      }

      result.items.push({
        sourceRow: rowNo,
        name,
        internal,
        skuRaw,
        components,
        qty,
        unitPrice: priceOk ? unitPrice : null,
        deliveryType: delivery,
        category: get('category'),
        productGroup: get('productGroup'),
        shippingTier: tier ? tier.code : null,
      });
    }

    if (columnsOk && result.items.length === 0 && result.stats.ignoredRows === 0 && !warnings.some((w) => w.level === 'error')) {
      addWarning(null, '', 'לא נמצאו שורות מוצרים מתחת לשורת הכותרת', 'error');
    }

    buildLines(result, cfg);
    if (cfg.mergeDuplicateCodes) result.lines = mergeDuplicateLines(result.lines);
    if (cfg.separatorItemCode) result.lines = addSeparatorLines(result.lines, cfg);
    result.stats.itemRows = result.items.length;
    result.stats.outputLines = result.lines.length;
    result.stats.warnings = warnings.length;
    return result;
  }

  function buildLines(result, cfg) {
    const lines = result.lines;
    const single = cfg.quantityMode === 'single';
    const tierCounts = new Map(); // code -> { count, rows }
    const headersAtEnd = cfg.headerLinePosition === 'end';
    const headerLines = [];
    let gifts = 0;

    // `group` lets the UI draw a divider between groups of lines (one gift block, shipping, headers).
    result.items.forEach((item) => {
      const blocks = single ? 1 : item.qty;
      const blockQty = single ? item.qty : 1;
      for (let b = 0; b < blocks; b++) {
        const group = 'gift' + gifts;
        const header = {
          type: 'header',
          code: cfg.headerItemCode,
          description: fillTemplate(cfg.headerDescriptionTemplate, { internal: item.internal, name: item.name }),
          qty: blockQty,
          price: item.unitPrice == null ? null
            : cfg.headerPriceMode === 'exVat' ? toExVat(item.unitPrice, cfg.vatRate)
              : item.unitPrice,
          sourceRow: item.sourceRow,
          group: headersAtEnd ? 'headers' : group,
          flags: { description: !item.name || !item.internal, price: item.unitPrice == null },
        };
        if (headersAtEnd) headerLines.push(header);
        else lines.push(header);
        item.components.forEach((c) => {
          lines.push({
            type: 'component',
            code: c.code,
            description: '',
            qty: c.qty == null ? null : c.qty * blockQty,
            price: null,
            sourceRow: item.sourceRow,
            group,
            flags: { code: !!c.problem, qty: c.qty == null },
          });
        });
        lines.push({
          type: 'packaging',
          code: cfg.packagingItemCode,
          description: cfg.packagingDescription,
          qty: blockQty,
          price: null,
          sourceRow: item.sourceRow,
          group,
          flags: {},
        });
        gifts++;
      }
      if (item.shippingTier) {
        const entry = tierCounts.get(item.shippingTier) || { count: 0, rows: [] };
        entry.count += item.qty;
        entry.rows.push(item.sourceRow);
        tierCounts.set(item.shippingTier, entry);
      }
    });

    result.stats.gifts = gifts;

    // Shipping lines, in CONFIG tier order.
    let shippingUnits = 0;
    cfg.shippingTiers.forEach((tier) => {
      const entry = tierCounts.get(tier.code);
      if (!entry) return;
      shippingUnits += entry.count;
      lines.push({
        type: 'shipping',
        code: tier.code,
        description: tier.description,
        qty: entry.count,
        price: null,
        sourceRow: null,
        sourceRows: entry.rows,
        group: 'shipping',
        flags: {},
      });
    });
    result.stats.shippingUnits = shippingUnits;

    // Header lines (0008227) at the very end, in item order.
    headerLines.forEach((h) => lines.push(h));
  }

  const MERGED_ORDER = ['component', 'packaging', 'shipping', 'header'];
  const MERGED_GROUP = { component: 'items', packaging: 'packaging', shipping: 'shipping', header: 'headers' };

  /**
   * One line per item code with the quantities summed (header lines: per code + description + price).
   * Merged lines carry all their source rows in `sourceRows`. Lines with an unreadable qty stay separate.
   */
  function mergeDuplicateLines(lines) {
    const out = [];
    const byKey = new Map();
    lines.forEach((line) => {
      const rows = line.sourceRows || (line.sourceRow == null ? [] : [line.sourceRow]);
      const key = line.qty == null ? null
        : [line.type, line.code, line.description, line.price == null ? '' : line.price].join('\u0001');
      const prev = key === null ? null : byKey.get(key);
      if (prev) {
        prev.qty += line.qty;
        rows.forEach((r) => { if (!prev.sourceRows.includes(r)) prev.sourceRows.push(r); });
        Object.keys(line.flags || {}).forEach((f) => { if (line.flags[f]) prev.flags[f] = true; });
        return;
      }
      const merged = Object.assign({}, line, {
        sourceRows: rows.slice(),
        flags: Object.assign({}, line.flags),
        group: MERGED_GROUP[line.type] || line.type,
      });
      if (key !== null) byKey.set(key, merged);
      out.push(merged);
    });
    const rank = (l) => {
      const i = MERGED_ORDER.indexOf(l.type);
      return i < 0 ? MERGED_ORDER.length : i;
    };
    return out
      .map((line, i) => ({ line, i }))
      .sort((a, b) => rank(a.line) - rank(b.line) || a.i - b.i)
      .map((x) => x.line);
  }

  /** Insert a separator line (CONFIG.separatorItemCode, e.g. 9999999) after each line of the configured types. */
  function addSeparatorLines(lines, cfg) {
    const out = [];
    lines.forEach((line) => {
      out.push(line);
      if (!cfg.separatorAfterTypes.includes(line.type)) return;
      out.push({
        type: 'separator',
        code: cfg.separatorItemCode,
        description: cfg.separatorDescription,
        qty: cfg.separatorQty,
        price: null,
        sourceRow: line.sourceRow,
        sourceRows: line.sourceRows,
        group: line.group,
        flags: {},
      });
    });
    return out;
  }

  // ---------------------------------------------------------------------------
  // Clipboard output
  // ---------------------------------------------------------------------------

  function lineCell(line, column) {
    switch (column) {
      case 'code': return line.code;
      case 'description': return line.description;
      case 'qty': return line.qty == null ? '' : String(line.qty);
      case 'price': return formatPrice(line.price);
      default: return '';
    }
  }

  /** TSV for pasting into SAP B1: no header row, columns per CONFIG.copyColumns. */
  function formatTsv(lines, config) {
    const cfg = config || CONFIG;
    return lines.map((line) => {
      const cells = cfg.copyColumns.map((col) => tsvSafe(lineCell(line, col)));
      if (cfg.trimTrailingEmptyCells) while (cells.length && cells[cells.length - 1] === '') cells.pop();
      return cells.join('\t');
    }).join(cfg.lineSeparator);
  }

  /** Split output lines into the two copyable tables: header (0008227) lines and all the rest. Order is kept. */
  function splitOutput(lines) {
    return {
      headerLines: lines.filter((l) => l.type === 'header'),
      otherLines: lines.filter((l) => l.type !== 'header'),
    };
  }

  const api = {
    CONFIG,
    cleanCell,
    normalizeText,
    headerKey,
    parseTsv,
    parseNumber,
    round2,
    toExVat,
    formatPrice,
    shippingTierFor,
    parseSku,
    processInput,
    splitOutput,
    formatTsv,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GiftLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
