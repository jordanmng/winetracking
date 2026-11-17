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
 */

var SECRET = "CHANGE-ME";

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

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    return json_({ error: "Sheet busy, try again" });
  }
  try {
    if (SECRET === "CHANGE-ME") return json_({ error: "Set SECRET in the script first" });
    var req = JSON.parse(e.postData.contents);
    if (String(req.secret) !== String(SECRET)) return json_({ error: "Bad secret" });

    var sh = sheet_();
    var hs = headers_(sh);

    if (req.action === "ping") return json_({ ok: true, count: rows_(sh, hs).length });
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
