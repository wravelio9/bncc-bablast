export type ContactRow = Record<string, string>;

export interface SmtpConfig {
  host: string;
  port: number;
  starttls: boolean;
  user: string;
  password: string;
  fromEmail: string;
  fromName: string;
  replyTo: string;
  unsubscribeUrl: string;
  emailCol: string;
  msgsPerConn: number;
  attachments?: MailAttachment[];
}

export interface MailAttachment {
  filename: string;
  content: string;
  encoding: "base64";
}

export interface DataSource {
  headers: string[];
  rows: ContactRow[];
  mark(index: number, status: string, sentAt?: string): void;
  flush(): Promise<void>;
}

export interface RenderedMessage {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  messageId: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

export interface JobSelectionResult {
  jobs: number[];
  totalRows: number;
  skippedEmpty: number;
  skippedSent: number;
  skippedUnsubscribed: number;
  invalidCount: number;
  duplicateCount: number;
}

export type BlastJobStatus = "running" | "completed" | "cancelled" | "failed";

export interface BlastLogEntry {
  timestamp: string;
  rowNumber: number;
  email: string;
  status: "SENT" | "FAILED" | "INFO";
  message: string;
}

export interface BlastJobSnapshot {
  id: string;
  status: BlastJobStatus;
  sourceType: "sheets" | "csv";
  totalRows: number;
  totalJobs: number;
  processed: number;
  ok: number;
  fail: number;
  ratePerSec: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  hasCsvResult: boolean;
  logs: BlastLogEntry[];
}
