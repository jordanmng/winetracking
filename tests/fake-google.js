// A small in-memory stand-in for the Apps Script services sheet/Code.gs uses,
// so the script's own logic can be tested without Google. It copies the two
// Sheets behaviours the script depends on: typed-in values are converted
// ("13.5%" becomes the number 0.135, "=A1" becomes a formula), and a leading
// apostrophe stores the rest as plain text.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

class FakeTab {
  constructor(rows = []) {
    this.cells = rows.map((r) => r.map((v) => FakeTab.typed(v)));
  }
  static typed(v) {
    if (typeof v !== "string") return { value: v, shown: String(v) };
    if (v.startsWith("'")) return { value: v.slice(1), shown: v.slice(1) };
    if (v.startsWith("=")) return { value: "#computed", shown: "#computed", formula: v };
    const pct = /^(\d+(?:\.\d+)?)%$/.exec(v);
    if (pct) return { value: pct[1] / 100, shown: v };
    if (v !== "" && !isNaN(v)) return { value: Number(v), shown: String(Number(v)) };
    return { value: v, shown: v };
  }
  cell(r, c) { return (this.cells[r - 1] || [])[c - 1] || { value: "", shown: "" }; }
  set(r, c, v) {
    while (this.cells.length < r) this.cells.push([]);
    const row = this.cells[r - 1];
    while (row.length < c) row.push({ value: "", shown: "" });
    row[c - 1] = FakeTab.typed(v);
  }
  getLastRow() {
    for (let r = this.cells.length; r > 0; r--) if (this.cells[r - 1].some((x) => x.shown !== "")) return r;
    return 0;
  }
  getLastColumn() {
    return Math.max(0, ...this.cells.map((row) => {
      for (let c = row.length; c > 0; c--) if (row[c - 1].shown !== "") return c;
      return 0;
    }));
  }
  appendRow(values) { const r = this.getLastRow() + 1; values.forEach((v, i) => this.set(r, i + 1, v)); }
  deleteRow(r) { this.cells.splice(r - 1, 1); }
  getRange(r, c, nr = 1, nc = 1) {
    const grid = (pick) => Array.from({ length: nr }, (_, i) =>
      Array.from({ length: nc }, (_, j) => pick(this.cell(r + i, c + j))));
    return {
      getValues: () => grid((x) => x.value),
      getDisplayValues: () => grid((x) => x.shown),
      getFormulas: () => grid((x) => x.formula || ""),
      setValues: (rows) => rows.forEach((row, i) => row.forEach((v, j) => this.set(r + i, c + j, v))),
      setValue: (v) => this.set(r, c, v),
    };
  }
  /** What a person looking at the sheet would see. */
  shown() { return this.cells.map((row) => row.map((x) => x.shown)); }
}

/** Loads sheet/Code.gs against fake tabs. Returns call(action, extra) -> reply.
    `props` are the script properties; `fetch(url, opts)` answers UrlFetchApp
    with { status, body } and sees every outgoing call. */
function loadScript(tabs, secret = "s3cret", { props = {}, fetch = () => ({ status: 500, body: {} }) } = {}) {
  let n = 0;
  const ctx = vm.createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      setProperties: (o) => Object.assign(props, o),
    }) },
    UrlFetchApp: { fetch: (url, opts) => {
      const r = fetch(url, opts);
      return { getResponseCode: () => r.status, getContentText: () => JSON.stringify(r.body) };
    } },
    Logger: { log() {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => tabs }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    Utilities: {
      getUuid: () => `0000000${++n}-aaaa-bbbb-cccc-dddddddddddd`,
      formatDate: (d) => d.toISOString().slice(0, 10),
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "sheet", "Code.gs"), "utf8"), ctx);
  if (secret !== null) ctx.SECRET = secret;
  return (action, extra = {}) => JSON.parse(
    ctx.doPost({ postData: { contents: JSON.stringify({ secret: "s3cret", action, ...extra }) } }).text);
}

module.exports = { FakeTab, loadScript };
