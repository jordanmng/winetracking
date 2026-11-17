// Tests for sheet/Code.gs itself, run against tests/fake-google.js.
const { test, expect } = require("@playwright/test");
const { FakeTab, loadScript } = require("./fake-google");

const HEAD = ["id", "date_added", "name", "abv", "notes", "updated_at"];

test("refuses to run until SECRET is changed, and rejects a wrong secret", () => {
  const tab = new FakeTab([HEAD]);
  expect(loadScript([tab], null)("ping").error).toMatch(/Set SECRET/);
  expect(loadScript([tab], "something-else")("ping").error).toBe("Bad secret");
});

test("an empty spreadsheet gets the header row on first use", () => {
  const tab = new FakeTab();
  expect(loadScript([tab])("ping")).toEqual({ ok: true, count: 0 });
  expect(tab.shown()[0].slice(0, 3)).toEqual(["id", "date_added", "name"]);
});

test("values are stored as typed: 13.5% stays 13.5%, =text is not a formula", () => {
  const tab = new FakeTab([HEAD]);
  const call = loadScript([tab]);
  call("upsert", { bottle: { id: "a", name: "=HYPERLINK(1)", abv: "13.5%", notes: "007" } });
  expect(tab.shown()[1]).toEqual(["a", "", "=HYPERLINK(1)", "13.5%", "007"]);
  expect(call("list").bottles[0]).toMatchObject({ name: "=HYPERLINK(1)", abv: "13.5%", notes: "007" });
});

test("upsert updates the matching row and delete removes it", () => {
  const tab = new FakeTab([HEAD, ["a", "", "Barolo"], ["b", "", "Rioja"]]);
  const call = loadScript([tab]);
  expect(call("upsert", { bottle: { id: "b", name: "Rioja Reserva" } })).toEqual({ ok: true, updated: true });
  expect(call("delete", { id: "a" })).toEqual({ ok: true, removed: true });
  expect(tab.shown().slice(1).map((r) => r.slice(0, 3))).toEqual([["b", "", "Rioja Reserva"]]);
});

test("a row typed into the sheet with no id is given one", () => {
  const tab = new FakeTab([HEAD, ["a", "", "Barolo"], ["", "", "Typed by hand"]]);
  const call = loadScript([tab]);
  const [, typed] = call("list").bottles;
  expect(typed.id).toMatch(/^s[0-9a-f]{11}$/);
  expect(tab.shown()[2][0]).toBe(typed.id);
  expect(call("list").bottles[1].id).toBe(typed.id);   // stable from then on
});

test("columns you add, move or leave unnamed are left alone", () => {
  // "drink_by" and an unnamed scratch column added by hand; id moved off column A.
  const tab = new FakeTab([
    ["name", "", "drink_by", "id", "total", "notes"],
    ["Barolo", "scratch", "2030", "a", "=SUM(1)", "old note"],
  ]);
  const call = loadScript([tab]);
  call("upsert", { bottle: { id: "a", name: "Barolo Riserva", notes: "new note" } });
  expect(tab.shown()[1]).toEqual(["Barolo Riserva", "scratch", "2030", "a", "#computed", "new note"]);
  expect(tab.getRange(2, 5).getFormulas()[0][0]).toBe("=SUM(1)");

  call("upsert", { bottle: { id: "b", name: "Rioja", notes: "" } });
  expect(tab.shown()[2]).toEqual(["Rioja", "", "", "b", "", ""]);
  expect(call("list").bottles.map((b) => b.id)).toEqual(["a", "b"]);
});

test("the catalog tab is found by its header, wherever the tab sits", () => {
  const notes = new FakeTab([["Shopping list"], ["corkscrew"]]);
  const catalog = new FakeTab([HEAD, ["a", "", "Barolo"]]);
  expect(loadScript([notes, catalog])("list").bottles).toHaveLength(1);
  expect(loadScript([notes])("list").error).toMatch(/No tab has an "id" column/);
});
