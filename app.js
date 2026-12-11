"use strict";

/* ------------------------------------------------------------------ *
 * FIELD CONFIG
 * Add a new column by adding ONE line here. `fromLabel: true` means the
 * label reader will try to fill it; everything else drives the form,
 * the list card, and CSV import/export automatically.
 * ------------------------------------------------------------------ */
const FIELDS = [
  { key: "name",     label: "Name",             type: "text",     fromLabel: true },
  { key: "producer", label: "Producer",         type: "text",     fromLabel: true },
  { key: "vintage",  label: "Vintage",          type: "text",     fromLabel: true },
  { key: "vineyard", label: "Vineyard / Region",type: "text",     fromLabel: true },
  { key: "varietal", label: "Grape / Varietal", type: "text",     fromLabel: true },
  { key: "country",  label: "Country",          type: "text",     fromLabel: true },
  { key: "abv",      label: "ABV",              type: "text",     fromLabel: true },
  { key: "price",    label: "Price",            type: "text",     fromLabel: false },
  { key: "rating",   label: "Rating",           type: "text",     fromLabel: false },
  { key: "date",     label: "Date",             type: "date",     fromLabel: false },
  { key: "location", label: "Location",         type: "text",     fromLabel: false },
  { key: "notes",    label: "Notes",            type: "textarea", fromLabel: false },
];

const LS = {
  bottles: "cellar:bottles",
  apikey:  "cellar:apikey",
  model:   "cellar:model",
  workspace: "cellar:workspace",
  sheetUrl: "cellar:sheeturl",
  sheetSecret: "cellar:sheetsecret",
  pending: "cellar:pending",
  synced: "cellar:synced",
};
const DEFAULT_MODEL = "claude-haiku-4-5-20251001";

/* ---------------------------- storage ----------------------------- */
function loadBottles() {
  let list;
  try { list = JSON.parse(localStorage.getItem(LS.bottles) || "[]"); }
  catch { return []; }
  if (!Array.isArray(list)) return [];
  list = list.filter((b) => b && typeof b === "object");
  // Earlier imports could store rows with a blank id; give each its own.
  if (list.some((b) => !b.id)) {
    list = list.map((b) => (b.id ? b : { ...b, id: uid() }));
    saveBottles(list);
  }
  return list;
}
function saveBottles(list) {
  try { localStorage.setItem(LS.bottles, JSON.stringify(list)); }
  catch (e) { toast("Could not save (storage full?)"); }
}
const getKey   = () => localStorage.getItem(LS.apikey) || "";
const getModel = () => localStorage.getItem(LS.model) || DEFAULT_MODEL;
const getWorkspace = () => localStorage.getItem(LS.workspace) || "";
const getSheetUrl    = () => localStorage.getItem(LS.sheetUrl) || "";
const getSheetSecret = () => localStorage.getItem(LS.sheetSecret) || "";
const sheetOn        = () => !!getSheetUrl();

/* ------------------------------ dom ------------------------------- */
const $ = (id) => document.getElementById(id);
const views = { list: $("view-list"), edit: $("view-edit"), settings: $("view-settings") };
function show(view) {
  if (view !== "edit") cancelRead();
  Object.values(views).forEach((v) => v.classList.add("hidden"));
  views[view].classList.remove("hidden");
  $("btn-add").classList.toggle("hidden", view !== "list");
  window.scrollTo(0, 0);
}

let draft = null;      // bottle being added/edited
let editingId = null;  // id when editing an existing bottle

/* ----------------------------- list ------------------------------- */
function renderList() {
  const list = loadBottles().sort((a, b) => (b.date_added || "").localeCompare(a.date_added || ""));
  const ul = $("bottle-list");
  ul.innerHTML = "";
  $("empty").classList.toggle("hidden", list.length > 0);
  for (const b of list) {
    const li = document.createElement("li");
    li.className = "bottle-card";
    li.onclick = () => openEdit(b);
    const sub = [b.producer, b.vineyard].filter(Boolean).join(" · ");
    const meta = [];
    if (b.varietal) meta.push(`<span>${esc(b.varietal)}</span>`);
    if (b.price)    meta.push(`<span><b>${esc(b.price)}</b></span>`);
    if (b.rating)   meta.push(`<span>★ <b>${esc(b.rating)}</b></span>`);
    if (b.location) meta.push(`<span>📍 ${esc(b.location)}</span>`);
    li.innerHTML = `
      <div class="bc-top">
        <span class="bc-name">${esc(b.name) || "Unnamed bottle"}</span>
        <span class="bc-vintage">${esc(b.vintage)}</span>
      </div>
      ${sub ? `<div class="bc-sub">${esc(sub)}</div>` : ""}
      ${meta.length ? `<div class="bc-meta">${meta.join("")}</div>` : ""}`;
    ul.appendChild(li);
  }
}

/* -------------------------- edit / confirm ------------------------ */
function buildForm(values) {
  const form = $("edit-form");
  form.innerHTML = "";
  for (const f of FIELDS) {
    const wrap = document.createElement("label");
    wrap.className = "field";
    let val = values[f.key] == null ? "" : String(values[f.key]);
    let type = f.type;
    if (type === "date" && val) {
      // A date typed into the sheet ("9/27/2026") isn't what a date picker
      // accepts; it would show blank and saving would then erase the date.
      val = isoDate(val);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) type = "text";
    }
    const control = type === "textarea"
      ? `<textarea id="f-${f.key}">${esc(val)}</textarea>`
      : `<input id="f-${f.key}" type="${type}" value="${esc(val)}" />`;
    wrap.innerHTML = `<span class="field-label">${f.label}</span>${control}`;
    form.appendChild(wrap);
  }
}
/** "9/27/2026" (how Sheets shows a US date) -> "2026-09-27". Anything else
    comes back unchanged. */
function isoDate(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s.trim());
  return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : s;
}
function readForm() {
  const out = {};
  for (const f of FIELDS) out[f.key] = ($(`f-${f.key}`).value || "").trim();
  return out;
}

function openEdit(bottle) {
  cancelRead();
  editingId = bottle.id;
  draft = { ...bottle };
  $("edit-title").textContent = "Edit bottle";
  $("edit-delete").classList.remove("hidden");
  $("extract-status").classList.add("hidden");
  buildForm(draft);
  show("edit");
}

function openConfirm(extracted) {
  editingId = null;
  const today = new Date().toISOString().slice(0, 10);
  draft = { ...extracted, date: extracted.date || today };
  $("edit-title").textContent = "Confirm bottle";
  $("edit-delete").classList.add("hidden");
  buildForm(draft);
  show("edit");
}

function saveEdit() {
  const data = readForm();
  const list = loadBottles();
  const now = new Date().toISOString();
  let id = null;
  if (editingId) {
    const i = list.findIndex((b) => b.id === editingId);
    if (i < 0) {
      // A sync removed it while the form was open (it was deleted in the sheet).
      show("list");
      toast("That bottle no longer exists, so nothing was saved");
      return;
    }
    list[i] = { ...list[i], ...data, updated_at: now };
    id = editingId;
  } else {
    id = uid();
    list.push({ id, date_added: now, ...data, updated_at: now });
  }
  saveBottles(list);
  renderList();
  show("list");
  toast(editingId ? "Updated" : "Saved to cellar");
  queue(id, "upsert");
}

function deleteBottle() {
  if (!editingId) return;
  if (!confirm("Delete this bottle?")) return;
  const gone = editingId;
  saveBottles(loadBottles().filter((b) => b.id !== gone));
  renderList();
  show("list");
  toast("Deleted");
  queue(gone, "delete");
}

/* ------------------------- label reading -------------------------- */
let pendingFront = null;   // front image held while we ask about the back
let readSeq = 0;           // bumped whenever a label read should be ignored
let readAbort = null;      // aborts the in-flight label request
const READ_TIMEOUT_MS = 45000;

function cancelRead() {
  readSeq++;
  if (readAbort) { readAbort.abort(); readAbort = null; }
}

async function handleFrontPhoto(file) {
  if (!file) return;
  if (!getKey() && !sheetOn()) {
    toast("Connect your sheet (or add an API key) in Settings first");
    openSettings();
    return;
  }
  try {
    pendingFront = await downscale(file);
  } catch {
    toast("Couldn't read that photo");
    return;
  }
  $("back-sheet").classList.remove("hidden");
}

async function runExtraction(front, back) {
  pendingFront = null;
  openConfirm({});                       // show form immediately
  cancelRead();                          // only the newest read may fill the form
  const seq = readSeq;
  const ctrl = new AbortController();
  readAbort = ctrl;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, READ_TIMEOUT_MS);

  const status = $("extract-status");
  status.className = "extract-status";
  status.innerHTML = `<span class="spinner"></span><span>Reading ${back ? "both labels" : "the label"}…</span>`;
  status.classList.remove("hidden");
  try {
    const fields = await readLabel(front, back, ctrl.signal);
    if (seq !== readSeq) return;         // user left this form; drop the result
    // Fill only fields the user hasn't typed into while we were waiting.
    for (const [k, v] of Object.entries(fields)) {
      const input = $(`f-${k}`);
      if (input && !input.value.trim()) input.value = v;
    }
    draft = { ...draft, ...readForm() };
    status.classList.add("hidden");
    toast("Check the fields, then save");
  } catch (err) {
    if (seq !== readSeq) return;
    const msg = timedOut ? "it took too long (check your signal)" : (err.message || err);
    status.className = "extract-status err";
    status.textContent = "Couldn't read the label: " + msg + ". Enter the details by hand.";
  } finally {
    clearTimeout(timer);
    if (readAbort === ctrl) readAbort = null;
  }
}

function downscale(file, max = 1568, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width: w, height: h } = img;
      if (w > h && w > max) { h = Math.round(h * max / w); w = max; }
      else if (h >= w && h > max) { w = Math.round(w * max / h); h = max; }
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      const url = c.toDataURL("image/jpeg", quality);
      resolve(url.split(",")[1]);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => reject(new Error("bad image"));
    img.src = URL.createObjectURL(file);
  });
}

async function readLabel(frontB64, backB64, signal) {
  const wanted = FIELDS.filter((f) => f.fromLabel);
  const keyList = wanted.map((f) => `"${f.key}"`).join(", ");
  const descr = wanted.map((f) => `- ${f.key}: ${f.label}`).join("\n");
  const prompt =
`You are reading ${backB64 ? "photos" : "a photo"} of a single wine bottle. Extract these fields:
${descr}
${backB64 ? `
The front usually carries the producer, wine name and vintage. The back usually carries ABV, importer, country of origin and sometimes the appellation. Use whichever image shows a detail most clearly, and make sure the result describes one wine.` : ""}

Return ONLY a JSON object with exactly these keys: ${keyList}.
Use an empty string "" for anything not clearly legible. Do not guess or invent details. Return the JSON and nothing else.`;

  // Both images go in ONE request so the model can reconcile them itself.
  const content = [];
  content.push({ type: "text", text: backB64 ? "Image 1 \u2014 the FRONT of the bottle." : "The front of the bottle." });
  content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: frontB64 } });
  if (backB64) {
    content.push({ type: "text", text: "Image 2 \u2014 the BACK label of the same bottle." });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: backB64 } });
  }
  content.push({ type: "text", text: prompt });

  const data = await askClaude(content, signal);
  if (data.stop_reason === "refusal") throw new Error("the model declined to read this photo");
  const text = (data.content || []).map((c) => c.text || "").join("").trim();
  let parsed;
  try { parsed = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); }
  catch { throw new Error("the reply wasn't in the expected format; try the photo again"); }
  if (!parsed || typeof parsed !== "object") throw new Error("the reply wasn't in the expected format; try the photo again");
  const clean = {};
  for (const f of wanted) if (parsed[f.key]) clean[f.key] = String(parsed[f.key]).trim();
  return clean;
}

/* With a sheet connected, the label goes to the sheet's script, which holds
   the API key, so this device needs none. A key saved on this device is the
   fallback while the script hasn't been given a key (or is an older copy
   without label reading), and the only route when no sheet is connected. */
async function askClaude(content, signal) {
  if (sheetOn()) {
    try {
      const data = await sheetCall({ action: "readLabel", model: getModel(), content }, READ_TIMEOUT_MS, signal);
      return data.message;
    } catch (err) {
      const scriptCantRead = err.code === "no_key" || /Unknown action/.test(err.message);
      if (!scriptCantRead || !getKey()) {
        if (/Unknown action/.test(err.message)) throw new Error("your sheet script is an older copy; update it from the repo to read labels");
        throw err;
      }
    }
  }
  return askClaudeDirect(content, signal);
}

async function askClaudeDirect(content, signal) {
  const headers = {
    "content-type": "application/json",
    "x-api-key": getKey(),
    "anthropic-version": "2023-06-01",
    "anthropic-dangerous-direct-browser-access": "true",
  };
  // Org-level keys aren't tied to a workspace and need this header.
  const ws = getWorkspace();
  if (ws) headers["anthropic-workspace-id"] = ws;

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: getModel(),
      max_tokens: 1024,
      messages: [{ role: "user", content }],
    }),
  });
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try { const j = await res.json(); if (j.error?.message) msg = j.error.message; } catch {}
    if (res.status === 401) msg = "API key rejected — check it in Settings";
    if (/workspace/i.test(msg)) msg += " \u2014 paste your Workspace ID in Settings and try again";
    throw new Error(msg);
  }
  return res.json();
}

/* ------------------------- google sheet --------------------------- */
/* The sheet is the catalog; localStorage is a local-first cache so capture
   never blocks on the network. Anything that fails to send is queued in
   LS.pending and retried. On a clean queue we pull, and the sheet wins. */

function loadSynced() {
  try { const s = JSON.parse(localStorage.getItem(LS.synced) || "[]"); return Array.isArray(s) ? s : []; }
  catch { return []; }
}
function setSynced(ids) {
  try { localStorage.setItem(LS.synced, JSON.stringify([...new Set(ids)])); } catch {}
}
function markSynced(id, on) {
  const s = new Set(loadSynced());
  if (on) s.add(id); else s.delete(id);
  setSynced([...s]);
}

function loadPending() {
  try { const p = JSON.parse(localStorage.getItem(LS.pending) || "{}"); return p && typeof p === "object" ? p : {}; }
  catch { return {}; }
}
function setPending(id, op) {
  const p = loadPending(); p[id] = op;
  try { localStorage.setItem(LS.pending, JSON.stringify(p)); } catch {}
}
function clearPending(id) {
  const p = loadPending(); delete p[id];
  try { localStorage.setItem(LS.pending, JSON.stringify(p)); } catch {}
}

// Content-Type text/plain keeps this a "simple" request, so the browser sends
// no CORS preflight — Apps Script does not answer OPTIONS.
async function sheetCall(payload, timeout = 20000, signal) {
  if (!sheetOn()) throw new Error("No sheet URL set");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  if (signal) {
    if (signal.aborted) ctl.abort();
    else signal.addEventListener("abort", () => ctl.abort(), { once: true });
  }
  try {
    const res = await fetch(getSheetUrl(), {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ secret: getSheetSecret(), ...payload }),
      signal: ctl.signal,
      redirect: "follow",
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (data.error) throw Object.assign(new Error(data.error), { code: data.code });
    return data;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("timed out");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Only the columns the app owns go up, so a column added by hand in the sheet
// (or a formula in it) is never overwritten with a stale copy.
const SHEET_COLS = ["id", "date_added", ...FIELDS.map((f) => f.key), "updated_at"];
function sheetRow(b) {
  const out = {};
  for (const c of SHEET_COLS) out[c] = b[c] == null ? "" : b[c];
  return out;
}

let flushing = null;   // one flush at a time; a second caller shares the run
function flushPending() {
  if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
  return flushing;
}

async function doFlush() {
  let sent = 0, failed = 0;
  const tried = new Set();   // each id gets one attempt per flush unless it changed
  for (;;) {
    const p = loadPending();
    const ids = Object.keys(p).filter((id) => !tried.has(id));
    if (!ids.length) break;
    for (const id of ids) {
      const op = p[id];
      tried.add(id);
      const b = op === "delete" ? null : loadBottles().find((x) => x.id === id);
      try {
        if (op === "delete") {
          await sheetCall({ action: "delete", id });
          markSynced(id, false);
        } else {
          if (!b) { clearPending(id); continue; }
          await sheetCall({ action: "upsert", bottle: sheetRow(b) });
          markSynced(id, true);
        }
        // If the bottle changed while this was in flight, leave it queued so
        // the newer version goes up on the next pass.
        const now = loadBottles().find((x) => x.id === id);
        const same = op === "delete" ? !now : now && now.updated_at === b.updated_at;
        if (loadPending()[id] === op && same) clearPending(id);
        else tried.delete(id);
        sent++;
      } catch { failed++; }
    }
  }
  return { sent, failed };
}

async function pullSheet() {
  const data = await sheetCall({ action: "list" });
  const rows = (data.bottles || []).filter((b) => b && b.id);
  const onSheet = new Set(rows.map((b) => b.id));
  const known = new Set(loadSynced());          // ids the sheet has held before
  const local = loadBottles();
  const pending = loadPending();                // queued while this pull ran

  // A local bottle missing from the sheet means one of two very different
  // things. If the sheet has held it before, it was deleted there and should
  // go here too. If it never has, it simply hasn't been sent yet — pushing it
  // up is right, and replacing it with nothing would be data loss.
  const unsent = local.filter((b) => !onSheet.has(b.id) && !known.has(b.id));

  // A change made while the pull was in flight beats the sheet's older copy.
  const kept = rows
    .filter((r) => pending[r.id] !== "delete")
    .map((r) => (pending[r.id] ? local.find((b) => b.id === r.id) || r : r));
  saveBottles(kept.concat(unsent));
  setSynced([...onSheet]);
  renderList();

  if (unsent.length) {
    for (const b of unsent) setPending(b.id, "upsert");
    await flushPending();
    renderList();
  }
  return { total: kept.length + unsent.length, pushed: unsent.length };
}

let lastSync = 0;
async function syncNow(silent) {
  if (!sheetOn()) return;
  lastSync = Date.now();
  try {
    const { failed } = await flushPending();
    // Don't pull while local edits are still unsent: the sheet would win and
    // quietly discard them.
    if (failed) {
      if (!silent) toast("Some changes couldn't be sent \u2014 still saved here");
      return;
    }
    const { total, pushed } = await pullSheet();
    if (!silent) {
      toast(pushed
        ? `Synced \u2014 ${total} bottle(s), ${pushed} sent up`
        : `Synced \u2014 ${total} bottle(s) from the sheet`);
    }
  } catch (err) {
    if (!silent) toast("Sync failed: " + (err.message || err));
  } finally {
    updateSyncLine();
  }
}

function queue(id, op, send = true) {
  if (!id || !sheetOn()) return;
  setPending(id, op);
  if (send) flushPending().then(updateSyncLine).catch(() => {});
}

function updateSyncLine() {
  const el = $("sheet-result");
  if (!el) return;
  const n = Object.keys(loadPending()).length;
  if (!sheetOn()) { el.className = "hint"; el.textContent = ""; return; }
  el.className = n ? "hint err" : "hint ok";
  el.textContent = n ? `${n} change(s) waiting to reach the sheet.` : "Everything is on the sheet.";
}

/* Saves the sheet fields from the Settings form. Connecting a sheet, or
   pointing at a different one, queues everything already on the device: the
   new sheet has never held those bottles, so without this the first pull
   would read them as deleted there and remove them here. */
function rememberSheet() {
  const before = getSheetUrl();
  localStorage.setItem(LS.sheetUrl, $("set-sheeturl").value.trim());
  localStorage.setItem(LS.sheetSecret, $("set-sheetsecret").value.trim());
  if (sheetOn() && getSheetUrl() !== before) {
    setSynced([]);
    for (const b of loadBottles()) setPending(b.id, "upsert");
  }
}

async function testSheet() {
  const btn = $("sheet-test");
  const out = $("sheet-result");
  rememberSheet();
  btn.disabled = true;
  const was = btn.textContent;
  btn.textContent = "Testing\u2026";
  out.className = "hint";
  out.textContent = "Calling the sheet\u2026";
  try {
    const data = await sheetCall({ action: "ping" });
    out.className = "hint ok";
    out.textContent = `Connected. The sheet holds ${data.count} bottle(s). ` + (
      data.labels ? "Label reading goes through the sheet, so no API key is needed here."
      : data.labels === false ? "The script has no API key yet, so label reading uses the key on this device."
      : "This script is an older copy without label reading; update it from the repo.");
  } catch (err) {
    out.className = "hint err";
    out.textContent = "Couldn't reach the sheet: " + (err.message || err);
  } finally {
    btn.disabled = false;
    btn.textContent = was;
  }
}

/* ---------------------------- settings ---------------------------- */
function openSettings() {
  $("set-apikey").value = getKey();
  $("set-model").value = getModel();
  $("set-workspace").value = getWorkspace();
  $("set-sheeturl").value = getSheetUrl();
  $("set-sheetsecret").value = getSheetSecret();
  updateSyncLine();
  $("count-line").textContent = `${loadBottles().length} bottle(s) stored on this device.`;
  show("settings");
}
function saveSettings() {
  localStorage.setItem(LS.apikey, $("set-apikey").value.trim());
  localStorage.setItem(LS.model, ($("set-model").value.trim() || DEFAULT_MODEL));
  localStorage.setItem(LS.workspace, $("set-workspace").value.trim());
  rememberSheet();
  toast("Settings saved");
  show("list");
}

/* --------------------------- import/export ------------------------ */
function exportJSON() {
  download("cellar.json", JSON.stringify(loadBottles(), null, 2), "application/json");
}
function exportCSV() {
  const cols = ["id", "date_added", ...FIELDS.map((f) => f.key)];
  const rows = [cols.join(",")];
  for (const b of loadBottles()) rows.push(cols.map((c) => csvCell(b[c])).join(","));
  download("cellar.csv", rows.join("\n"), "text/csv");
}
function csvCell(v) {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
async function importFile(file) {
  const text = await file.text();
  let list;
  try {
    list = file.name.endsWith(".json") ? JSON.parse(text) : parseCSV(text);
  } catch (e) { toast("Could not read that file"); return; }
  if (!Array.isArray(list)) { toast("File format not recognized"); return; }
  list = list.filter((b) => b && typeof b === "object");
  if (!list.some((b) => FIELDS.some((f) => f.key in b))) {
    toast("No Cellar columns in that file, nothing imported");
    return;
  }
  // Merge by id: matching bottles are updated, new ones added, nothing removed.
  // id/date_added go last so a blank cell (a row added by hand) still gets one.
  const now = new Date().toISOString();
  const byId = new Map(loadBottles().map((b) => [b.id, b]));
  let added = 0, updated = 0;
  const touched = [];
  for (const b of list) {
    const id = b.id || uid();
    const prev = byId.get(id);
    byId.set(id, { ...prev, ...b, id, date_added: b.date_added || prev?.date_added || now, updated_at: now });
    touched.push(id);
    prev ? updated++ : added++;
  }
  saveBottles([...byId.values()]);
  // Without this the next pull would put the sheet's older copies back.
  for (const id of touched) queue(id, "upsert", false);
  if (sheetOn()) flushPending().then(updateSyncLine).catch(() => {});
  renderList();
  toast(`Imported: ${added} new, ${updated} updated`);
  openSettings();
}
function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  const header = rows.shift() || [];
  return rows.filter((r) => r.some((c) => c !== "")).map((r) => {
    const o = {};
    header.forEach((h, i) => (o[h.trim()] = r[i] ?? ""));
    return o;
  });
}

/* ----------------------------- utils ------------------------------ */
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 2600);
}

/* ------------------------------ wire ------------------------------ */
$("btn-add").onclick = () => $("camera-input").click();
$("camera-input").onchange = (e) => { handleFrontPhoto(e.target.files[0]); e.target.value = ""; };
$("back-snap").onclick = () => $("camera-input-back").click();
$("back-skip").onclick = () => {
  $("back-sheet").classList.add("hidden");
  runExtraction(pendingFront, null);
};
$("camera-input-back").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;                        // camera cancelled: leave the sheet up
  $("back-sheet").classList.add("hidden");
  let back = null;
  try { back = await downscale(f); } catch { toast("Couldn't read the back photo"); }
  runExtraction(pendingFront, back);
};
$("btn-settings").onclick = openSettings;
$("settings-back").onclick = () => show("list");
$("settings-save").onclick = saveSettings;
$("edit-cancel").onclick = () => show("list");
$("edit-save").onclick = saveEdit;
$("edit-delete").onclick = deleteBottle;
$("sheet-test").onclick = testSheet;
$("sheet-sync").onclick = () => syncNow(false);
$("export-csv").onclick = exportCSV;
$("export-json").onclick = exportJSON;
$("import-btn").onclick = () => $("import-file").click();
$("import-file").onchange = (e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ""; };

renderList();
show("list");
if (!getKey() && !sheetOn()) toast("Connect your sheet in Settings to read labels");
if (sheetOn()) syncNow(true);
// A home-screen app can stay open for days, so "on open" isn't enough: catch
// up when the signal returns and when the app comes back to the front.
const RESYNC_MS = 60000;
window.addEventListener("online", () => syncNow(true));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastSync > RESYNC_MS) syncNow(true);
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
