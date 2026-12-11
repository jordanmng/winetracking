# Cellar

A tiny web app for cataloging wine bottles from a photo of the label.

Tap **+**, snap the front label, and Cellar reads it and pre-fills the details
(name, producer, vintage, vineyard/region, grape, country, ABV). You check
and correct the fields, add price / rating / date / location / notes, and
save. The **photos are never stored** — only the details you confirm.

After the front shot it offers an **optional back-label photo**. Some fronts
(natural wine, design-led producers) carry almost no text, while the back is
where ABV, the importer and the country of origin are usually printed. One tap
skips it. Both images go to the model in a single request, so it reconciles
front against back itself rather than merging two separate readings.

It's a PWA, so you can add it to your iPhone home screen and it opens
full-screen with the camera one tap away.

## Where the data lives

The catalog lives in **a Google Sheet in your own Drive**, so you can open it
from any device, sort it, edit it by hand, or add a column. The app keeps a
copy on the device as well, which is what makes capture instant and lets it
work with no signal — anything that can't be sent is queued and retried.

If you never connect a sheet, the app still works exactly as before: everything
stays on the device, with CSV/JSON export and import.

**Rules of the road:** the sheet is the source of truth. On open, the app sends
anything queued and then re-reads the sheet, so a row you edited by hand wins.
It will not pull while local changes are still unsent, so nothing is quietly
discarded.

### Connecting the sheet

1. Open your Cellar spreadsheet, then **Extensions → Apps Script**.
2. Delete the placeholder code and paste in [`sheet/Code.gs`](sheet/Code.gs).
3. Change `SECRET` at the top to any random string. Save.
4. **Deploy → New deployment → Web app**, with **Execute as: Me** and
   **Who has access: Anyone**. Authorize it — Google shows an "unverified app"
   warning for your own script, so click Advanced and continue.
5. Copy the `/exec` URL.
6. In the app: Settings → paste the URL and the same secret → **Test connection**.

"Anyone" means anyone holding that URL can call it, which is why every request
carries the secret. Keep the URL and secret out of public places — they live in
the app's settings on your phone, never in this repo.

## Reading labels: the API key lives in your sheet's script

Reading labels uses the Anthropic API (a fraction of a cent per bottle with
the default Haiku model). The key is kept in the Google Sheet's Apps Script,
not on your phone, so a new device only needs the sheet URL and secret.

1. Get a key at https://platform.claude.com/settings/keys. Setting a monthly
   spend limit on its workspace is worth the minute it takes.
2. In the Apps Script editor: **Project Settings** (gear) → **Script
   Properties** → **Add script property**: `ANTHROPIC_API_KEY` = your key.
3. Back in **Editor**, choose `checkLabelKey` in the function menu and click
   **Run**. Google asks for permission to "connect to an external service";
   allow it. The log should say the key works. (Listing models is free.)
4. **Deploy → Manage deployments** → pencil → **Version: New version** →
   **Deploy**. The `/exec` URL doesn't change.
5. In the app, Settings → **Test connection** should say label reading goes
   through the sheet. Clear the API key field on your phone if one is there.

The script only passes on what a label read looks like: one or two photos, a
Haiku or Sonnet model, a short reply. It also stops at 150 reads a day
(`DAILY_LABEL_LIMIT` in the script), so a leaked secret can't run up a bill.

**No sheet?** Paste a key into the app's Settings instead. It's stored only on
that device and sent straight to Anthropic. A key on the device is also the
fallback while the script hasn't been given one.

## Run it

It's plain static files — any static host works.

**Locally:**
```
python3 -m http.server 8000
# then open http://localhost:8000
```

**On your phone (recommended): GitHub Pages.** Every push to `main` is tested
and then deployed by `.github/workflows/pages.yml`. In the repo's Settings →
Pages, set **Source** to **GitHub Actions** so that workflow is the only thing
publishing the site. Open the Pages URL in Safari → Share → **Add to Home
Screen**.

> Note: the API call needs HTTPS (or localhost). GitHub Pages is HTTPS, so
> it works out of the box.

## Adding or changing fields

All fields are defined in one array at the top of `app.js` (`FIELDS`). Add a
line there and it shows up in the form, the list, and the CSV automatically.
Set `fromLabel: true` if the label reader should try to fill it.

## Tests

A handful of browser tests cover the parts that have actually broken: sheet
sync, CSV import, and filling the form from a label read. The Google Sheet and
the Anthropic API are faked, so the tests need no keys and cost nothing.

```
npm install
npx playwright install chromium
npm test
```

GitHub Actions runs them on every pull request and before every deploy; a
push to `main` that fails them doesn't go live.

## Files

- `index.html` / `styles.css` / `app.js` — the app
- `manifest.webmanifest` / `sw.js` / `icons/` — PWA (installable, offline shell)
- `sheet/Code.gs` — the Apps Script that stores the catalog in your Google Sheet and reads labels with the key it holds
- `tests/` — browser tests (`npm test`)
