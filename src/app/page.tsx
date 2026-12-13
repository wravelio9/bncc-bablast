"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { BlastJobSnapshot } from "@/lib/blaster/types";

interface DefaultsResponse {
  sheetId: string;
  worksheet: string;
  emailColumn: string;
  subject: string;
  workers: number;
  ratePerSec: number;
  smtpHost: string;
  smtpPort: number;
  fromEmail: string;
  fromName: string;
  hasSmtpCredentials: boolean;
  hasGoogleCredentials: boolean;
  defaultTemplate: string;
  sampleCsv: string;
}

interface PreviewResponse {
  headers: string[];
  selection: {
    totalRows: number;
    eligibleCount: number;
    skippedEmpty: number;
    skippedSent: number;
    skippedUnsubscribed: number;
    invalidCount: number;
    duplicateCount: number;
  };
  preview: {
    rowNumber: number;
    to: string;
    from: string;
    subject: string;
    html: string;
    text: string;
  } | null;
}

const SMTP_PRESETS = [
  { label: "Gmail", host: "smtp.gmail.com" },
  { label: "Outlook", host: "smtp.office365.com" },
];

export default function HomePage() {
  const [defaults, setDefaults] = useState<DefaultsResponse | null>(null);

  const [sourceType, setSourceType] = useState<"sheets" | "csv">("sheets");
  const [sheetId, setSheetId] = useState("");
  const [worksheet, setWorksheet] = useState("Sheet1");
  const [emailColumn, setEmailColumn] = useState("email");
  const [csvText, setCsvText] = useState("");

  const [subject, setSubject] = useState("");
  const [templateHtml, setTemplateHtml] = useState("");
  const [editorMode, setEditorMode] = useState<"visual" | "code">("visual");
  const editorRef = useRef<HTMLIFrameElement>(null);
  const editorSynced = useRef<string | null>(null);

  const [workers, setWorkers] = useState(5);
  const [rate, setRate] = useState(5);
  const [limit, setLimit] = useState(0);
  const [resend, setResend] = useState(false);

  const [smtpHost, setSmtpHost] = useState("");
  const [smtpPort, setSmtpPort] = useState(587);
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpPass, setSmtpPass] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [fromName, setFromName] = useState("");
  const [attachments, setAttachments] = useState<
    { filename: string; contentBase64: string }[]
  >([]);

  const [testTo, setTestTo] = useState("");
  const [previewMode, setPreviewMode] = useState<"html" | "text">("html");
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);

  const [loadingPreview, setLoadingPreview] = useState(false);
  const [loadingTest, setLoadingTest] = useState(false);
  const [loadingStart, setLoadingStart] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [job, setJob] = useState<BlastJobSnapshot | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    fetch("/api/defaults")
      .then((r) => r.json())
      .then((d: DefaultsResponse) => {
        setDefaults(d);
        setSheetId(d.sheetId || "");
        setWorksheet(d.worksheet || "Sheet1");
        setEmailColumn(d.emailColumn || "email");
        setSubject(d.subject || "");
        setWorkers(d.workers || 5);
        setRate(d.ratePerSec ?? 5);
        setSmtpHost(d.smtpHost || "");
        setSmtpPort(d.smtpPort || 587);
        setFromEmail(d.fromEmail || "");
        setFromName(d.fromName || "");
        if (d.defaultTemplate) setTemplateHtml(d.defaultTemplate);
      })
      .catch(() => {
        setErrorMsg("Gagal memuat konfigurasi default dari server.");
      });

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  useEffect(() => {
    if (!job || job.status !== "running") {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
      return;
    }

    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`/api/blast/${job.id}`);
        if (!res.ok) return;
        const latest = (await res.json()) as BlastJobSnapshot;
        setJob(latest);
      } catch {
        // ignore transient poll error
      }
    }, 800);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [job?.id, job?.status]);

  // Visual editor: an editable iframe so the template's own CSS can't leak into the app
  useEffect(() => {
    const doc = editorRef.current?.contentDocument;
    if (!doc || editorSynced.current === templateHtml) return;
    doc.open(); // also drops the previous input listener
    // scripts never run in email clients; don't run them here either
    doc.write(templateHtml.replace(/<script[\s\S]*?<\/script>/gi, ""));
    doc.close();
    doc.body.contentEditable = "true";
    doc.body.style.minHeight = "100vh";
    doc.addEventListener("input", () => {
      const html =
        (doc.doctype ? "<!DOCTYPE html>\n" : "") + doc.documentElement.outerHTML;
      editorSynced.current = html;
      setTemplateHtml(html);
    });
    editorSynced.current = templateHtml;
  }, [templateHtml]);

  function buildPayload() {
    return {
      sourceType,
      sheetId,
      worksheet,
      csvText,
      subject,
      templateHtml,
      emailColumn,
      workers,
      rate,
      limit,
      resend,
      smtp: {
        host: smtpHost,
        port: smtpPort,
        user: smtpUser,
        password: smtpPass,
        fromEmail,
        fromName,
      },
      attachments,
    };
  }

  function handleAttachmentUpload(e: ChangeEvent<HTMLInputElement>) {
    for (const file of Array.from(e.target.files ?? [])) {
      const reader = new FileReader();
      reader.onload = () => {
        const contentBase64 = String(reader.result ?? "").split(",")[1] ?? "";
        setAttachments((prev) => [...prev, { filename: file.name, contentBase64 }]);
      };
      reader.readAsDataURL(file);
    }
    e.target.value = "";
  }

  function handleFileUpload(
    e: ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setter(String(reader.result ?? ""));
    };
    reader.readAsText(file, "utf-8");
  }

  async function handlePreview() {
    setErrorMsg(null);
    setInfoMsg(null);
    setLoadingPreview(true);
    try {
      const res = await fetch("/api/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal membuat preview.");
      setPreviewData(data as PreviewResponse);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleTestSend() {
    setErrorMsg(null);
    setInfoMsg(null);
    setLoadingTest(true);
    try {
      const res = await fetch("/api/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...buildPayload(), testTo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal mengirim email tes.");
      setInfoMsg(data.message || `Email tes terkirim ke ${testTo}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingTest(false);
    }
  }

  async function handleStartBlast() {
    setErrorMsg(null);
    setInfoMsg(null);
    setLoadingStart(true);
    try {
      const res = await fetch("/api/blast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal memulai blast.");
      setJob(data as BlastJobSnapshot);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingStart(false);
    }
  }

  async function handleCancelBlast() {
    if (!job) return;
    try {
      const res = await fetch(`/api/blast/${job.id}/cancel`, {
        method: "POST",
      });
      if (res.ok) {
        const updated = (await res.json()) as BlastJobSnapshot;
        setJob(updated);
      }
    } catch {
      // ignore
    }
  }

  const isRunning = job?.status === "running";
  const progressPct =
    job && job.totalJobs > 0
      ? Math.min(100, Math.round((job.processed / job.totalJobs) * 100))
      : 0;

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Navbar */}
      <nav className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <div className="rounded-full bg-white px-8 py-3 shadow-[0_10px_40px_rgba(30,58,123,0.08)]">
          <span className="text-2xl font-extrabold tracking-tight text-brand">
            bncc<span className="text-brand-dark">.blast</span>
          </span>
        </div>

        {defaults && (
          <div className="flex flex-wrap gap-2 rounded-full bg-white px-4 py-2.5 text-xs shadow-[0_10px_40px_rgba(30,58,123,0.08)]">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium ${
                (defaults.hasSmtpCredentials || (smtpUser && smtpPass))
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-amber-50 text-amber-700"
              }`}
            >
              SMTP:{" "}
              {(defaults.hasSmtpCredentials || (smtpUser && smtpPass))
                ? `${defaults.smtpHost}:${defaults.smtpPort}`
                : "Belum dikonfigurasi (.env)"}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium ${
                defaults.hasGoogleCredentials
                  ? "bg-emerald-50 text-emerald-700"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              Google Auth:{" "}
              {defaults.hasGoogleCredentials ? "Siap" : "Belum ada (.env)"}
            </span>
          </div>
        )}
      </nav>

      {/* Hero */}
      <header className="mb-10 flex flex-col items-center text-center">
        <span className="mb-6 inline-flex items-center gap-2 rounded-full border-2 border-brand px-5 py-2 text-sm font-medium text-brand-dark">
          ⚡ Blast in a secs!
        </span>
        <h1 className="text-4xl font-extrabold leading-tight tracking-tight text-brand-dark drop-shadow-[0_6px_10px_rgba(30,58,123,0.2)] sm:text-6xl">
          Reach Everyone
          <br />
          <span className="text-brand">Fast and Easy.</span>
        </h1>
        <p className="mt-4 max-w-xl text-sm text-slate-500">
          Kirim email massal terpersonalisasi dari Google Sheets atau CSV
          melalui SMTP.
        </p>

        <div className="pill-tabs mt-8">
          <button
            type="button"
            onClick={() => setSourceType("sheets")}
            className={`pill-tab ${sourceType === "sheets" ? "pill-tab-active" : ""}`}
          >
            Google Sheets
          </button>
          <button
            type="button"
            onClick={() => setSourceType("csv")}
            className={`pill-tab ${sourceType === "csv" ? "pill-tab-active" : ""}`}
          >
            CSV Lokal
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="mx-auto mb-5 max-w-3xl rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <strong>Error:</strong> {errorMsg}
        </div>
      )}
      {infoMsg && (
        <div className="mx-auto mb-5 max-w-3xl rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {infoMsg}
        </div>
      )}

      <div className="mx-auto max-w-3xl space-y-6">
        <section className="space-y-6">
          {/* Data Source Card */}
          <div className="card">
            <h2 className="mb-4 text-lg font-bold text-brand-dark">
              1. Sumber Data Kontak
            </h2>

            {sourceType === "sheets" ? (
              <div className="space-y-3">
                <div>
                  <label className="label">
                    Sheet ID
                  </label>
                  <input
                    type="text"
                    value={sheetId}
                    onChange={(e) => setSheetId(e.target.value)}
                    placeholder="ID dari URL Google Sheet (atau isi di .env)"
                    className="field"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="label">
                      Worksheet / Tab
                    </label>
                    <input
                      type="text"
                      value={worksheet}
                      onChange={(e) => setWorksheet(e.target.value)}
                      placeholder="Sheet1 (kosong = tab pertama)"
                      className="field"
                    />
                  </div>
                  <div>
                    <label className="label">
                      Kolom Email
                    </label>
                    <input
                      type="text"
                      value={emailColumn}
                      onChange={(e) => setEmailColumn(e.target.value)}
                      placeholder="email"
                      className="field"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="btn-outline cursor-pointer py-1.5! text-xs">
                    Upload File .csv
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={(e) => handleFileUpload(e, setCsvText)}
                    />
                  </label>
                  {defaults?.sampleCsv && (
                    <button
                      type="button"
                      onClick={() => setCsvText(defaults.sampleCsv)}
                      className="btn-outline py-1.5! text-xs"
                    >
                      Pakai contoh_kontak.csv
                    </button>
                  )}
                  <div className="ml-auto flex items-center gap-2">
                    <span className="text-xs text-slate-600">Kolom Email:</span>
                    <input
                      type="text"
                      value={emailColumn}
                      onChange={(e) => setEmailColumn(e.target.value)}
                      className="field w-28! py-1! text-xs"
                    />
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="email,name,company&#10;andi@contoh.com,Andi,PT Maju"
                  className="field font-mono text-xs"
                />
              </div>
            )}
          </div>

          {/* Template & Subject Card */}
          <div className="card">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-brand-dark">
                2. Subjek & Template HTML
              </h2>
              <label className="btn-outline cursor-pointer py-1.5! text-xs">
                Upload .html
                <input
                  type="file"
                  accept=".html,.htm,text/html"
                  className="hidden"
                  onChange={(e) => handleFileUpload(e, setTemplateHtml)}
                />
              </label>
            </div>

            <div className="space-y-3">
              <div>
                <label className="label">
                  Subject (mendukung variabel seperti {"{{ name }}"})
                </label>
                <input
                  type="text"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Halo {{ name }}, ada info penting!"
                  className="field"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="label mb-0!">Isi Email</span>
                  <div className="inline-flex rounded-full bg-slate-100 p-1 text-xs font-medium">
                    {(["visual", "code"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setEditorMode(m)}
                        className={`rounded-full px-3 py-1 transition ${
                          editorMode === m
                            ? "bg-brand text-white shadow"
                            : "text-brand"
                        }`}
                      >
                        {m === "visual" ? "Visual" : "Kode HTML"}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="mb-2 text-xs text-slate-500">
                  {editorMode === "visual"
                    ? "Paste langsung isi email (dari Google Docs, Gmail, Word) — format ikut terbawa. Variabel tulis seperti {{ name }}."
                    : "Paste kode HTML (Jinja2 / Nunjucks)."}
                </p>
                <iframe
                  ref={editorRef}
                  title="Editor visual template"
                  className={`h-96 w-full rounded-xl border border-slate-300 bg-white ${
                    editorMode === "visual" ? "" : "hidden"
                  }`}
                />
                <textarea
                  hidden={editorMode !== "code"}
                  rows={14}
                  value={templateHtml}
                  onChange={(e) => setTemplateHtml(e.target.value)}
                  placeholder="<h1>Halo {{ name }}</h1>"
                  className="field font-mono text-xs leading-relaxed"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="label mb-0!">Lampiran PDF</span>
                  <label className="btn-outline cursor-pointer py-1.5! text-xs">
                    + Tambah PDF
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      multiple
                      className="hidden"
                      onChange={handleAttachmentUpload}
                    />
                  </label>
                </div>
                {attachments.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada lampiran. PDF dikirim sebagai attachment ke
                    setiap penerima (maks. total 20 MB).
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {attachments.map((a, i) => (
                      <li
                        key={`${a.filename}-${i}`}
                        className="flex items-center justify-between rounded-xl bg-brand/5 px-3 py-2 text-xs"
                      >
                        <span className="truncate text-brand-dark">
                          📄 {a.filename}{" "}
                          <span className="text-slate-500">
                            ({(a.contentBase64.length * 0.75 / 1024).toFixed(0)} KB)
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachments((prev) => prev.filter((_, j) => j !== i))
                          }
                          className="ml-2 font-medium text-red-600 hover:underline"
                        >
                          Hapus
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          {/* SMTP Card */}
          <div className="card">
            <h2 className="mb-1 text-lg font-bold text-brand-dark">
              3. Akun SMTP Pengirim
            </h2>
            <p className="mb-4 text-xs text-slate-500">
              Pilih penyedia email, lalu isi akunnya. Field kosong memakai
              nilai dari .env. Gmail wajib memakai App Password.
            </p>
            <div className="pill-tabs mx-auto mb-5 flex! w-fit">
              {SMTP_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setSmtpHost(p.host);
                    setSmtpPort(587);
                  }}
                  className={`pill-tab ${smtpHost === p.host ? "pill-tab-active" : ""}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-3 grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Username</label>
                  <input
                    type="text"
                    autoComplete="username"
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    placeholder={smtpHost === "smtp.office365.com" ? "kamu@outlook.com" : "kamu@gmail.com"}
                    className="field"
                  />
                </div>
                <div>
                  <label className="label">Password / App Password</label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={smtpPass}
                    onChange={(e) => setSmtpPass(e.target.value)}
                    placeholder="••••••••"
                    className="field"
                  />
                </div>
                <div>
                  <label className="label">From Email</label>
                  <input
                    type="email"
                    value={fromEmail}
                    onChange={(e) => setFromEmail(e.target.value)}
                    placeholder="(default: username)"
                    className="field"
                  />
                </div>
                <div>
                  <label className="label">From Name</label>
                  <input
                    type="text"
                    value={fromName}
                    onChange={(e) => setFromName(e.target.value)}
                    placeholder="BNCC"
                    className="field"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Sending Options Card */}
          <div className="card">
            <h2 className="mb-3 text-lg font-bold text-brand-dark">
              4. Pengaturan Pengiriman
            </h2>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="label">
                  Workers
                </label>
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={workers}
                  onChange={(e) => setWorkers(Number(e.target.value) || 1)}
                  className="field"
                />
              </div>
              <div>
                <label className="label">
                  Rate / detik (0 = maks)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={rate}
                  onChange={(e) => setRate(Number(e.target.value) || 0)}
                  className="field"
                />
              </div>
              <div>
                <label className="label">
                  Limit (0 = semua)
                </label>
                <input
                  type="number"
                  min={0}
                  value={limit}
                  onChange={(e) => setLimit(Number(e.target.value) || 0)}
                  className="field"
                />
              </div>
            </div>

            <label className="mt-3 flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={resend}
                onChange={(e) => setResend(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-brand accent-brand"
              />
              Kirim ulang juga baris yang sudah berstatus{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">SENT</code>{" "}
              (baris{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">
                UNSUBSCRIBED
              </code>{" "}
              tetap dilewati)
            </label>
          </div>
        </section>

        <section className="space-y-6">
          {/* Action Bar */}
          <div className="card">
            <h2 className="mb-4 text-center text-lg font-bold text-brand-dark">
              5. Cek & Eksekusi
            </h2>

            <div className="flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={handlePreview}
                disabled={loadingPreview || isRunning}
                className="btn-outline"
              >
                {loadingPreview ? "Memvalidasi..." : "Preview / Dry Run"}
              </button>

              {!isRunning ? (
                <button
                  type="button"
                  onClick={handleStartBlast}
                  disabled={loadingStart}
                  className="btn-primary"
                >
                  {loadingStart ? "Memulai..." : "Mulai Blast"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCancelBlast}
                  className="rounded-xl bg-red-600 px-6 py-2.5 text-sm font-semibold shadow-lg shadow-red-600/25 text-white hover:bg-red-700"
                >
                  Stop / Batalkan
                </button>
              )}
            </div>

            {/* Test Send */}
            <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-4 sm:flex-row">
              <input
                type="email"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="emailkamu@domain.com (untuk Test Send 1 email)"
                className="field flex-1"
              />
              <button
                type="button"
                onClick={handleTestSend}
                disabled={loadingTest || isRunning || !testTo.trim()}
                className="btn-primary"
              >
                {loadingTest ? "Mengirim..." : "Test Send"}
              </button>
            </div>
          </div>

          {/* Live Job Progress */}
          {job && (
            <div className="card">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-bold text-brand-dark">
                    Progres Blast
                  </h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold uppercase ${
                      job.status === "running"
                        ? "bg-brand/10 text-brand"
                        : job.status === "completed"
                          ? "bg-emerald-100 text-emerald-700"
                          : job.status === "cancelled"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-red-100 text-red-700"
                    }`}
                  >
                    {job.status}
                  </span>
                </div>

                {job.hasCsvResult && job.status !== "running" && (
                  <a
                    href={`/api/blast/${job.id}/csv`}
                    className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                  >
                    Download .result.csv
                  </a>
                )}
              </div>

              <div className="mb-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full transition-all duration-300 ${
                    job.status === "failed"
                      ? "bg-red-500"
                      : job.status === "cancelled"
                        ? "bg-amber-500"
                        : "bg-brand"
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="mb-4 flex flex-wrap justify-between gap-2 text-xs text-slate-600">
                <span>
                  Diproses:{" "}
                  <strong className="text-slate-900">
                    {job.processed} / {job.totalJobs}
                  </strong>{" "}
                  ({progressPct}%)
                </span>
                <span>
                  Terkirim:{" "}
                  <strong className="text-emerald-700">{job.ok}</strong> |
                  Gagal: <strong className="text-red-700">{job.fail}</strong> |
                  Kecepatan:{" "}
                  <strong className="text-slate-900">
                    {job.ratePerSec}/detik
                  </strong>
                </span>
              </div>

              {job.error && (
                <div className="mb-3 rounded-md bg-red-50 p-2.5 text-xs text-red-700">
                  {job.error}
                </div>
              )}

              {job.logs.length > 0 && (
                <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-xs">
                  {job.logs
                    .slice()
                    .reverse()
                    .map((l, idx) => (
                      <div
                        key={`${l.rowNumber}-${idx}`}
                        className="flex items-start gap-2 border-b border-slate-200/60 py-1 last:border-0"
                      >
                        <span
                          className={
                            l.status === "SENT"
                              ? "font-semibold text-emerald-700"
                              : "font-semibold text-red-700"
                          }
                        >
                          [{l.status}]
                        </span>
                        <span className="text-slate-500">
                          Baris {l.rowNumber}
                        </span>
                        <span className="truncate text-slate-800">
                          {l.email}
                        </span>
                        {l.status === "FAILED" && (
                          <span className="ml-auto text-red-600">
                            {l.message}
                          </span>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}

          {/* Dry Run / Preview Card */}
          {previewData && (
            <div className="card">
              <h3 className="mb-3 text-lg font-bold text-brand-dark">
                Hasil Validasi & Preview
              </h3>

              <div className="mb-4 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                <div className="rounded-lg bg-slate-50 p-2.5">
                  <div className="text-slate-500">Total Baris</div>
                  <div className="text-lg font-bold text-slate-900">
                    {previewData.selection.totalRows}
                  </div>
                </div>
                <div className="rounded-lg bg-brand/5 p-2.5">
                  <div className="text-brand">Akan Dikirim</div>
                  <div className="text-lg font-bold text-brand-dark">
                    {previewData.selection.eligibleCount}
                  </div>
                </div>
                <div className="rounded-lg bg-amber-50 p-2.5">
                  <div className="text-amber-700">Dilewati (SENT/Unsub)</div>
                  <div className="text-lg font-bold text-amber-900">
                    {previewData.selection.skippedSent +
                      previewData.selection.skippedUnsubscribed}
                  </div>
                </div>
                <div className="rounded-lg bg-red-50 p-2.5">
                  <div className="text-red-700">Invalid / Duplikat</div>
                  <div className="text-lg font-bold text-red-900">
                    {previewData.selection.invalidCount +
                      previewData.selection.duplicateCount}
                  </div>
                </div>
              </div>

              {previewData.preview ? (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-xs text-slate-600">
                      Contoh Baris {previewData.preview.rowNumber}:{" "}
                      <strong className="text-slate-900">
                        {previewData.preview.to}
                      </strong>
                    </div>
                    <div className="inline-flex rounded-md bg-slate-100 p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setPreviewMode("html")}
                        className={`rounded px-2.5 py-1 ${
                          previewMode === "html"
                            ? "bg-white font-medium text-slate-900 shadow-xs"
                            : "text-slate-600"
                        }`}
                      >
                        HTML
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewMode("text")}
                        className={`rounded px-2.5 py-1 ${
                          previewMode === "text"
                            ? "bg-white font-medium text-slate-900 shadow-xs"
                            : "text-slate-600"
                        }`}
                      >
                        Plain Text
                      </button>
                    </div>
                  </div>

                  <div className="mb-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                    <div>
                      <span className="text-slate-500">From:</span>{" "}
                      {previewData.preview.from}
                    </div>
                    <div>
                      <span className="text-slate-500">Subject:</span>{" "}
                      <strong>{previewData.preview.subject}</strong>
                    </div>
                  </div>

                  {previewMode === "html" ? (
                    <iframe
                      title="Email HTML Preview"
                      sandbox=""
                      srcDoc={previewData.preview.html}
                      className="h-80 w-full rounded-lg border border-slate-200 bg-white"
                    />
                  ) : (
                    <pre className="h-80 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800">
                      {previewData.preview.text}
                    </pre>
                  )}
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  Tidak ada baris yang memenuhi syarat untuk dikirim.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
