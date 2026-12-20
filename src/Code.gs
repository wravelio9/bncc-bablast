  /**
  * Bablast: mail merge untuk Google Sheets.
  * Template = dibuat di dialog (disimpan di tab tersembunyi) atau draft Gmail.
  * Placeholder {{ nama_kolom }} di subject/isi/Cc/Bcc diganti nilai kolom tiap baris.
  * Mode WhatsApp: Apps Script tidak bisa mengirim WA, jadi dibuat link wa.me per baris
  * (pesan sudah terisi); pengirim klik link lalu tekan Send di WhatsApp.
  */

  var STATUS_COL = "status";
  var SENT_AT_COL = "sent_at";
  var EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  var TEMPLATE_SHEET = "_bablast_templates";
  var BUSY_MSG = "Merge lain sedang berjalan. Coba lagi sebentar.";
  var MAX_ATTACHMENT_BYTES = 24 * 1024 * 1024;
  // Apps Script stops a run at 6 minutes; stop early and continue later.
  var MAX_RUN_MS = 5 * 60 * 1000;
  var OPENED = "OPENED";
  var COUNTRY_CODE = "62";

  function onOpen() {
    SpreadsheetApp.getUi().createMenu("BABLAST!!").addItem("Buka", "showDialog").addToUi();
  }

  function showDialog() {
    var name = SpreadsheetApp.getActiveSheet().getName();
    SpreadsheetApp.getUi().showModalDialog(
      HtmlService.createHtmlOutputFromFile("Sidebar").setWidth(1100).setHeight(700),
      "Bablast dari '" + name + "'",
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
    var last = PropertiesService.getUserProperties().getProperty("last");
    return {
      last: last ? JSON.parse(last) : null,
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

  /** Isian terakhir From Display Name & Subject, per pengguna. */
  function rememberLast(last) {
    PropertiesService.getUserProperties().setProperty("last", JSON.stringify(last));
  }

  function resetConfig(sheetId) {
    PropertiesService.getUserProperties().deleteProperty("last");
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

  /** WhatsApp: daftar link wa.me untuk baris yang lolos. Baris invalid/duplikat ditandai di Sheet. */
  function buildLinks(cfg) {
    if (!String(cfg.message || "").trim()) throw new Error("Pesan wajib diisi.");
    var sheet = sheetById_(cfg.sheetId);
    var data = readSheet_(sheet);
    var sel = selectPhoneRows(data.headers, data.rows, cfg.phoneCol, cfg.resend, cfg.filter);
    var phoneIdx = data.headers.indexOf(cfg.phoneCol);
    // Fill every message before touching the Sheet, so a bad {{ var }} changes nothing.
    var links = sel.jobs.map(function (job) {
      var text = fillTemplate(cfg.message, rowObject_(data.headers, data.rows[job.row]), false);
      return { row: job.row, raw: data.rows[job.row][phoneIdx], phone: job.phone, text: text, url: waLink(job.phone, text) };
    });
    if (sel.invalid.length || sel.duplicate.length) {
      ensureColumn_(sheet, data.headers, STATUS_COL);
      sel.invalid.forEach(function (i) { markRow_(sheet, cfg.phoneCol, data.rows[i][phoneIdx], i, "INVALID_PHONE", true); });
      sel.duplicate.forEach(function (i) { markRow_(sheet, cfg.phoneCol, data.rows[i][phoneIdx], i, "DUPLICATE", true); });
    }
    return { links: links, invalid: sel.invalid.length, duplicate: sel.duplicate.length, skippedSent: sel.skippedSent, skippedUnsub: sel.skippedUnsub };
  }

  /** WhatsApp: dipanggil saat link diklik. raw = isi sel nomor; hint = index baris saat daftar dibuat. */
  function markOpened(cfg, raw, hint) {
    var sheet = sheetById_(cfg.sheetId);
    var data = readSheet_(sheet);
    ensureColumn_(sheet, data.headers, STATUS_COL);
    ensureColumn_(sheet, data.headers, SENT_AT_COL);
    if (!markRow_(sheet, cfg.phoneCol, raw, hint, OPENED, false)) {
      throw new Error(raw + ": barisnya tidak ditemukan lagi untuk ditandai.");
    }
  }

  /** mode: "send" | "draft" */
  function runMerge(cfg, mode) {
    var lock = LockService.getDocumentLock();
    // Stops a manual run and a scheduled run from emailing the same rows twice.
    if (!lock.tryLock(0)) throw new Error(BUSY_MSG);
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
    var result;
    try {
      result = runMerge(cfg, "send");
    } catch (err) {
      if (err.message === BUSY_MSG) reschedule_(cfg, 5 * 60 * 1000);
      else notifyOwner_("Jadwal GAGAL, tidak dilanjutkan: " + err.message);
      return;
    }
    // Only auto-continue without "resend", otherwise it would loop over SENT rows forever.
    var again = result.remaining > 0 && !cfg.resend;
    // Out of time: continue right away. Out of quota: try again tomorrow.
    if (again) reschedule_(cfg, result.timedOut ? 60 * 1000 : 24 * 60 * 60 * 1000);
    notifyOwner_("Terkirim: " + result.ok + ", gagal: " + result.fail + ", tersisa: " + result.remaining +
      (again ? " (dijadwalkan lagi)" : "") + "\n" + result.errors.join("\n"));
  }

  function reschedule_(cfg, delayMs) {
    // A schedule the user made while this run was going wins.
    if (!PropertiesService.getUserProperties().getProperty("schedule")) setSchedule_(cfg, Date.now() + delayMs);
  }

  function notifyOwner_(text) {
    console.log(text);
    try {
      GmailApp.sendEmail(Session.getActiveUser().getEmail(), "Bablast: hasil jadwal", text);
    } catch (err) {
      console.log("Notifikasi tidak terkirim: " + err.message); // e.g. quota used up
    }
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

  /** Nomor → format internasional tanpa "+" (628xxx), atau "" kalau tidak valid. */
  function normalizePhone(raw) {
    var d = String(raw || "").replace(/\D/g, "");
    if (d.indexOf("0") === 0) d = COUNTRY_CODE + d.slice(1);
    // Sheets drops the leading 0 of numbers typed as 0812..., leaving 812...
    else if (d.indexOf("8") === 0) d = COUNTRY_CODE + d;
    return /^[1-9]\d{9,14}$/.test(d) ? d : "";
  }

  function waLink(phone, text) {
    return "https://wa.me/" + phone + "?text=" + encodeURIComponent(text);
  }

  /** Seperti selectRows, untuk nomor WA. jobs = [{row, phone}]. */
  function selectPhoneRows(headers, rows, phoneCol, resend, filter) {
    var phoneIdx = headers.indexOf(phoneCol);
    if (phoneIdx < 0) throw new Error("Kolom '" + phoneCol + "' tidak ditemukan.");
    var filterIdx = filter && filter.col ? headers.indexOf(filter.col) : -1;
    if (filter && filter.col && filterIdx < 0) throw new Error("Kolom filter '" + filter.col + "' tidak ditemukan.");
    var statusIdx = headers.indexOf(STATUS_COL);
    var seen = {};
    var out = { jobs: [], invalid: [], duplicate: [], skippedSent: 0, skippedUnsub: 0 };
    rows.forEach(function (r, i) {
      var raw = String(r[phoneIdx] || "").trim();
      var status = statusIdx < 0 ? "" : String(r[statusIdx] || "").trim().toUpperCase();
      if (!raw) return;
      if (filterIdx >= 0 && String(r[filterIdx] || "").trim().toLowerCase() !== String(filter.value || "").trim().toLowerCase()) return;
      if (status === "UNSUBSCRIBED") { out.skippedUnsub++; return; }
      if (status === OPENED && !resend) { out.skippedSent++; return; }
      var phone = normalizePhone(raw);
      if (!phone) { out.invalid.push(i); return; }
      if (seen[phone]) { out.duplicate.push(i); return; }
      seen[phone] = true;
      out.jobs.push({ row: i, phone: phone });
    });
    return out;
  }

  /**
  * Index baris (tanpa header) milik email/nomor ini, atau -1. Baris bisa bergeser saat merge berjalan.
  * strict = hanya terima posisi semula.
  */
  function locateRow(rows, emailIdx, statusIdx, email, hint, strict) {
    var want = String(email).trim().toLowerCase();
    var matches = function (r) { return r && String(r[emailIdx] || "").trim().toLowerCase() === want; };
    if (matches(rows[hint])) return hint;
    if (strict) return -1;
    for (var i = 0; i < rows.length; i++) {
      var status = statusIdx < 0 ? "" : String(rows[i][statusIdx] || "").toUpperCase();
      if (matches(rows[i]) && status !== "DUPLICATE" && status !== "UNSUBSCRIBED") return i;
    }
    return -1;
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
    ensureColumn_(sheet, data.headers, STATUS_COL);
    ensureColumn_(sheet, data.headers, SENT_AT_COL);
    var emailIdx = data.headers.indexOf(cfg.emailCol);
    var emailAt = function (i) { return data.rows[i][emailIdx]; };

    sel.invalid.forEach(function (i) { markRow_(sheet, cfg.emailCol, emailAt(i), i, "INVALID_EMAIL", true); });
    sel.duplicate.forEach(function (i) { markRow_(sheet, cfg.emailCol, emailAt(i), i, "DUPLICATE", true); });

    var ok = 0, fail = 0, k = 0, timedOut = false, errors = [];
    for (; k < sel.jobs.length; k++) {
      if (Date.now() - started > MAX_RUN_MS) { timedOut = true; break; }
      if (!draft && MailApp.getRemainingDailyQuota() < 1) break;
      var i = sel.jobs[k];
      var row = rowObject_(data.headers, data.rows[i]);
      var status = draft ? "DRAFT" : "SENT";
      try {
        var mail = buildMail_(tpl, row, cfg);
        var to = row[cfg.emailCol].trim();
        if (draft) GmailApp.createDraft(to, mail.subject, mail.text, mail.options);
        else GmailApp.sendEmail(to, mail.subject, mail.text, mail.options);
        ok++;
      } catch (err) {
        status = "FAILED: " + err.message;
        errors.push("Baris " + (i + 2) + ": " + err.message);
        fail++;
      }
      // Outside the try: a failed status write must not relabel a sent email as FAILED (it would be resent).
      if (!markRow_(sheet, cfg.emailCol, emailAt(i), i, status, false)) {
        errors.unshift(emailAt(i) + ": " + status + ", tapi barisnya tidak ditemukan lagi untuk ditandai.");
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

  /** Baca ulang sheet tepat sebelum menulis, karena baris/kolom bisa dipindah orang lain. */
  function markRow_(sheet, emailCol, email, hint, status, strict) { // emailCol/email = kolom/nilai nomor di mode WA
    var data = readSheet_(sheet);
    var statusIdx = data.headers.indexOf(STATUS_COL);
    var sentAtIdx = data.headers.indexOf(SENT_AT_COL);
    var emailIdx = data.headers.indexOf(emailCol);
    if (statusIdx < 0 || emailIdx < 0) throw new Error("Kolom status/email/nomor hilang saat merge berjalan. Merge dihentikan.");
    var i = locateRow(data.rows, emailIdx, statusIdx, email, hint, strict);
    if (i < 0) return false;
    sheet.getRange(i + 2, statusIdx + 1).setValue(status);
    if ((status === "SENT" || status === OPENED) && sentAtIdx >= 0) sheet.getRange(i + 2, sentAtIdx + 1).setValue(new Date());
    return true;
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
      htmlToText: htmlToText, driveIds: driveIds, normalizePhone: normalizePhone, waLink: waLink,
      selectPhoneRows: selectPhoneRows, locateRow: locateRow,
    };
  }
