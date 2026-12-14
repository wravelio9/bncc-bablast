/**
 * Bablast: mail merge untuk Google Sheets.
 * Template = dibuat di dialog (disimpan di tab tersembunyi) atau draft Gmail.
 * Placeholder {{ nama_kolom }} di subject/isi/Cc/Bcc diganti nilai kolom tiap baris.
 */

var STATUS_COL = "status";
var SENT_AT_COL = "sent_at";
var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
var TEMPLATE_SHEET = "_bablast_templates";
var MAX_ATTACHMENT_BYTES = 24 * 1024 * 1024;
// Apps Script stops a run at 6 minutes; stop early and continue later.
var MAX_RUN_MS = 5 * 60 * 1000;

function onOpen() {
  SpreadsheetApp.getUi().createMenu("BABLAST!!").addItem("Buka", "showDialog").addToUi();
}

function showDialog() {
  var name = SpreadsheetApp.getActiveSheet().getName();
  SpreadsheetApp.getUi().showModalDialog(
    HtmlService.createHtmlOutputFromFile("Sidebar").setWidth(1100).setHeight(700),
    "Bablast: Mail Merge dari '" + name + "'",
  );
}

// ---------- dipanggil dari dialog ----------

function getInitData() {
  var sheet = SpreadsheetApp.getActiveSheet();
  if (sheet.getName() === TEMPLATE_SHEET) throw new Error("Pindah ke tab berisi kontak dulu.");
  var lastCol = sheet.getLastColumn();
  var headers = lastCol ? sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0] : [];
  var me = Session.getActiveUser().getEmail();
  var saved = PropertiesService.getDocumentProperties().getProperty("cfg_" + sheet.getSheetId());
  var schedule = PropertiesService.getUserProperties().getProperty("schedule");
  return {
    sheetId: sheet.getSheetId(),
    headers: headers.map(function (h) { return h.trim(); }).filter(String),
    accounts: [me].concat(GmailApp.getAliases()),
    templates: listTemplates_(),
    saved: saved ? JSON.parse(saved) : null,
    scheduledAt: schedule ? JSON.parse(schedule).at : null,
    quota: MailApp.getRemainingDailyQuota(),
  };
}

function saveConfig(cfg) {
  PropertiesService.getDocumentProperties().setProperty("cfg_" + cfg.sheetId, JSON.stringify(cfg));
}

function resetConfig(sheetId) {
  PropertiesService.getDocumentProperties().deleteProperty("cfg_" + sheetId);
}

function getTemplateHtml(name) {
  var found = findTemplate_(name);
  if (!found) throw new Error("Template '" + name + "' tidak ditemukan.");
  return found.html;
}

/** oldName = template yang sedang diedit; kosong = template baru. */
function saveTemplate(name, html, oldName) {
  name = String(name || "").trim();
  if (!name) throw new Error("Nama template wajib diisi.");
  var sheet = templateSheet_();
  // A cell holds 50k chars; the "|" prefix stops a chunk starting with "=" becoming a formula.
  var cells = ["|" + name];
  for (var i = 0; i < html.length; i += 45000) cells.push("|" + html.slice(i, i + 45000));
  // Checked before clearing, so a too-large save never wipes the old version.
  if (cells.length > sheet.getMaxColumns()) throw new Error("Template terlalu besar. Pakai gambar dari URL.");
  var row = templateRow(templateRows_(), name, oldName) || sheet.getLastRow() + 1;
  if (row <= sheet.getLastRow()) sheet.getRange(row, 1, 1, sheet.getMaxColumns()).clearContent();
  sheet.getRange(row, 1, 1, cells.length).setValues([cells]);
  return listTemplates_();
}

function deleteTemplate(name) {
  var found = findTemplate_(name);
  if (!found) throw new Error("Template '" + name + "' tidak ditemukan.");
  templateSheet_().deleteRow(found.row);
  return listTemplates_();
}

/** mode: "send" | "draft" */
function runMerge(cfg, mode) {
  var lock = LockService.getDocumentLock();
  // Stops a manual run and a scheduled run from emailing the same rows twice.
  if (!lock.tryLock(0)) throw new Error("Merge lain sedang berjalan. Coba lagi sebentar.");
  try {
    return merge_(cfg, mode);
  } finally {
    lock.releaseLock();
  }
}

/** Kirim 1 email contoh (baris pertama yang lolos) ke alamat sendiri, tanpa Cc/Bcc. */
function sendTest(cfg) {
  var data = readSheet_(sheetById_(cfg.sheetId));
  var sel = selectRows(data.headers, data.rows, cfg.emailCol, true, cfg.filter);
  if (!sel.jobs.length) throw new Error("Tidak ada baris dengan email valid.");
  var me = Session.getActiveUser().getEmail();
  var mail = buildMail_(prepare_(cfg), rowObject_(data.headers, data.rows[sel.jobs[0]]), cfg);
  delete mail.options.cc;
  delete mail.options.bcc;
  GmailApp.sendEmail(me, mail.subject, mail.text, mail.options);
  return "Email tes terkirim ke " + me;
}

function scheduleMerge(cfg, at) {
  if (!(at > Date.now())) throw new Error("Pilih waktu di masa depan.");
  prepare_(cfg); // fails now rather than silently at send time
  var data = readSheet_(sheetById_(cfg.sheetId));
  selectRows(data.headers, data.rows, cfg.emailCol, cfg.resend, cfg.filter);
  cancelSchedule();
  setSchedule_(cfg, at);
  return "Terjadwal: " + new Date(at).toLocaleString("id-ID");
}

function cancelSchedule() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "runScheduled") ScriptApp.deleteTrigger(t);
  });
  PropertiesService.getUserProperties().deleteProperty("schedule");
}

/** Dipanggil trigger waktu. */
function runScheduled() {
  var stored = PropertiesService.getUserProperties().getProperty("schedule");
  if (!stored) return;
  var cfg = JSON.parse(stored).cfg;
  cancelSchedule();
  var result = runMerge(cfg, "send");
  console.log(JSON.stringify(result));
  // Only auto-continue without "resend", otherwise it would loop over SENT rows forever.
  if (result.timedOut && !cfg.resend) setSchedule_(cfg, Date.now() + 60 * 1000);
}

// ---------- pure helpers (dites di tests/code.test.mjs) ----------

/** Baris yang ditimpa (0 = baris baru). Menolak nama yang dipakai template lain. */
function templateRow(templates, name, oldName) {
  var byName = function (n) { return templates.filter(function (t) { return t.name === n; })[0]; };
  if (name !== oldName && byName(name)) throw new Error("Nama '" + name + "' sudah dipakai template lain.");
  var old = oldName ? byName(oldName) : null;
  return old ? old.row : 0;
}

/** Pilih baris yang akan diproses. rows = data tanpa header; filter = {col, value} opsional. */
function selectRows(headers, rows, emailCol, resend, filter) {
  var emailIdx = headers.indexOf(emailCol);
  if (emailIdx < 0) throw new Error("Kolom '" + emailCol + "' tidak ditemukan.");
  var filterIdx = filter && filter.col ? headers.indexOf(filter.col) : -1;
  if (filter && filter.col && filterIdx < 0) throw new Error("Kolom filter '" + filter.col + "' tidak ditemukan.");
  var statusIdx = headers.indexOf(STATUS_COL);
  var seen = {};
  var out = { jobs: [], invalid: [], duplicate: [], skippedSent: 0, skippedUnsub: 0 };
  rows.forEach(function (r, i) {
    var email = String(r[emailIdx] || "").trim().toLowerCase();
    var status = statusIdx < 0 ? "" : String(r[statusIdx] || "").trim().toUpperCase();
    if (!email) return;
    if (filterIdx >= 0 && String(r[filterIdx] || "").trim().toLowerCase() !== String(filter.value || "").trim().toLowerCase()) return;
    if (status === "UNSUBSCRIBED") { out.skippedUnsub++; return; }
    if ((status === "SENT" || status === "DRAFT") && !resend) { out.skippedSent++; return; }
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
    if (!Object.prototype.hasOwnProperty.call(row, key)) {
      throw new Error("Variabel {{ " + key + " }} tidak ada di kolom sheet.");
    }
    var v = String(row[key]);
    return escapeHtml
      ? v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
      : v;
  });
}

/** Gmail membuang gambar data:, jadi ubah jadi cid: (gambar inline). */
function extractDataImages(html) {
  var images = [];
  var out = html.replace(/src="data:(image\/[\w.+-]+);base64,([^"]+)"/g, function (_, type, data) {
    var cid = "img" + images.length;
    images.push({ cid: cid, type: type, data: data });
    return 'src="cid:' + cid + '"';
  });
  return { html: out, images: images };
}

function htmlToText(html) {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** ID file Drive dari daftar link/ID (dipisah baris atau koma). */
function driveIds(text) {
  return String(text || "").split(/[\n,]+/).map(function (s) { return s.trim(); }).filter(String)
    .map(function (s) {
      var m = s.match(/[-\w]{25,}/);
      if (!m) throw new Error("Link Drive tidak valid: " + s);
      return m[0];
    });
}

// ---------- Apps Script I/O ----------

function merge_(cfg, mode) {
  var started = Date.now();
  var draft = mode === "draft";
  var sheet = sheetById_(cfg.sheetId);
  var data = readSheet_(sheet);
  var sel = selectRows(data.headers, data.rows, cfg.emailCol, cfg.resend, cfg.filter);
  var tpl = prepare_(cfg);
  var statusCol = ensureColumn_(sheet, data.headers, STATUS_COL) + 1;
  var sentAtCol = ensureColumn_(sheet, data.headers, SENT_AT_COL) + 1;

  sel.invalid.forEach(function (i) { sheet.getRange(i + 2, statusCol).setValue("INVALID_EMAIL"); });
  sel.duplicate.forEach(function (i) { sheet.getRange(i + 2, statusCol).setValue("DUPLICATE"); });

  var ok = 0, fail = 0, k = 0, timedOut = false, errors = [];
  for (; k < sel.jobs.length; k++) {
    if (Date.now() - started > MAX_RUN_MS) { timedOut = true; break; }
    if (!draft && MailApp.getRemainingDailyQuota() < 1) break;
    var i = sel.jobs[k];
    var row = rowObject_(data.headers, data.rows[i]);
    try {
      var mail = buildMail_(tpl, row, cfg);
      var to = row[cfg.emailCol].trim();
      if (draft) GmailApp.createDraft(to, mail.subject, mail.text, mail.options);
      else GmailApp.sendEmail(to, mail.subject, mail.text, mail.options);
      sheet.getRange(i + 2, statusCol).setValue(draft ? "DRAFT" : "SENT");
      if (!draft) sheet.getRange(i + 2, sentAtCol).setValue(new Date());
      ok++;
    } catch (err) {
      sheet.getRange(i + 2, statusCol).setValue("FAILED: " + err.message);
      errors.push("Baris " + (i + 2) + ": " + err.message);
      fail++;
    }
    SpreadsheetApp.flush();
  }
  return { ok: ok, fail: fail, remaining: sel.jobs.length - k, timedOut: timedOut, errors: errors.slice(0, 5) };
}

/** Muat template + lampiran sekali untuk semua baris. */
function prepare_(cfg) {
  if (!cfg.template) throw new Error("Pilih Body Template dulu.");
  var tpl;
  if (cfg.template.indexOf("draft:") === 0) {
    tpl = loadDraft_(cfg.template.slice(6));
  } else {
    var extracted = extractDataImages(getTemplateHtml(cfg.template.slice(6)));
    var inline = {};
    extracted.images.forEach(function (img) {
      inline[img.cid] = Utilities.newBlob(Utilities.base64Decode(img.data), img.type, img.cid);
    });
    tpl = { subject: "", html: extracted.html, attachments: [], inlineImages: inline };
  }
  var size = 0;
  driveIds(cfg.attachments).forEach(function (id) {
    var blob = DriveApp.getFileById(id).getBlob();
    size += blob.getBytes().length;
    tpl.attachments.push(blob);
  });
  if (size > MAX_ATTACHMENT_BYTES) throw new Error("Total lampiran maksimal 24 MB.");
  if (!(cfg.subject || tpl.subject)) throw new Error("Subject wajib diisi.");
  return tpl;
}

function buildMail_(tpl, row, cfg) {
  var html = fillTemplate(tpl.html, row, true);
  var options = { htmlBody: html, attachments: tpl.attachments, inlineImages: tpl.inlineImages };
  if (cfg.fromName) options.name = cfg.fromName;
  if (cfg.from && cfg.from !== Session.getActiveUser().getEmail()) options.from = cfg.from;
  ["replyTo", "cc", "bcc"].forEach(function (k) {
    if (cfg[k]) options[k] = fillTemplate(cfg[k], row, false);
  });
  return {
    subject: fillTemplate(cfg.subject || tpl.subject, row, false),
    text: htmlToText(html),
    options: options,
  };
}

function loadDraft_(draftId) {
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
    attachments: msg.getAttachments({ includeInlineImages: false }),
    inlineImages: inlineImages,
  };
}

function templateSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(TEMPLATE_SHEET);
  if (!sheet) {
    var active = ss.getActiveSheet();
    sheet = ss.insertSheet(TEMPLATE_SHEET);
    sheet.hideSheet();
    ss.setActiveSheet(active);
  }
  return sheet;
}

function templateRows_() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TEMPLATE_SHEET);
  if (!sheet || !sheet.getLastRow()) return [];
  return sheet.getDataRange().getValues().map(function (r, i) {
    return {
      row: i + 1,
      name: String(r[0]).slice(1),
      html: r.slice(1).map(function (c) { return String(c).slice(1); }).join(""),
    };
  });
}

function findTemplate_(name) {
  return templateRows_().filter(function (t) { return t.name === name; })[0];
}

function listTemplates_() {
  var saved = templateRows_().filter(function (t) { return t.name; })
    .map(function (t) { return { value: "saved:" + t.name, label: t.name }; });
  var drafts = GmailApp.getDrafts().map(function (d) {
    return { value: "draft:" + d.getId(), label: d.getMessage().getSubject() || "(tanpa subject)" };
  });
  return { saved: saved, drafts: drafts };
}

function sheetById_(id) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()
    .filter(function (s) { return s.getSheetId() === id; })[0];
  if (!sheet) throw new Error("Tab kontak tidak ditemukan.");
  return sheet;
}

function readSheet_(sheet) {
  var values = sheet.getDataRange().getDisplayValues();
  if (values.length < 2) throw new Error("Sheet kosong: baris 1 harus header, data mulai baris 2.");
  return { headers: values[0].map(function (h) { return h.trim(); }), rows: values.slice(1) };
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

function setSchedule_(cfg, at) {
  PropertiesService.getUserProperties().setProperty("schedule", JSON.stringify({ cfg: cfg, at: at }));
  ScriptApp.newTrigger("runScheduled").timeBased().at(new Date(at)).create();
}

if (typeof module !== "undefined") {
  module.exports = {
    templateRow: templateRow, selectRows: selectRows, fillTemplate: fillTemplate, extractDataImages: extractDataImages,
    htmlToText: htmlToText, driveIds: driveIds,
  };
}
