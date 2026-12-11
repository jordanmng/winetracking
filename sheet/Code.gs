/**
 * Cellar — Google Apps Script backend.
 *
 * Setup (once):
 *   1. Open your Cellar spreadsheet.
 *   2. Extensions > Apps Script. Delete whatever is there and paste this file in.
 *   3. Change SECRET below to any random string. Save.
 *   4. Deploy > New deployment > type "Web app".
 *        Execute as:      Me
 *        Who has access:  Anyone
 *      Authorize when asked (Google shows an "unverified app" warning for your
 *      own script — Advanced > Go to ... to continue).
 *   5. Copy the /exec URL and paste it, with the same SECRET, into Cellar's
 *      Settings.
 *
 * "Anyone" means anyone holding the URL can call it, which is why every
 * request must carry the secret. Keep both out of public places.
 *
 * Reading labels without a key on your phone (optional, once):
 *   a. Project Settings (gear, left) > Script Properties > Add script property.
 *        Property: ANTHROPIC_API_KEY    Value: your sk-ant-... key
 *   b. Back in the Editor, pick checkLabelKey in the function menu and Run.
 *      Google asks you to allow "connect to an external service"; allow it.
 *      The log should say the key works. This call is free.
 *   c. Deploy > Manage deployments > pencil icon > Version: New version >
 *      Deploy. The /exec URL stays the same.
 *   The app then sends label photos here and this script calls Claude, so
 *   no phone needs the key. The key lives only in this script's properties,
 *   which aren't part of the code and aren't visible to anyone you share
 *   the spreadsheet with as a viewer or editor of cells.
 */

var SECRET = "CHANGE-ME";

/** Label reads allowed per day, across all your devices. A guard against a
    runaway loop or a leaked secret, well above what a person photographs. */
var DAILY_LABEL_LIMIT = 150;

/** Models the app may ask for. Keeps a leaked secret from being used to run
    something pricier than label reading. */
var MODEL_OK = /^claude-(haiku|sonnet)-/;

var ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";

var HEADERS = ["id", "date_added", "name", "producer", "vintage", "vineyard",
               "varietal", "country", "abv", "price", "rating", "date",
               "location", "notes", "updated_at"];

/** The tab holding the catalog: the first one with an "id" header. Looking
    for it by header means adding or reordering tabs can't point the app at
    the wrong one (an empty tab would read as "everything deleted"). */
function sheet_() {
  var tabs = SpreadsheetApp.getActiveSpreadsheet().getSheets();
  for (var i = 0; i < tabs.length; i++) {
    if (tabs[i].getLastRow() > 0 && headers_(tabs[i]).indexOf("id") >= 0) return tabs[i];
  }
  if (tabs[0].getLastRow() > 0) throw new Error('No tab has an "id" column header');
  tabs[0].appendRow(HEADERS);
  return tabs[0];
}

/** Header row as written in the sheet, so columns you add, move or leave
    unnamed survive. One entry per column ("" for no header), so a value
    always lines up with the column it belongs to. */
function headers_(sh) {
  var width = Math.max(sh.getLastColumn(), 1);
  var row = sh.getRange(1, 1, 1, width).getValues()[0];
  var out = [];
  for (var i = 0; i < row.length; i++) out.push(String(row[i]).trim());
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/** The id of every data row, top to bottom. */
function ids_(sh, hs) {
  if (sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, hs.indexOf("id") + 1, sh.getLastRow() - 1, 1).getDisplayValues();
  var ids = [];
  for (var i = 0; i < vals.length; i++) ids.push(String(vals[i][0]).trim());
  return ids;
}

function rows_(sh, hs) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  // Display values: a hand-typed date or 13.5% comes back as the text shown,
  // not a Date object or 0.135.
  var values = sh.getRange(2, 1, last - 1, hs.length).getDisplayValues();
  var out = [];
  for (var r = 0; r < values.length; r++) {
    var o = {}, blank = true;
    for (var c = 0; c < hs.length; c++) {
      if (hs[c] === "") continue;
      o[hs[c]] = String(values[r][c]);
      if (o[hs[c]] !== "") blank = false;
    }
    if (blank) continue;
    // A row typed straight into the sheet has no id yet. Give it one here,
    // or the app could never show, edit or delete it.
    if (o.id.trim() === "") {
      o.id = "s" + Utilities.getUuid().replace(/-/g, "").slice(0, 11);
      sh.getRange(r + 2, hs.indexOf("id") + 1).setValue(o.id);
    }
    out.push(o);
  }
  return out;
}

/** Writes the bottle's fields into `row`, touching only columns whose header
    is one of its keys. Everything else in the row (a column you added, a
    formula) is left exactly as it is. */
function writeRow_(sh, hs, row, bottle) {
  var run = [], start = 0;
  for (var c = 0; c <= hs.length; c++) {
    var v = c < hs.length && hs[c] !== "" ? bottle[hs[c]] : undefined;
    if (v !== undefined) {
      if (!run.length) start = c;
      v = v === null ? "" : String(v);
      // Leading ' stores it as plain text: "13.5%" stays 13.5%, not 0.135,
      // and label text starting with "=" can't become a formula.
      run.push(v === "" ? "" : "'" + v);
    } else if (run.length) {
      sh.getRange(row, start + 1, 1, run.length).setValues([run]);
      run = [];
    }
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------- label reading ------------------------- */

function apiKey_() {
  return String(PropertiesService.getScriptProperties().getProperty("ANTHROPIC_API_KEY") || "").trim();
}

/** Counts today's reads and says whether one more is allowed. */
function takeDailySlot_() {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    var today = Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd");
    var used = props.getProperty("LABEL_COUNT_DAY") === today
      ? Number(props.getProperty("LABEL_COUNT") || 0) : 0;
    if (used >= DAILY_LABEL_LIMIT) return false;
    props.setProperties({ LABEL_COUNT_DAY: today, LABEL_COUNT: String(used + 1) });
    return true;
  } finally {
    lock.releaseLock();
  }
}

/** Passes one label read to Claude with the key held here. Only the shape
    the app sends gets through: one user message, at most two images, an
    allowed model and a small reply size. */
function readLabel_(req) {
  var key = apiKey_();
  if (!key) return { error: "No API key in the script yet: add ANTHROPIC_API_KEY under Project Settings > Script Properties", code: "no_key" };

  var model = String(req.model || "");
  if (!MODEL_OK.test(model)) return { error: "Model not allowed: " + model };
  var content = req.content;
  if (!Array.isArray(content) || !content.length) return { error: "Nothing to read" };
  var images = 0;
  for (var i = 0; i < content.length; i++) {
    var c = content[i] || {};
    if (c.type === "image") images++;
    else if (c.type !== "text") return { error: "Unexpected content" };
  }
  if (images < 1 || images > 2) return { error: "Send one or two photos" };

  if (!takeDailySlot_()) return { error: "Daily limit of " + DAILY_LABEL_LIMIT + " label reads reached; it resets at midnight UTC" };

  var res = UrlFetchApp.fetch(ANTHROPIC_URL, {
    method: "post",
    contentType: "application/json",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    payload: JSON.stringify({ model: model, max_tokens: 1024, messages: [{ role: "user", content: content }] }),
    muteHttpExceptions: true,
  });
  var status = res.getResponseCode();
  var body;
  try { body = JSON.parse(res.getContentText()); } catch (err) { body = {}; }
  if (status !== 200) {
    var msg = (body.error && body.error.message) || ("HTTP " + status);
    if (status === 401) msg = "The API key in the script was rejected; check ANTHROPIC_API_KEY";
    return { error: msg };
  }
  return { ok: true, message: { stop_reason: body.stop_reason, content: body.content || [] } };
}

/** Run this once from the editor after adding the key. It lists models,
    which costs nothing, and makes Google ask for the permission to call
    out to Anthropic. */
function checkLabelKey() {
  var key = apiKey_();
  if (!key) throw new Error("Add ANTHROPIC_API_KEY under Project Settings > Script Properties first");
  var res = UrlFetchApp.fetch("https://api.anthropic.com/v1/models", {
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error("Key not accepted (HTTP " + res.getResponseCode() + "): " + res.getContentText());
  Logger.log("The key works. Now deploy a new version (Deploy > Manage deployments).");
}

/* ----------------------------- entry ------------------------------ */

function doPost(e) {
  var req;
  try {
    if (SECRET === "CHANGE-ME") return json_({ error: "Set SECRET in the script first" });
    req = JSON.parse(e.postData.contents);
    if (String(req.secret) !== String(SECRET)) return json_({ error: "Bad secret" });
    // A label read takes seconds and doesn't touch the sheet, so it runs
    // outside the sheet lock and never holds up a sync.
    if (req.action === "readLabel") return json_(readLabel_(req));
  } catch (err) {
    return json_({ error: String(err) });
  }

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({ error: "Sheet busy, try again" });
  }
  try {
    var sh = sheet_();
    var hs = headers_(sh);

    if (req.action === "ping") return json_({ ok: true, count: rows_(sh, hs).length, labels: !!apiKey_() });
    if (req.action === "list") return json_({ ok: true, bottles: rows_(sh, hs) });

    if (req.action === "upsert") {
      var b = req.bottle || {};
      if (!b.id) return json_({ error: "Missing id" });
      var at = ids_(sh, hs).indexOf(String(b.id));
      writeRow_(sh, hs, at >= 0 ? at + 2 : sh.getLastRow() + 1, b);
      return json_({ ok: true, updated: at >= 0 });
    }

    if (req.action === "delete") {
      if (!req.id) return json_({ error: "Missing id" });
      var gone = ids_(sh, hs).indexOf(String(req.id));
      if (gone >= 0) sh.deleteRow(gone + 2);
      return json_({ ok: true, removed: gone >= 0 });
    }

    return json_({ error: "Unknown action: " + req.action });
  } catch (err) {
    return json_({ error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return json_({ ok: true, note: "Cellar endpoint is alive. The app posts here." });
}
