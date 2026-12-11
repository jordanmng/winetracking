// Where a label read goes: through the sheet's script when it holds the key,
// straight to Anthropic with a key saved on the device otherwise.
const { test, expect } = require("@playwright/test");
const { fakeSheet, fakeClaude, openApp } = require("./helpers");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64");

async function snap(page) {
  await page.setInputFiles("#camera-input", { name: "front.png", mimeType: "image/png", buffer: PNG });
  await page.click("#back-skip");
}

test("with the sheet connected and no key on the phone, the label is read through the sheet", async ({ page }) => {
  const sheet = await fakeSheet(page);
  sheet.label = { producer: "Giacomo Conterno", vintage: "2016" };
  const direct = await fakeClaude(page, {});
  await openApp(page, { sheet: true });

  await snap(page);
  await expect(page.locator("#f-producer")).toHaveValue("Giacomo Conterno");
  expect(direct).toHaveLength(0);
  expect(sheet.labelRequests).toHaveLength(1);
  const req = sheet.labelRequests[0];
  expect(req.secret).toBe("s3cret");
  expect(req.model).toMatch(/^claude-haiku/);
  expect(req.content.filter((c) => c.type === "image")).toHaveLength(1);
  expect(JSON.stringify(req)).not.toContain("x-api-key");
});

test("a key on the phone is the fallback while the script has none", async ({ page }) => {
  const sheet = await fakeSheet(page);
  const direct = await fakeClaude(page, { name: "Riserva" });
  await openApp(page, { sheet: true, apiKey: "sk-test" });

  await snap(page);
  await expect(page.locator("#f-name")).toHaveValue("Riserva");
  expect(sheet.labelRequests).toHaveLength(1);
  expect(direct).toHaveLength(1);
});

test("an older script with no key on the phone gives a message saying to update it", async ({ page }) => {
  const sheet = await fakeSheet(page);
  sheet.label = "old";
  await openApp(page, { sheet: true });
  await snap(page);
  await expect(page.locator("#extract-status")).toContainText("older copy");
});

test("Test connection says whether the sheet reads labels", async ({ page }) => {
  await page.route("https://script.google.com/**", (route) =>
    route.fulfill({ json: { ok: true, count: 3, labels: true } }));
  await openApp(page, { sheet: true });
  await page.click("#btn-settings");
  await page.click("#sheet-test");
  await expect(page.locator("#sheet-result")).toContainText("no API key is needed here");
});
