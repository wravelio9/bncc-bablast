const fs = require("fs");
const path = require("path");
const vm = require("vm");

// Code.gs isn't a Node module, so evaluate it with a stub `module` to get the pure helpers.
const src = fs.readFileSync(path.join(__dirname, "..", "Code.gs"), "utf-8");
const mod = { exports: {} };
vm.runInNewContext(src, { module: mod });
const { selectRows, fillTemplate, extractDataImages, htmlToText, driveIds, templateRow } = mod.exports;

test("selectRows skips sent/unsub, flags invalid and duplicates", () => {
  const headers = ["email", "name", "status"];
  const rows = [
    ["a@x.com", "A", ""],
    ["A@x.com ", "A2", ""],
    ["bad", "B", ""],
    ["c@x.com", "C", "SENT"],
    ["d@x.com", "D", "unsubscribed"],
    ["", "E", ""],
    ["f@x.com", "F", "FAILED: x"],
  ];
  const r = selectRows(headers, rows, "email", false);
  expect(r.jobs).toEqual([0, 6]);
  expect(r.duplicate).toEqual([1]);
  expect(r.invalid).toEqual([2]);
  expect(r.skippedSent).toBe(1);
  expect(r.skippedUnsub).toBe(1);
  expect(selectRows(headers, rows, "email", true).jobs).toEqual([0, 3, 6]);
  expect(() => selectRows(headers, rows, "mail", false)).toThrow(/tidak ditemukan/);
});

test("fillTemplate replaces vars, escapes HTML, rejects unknown", () => {
  const row = { name: "<Andi & Co>", "nama lengkap": "Andi" };
  expect(fillTemplate("Hi {{name}}!", row, false)).toBe("Hi <Andi & Co>!");
  expect(fillTemplate("<b>{{ name }}</b>", row, true)).toBe("<b>&lt;Andi &amp; Co&gt;</b>");
  expect(fillTemplate("{{&nbsp;nama lengkap&nbsp;}}", row, true)).toBe("Andi");
  expect(() => fillTemplate("{{ umur }}", row, false)).toThrow(/umur/);
});

test("selectRows applies filter and skips DRAFT unless resend", () => {
  const headers = ["email", "tier", "status"];
  const rows = [["a@x.com", "Gold", ""], ["b@x.com", "silver", ""], ["c@x.com", "gold", "DRAFT"]];
  const filter = { col: "tier", value: "gold" };
  expect(selectRows(headers, rows, "email", false, filter).jobs).toEqual([0]);
  expect(selectRows(headers, rows, "email", true, filter).jobs).toEqual([0, 2]);
  expect(() => selectRows(headers, rows, "email", false, { col: "x" })).toThrow(/filter/);
});

test("extractDataImages, htmlToText, driveIds", () => {
  const r = extractDataImages('<img src="data:image/png;base64,AAAA"><img src="https://x/y.png">');
  expect(r.html).toBe('<img src="cid:img0"><img src="https://x/y.png">');
  expect(r.images).toEqual([{ cid: "img0", type: "image/png", data: "AAAA" }]);
  expect(htmlToText('<p>Hi &amp; bye</p><a href="https://x.com">link</a>')).toBe("Hi & bye\nlink (https://x.com)");
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  expect(driveIds(`https://drive.google.com/file/d/${id}/view?usp=sharing\n\n${id}`)).toEqual([id, id]);
  expect(driveIds("")).toEqual([]);
  expect(() => driveIds("bukan link")).toThrow(/tidak valid/);
});

test("templateRow: update, rename, new, name clash", () => {
  const t = [{ row: 1, name: "A" }, { row: 2, name: "B" }];
  expect(templateRow(t, "A", "A")).toBe(1);
  expect(templateRow(t, "C", "B")).toBe(2);
  expect(templateRow(t, "C", "")).toBe(0);
  expect(() => templateRow(t, "A", "")).toThrow(/sudah dipakai/);
  expect(() => templateRow(t, "A", "B")).toThrow(/sudah dipakai/);
});
