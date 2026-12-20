// Jalankan: node --test tests/followup.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "Code.gs"), "utf-8");
const mod = { exports: {} };
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
vm.runInNewContext(src, { module: mod, Utilities: { base64Encode: b64, Charset: { UTF_8: "utf8" } } });
const { selectRows, selectFollowUps, threadState, buildReplyMime } = mod.exports;
// Arrays from the vm context have another prototype; compare as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v));

test("selectFollowUps takes only SENT rows with a thread id", () => {
  const headers = ["email", "tier", "status", "thread_id"];
  const rows = [
    ["a@x.com", "gold", "SENT", "t1"],
    ["b@x.com", "gold", "SENT", ""],
    ["c@x.com", "gold", "UNSUBSCRIBED", "t3"],
    ["d@x.com", "silver", "SENT", "t4"],
    ["e@x.com", "gold", "FOLLOWED_UP", "t5"],
  ];
  const r = selectFollowUps(headers, rows, "email", { col: "tier", value: "Gold" });
  assert.deepStrictEqual(plain(r), { jobs: [{ row: 0, threadId: "t1" }], noThread: 1 });
});

test("merge skips rows that were followed up, replied, or bounced", () => {
  const headers = ["email", "status"];
  const rows = [["a@x.com", "FOLLOWED_UP"], ["b@x.com", "REPLIED"], ["c@x.com", "BOUNCED"]];
  assert.deepStrictEqual(plain(selectRows(headers, rows, "email", false).jobs), []);
  assert.strictEqual(selectRows(headers, rows, "email", true).jobs.length, 3);
});

test("threadState decides whether a follow-up may go out", () => {
  const me = ["me@x.com", "alias@x.com"];
  const mine = { from: "Panitia <ME@x.com>" };
  assert.strictEqual(threadState([mine], me), "SEND");
  assert.strictEqual(threadState([mine, { from: "Andi <a@y.com>" }], me), "REPLIED");
  assert.strictEqual(threadState([mine, { from: "a@y.com", autoSubmitted: "auto-replied" }], me), "SEND");
  assert.strictEqual(threadState([mine, { from: "Mail Delivery <mailer-daemon@googlemail.com>", autoSubmitted: "auto-replied" }], me), "BOUNCED");
  assert.strictEqual(threadState([mine, { from: "alias@x.com" }], me), "FOLLOWED_UP");
  // An address that merely contains mine is someone else.
  assert.strictEqual(threadState([mine, { from: "notme@x.com" }], me), "REPLIED");
});

test("buildReplyMime threads the reply and cannot be header-injected", () => {
  const mime = buildReplyMime({
    from: "Panitia Événement <me@x.com>", to: "a@y.com", subject: "Re: Undangan ✉\r\nBcc: evil@z.com",
    messageId: "<abc@mail>", html: "<p>Halo é</p>",
  });
  const [head, body] = mime.split("\r\n\r\n");
  const lines = head.split("\r\n");
  assert.ok(lines.includes("In-Reply-To: <abc@mail>"));
  assert.ok(lines.includes("References: <abc@mail>"));
  assert.ok(lines.includes("To: a@y.com"));
  assert.ok(lines.includes("From: =?UTF-8?B?" + b64("Panitia Événement") + "?= <me@x.com>"));
  assert.ok(lines.includes("Subject: =?UTF-8?B?" + b64("Re: Undangan ✉ Bcc: evil@z.com") + "?="));
  assert.ok(!lines.some((l) => l.startsWith("Bcc:")));
  assert.strictEqual(Buffer.from(body, "base64").toString("utf8"), "<p>Halo é</p>");
});

test("runFollowUp replies once in the original thread, and not to someone who answered", () => {
  const table = [
    ["email", "name", "status", "thread_id"],
    ["a@y.com", "Ani", "SENT", "t1"],
    ["b@y.com", "Budi", "SENT", "t2"],
  ];
  const message = (from, over = {}) => ({
    isDraft: () => false, getFrom: () => from, getTo: () => "a@y.com", getSubject: () => "Undangan",
    getReplyTo: () => "", getDate: () => new Date(0), getHeader: (h) => (h === "Message-ID" ? "<m1>" : ""), ...over,
  });
  const threads = { t1: [message("me@x.com")], t2: [message("me@x.com"), message("b@y.com")] };
  const sent = [];
  const sheet = {
    getSheetId: () => 1,
    getDataRange: () => ({ getDisplayValues: () => table.map((r) => r.map(String)) }),
    getRange: (row, col) => ({ setValue: (v) => { table[row - 1][col - 1] = v; } }),
  };
  const context = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => [sheet], getSheetByName: () => ({ getLastRow: () => 1, getDataRange: () => ({ getValues: () => [["|ingat", "|<p>Halo {{ name }}</p>"]] }) }) }), flush() {} },
    LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Session: { getActiveUser: () => ({ getEmail: () => "me@x.com" }) },
    MailApp: { getRemainingDailyQuota: () => 10 },
    GmailApp: { getAliases: () => [], getThreadById: (id) => ({ getId: () => id, getMessages: () => threads[id] }) },
    Gmail: { Users: { Messages: { send: (body) => { sent.push(body); threads[body.threadId].push(message("me@x.com")); } } } },
    Utilities: { base64Encode: b64, base64EncodeWebSafe: (s) => s, Charset: { UTF_8: "utf8" } },
  };
  vm.createContext(context);
  vm.runInContext(src, context);
  const cfg = { sheetId: 1, emailCol: "email", followTemplate: "saved:ingat", followDays: "3" };

  const first = context.runFollowUp(cfg);
  assert.deepStrictEqual([first.ok, first.replied, first.fail], [1, 1, 0]);
  assert.strictEqual(sent[0].threadId, "t1");
  assert.ok(sent[0].raw.includes("Subject: Re: Undangan"));
  assert.ok(sent[0].raw.endsWith(b64("<p>Halo Ani</p>")));
  assert.deepStrictEqual([table[1][2], table[2][2]], ["FOLLOWED_UP", "REPLIED"]);

  assert.strictEqual(context.runFollowUp(cfg).ok, 0);
  table[1][2] = "SENT"; // status write lost: the thread itself still shows it was followed up
  assert.strictEqual(context.runFollowUp(cfg).ok, 0);
  assert.strictEqual(sent.length, 1);
});
