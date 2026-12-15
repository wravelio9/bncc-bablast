const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = fs.readFileSync(path.join(__dirname, "..", "Code.gs"), "utf-8");
const mod = { exports: {} };
vm.runInNewContext(src, { module: mod });
const { normalizePhone, waLink, selectPhoneRows: selectRows, locateRow, fillTemplate } = mod.exports;

test("normalizePhone handles Indonesian formats", () => {
  expect(normalizePhone("0812-3456-7890")).toBe("6281234567890");
  expect(normalizePhone("81234567890")).toBe("6281234567890");
  expect(normalizePhone("+62 812 3456 7890")).toBe("6281234567890");
  expect(normalizePhone("6281234567890")).toBe("6281234567890");
  expect(normalizePhone("12345")).toBe("");
  expect(normalizePhone("abc")).toBe("");
});

test("waLink encodes the message", () => {
  expect(waLink("628123", "Halo *Budi* & co\nbaris 2")).toBe("https://wa.me/628123?text=Halo%20*Budi*%20%26%20co%0Abaris%202");
});

test("selectRows skips opened/unsub, flags invalid and duplicates, applies filter", () => {
  const headers = ["hp", "tier", "status"];
  const rows = [
    ["0812345678901", "gold", ""],
    ["+62 812345678901", "gold", ""],
    ["123", "gold", ""],
    ["0813000000001", "gold", "OPENED"],
    ["0813000000002", "gold", "unsubscribed"],
    ["", "gold", ""],
    ["0813000000003", "silver", ""],
  ];
  const r = selectRows(headers, rows, "hp", false, { col: "tier", value: "Gold" });
  expect(r.jobs).toEqual([{ row: 0, phone: "62812345678901" }]);
  expect(r.duplicate).toEqual([1]);
  expect(r.invalid).toEqual([2]);
  expect(r.skippedSent).toBe(1);
  expect(r.skippedUnsub).toBe(1);
  expect(selectRows(headers, rows, "hp", true).jobs.map((j) => j.row)).toEqual([0, 3, 6]);
  expect(() => selectRows(headers, rows, "wa", false)).toThrow(/tidak ditemukan/);
});

test("locateRow follows a moved row, fillTemplate rejects unknown vars", () => {
  const rows = [["0811"], ["0812"]];
  expect(locateRow(rows, 0, -1, "0812", 0, false)).toBe(1);
  expect(locateRow(rows, 0, -1, "0812", 0, true)).toBe(-1);
  expect(fillTemplate("Hi {{ name }}", { name: "<A>" })).toBe("Hi <A>");
  expect(() => fillTemplate("{{ umur }}", {})).toThrow(/umur/);
});
