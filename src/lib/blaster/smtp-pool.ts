import nodemailer, { type Transporter } from "nodemailer";
import { sleep } from "./rate-limiter";
import type { RenderedMessage, SmtpConfig } from "./types";

interface SmtpError extends Error {
  responseCode?: number;
  code?: string;
}

const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ESOCKET",
  "EPIPE",
  "ENOTFOUND",
]);

export class SmtpPool {
  private readonly transporter: Transporter;
  private readonly attachments: SmtpConfig["attachments"];

  constructor(cfg: SmtpConfig, maxWorkers = 5) {
    this.attachments = cfg.attachments;
    const isImplicitTls = cfg.port === 465;
    this.transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: isImplicitTls,
      requireTLS: !isImplicitTls && cfg.starttls,
      pool: true,
      maxConnections: Math.max(1, maxWorkers),
      maxMessages: cfg.msgsPerConn > 0 ? cfg.msgsPerConn : Infinity,
      connectionTimeout: 30_000,
      greetingTimeout: 30_000,
      socketTimeout: 30_000,
      ...(cfg.user
        ? {
            auth: {
              user: cfg.user,
              pass: cfg.password,
            },
          }
        : {}),
    });
  }

  async send(msg: RenderedMessage, signal?: AbortSignal): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      try {
        await this.transporter.sendMail({
          from: msg.from,
          to: msg.to,
          subject: msg.subject,
          html: msg.html,
          text: msg.text,
          messageId: msg.messageId,
          ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
          ...(msg.headers ? { headers: msg.headers } : {}),
          ...(this.attachments?.length ? { attachments: this.attachments } : {}),
        });
        return;
      } catch (err) {
        const smtpErr = err as SmtpError;
        const code = smtpErr.responseCode;

        // 4xx = temporary throttle -> retry with linear backoff
        if (typeof code === "number" && code >= 400 && code < 500 && attempt < 2) {
          await sleep(5000 * (attempt + 1), signal);
          continue;
        }

        // Transient socket/connection error -> exponential backoff
        if (
          smtpErr.code &&
          TRANSIENT_CODES.has(smtpErr.code) &&
          attempt < 2
        ) {
          await sleep(2 ** attempt * 1000, signal);
          continue;
        }

        throw err;
      }
    }
  }

  closeAll(): void {
    this.transporter.close();
  }
}
