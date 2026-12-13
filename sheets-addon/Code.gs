/**
 * Email Blaster untuk Google Sheets.
 * Template = draft Gmail (subject, isi berformat, gambar inline, lampiran PDF).
 * Placeholder {{ nama_kolom }} di subject/isi diganti nilai kolom tiap baris.
 */

var STATUS_COL = "status";
var SENT_AT_COL = "sent_at";
var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
// Apps Script stops a run at 6 minutes; stop early and let the user continue.
var MAX_RUN_MS = 5 * 60 * 1000;

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Email Blaster")
    .addItem("Buka", "showSidebar")
    .addToUi();
}

function showSidebar() {
  SpreadsheetApp.getUi().showSidebar(
    HtmlService.createHtmlOutputFromFile("Sidebar").setTitle("Email Blaster"),
  );
}

/** Data awal sidebar: kolom sheet aktif, daftar draft, sisa kuota. */
function getInitData() {
  var sheet = SpreadsheetApp.getActiveSheet();
  var lastCol = sheet.getLastColumn();
  var headers = lastCol
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(String)
    : [];
  var drafts = GmailApp.getDrafts().map(function (d) {
    return { id: d.getId(), subject: d.getMessage().getSubject() || "(tanpa subject)" };
  });
  return {
    sheetName: sheet.getName(),
    headers: headers.filter(function (h) { return h.trim(); }),
    drafts: drafts,
    quota: MailApp.getRemainingDailyQuota(),
    me: Session.getActiveUser().getEmail(),
  };
}

/** Hitung baris yang akan dikirim tanpa mengirim apa pun. */
function checkRows(opts) {
  var data = readSheet_();
  var sel = selectRows(data.headers, data.rows, opts.emailCol, opts.resend);
  loadTemplate_(opts.draftId); // fails early if the draft is gone
  return {
    total: data.rows.length,
    eligible: sel.jobs.length,
    skippedSent: sel.skippedSent,
    skippedUnsub: sel.skippedUnsub,
    invalid: sel.invalid.length,
    duplicate: sel.duplicate.length,
    quota: MailApp.getRemainingDailyQuota(),
  };
}

/** Kirim 1 email contoh (baris pertama yang lolos) ke alamat sendiri. */
function sendTest(opts) {
  var data = readSheet_();
  var sel = selectRows(data.headers, data.rows, opts.emailCol, true);
  if (!sel.jobs.length) throw new Error("Tidak ada baris dengan email valid.");
  var tpl = loadTemplate_(opts.draftId);
  var me = Session.getActiveUser().getEmail();
  sendOne_(tpl, rowObject_(data.headers, data.rows[sel.jobs[0]]), me, opts.senderName);
  return "Email tes terkirim ke " + me;
}

/** Kirim ke semua baris yang lolos; tulis status ke sheet. */
function sendAll(opts) {
  var started = Date.now();
  var sheet = SpreadsheetApp.getActiveSheet();
  var data = readSheet_();
  var statusIdx = ensureColumn_(sheet, data.headers, STATUS_COL);
  var sentAtIdx = ensureColumn_(sheet, data.headers, SENT_AT_COL);
  var sel = selectRows(data.headers, data.rows, opts.emailCol, opts.resend);
  var tpl = loadTemplate_(opts.draftId);

  sel.invalid.forEach(function (i) { sheet.getRange(i + 2, statusIdx + 1).setValue("INVALID_EMAIL"); });
  sel.duplicate.forEach(function (i) { sheet.getRange(i + 2, statusIdx + 1).setValue("DUPLICATE"); });

  var quota = MailApp.getRemainingDailyQuota();
  var ok = 0, fail = 0, done = 0, errors = [];
  for (var k = 0; k < sel.jobs.length; k++) {
    if (Date.now() - started > MAX_RUN_MS || ok + fail >= quota) break;
    var i = sel.jobs[k];
    var row = rowObject_(data.headers, data.rows[i]);
    try {
      sendOne_(tpl, row, row[opts.emailCol].trim(), opts.senderName);
      sheet.getRange(i + 2, statusIdx + 1).setValue("SENT");
      sheet.getRange(i + 2, sentAtIdx + 1).setValue(new Date());
      ok++;
    } catch (err) {
      sheet.getRange(i + 2, statusIdx + 1).setValue("FAILED: " + err.message);
      errors.push("Baris " + (i + 2) + ": " + err.message);
      fail++;
    }
    done++;
    SpreadsheetApp.flush();
  }
  return { ok: ok, fail: fail, remaining: sel.jobs.length - done, errors: errors.slice(0, 5) };
}

// ---------- pure helpers (dites di tests/code.test.mjs) ----------

/** Pilih baris yang akan dikirim. rows = array data tanpa header. */
function selectRows(headers, rows, emailCol, resend) {
  var emailIdx = headers.indexOf(emailCol);
  if (emailIdx < 0) throw new Error("Kolom '" + emailCol + "' tidak ditemukan.");
  var statusIdx = headers.indexOf(STATUS_COL);
  var seen = {};
  var out = { jobs: [], invalid: [], duplicate: [], skippedSent: 0, skippedUnsub: 0 };
  rows.forEach(function (r, i) {
    var email = String(r[emailIdx] || "").trim().toLowerCase();
    var status = statusIdx < 0 ? "" : String(r[statusIdx] || "").trim().toUpperCase();
    if (!email) return;
    if (status === "UNSUBSCRIBED") { out.skippedUnsub++; return; }
    if (status === "SENT" && !resend) { out.skippedSent++; return; }
    if (!EMAIL_RE.test(email)) { out.invalid.push(i); return; }
    if (seen[email]) { out.duplicate.push(i); return; }
    seen[email] = true;
    out.jobs.push(i);
  });
  return out;
}

/** Ganti {{ kolom }}; escapeHtml=true untuk isi HTML. Kolom tak dikenal → error. */
function fillTemplate(text, row, escapeHtml) {
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, function (_, key) {
    key = key.replace(/&nbsp;/g, " ").trim();
    if (!(key in row)) throw new Error("Variabel {{ " + key + " }} tidak ada di kolom sheet.");
    var v = String(row[key]);
    return escapeHtml
      ? v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
      : v;
  });
}

// ---------- Apps Script I/O ----------

function readSheet_() {
  var values = SpreadsheetApp.getActiveSheet().getDataRange().getDisplayValues();
  if (values.length < 2) throw new Error("Sheet kosong: baris 1 harus header, data mulai baris 2.");
  return { headers: values[0].map(function (h) { return String(h).trim(); }), rows: values.slice(1) };
}

function rowObject_(headers, row) {
  var o = {};
  headers.forEach(function (h, i) { if (h) o[h] = row[i]; });
  return o;
}

function ensureColumn_(sheet, headers, name) {
  var idx = headers.indexOf(name);
  if (idx >= 0) return idx;
  headers.push(name);
  sheet.getRange(1, headers.length).setValue(name);
  return headers.length - 1;
}

function loadTemplate_(draftId) {
  if (!draftId) throw new Error("Pilih draft Gmail sebagai template.");
  var msg = GmailApp.getDraft(draftId).getMessage();
  var html = msg.getBody();
  // Map inline images (cid:) in the draft so they survive sending.
  var inline = {};
  msg.getAttachments({ includeInlineImages: true, includeAttachments: false })
    .forEach(function (a) { inline[a.getName()] = a; });
  var inlineImages = {};
  var re = /<img[^>]*?src="cid:([^"]+)"[^>]*?alt="([^"]*)"[^>]*>/g, m;
  while ((m = re.exec(html))) if (inline[m[2]]) inlineImages[m[1]] = inline[m[2]];
  return {
    subject: msg.getSubject(),
    html: html,
    text: msg.getPlainBody(),
    attachments: msg.getAttachments({ includeInlineImages: false }),
    inlineImages: inlineImages,
  };
}

function sendOne_(tpl, row, to, senderName) {
  GmailApp.sendEmail(to, fillTemplate(tpl.subject, row, false), fillTemplate(tpl.text, row, false), {
    htmlBody: fillTemplate(tpl.html, row, true),
    attachments: tpl.attachments,
    inlineImages: tpl.inlineImages,
    name: senderName || undefined,
  });
}

if (typeof module !== "undefined") module.exports = { selectRows: selectRows, fillTemplate: fillTemplate };
