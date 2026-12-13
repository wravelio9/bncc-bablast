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
const { fillTemplate } = mod.exports;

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
