import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { loadSmtpConfig } from "../config";
import { RateLimiter } from "../rate-limiter";
import { parseAttachments } from "../request-helper";
import { selectJobs, validateAllTemplates } from "../runner";
import { CsvSource, rowColToA1 } from "../sources";
import { buildMessage, compileTemplate, htmlToText } from "../template";

test("rowColToA1 converts 1-based row/col to A1 notation", () => {
  assert.equal(rowColToA1(1, 1), "A1");
  assert.equal(rowColToA1(2, 26), "Z2");
  assert.equal(rowColToA1(3, 27), "AA3");
  assert.equal(rowColToA1(10, 28), "AB10");
});

test("CsvSource handles UTF-8 BOM and mark/toCsvString", () => {
  const csv = "\uFEFF email , name \nandi@example.com,Andi\n";
  const src = CsvSource.fromString(csv);
  assert.deepEqual(src.headers, ["email", "name", "status", "sent_at"]);
  assert.equal(src.rows[0].email, "andi@example.com");
  src.mark(0, "SENT", "2026-12-04 11:00:00");
  const out = src.toCsvString();
  assert.match(out, /andi@example\.com,Andi,SENT,2026-12-04 11:00:00/);
});

test("selectJobs filters SENT, UNSUBSCRIBED, INVALID_EMAIL, DUPLICATE", async () => {
  const sampleCsv = await fs.readFile(
    path.join(process.cwd(), "contoh_kontak.csv"),
    "utf-8",
  );
  const src = CsvSource.fromString(sampleCsv);
  const res = selectJobs(src, "email", false);

  // contoh_kontak.csv rows:
  // 0: andi@example.com (ok)
  // 1: budi@example.com (ok)
  // 2: citra@example.com (SENT -> skipped)
  // 3: bukan-email (INVALID_EMAIL)
  // 4: andi@example.com (DUPLICATE)
  // 5: eka@example.com (ok)
  assert.deepEqual(res.jobs, [0, 1, 5]);
  assert.equal(res.skippedSent, 1);
  assert.equal(res.invalidCount, 1);
  assert.equal(res.duplicateCount, 1);
  assert.equal(src.rows[3].status, "INVALID_EMAIL");
  assert.equal(src.rows[4].status, "DUPLICATE");
});

test("buildMessage renders template.html with autoescape, default(true), and urlencode", async () => {
  const tplHtml = await fs.readFile(
    path.join(process.cwd(), "template.html"),
    "utf-8",
  );
  const bodyTpl = compileTemplate(tplHtml, true);
  const subjectTpl = compileTemplate("Halo {{ name }}", false);
  const cfg = loadSmtpConfig({
    fromEmail: "noreply@bncc.net",
    fromName: "Panitia BNCC",
    unsubscribeUrl: "https://contoh.com/unsub?email={{ email | urlencode }}",
  });

  const msgEka = buildMessage(
    { email: "eka@example.com", name: "Eka <b>&", company: "" },
    subjectTpl,
    bodyTpl,
    cfg,
  );

  assert.equal(msgEka.subject, "Halo Eka <b>&");
  assert.match(msgEka.html, /Halo Eka &lt;b&gt;&amp;/);
  assert.match(msgEka.html, /bagian dari kami\./);
  assert.match(msgEka.html, /email=eka%40example\.com/);
  assert.equal(
    msgEka.headers?.["List-Unsubscribe"],
    "<https://contoh.com/unsub?email=eka%40example.com>",
  );
  assert.equal(
    msgEka.headers?.["List-Unsubscribe-Post"],
    "List-Unsubscribe=One-Click",
  );
  assert.match(msgEka.text, /Halo Eka <b>&/);
});

test("validateAllTemplates throws on missing variable", () => {
  const src = CsvSource.fromString("email,name\na@b.com,Andi\n");
  const bodyTpl = compileTemplate("<p>{{ missing_col }}</p>", true);
  const subjectTpl = compileTemplate("Hi", false);
  const cfg = loadSmtpConfig({ fromEmail: "x@y.com" });

  assert.throws(
    () => validateAllTemplates(src, [0], subjectTpl, bodyTpl, cfg),
    /Template error di baris 2/,
  );
});

test("htmlToText strips tags and preserves links", () => {
  const text = htmlToText(
    '<style>p{}</style><p>Halo</p><a href="https://a.com">Klik</a>',
  );
  assert.equal(text, "Halo\nKlik (https://a.com)");
});

test("RateLimiter respects AbortSignal", async () => {
  const limiter = new RateLimiter(1); // 1 per sec
  const ac = new AbortController();
  await limiter.wait(ac.signal); // first is immediate
  ac.abort();
  await assert.rejects(() => limiter.wait(ac.signal), { name: "AbortError" });
});

test("parseAttachments validates shape and total size", () => {
  assert.deepEqual(parseAttachments(undefined), []);
  assert.deepEqual(
    parseAttachments([{ filename: " a.pdf ", contentBase64: "JVBERi0=" }]),
    [{ filename: "a.pdf", content: "JVBERi0=", encoding: "base64" }],
  );
  assert.throws(() => parseAttachments("x"), /tidak valid/);
  assert.throws(() => parseAttachments([{ filename: "", contentBase64: "" }]), /tidak valid/);
  const big = "A".repeat(28 * 1024 * 1024); // ~21 MB decoded
  assert.throws(() => parseAttachments([{ filename: "b.pdf", contentBase64: big }]), /20 MB/);
});
