const { test, expect } = require("@playwright/test");
const { SHEET_URL, fakeSheet, openApp, local, pending } = require("./helpers");

const bottle = (id, name, extra = {}) =>
  ({ id, name, date_added: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:00:00Z", ...extra });

test("connecting a sheet sends up the bottles already on the phone", async ({ page }) => {
  const sheet = await fakeSheet(page);
  await openApp(page, { bottles: [bottle("a", "Barolo"), bottle("b", "Rioja")] });

  await page.click("#btn-settings");
  await page.fill("#set-sheeturl", SHEET_URL);
  await page.fill("#set-sheetsecret", "s3cret");
  await page.click("#settings-save");
  await page.evaluate(() => syncNow(true));

  expect([...sheet.rows.keys()].sort()).toEqual(["a", "b"]);
  expect((await local(page)).map((b) => b.name).sort()).toEqual(["Barolo", "Rioja"]);
});

test("a row edited by hand in the sheet wins on the next open", async ({ page }) => {
  await fakeSheet(page, [bottle("a", "Barolo 2019 (fixed in sheet)")]);
  await openApp(page, { bottles: [bottle("a", "Barolo")], sheet: true });
  await page.evaluate(() => syncNow(true));

  expect((await local(page))[0].name).toBe("Barolo 2019 (fixed in sheet)");
  await expect(page.locator(".bc-name")).toHaveText("Barolo 2019 (fixed in sheet)");
});

test("deleting a bottle removes its row from the sheet", async ({ page }) => {
  const sheet = await fakeSheet(page, [bottle("a", "Barolo"), bottle("b", "Rioja")]);
  await openApp(page, { bottles: [bottle("a", "Barolo"), bottle("b", "Rioja")], sheet: true });
  await page.evaluate(() => syncNow(true));

  page.once("dialog", (d) => d.accept());
  await page.locator(".bottle-card", { hasText: "Rioja" }).click();
  await page.click("#edit-delete");
  await expect.poll(() => [...sheet.rows.keys()]).toEqual(["a"]);
  await expect.poll(() => pending(page)).toEqual({});
});

// Regression: this edit used to be replaced by the sheet's older copy, and
// that older copy was then pushed back up.
test("an edit made offline while a sync is running is kept", async ({ page }) => {
  const sheet = await fakeSheet(page, [bottle("a", "Barolo")]);
  await openApp(page, { bottles: [bottle("a", "Barolo")], sheet: true });
  await page.evaluate(() => syncNow(true));

  sheet.listDelay = 800;
  const sync = page.evaluate(() => syncNow(true));
  sheet.offline = true;
  await page.waitForTimeout(200);             // the pull is now in flight
  await page.locator(".bottle-card").click();
  await page.fill("#f-name", "Barolo Riserva");
  await page.click("#edit-save");
  await sync;

  expect((await local(page))[0].name).toBe("Barolo Riserva");
  expect(await pending(page)).toEqual({ a: "upsert" });

  sheet.offline = false;                      // signal comes back
  sheet.listDelay = 0;
  await page.evaluate(() => syncNow(true));
  expect(sheet.rows.get("a").name).toBe("Barolo Riserva");
  expect((await local(page))[0].name).toBe("Barolo Riserva");
});

// Regression: imported changes to bottles already on the sheet were never
// sent, so the next sync put the sheet's older copies back.
test("an imported file reaches the sheet and survives the next sync", async ({ page }) => {
  const sheet = await fakeSheet(page, [bottle("a", "Barolo")]);
  await openApp(page, { bottles: [bottle("a", "Barolo")], sheet: true });
  await page.evaluate(() => syncNow(true));

  await page.click("#btn-settings");
  const csv = "id,name,vintage\na,Barolo,2019\n,Rioja,2018\n";
  await page.setInputFiles("#import-file", { name: "cellar.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect.poll(() => sheet.rows.size).toBe(2);
  expect(sheet.rows.get("a").vintage).toBe("2019");

  await page.evaluate(() => syncNow(true));
  expect((await local(page)).find((b) => b.id === "a").vintage).toBe("2019");
});

test("changes saved offline go up by themselves when the signal returns", async ({ page }) => {
  const sheet = await fakeSheet(page, [bottle("a", "Barolo")]);
  await openApp(page, { bottles: [bottle("a", "Barolo")], sheet: true });
  await page.evaluate(() => syncNow(true));

  sheet.offline = true;
  await page.locator(".bottle-card").click();
  await page.fill("#f-name", "Barolo Riserva");
  await page.click("#edit-save");
  await page.waitForFunction(() => flushing === null);   // the send has failed
  expect(await pending(page)).toEqual({ a: "upsert" });

  sheet.offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => sheet.rows.get("a").name).toBe("Barolo Riserva");
  await expect.poll(() => pending(page)).toEqual({});
});

test("saving a bottle that was deleted in the sheet says so instead of 'Updated'", async ({ page }) => {
  const sheet = await fakeSheet(page, [bottle("a", "Barolo")]);
  await openApp(page, { bottles: [bottle("a", "Barolo")], sheet: true });
  await page.evaluate(() => syncNow(true));

  await page.locator(".bottle-card").click();
  sheet.rows.delete("a");                     // someone deletes the row in the sheet
  await page.evaluate(() => syncNow(true));
  await page.click("#edit-save");
  await expect(page.locator("#toast")).toContainText("no longer exists");
  expect(await local(page)).toEqual([]);
  expect(sheet.rows.size).toBe(0);
});

test("a wrong secret is reported by Test connection", async ({ page }) => {
  await fakeSheet(page);
  await openApp(page);
  await page.click("#btn-settings");
  await page.fill("#set-sheeturl", SHEET_URL);
  await page.fill("#set-sheetsecret", "wrong");
  await page.click("#sheet-test");
  await expect(page.locator("#sheet-result")).toContainText("Bad secret");
});
