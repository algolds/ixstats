// src/lib/wiki-os/table-sort.ts
// Sorting for a wiki article's `sortable` tables, as MediaWiki's own reader does it, on the live DOM: a header sorts its
// column up, then down, then back to the page's order.

/** Marks a header cell that sorts (content.css draws its arrow). */
const SORT_HEADER = "wikios-sort-header";

type Cell = HTMLTableCellElement;
type Row = HTMLTableRowElement;
interface SortKey {
  value: number | null;
  text: string;
}

const originalOrder = new WeakMap<HTMLTableSectionElement, Row[]>();
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const isHeaderRow = (row: Row) =>
  row.cells.length > 0 && Array.from(row.cells).every((cell) => cell.tagName === "TH");

/** Which cell covers each column of each row, counting `rowspan` and `colspan`. */
function cellGrid(rows: readonly Row[]): Cell[][] {
  const grid: Cell[][] = rows.map(() => []);
  rows.forEach((row, r) => {
    let column = 0;
    for (const cell of Array.from(row.cells)) {
      while (grid[r]![column]) column++;
      for (const line of grid.slice(r, r + cell.rowSpan))
        for (let c = 0; c < cell.colSpan; c++) line[column + c] = cell;
    }
  });
  return grid;
}

function headerRows(table: HTMLTableElement): Row[] {
  const rows = Array.from(table.rows);
  const firstData = rows.findIndex((row) => !isHeaderRow(row));
  return firstData === -1 ? [] : rows.slice(0, firstData);
}

/** Gives every row its own copy of a cell that spans several, so the rows can move apart. */
function splitRowSpans(rows: readonly Row[]): void {
  const grid = cellGrid(rows);
  const spanning = new Set(grid.flat().filter((cell) => cell.rowSpan !== 1));
  if (spanning.size === 0) return;
  for (const cell of spanning) cell.rowSpan = 1;
  rows.forEach((row, r) => {
    const cells = [...new Set(grid[r]!.filter(Boolean))];
    row.replaceChildren(
      ...cells.map((cell) => (cell.parentElement === row ? cell : cell.cloneNode(true)))
    );
  });
}

/** A node's text for sorting: `data-sort-value` where the page gives one, without footnote marks. */
function nodeText(node: Node): string {
  if (!(node instanceof HTMLElement)) return node.textContent ?? "";
  const given = node.getAttribute("data-sort-value");
  if (given !== null) return given;
  if (node.matches("style, script, sup.reference, .mw-collapsible-toggle")) return "";
  if (node.tagName === "BR") return " ";
  return Array.from(node.childNodes, nodeText).join("");
}

function cellText(cell: Cell | undefined): string {
  if (!cell) return "";
  return nodeText(cell).trim() || (cell.querySelector("img")?.alt.trim() ?? "");
}

const MONTHS =
  "january february march april may june july august september october november december".split(
    " "
  );
const DAY_FIRST = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(\d{1,4})\b/i;
const MONTH_FIRST = /^([a-z]{3,9})\.?\s+(?:(\d{1,2})(?:st|nd|rd|th)?,?\s+)?(\d{1,4})\b/i;
const ISO_DATE = /^(\d{4})-(\d\d)-(\d\d)/;
const NUMBER =
  /^(?:[A-Z]{0,3}[^\w\s+\-−.,])?\s*([+\-−]?)[^\w\s+\-−.,]?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)/;

function parseDate(text: string): number | null {
  const iso = ISO_DATE.exec(text);
  if (iso) return Number(iso[1]) * 10_000 + Number(iso[2]) * 100 + Number(iso[3]);
  const dayFirst = DAY_FIRST.exec(text);
  const monthFirst = MONTH_FIRST.exec(text);
  const [day, name, year] = dayFirst
    ? [dayFirst[1], dayFirst[2], dayFirst[3]]
    : [monthFirst?.[2], monthFirst?.[1], monthFirst?.[3]];
  if (!name) return null;
  const month = MONTHS.findIndex((full) => full.startsWith(name.toLowerCase()));
  return month === -1 ? null : Number(year) * 10_000 + (month + 1) * 100 + Number(day ?? 0);
}

function parseNumber(text: string): number | null {
  const match = NUMBER.exec(text);
  if (!match) return null;
  const size = Number(match[2]!.replaceAll(",", ""));
  return match[1] === "-" || match[1] === "−" ? -size : size;
}

/** A column's keys: read as dates or as numbers when most of its filled cells are, else as text. */
function columnKeys(texts: readonly string[]): SortKey[] {
  const filled = texts.filter((text) => /[\p{L}\p{N}]/u.test(text)).length;
  const parse = [parseDate, parseNumber].find(
    (read) => texts.filter((text) => read(text) !== null).length * 2 > filled
  );
  return texts.map((text) => ({ value: parse?.(text) ?? null, text }));
}

/** Two keys ascending or descending (`sign`); an empty cell, or one unlike its column, goes last either way. */
function compareKeys(a: SortKey, b: SortKey, sign: 1 | -1): number {
  if (a.value !== null && b.value !== null && a.value !== b.value)
    return sign * (a.value - b.value);
  if ((a.value === null) !== (b.value === null)) return a.value === null ? 1 : -1;
  if (!a.text || !b.text) return Number(!a.text) - Number(!b.text);
  return sign * collator.compare(a.text, b.text);
}

function sortBody(body: HTMLTableSectionElement, columns: readonly number[], sign: 1 | -1 | null) {
  const headers = new Set(headerRows(body.parentElement as HTMLTableElement));
  const rows = originalOrder.get(body) ?? Array.from(body.rows).filter((row) => !headers.has(row));
  if (!originalOrder.has(body)) {
    splitRowSpans(rows);
    originalOrder.set(body, rows);
  }
  if (sign === null) {
    body.append(...rows);
    return;
  }
  const top = rows.filter((row) => row.classList.contains("sorttop"));
  const bottom = rows.filter((row) => row.classList.contains("sortbottom") || isHeaderRow(row));
  const fixed = new Set([...top, ...bottom]);
  const moving = rows.filter((row) => !fixed.has(row));
  const grid = cellGrid(moving);
  const keys = columns.map((column) => columnKeys(grid.map((cells) => cellText(cells[column]))));
  const order = moving
    .map((_, i) => i)
    .sort((a, b) => {
      for (const column of keys) {
        const result = compareKeys(column[a]!, column[b]!, sign);
        if (result !== 0) return result;
      }
      return a - b;
    });
  body.append(...top, ...order.map((i) => moving[i]!), ...bottom);
}

function sortBy(table: HTMLTableElement, header: Cell, columns: readonly number[]): void {
  const current = header.getAttribute("aria-sort");
  const next = current === "none" ? "ascending" : current === "ascending" ? "descending" : "none";
  for (const other of Array.from(table.rows).flatMap((row) => Array.from(row.cells)))
    if (other.classList.contains(SORT_HEADER)) other.setAttribute("aria-sort", "none");
  header.setAttribute("aria-sort", next);
  const sign = next === "none" ? null : next === "ascending" ? 1 : -1;
  for (const body of Array.from(table.tBodies)) sortBody(body, columns, sign);
}

function addSorting(table: HTMLTableElement): void {
  // The lowest header over each column sorts it: under a group heading, that is the column's own.
  const lowest = cellGrid(headerRows(table)).at(-1) ?? [];
  for (const header of new Set(lowest.filter(Boolean))) {
    if (header.classList.contains("unsortable") || header.classList.contains(SORT_HEADER)) continue;
    const columns = lowest.flatMap((cell, column) => (cell === header ? [column] : []));
    header.classList.add(SORT_HEADER);
    header.tabIndex = 0;
    header.setAttribute("aria-sort", "none");
    header.addEventListener("click", (event) => {
      if (!(event.target as Element).closest("a, button")) sortBy(table, header, columns);
    });
    header.addEventListener("keydown", (event) => {
      if (event.target !== header || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      sortBy(table, header, columns);
    });
  }
}

/** Makes the `sortable` tables in `root` sort from their headers. Safe to call again on the same DOM. */
export function addTableSorting(root: ParentNode): void {
  for (const table of Array.from(root.querySelectorAll<HTMLTableElement>("table.sortable")))
    addSorting(table);
}
