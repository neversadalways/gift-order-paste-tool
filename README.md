# Gift Order Paste Tool

Browser-only tool: paste the weekly gift-selections table from Excel → preview → **העתק** → paste into the SAP B1 sales-order lines (starting at the Item No. cell).

**Use it:** https://neversadalways.github.io/gift-order-paste-tool/ (or download `dist/index.html` and open it locally).
The pasted data never leaves the browser — the page makes no network requests and never stores pasted data (only your column order is remembered).

The full spec and the real sample files are kept outside this repo (they contain personal data).

No backend, no network, no storage. All data stays in memory and is gone after a refresh or **נקה**.

## Files

| File | What |
|---|---|
| `dist/index.html` | **The file to give BO.** Single self-contained page; double-click to open in Chrome/Edge. |
| `index.html` | Dev page (loads `logic.js` + `app.js`). |
| `logic.js` | Pure logic and the `CONFIG` object (all business rules / open issues). No DOM. |
| `app.js` | DOM wiring. |
| `test/logic.test.js` | Unit tests incl. the golden sample (SAP order 2140). |
| `build.js` | Builds `dist/index.html` (inlines scripts, CSP uses sha256 hashes). |

## Commands

```sh
node --test        # run tests
node build.js      # rebuild dist/index.html — after ANY change to index.html / logic.js / app.js
```

Node isn't installed on this machine. VS Code's bundled runtime works as a substitute (PowerShell):

```powershell
$env:ELECTRON_RUN_AS_NODE='1'; & "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe" --test
$env:ELECTRON_RUN_AS_NODE='1'; & "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe" build.js
```

## Changing a rule

Every open issue (spec section 8) is one key in `CONFIG` at the top of `logic.js`:

| Issue | CONFIG key |
|---|---|
| Item codes to ignore in the table (`9999999`, `999999`) | `ignoredItemCodes` |
| Position of the `0008227` header lines (`'end'` = all last, `'block'` = first in each gift; `'block'` needs `mergeDuplicateCodes: false`) | `headerLinePosition` |
| Merge lines with the same item code, quantities summed (`true`, current) | `mergeDuplicateCodes` |
| Line added after every item code (`9999999`, `''` = off), its description/qty, and after which line types | `separatorItemCode`, `separatorDescription`, `separatorQty`, `separatorAfterTypes` |
| OPEN-3 header description / asterisks | `headerDescriptionTemplate` |
| OPEN-4 qty > 1 | `quantityMode` (`'repeat'` / `'single'`) |
| OPEN-5 shipping tiers | `shippingTiers` |
| OPEN-6 delivery types that ship | `shippingDeliveryValues` |
| OPEN-7 copied columns | `copyColumns`, `trimTrailingEmptyCells` |
| Header line price: gross from the table (`'gross'`, current) or ex-VAT (`'exVat'`) | `headerPriceMode` |
| OPEN-8 VAT (only used with `'exVat'`) | `vatRate` |
| OPEN-9 header / packaging items | `headerItemCode`, `packagingItemCode` |

After a change: update the golden test if the expected output changed, run `node --test`, then `node build.js`.

## Behavior notes (beyond the spec)

- **Changed after pilot feedback:** no recipient (`נמען`, `9999999`) line is output and there is no names input. Item code `9999999` in the pasted table is ignored: it is dropped from the SKU cell, and a row with only `9999999` is skipped entirely (counted in the status line, still counted in the totals-row check).

- Lines with the same item code are merged into one line with the summed quantity (כמות): items, packaging (`0001397`, qty = number of gifts) and shipping. Header lines (`0008227`) merge only when description and price are identical too. A line whose quantity couldn't be read is never merged. Order: items, packaging, shipping, then the header lines.
- A `9999999` line (empty description, qty 1) follows every item code line. It is not added after packaging, shipping or header lines.
- Columns of the output tables can be reordered on the page: drag a column header, or focus it and press the left/right arrow. The order applies to both tables and to the copied text, and is remembered per browser in `localStorage` (key `giftOrderTool.columnOrder.v1`). This is the only thing the page stores; pasted data is never stored. The default order is `copyColumns` in `CONFIG`.
- Warnings refer to row numbers in the pasted text (same as the row numbers of the copied Excel range). Click a warning to jump to its lines.
- The totals row (`סך הכל בקטגוריה`) is checked: if its quantity doesn't match the sum of the parsed rows, you get a warning.
- `מחיר*כמות` is checked against qty × unit price.
- Empty trailing cells are not copied, so a blank price/description never overwrites a value SAP filled in.
- Spellcheck, Grammarly and LanguageTool are turned off on the inputs, so pasted data isn't sent to cloud spellcheckers.
