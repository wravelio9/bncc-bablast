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

// Runs the real Code.gs against fake Google services.
function fakeGoogle({ table, onSend = () => {}, locked = false }) {
  const props = {};
  const sent = [];
  const sheet = {
    getSheetId: () => 1,
    getDataRange: () => ({ getDisplayValues: () => table.map((r) => table[0].map((_, i) => String(r[i] ?? ""))) }),
    getRange: (row, col) => ({ setValue: (v) => { table[row - 1][col - 1] = v; } }),
  };
  const context = {
    console: { log() {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => [sheet] }), flush() {} },
    LockService: { getDocumentLock: () => ({ tryLock: () => !locked, releaseLock() {} }) },
    MailApp: { getRemainingDailyQuota: () => 100 },
    Session: { getActiveUser: () => ({ getEmail: () => "me@x.com" }) },
    PropertiesService: { getUserProperties: () => ({
      getProperty: (k) => props[k] ?? null,
      setProperty: (k, v) => { props[k] = v; },
      deleteProperty: (k) => { delete props[k]; },
    }) },
    ScriptApp: {
      getProjectTriggers: () => [],
      newTrigger: () => ({ timeBased: () => ({ at: () => ({ create() {} }) }) }),
    },
    GmailApp: {
      getDraft: () => ({ getMessage: () => ({ getBody: () => "<p>hi</p>", getSubject: () => "s", getAttachments: () => [] }) }),
      sendEmail: (to, subject, text) => { sent.push({ to, subject, text }); onSend(to, table); },
      createDraft(to, subject, text) {
        const self = this;
        return { send: () => { self.sendEmail(to, subject, text); return { getThread: () => ({ getId: () => "t-" + to }) }; } };
      },
    },
  };
  vm.createContext(context);
  vm.runInContext(src, context);
  return { context, props, sent };
}

const cfg = { sheetId: 1, emailCol: "email", template: "draft:d" };

test("status follows its contact when rows move during a merge", () => {
  const table = [["email"], ["a@x.com"], ["b@x.com"]];
  let moved = false;
  const { context, sent } = fakeGoogle({
    table,
    // A teammate inserts a row while the first email is going out.
    onSend: () => { if (!moved) { moved = true; table.splice(1, 0, ["new@x.com"]); } },
  });
  context.runMerge(cfg, "send");
  expect(sent.map((m) => m.to)).toEqual(["a@x.com", "b@x.com"]);
  expect(table.slice(1).map((r) => [r[0], r[1]])).toEqual([["new@x.com", undefined], ["a@x.com", "SENT"], ["b@x.com", "SENT"]]);
});

test("a scheduled run is retried when busy and reported when it fails", () => {
  const busy = fakeGoogle({ table: [["email"], ["a@x.com"]], locked: true });
  busy.props.schedule = JSON.stringify({ cfg, at: 0 });
  busy.context.runScheduled();
  expect(JSON.parse(busy.props.schedule).cfg).toEqual(cfg);

  const broken = fakeGoogle({ table: [["email"], ["a@x.com"]] });
  broken.props.schedule = JSON.stringify({ cfg: { ...cfg, emailCol: "nope" }, at: 0 });
  broken.context.runScheduled();
  expect(broken.sent).toHaveLength(1);
  expect(broken.sent[0].to).toBe("me@x.com");
  expect(broken.sent[0].text).toMatch(/GAGAL.*nope/);
});
