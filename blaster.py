#!/usr/bin/env python3
"""
Bablast: Google Sheets (database) + HTML template (Jinja2) -> SMTP, paralel.

Contoh:
  python blaster.py --template template.html --subject "Halo {{ name }}" --dry-run
  python blaster.py --template template.html --subject "Promo Desember" --test-to saya@domain.com
  python blaster.py --template template.html --subject "Promo Desember"
  python blaster.py --csv kontak.csv --template template.html --subject "Tes"   # sumber lokal (tanpa Sheets)
"""
import argparse
import csv
import html
import os
import re
import smtplib
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from dotenv import load_dotenv
from jinja2 import Environment, StrictUndefined, Template

load_dotenv()

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
STATUS_COL = "status"
SENT_AT_COL = "sent_at"


# ---------------------------------------------------------------- data source
class SheetSource:
    """Baca kontak dari Google Sheets dan tulis status kembali (batch, hemat kuota API)."""

    def __init__(self, sheet_id, worksheet, creds_file):
        import gspread

        gc = gspread.service_account(filename=creds_file)
        sh = gc.open_by_key(sheet_id)
        self.ws = sh.worksheet(worksheet) if worksheet else sh.sheet1
        values = self.ws.get_all_values()
        if not values:
            sys.exit("Sheet kosong.")
        self.headers = [h.strip() for h in values[0]]
        self.rows = [dict(zip(self.headers, r + [""] * (len(self.headers) - len(r)))) for r in values[1:]]
        self._ensure_columns()
        self._pending = []  # (row_index_1based, col_name, value)
        self._lock = threading.Lock()

    def _ensure_columns(self):
        added = False
        for col in (STATUS_COL, SENT_AT_COL):
            if col not in self.headers:
                self.headers.append(col)
                added = True
        if added:
            if self.ws.col_count < len(self.headers):
                self.ws.add_cols(len(self.headers) - self.ws.col_count)
            self.ws.update([self.headers], "A1")

    def mark(self, i, status, sent_at=""):
        with self._lock:
            self._pending.append((i + 2, STATUS_COL, status))  # +2: header & 1-based
            self._pending.append((i + 2, SENT_AT_COL, sent_at))

    def flush(self):
        from gspread.utils import rowcol_to_a1

        with self._lock:
            pending, self._pending = self._pending, []
        if not pending:
            return
        data = [
            {"range": rowcol_to_a1(r, self.headers.index(c) + 1), "values": [[v]]}
            for r, c, v in pending
        ]
        self.ws.batch_update(data)


class CsvSource:
    """Alternatif lokal untuk uji coba. Status ditulis ke <file>.result.csv."""

    def __init__(self, path):
        self.path = path
        with open(path, newline="", encoding="utf-8-sig") as f:
            reader = csv.DictReader(f)
            self.headers = [h.strip() for h in reader.fieldnames]
            self.rows = [{k.strip(): (v or "") for k, v in r.items()} for r in reader]
        for col in (STATUS_COL, SENT_AT_COL):
            if col not in self.headers:
                self.headers.append(col)
        self._lock = threading.Lock()

    def mark(self, i, status, sent_at=""):
        with self._lock:
            self.rows[i][STATUS_COL] = status
            self.rows[i][SENT_AT_COL] = sent_at

    def flush(self):
        out = os.path.splitext(self.path)[0] + ".result.csv"
        with self._lock, open(out, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=self.headers, extrasaction="ignore")
            w.writeheader()
            w.writerows(self.rows)


# ---------------------------------------------------------------- sending
class RateLimiter:
    """Batasi jumlah email per detik secara global (lintas thread)."""

    def __init__(self, per_second):
        self.interval = 1.0 / per_second if per_second > 0 else 0
        self.next_time = time.monotonic()
        self.lock = threading.Lock()

    def wait(self):
        if not self.interval:
            return
        with self.lock:
            now = time.monotonic()
            if self.next_time < now:
                self.next_time = now
            wait_for = self.next_time - now
            self.next_time += self.interval
        if wait_for > 0:
            time.sleep(wait_for)


class SmtpPool:
    """Satu koneksi SMTP per thread, dipakai ulang (jauh lebih cepat daripada login per email)."""

    def __init__(self, cfg):
        self.cfg = cfg
        self.local = threading.local()
        self.all_conns = []
        self.lock = threading.Lock()

    def _connect(self):
        c = self.cfg
        if c["port"] == 465:
            s = smtplib.SMTP_SSL(c["host"], c["port"], timeout=30)
        else:
            s = smtplib.SMTP(c["host"], c["port"], timeout=30)
            if c["starttls"]:
                s.starttls()
        if c["user"]:
            s.login(c["user"], c["password"])
        with self.lock:
            self.all_conns.append(s)
        return s

    def send(self, msg):
        for attempt in range(3):
            conn = getattr(self.local, "conn", None)
            try:
                if conn is None:
                    conn = self.local.conn = self._connect()
                conn.send_message(msg)
                self.local.sent = getattr(self.local, "sent", 0) + 1
                # Sebagian provider memutus setelah N email per koneksi; reconnect berkala.
                if self.local.sent % self.cfg["msgs_per_conn"] == 0:
                    self._drop()
                return
            except (smtplib.SMTPServerDisconnected, smtplib.SMTPConnectError, ConnectionError, OSError):
                self._drop()
                if attempt == 2:
                    raise
                time.sleep(2 ** attempt)
            except smtplib.SMTPResponseException as e:
                # 4xx = sementara (throttle) -> coba lagi; 5xx = permanen -> gagal
                if 400 <= e.smtp_code < 500 and attempt < 2:
                    self._drop()
                    time.sleep(5 * (attempt + 1))
                    continue
                raise

    def _drop(self):
        conn = getattr(self.local, "conn", None)
        self.local.conn = None
        if conn:
            try:
                conn.quit()
            except Exception:
                pass

    def close_all(self):
        for s in self.all_conns:
            try:
                s.quit()
            except Exception:
                pass


def html_to_text(s):
    s = re.sub(r"(?is)<(script|style|head).*?</\1>", "", s)
    s = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</tr>|</h[1-6]>", "\n", s)
    s = re.sub(r"(?i)<a [^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", r"\2 (\1)", s)
    s = re.sub(r"<[^>]+>", "", s)
    s = html.unescape(s)
    s = "\n".join(line.strip() for line in s.splitlines())
    return re.sub(r"\n{3,}", "\n\n", s).strip()


def build_message(row, subject_tpl, body_tpl, cfg, to_override=None):
    ctx = {k: v for k, v in row.items()}
    ctx.setdefault("email", row.get(cfg["email_col"], ""))
    body = body_tpl.render(**ctx)
    msg = EmailMessage()
    msg["Subject"] = subject_tpl.render(**ctx)
    msg["From"] = formataddr((cfg["from_name"], cfg["from_email"]))
    msg["To"] = to_override or row[cfg["email_col"]].strip()
    msg["Message-ID"] = make_msgid(domain=cfg["from_email"].split("@")[-1])
    if cfg["reply_to"]:
        msg["Reply-To"] = cfg["reply_to"]
    if cfg["unsubscribe"]:
        unsub = Template(cfg["unsubscribe"]).render(**ctx)
        msg["List-Unsubscribe"] = f"<{unsub}>"
        if unsub.startswith("http"):
            msg["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
    msg.set_content(html_to_text(body))
    msg.add_alternative(body, subtype="html")
    return msg


# ---------------------------------------------------------------- main
def env(name, default=None):
    v = os.getenv(name)
    return v if v not in (None, "") else default


def main():
    ap = argparse.ArgumentParser(description="Blast email dari Google Sheets + template HTML")
    ap.add_argument("--template", required=True, help="File template HTML (Jinja2, mis. {{ name }})")
    ap.add_argument("--subject", default=env("SUBJECT"), help="Subjek (boleh pakai {{ kolom }})")
    ap.add_argument("--csv", help="Pakai file CSV lokal sebagai pengganti Google Sheets")
    ap.add_argument("--workers", type=int, default=int(env("WORKERS", 5)), help="Jumlah koneksi paralel")
    ap.add_argument("--rate", type=float, default=float(env("RATE_PER_SEC", 5)), help="Maks email/detik (0 = tanpa batas)")
    ap.add_argument("--limit", type=int, default=0, help="Kirim maksimal N email (0 = semua)")
    ap.add_argument("--dry-run", action="store_true", help="Render saja, tidak mengirim")
    ap.add_argument("--test-to", help="Kirim 1 email (baris pertama) ke alamat ini untuk cek tampilan")
    ap.add_argument("--resend", action="store_true", help="Kirim ulang juga ke baris berstatus SENT")
    args = ap.parse_args()

    if not args.subject:
        sys.exit("Subjek wajib: --subject atau SUBJECT di .env")

    cfg = {
        "host": env("SMTP_HOST", "smtp.gmail.com"),
        "port": int(env("SMTP_PORT", 587)),
        "starttls": env("SMTP_STARTTLS", "true").lower() == "true",
        "user": env("SMTP_USER", ""),
        "password": env("SMTP_PASS", ""),
        "from_email": env("FROM_EMAIL", env("SMTP_USER", "")),
        "from_name": env("FROM_NAME", ""),
        "reply_to": env("REPLY_TO", ""),
        "unsubscribe": env("UNSUBSCRIBE_URL", ""),
        "email_col": env("EMAIL_COLUMN", "email"),
        "msgs_per_conn": int(env("MSGS_PER_CONNECTION", 90)),
    }

    jenv = Environment(undefined=StrictUndefined, autoescape=True)
    with open(args.template, encoding="utf-8") as f:
        body_tpl = jenv.from_string(f.read())
    subject_tpl = Environment(undefined=StrictUndefined).from_string(args.subject)

    if args.csv:
        src = CsvSource(args.csv)
    else:
        for k in ("SHEET_ID", "GOOGLE_CREDENTIALS"):
            if not env(k):
                sys.exit(f"{k} belum diisi di .env")
        src = SheetSource(env("SHEET_ID"), env("WORKSHEET"), env("GOOGLE_CREDENTIALS"))

    if cfg["email_col"] not in src.headers:
        sys.exit(f"Kolom '{cfg['email_col']}' tidak ditemukan. Kolom yang ada: {src.headers}")

    # Pilih baris yang akan dikirim
    jobs, seen = [], set()
    for i, row in enumerate(src.rows):
        email = row.get(cfg["email_col"], "").strip().lower()
        status = row.get(STATUS_COL, "").strip().upper()
        if not email:
            continue
        if status in ("SENT", "UNSUBSCRIBED") and not args.resend:
            continue
        if status == "UNSUBSCRIBED":
            continue
        if not EMAIL_RE.match(email):
            src.mark(i, "INVALID_EMAIL")
            continue
        if email in seen:
            src.mark(i, "DUPLICATE")
            continue
        seen.add(email)
        jobs.append(i)
    if args.limit:
        jobs = jobs[: args.limit]

    # Validasi template di semua baris lebih dulu supaya tidak gagal di tengah jalan
    for i in jobs:
        try:
            build_message(src.rows[i], subject_tpl, body_tpl, cfg)
        except Exception as e:
            sys.exit(f"Template error di baris {i + 2}: {e}")

    print(f"Total baris: {len(src.rows)} | akan dikirim: {len(jobs)}")

    if args.dry_run:
        if jobs:
            m = build_message(src.rows[jobs[0]], subject_tpl, body_tpl, cfg)
            print(f"\n--- Contoh (baris {jobs[0] + 2}) ---\nTo: {m['To']}\nSubject: {m['Subject']}\n")
            print(m.get_body(("plain",)).get_content()[:800])
        print("\nDry run selesai, tidak ada email terkirim.")
        return

    pool = SmtpPool(cfg)

    if args.test_to:
        if not jobs:
            sys.exit("Tidak ada baris untuk dijadikan contoh.")
        pool.send(build_message(src.rows[jobs[0]], subject_tpl, body_tpl, cfg, to_override=args.test_to))
        pool.close_all()
        print(f"Email tes terkirim ke {args.test_to}")
        return

    limiter = RateLimiter(args.rate)
    ok = fail = 0
    start = time.time()
    last_flush = start

    def work(i):
        limiter.wait()
        pool.send(build_message(src.rows[i], subject_tpl, body_tpl, cfg))
        return i

    try:
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            futures = {ex.submit(work, i): i for i in jobs}
            for n, fut in enumerate(as_completed(futures), 1):
                i = futures[fut]
                try:
                    fut.result()
                    src.mark(i, "SENT", datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
                    ok += 1
                except Exception as e:
                    src.mark(i, f"FAILED: {str(e)[:120]}")
                    fail += 1
                if n % 25 == 0 or n == len(jobs):
                    rate = n / max(time.time() - start, 1e-6)
                    print(f"[{n}/{len(jobs)}] terkirim={ok} gagal={fail} ({rate:.1f}/detik)", flush=True)
                if time.time() - last_flush > 10:  # simpan progres berkala
                    src.flush()
                    last_flush = time.time()
    except KeyboardInterrupt:
        print("\nDihentikan. Menyimpan progres...")
    finally:
        pool.close_all()
        src.flush()

    dur = time.time() - start
    print(f"\nSelesai dalam {dur:.1f} detik. Terkirim: {ok}, gagal: {fail}.")
    print("Baris yang gagal bisa dikirim ulang dengan menjalankan perintah yang sama (yang SENT dilewati).")


if __name__ == "__main__":
    main()
