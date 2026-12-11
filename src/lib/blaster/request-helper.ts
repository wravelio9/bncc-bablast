import { env, loadSmtpConfig } from "./config";
import { selectJobs, validateAllTemplates } from "./runner";
import { CsvSource, SheetSource } from "./sources";
import { compileTemplate } from "./template";
import type { MailAttachment, SmtpConfig } from "./types";

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

export interface BlastRequestPayload {
  sourceType: "sheets" | "csv";
  sheetId?: string;
  worksheet?: string;
  csvText?: string;
  subject: string;
  templateHtml: string;
  emailColumn?: string;
  workers?: number;
  rate?: number;
  limit?: number;
  resend?: boolean;
  smtp?: {
    host?: string;
    port?: number;
    user?: string;
    password?: string;
    fromEmail?: string;
    fromName?: string;
  };
  attachments?: { filename: string; contentBase64: string }[];
}

export function parseAttachments(list: unknown): MailAttachment[] {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw new Error("Format lampiran tidak valid.");
  let total = 0;
  return list.map((a) => {
    const filename = typeof a?.filename === "string" ? a.filename.trim() : "";
    if (!filename || typeof a?.contentBase64 !== "string") {
      throw new Error("Format lampiran tidak valid.");
    }
    total += Buffer.byteLength(a.contentBase64, "base64");
    if (total > MAX_ATTACHMENT_BYTES) {
      throw new Error("Total ukuran lampiran maksimal 20 MB.");
    }
    return { filename, content: a.contentBase64, encoding: "base64" };
  });
}

// Empty UI fields fall back to .env
function smtpOverrides(s: BlastRequestPayload["smtp"]): Partial<SmtpConfig> {
  const o: Partial<SmtpConfig> = {};
  if (s?.host?.trim()) o.host = s.host.trim();
  if (Number(s?.port) > 0) o.port = Number(s?.port);
  if (s?.user?.trim()) o.user = s.user.trim();
  if (s?.password) o.password = s.password;
  if (s?.fromEmail?.trim()) o.fromEmail = s.fromEmail.trim();
  if (s?.fromName?.trim()) o.fromName = s.fromName.trim();
  return o;
}

export async function prepareBlastContext(payload: BlastRequestPayload) {
  if (!payload.subject?.trim()) {
    throw new Error("Subject wajib diisi.");
  }
  if (!payload.templateHtml?.trim()) {
    throw new Error("Template HTML wajib diisi.");
  }

  const cfg = loadSmtpConfig({
    ...smtpOverrides(payload.smtp),
    ...(payload.emailColumn?.trim()
      ? { emailCol: payload.emailColumn.trim() }
      : {}),
    attachments: parseAttachments(payload.attachments),
  });

  const bodyTpl = compileTemplate(payload.templateHtml, true);
  const subjectTpl = compileTemplate(payload.subject, false);

  let src;
  if (payload.sourceType === "csv") {
    if (!payload.csvText?.trim()) {
      throw new Error("Konten CSV wajib diisi atau diupload.");
    }
    src = CsvSource.fromString(payload.csvText);
  } else {
    const sheetId = payload.sheetId?.trim() || env("SHEET_ID");
    const creds = env("GOOGLE_CREDENTIALS");
    if (!sheetId) {
      throw new Error("SHEET_ID belum diisi (di UI atau .env).");
    }
    if (!creds) {
      throw new Error("GOOGLE_CREDENTIALS belum diisi di .env.");
    }
    const worksheet =
      payload.worksheet !== undefined
        ? payload.worksheet.trim() || undefined
        : env("WORKSHEET");
    src = await SheetSource.create(sheetId, worksheet, creds);
  }

  const selection = selectJobs(
    src,
    cfg.emailCol,
    Boolean(payload.resend),
    Number(payload.limit ?? 0),
  );

  validateAllTemplates(src, selection.jobs, subjectTpl, bodyTpl, cfg);

  return { cfg, src, selection, subjectTpl, bodyTpl };
}
