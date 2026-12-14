// Run: node --test sheets-addon/tests/code.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const src = fs.readFileSync(new URL("../Code.gs", import.meta.url), "utf-8");
const mod = { exports: {} };
vm.runInNewContext(src, { module: mod });
// JSON round-trip: objects from the vm realm fail strict deepEqual otherwise
const plain = (fn) => (...a) => JSON.parse(JSON.stringify(fn(...a)));
const selectRows = plain(mod.exports.selectRows);
const extractDataImages = plain(mod.exports.extractDataImages);
const driveIds = plain(mod.exports.driveIds);
const { fillTemplate, htmlToText } = mod.exports;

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
  assert.deepEqual(r.jobs, [0, 6]);
  assert.deepEqual(r.duplicate, [1]);
  assert.deepEqual(r.invalid, [2]);
  assert.equal(r.skippedSent, 1);
  assert.equal(r.skippedUnsub, 1);
  assert.deepEqual(selectRows(headers, rows, "email", true).jobs, [0, 3, 6]);
  assert.throws(() => selectRows(headers, rows, "mail", false), /tidak ditemukan/);
});

test("fillTemplate replaces vars, escapes HTML, rejects unknown", () => {
  const row = { name: "<Andi & Co>", "nama lengkap": "Andi" };
  assert.equal(fillTemplate("Hi {{name}}!", row, false), "Hi <Andi & Co>!");
  assert.equal(fillTemplate("<b>{{ name }}</b>", row, true), "<b>&lt;Andi &amp; Co&gt;</b>");
  assert.equal(fillTemplate("{{&nbsp;nama lengkap&nbsp;}}", row, true), "Andi");
  assert.throws(() => fillTemplate("{{ umur }}", row, false), /umur/);
});

test("selectRows applies filter and skips DRAFT unless resend", () => {
  const headers = ["email", "tier", "status"];
  const rows = [["a@x.com", "Gold", ""], ["b@x.com", "silver", ""], ["c@x.com", "gold", "DRAFT"]];
  const filter = { col: "tier", value: "gold" };
  assert.deepEqual(selectRows(headers, rows, "email", false, filter).jobs, [0]);
  assert.deepEqual(selectRows(headers, rows, "email", true, filter).jobs, [0, 2]);
  assert.throws(() => selectRows(headers, rows, "email", false, { col: "x" }), /filter/);
});

test("extractDataImages, htmlToText, driveIds", () => {
  const r = extractDataImages('<img src="data:image/png;base64,AAAA"><img src="https://x/y.png">');
  assert.equal(r.html, '<img src="cid:img0"><img src="https://x/y.png">');
  assert.deepEqual(r.images, [{ cid: "img0", type: "image/png", data: "AAAA" }]);
  assert.equal(htmlToText('<p>Hi &amp; bye</p><a href="https://x.com">link</a>'), "Hi & bye\nlink (https://x.com)");
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  assert.deepEqual(driveIds(`https://drive.google.com/file/d/${id}/view?usp=sharing\n\n${id}`), [id, id]);
  assert.deepEqual(driveIds(""), []);
  assert.throws(() => driveIds("bukan link"), /tidak valid/);
});

test("templateRow: update, rename, new, name clash", () => {
  const { templateRow } = mod.exports;
  const t = [{ row: 1, name: "A" }, { row: 2, name: "B" }];
  assert.equal(templateRow(t, "A", "A"), 1);
  assert.equal(templateRow(t, "C", "B"), 2);
  assert.equal(templateRow(t, "C", ""), 0);
  assert.throws(() => templateRow(t, "A", ""), /sudah dipakai/);
  assert.throws(() => templateRow(t, "A", "B"), /sudah dipakai/);
});
