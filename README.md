# Bablast: Google Sheets + Template HTML 

Mengirim email massal yang dipersonalisasi. Datanya diambil dari Google Sheets, isinya dari template HTML. Pengiriman berjalan paralel lewat SMTP, dan status tiap baris otomatis ditulis kembali ke sheet.

## Fitur
- **Cepat**: beberapa koneksi SMTP berjalan paralel dan setiap koneksi dipakai ulang (tidak login per email). Di tes lokal, 500 email terkirim dalam sekitar 2 detik. Di dunia nyata, kecepatannya dibatasi oleh provider SMTP.
- **Personalisasi**: semua kolom sheet bisa dipakai di template dan subjek, misalnya `{{ name }}`, `{{ company }}`, atau `{{ kode_voucher }}`.
- **Aman diulang**: kolom `status` dan `sent_at` terisi otomatis. Kalau dijalankan lagi, baris yang sudah `SENT` dilewati, jadi tidak ada yang menerima email dobel.
- Email yang tidak valid dan duplikat ditandai lalu dilewati. Baris berstatus `UNSUBSCRIBED` tidak akan pernah dikirimi.
- Ada retry otomatis untuk error sementara (4xx atau koneksi putus) dan rate limit global.
- Template dicek di semua baris sebelum pengiriman dimulai, jadi blast tidak berhenti di tengah jalan gara-gara ada variabel yang hilang.
- Setiap email berisi versi teks polos dan header `List-Unsubscribe` supaya tidak mudah masuk spam.

## Format Google Sheets
Baris pertama berisi header. Kolom `email` wajib ada, kolom lain bebas:

| email | name | company | status | sent_at |
|---|---|---|---|---|
| andi@contoh.com | Andi | PT Maju | | |

Kolom `status` dan `sent_at` dibuat otomatis kalau belum ada.

## Setup

### 1. Service account Google (agar script bisa membaca/menulis sheet)
1. Buka https://console.cloud.google.com, lalu buat atau pilih project.
2. Masuk ke **APIs & Services → Library** dan aktifkan **Google Sheets API**.
3. Masuk ke **APIs & Services → Credentials → Create credentials → Service account**. Setelah dibuat, buka tab **Keys → Add key → JSON**, lalu simpan file-nya sebagai `service_account.json` di folder ini.
4. Buka Google Sheet kamu, klik **Share**, lalu tambahkan email service account (`xxx@xxx.iam.gserviceaccount.com`) sebagai **Editor**.

### 2. SMTP
- **Gmail / Google Workspace**: aktifkan 2FA, buat **App Password** di https://myaccount.google.com/apppasswords, lalu isi `SMTP_PASS` dengan App Password tersebut. Batasnya sekitar 500 email/hari (Gmail biasa) atau sekitar 2.000/hari (Workspace).
- **Volume besar (ribuan ke atas)**: pakai layanan khusus seperti Amazon SES, Brevo, Mailgun, atau SendGrid. Layanan ini lebih cepat, limitnya lebih tinggi, dan deliverability-nya lebih baik.

### 3. Install & konfigurasi
```bash
pip install -r requirements.txt
cp .env.example .env      # lalu isi SHEET_ID, SMTP_USER, SMTP_PASS, dst.
```

## Penjelasan Variabel `.env`

Berikut isi setiap variabel pada `.env.example` dan cara mendapatkannya:

### Google Sheets
| Variabel | Keterangan | Sumber / Cara Mendapatkan |
|---|---|---|
| `SHEET_ID` | ID unik spreadsheet Google Sheets (wajib jika tidak memakai `--csv`). | Lihat URL Google Sheet: `https://docs.google.com/spreadsheets/d/<SHEET_ID>/edit`. Ambil bagian `<SHEET_ID>` di antara `/d/` dan `/edit`. |
| `WORKSHEET` | Nama tab/lembar kerja di dalam spreadsheet (default: `Sheet1`). | Lihat nama tab di bagian bawah Google Sheet. Jika dikosongkan, otomatis memakai tab pertama. |
| `GOOGLE_CREDENTIALS` | Path ke file JSON service account (default: `service_account.json`). | Unduh file JSON key dari **Google Cloud Console** (*APIs & Services → Credentials → Service account → Keys → Add key → JSON*). Pastikan email service account sudah di-**Share** sebagai **Editor** di Google Sheet. |
| `EMAIL_COLUMN` | Nama kolom header yang berisi alamat email penerima (default: `email`). | Sesuaikan dengan nama kolom di baris pertama (header) Google Sheet atau file CSV. |

### SMTP
| Variabel | Keterangan | Sumber / Cara Mendapatkan |
|---|---|---|
| `SMTP_HOST` | Alamat server SMTP provider email. | Dari provider SMTP: Gmail/Workspace (`smtp.gmail.com`), Brevo (`smtp-relay.brevo.com`), Amazon SES (`email-smtp.<region>.amazonaws.com`), Mailgun (`smtp.mailgun.org`), SendGrid (`smtp.sendgrid.net`). |
| `SMTP_PORT` | Port koneksi SMTP (umumnya `587` untuk STARTTLS atau `465` untuk SSL). | Dari dokumentasi provider SMTP (default: `587`). |
| `SMTP_STARTTLS` | `true` atau `false` untuk mengaktifkan enkripsi STARTTLS. | Isi `true` jika menggunakan port `587`. |
| `SMTP_USER` | Username untuk login SMTP. | **Gmail/Workspace:** alamat email lengkap. **SendGrid:** isi `apikey`. **Brevo/SES/Mailgun:** SMTP username dari dashboard masing-masing. |
| `SMTP_PASS` | Password atau API key SMTP. | **Gmail/Workspace:** gunakan **App Password** dari `https://myaccount.google.com/apppasswords` (bukan password login biasa). **Provider lain:** SMTP password / API Key dari dashboard. |

### Identitas Pengirim & Unsubscribe
| Variabel | Keterangan | Sumber / Cara Mendapatkan |
|---|---|---|
| `FROM_EMAIL` | Alamat email yang tampil sebagai pengirim di inbox penerima. | Email pengirim (atau alamat domain sendiri yang sudah terverifikasi di provider SMTP). Jika dikosongkan, otomatis memakai `SMTP_USER`. |
| `FROM_NAME` | Nama pengirim yang tampil di sebelah alamat email. | Ditentukan sendiri (mis. `Panitia BNCC`). |
| `REPLY_TO` | Alamat email tujuan saat penerima menekan tombol *Reply* (opsional). | Email admin/tim yang memantau balasan. Jika kosong, balasan mengarah ke `FROM_EMAIL`. |
| `UNSUBSCRIBE_URL` | URL halaman berhenti berlangganan (opsional, boleh pakai variabel seperti `{{ email \| urlencode }}`). | URL form/endpoint unsubscribe milikmu. Menambahkan header `List-Unsubscribe` agar email tidak mudah masuk spam. Boleh dikosongkan jika belum ada. |

### Subjek & Kecepatan Kirim
| Variabel | Keterangan | Sumber / Cara Mendapatkan |
|---|---|---|
| `SUBJECT` | Subjek email default; boleh memakai variabel kolom seperti `{{ name }}`. | Ditentukan sendiri (bisa di-override dengan argumen `--subject`). |
| `WORKERS` | Jumlah koneksi SMTP paralel (default: `5`). | Sesuaikan dengan rekomendasi provider pada tabel di bawah. |
| `RATE_PER_SEC` | Maksimal email terkirim per detik secara global; `0` = tanpa batas (default: `5`). | Sesuaikan dengan kuota/limit provider agar tidak terkena throttle. |
| `MSGS_PER_CONNECTION` | Maksimal email per satu koneksi SMTP sebelum login ulang (default: `90`). | Biarkan default `90`, atau sesuaikan jika provider membatasi jumlah pesan per sesi koneksi. |

## Cara pakai
```bash
# 1) Cek dulu: render tanpa mengirim
python blaster.py --template template.html --dry-run

# 2) Kirim 1 email tes ke diri sendiri untuk cek tampilan di inbox
python blaster.py --template template.html --test-to emailkamu@domain.com

# 3) Uji coba ke 20 kontak pertama
python blaster.py --template template.html --limit 20

# 4) Blast semuanya
python blaster.py --template template.html --subject "Promo Desember untuk {{ name }}"
```

Opsi lain:
- `--workers 10` menambah jumlah koneksi paralel.
- `--rate 10` mengatur maksimal email per detik (`0` berarti tanpa batas).
- `--resend` mengirim ulang ke baris yang sudah `SENT`.
- `--csv file.csv` memakai file CSV lokal sebagai pengganti Sheets (cocok untuk uji coba). Hasilnya ditulis ke `file.result.csv`.

## Rekomendasi kecepatan per provider
| Provider | WORKERS | RATE_PER_SEC |
|---|---|---|
| Gmail biasa | 2 | 1 |
| Google Workspace | 3 | 2 |
| Amazon SES / Brevo / Mailgun / SendGrid | 10–20 | sesuai kuota akun (mis. 14–50) |

Kalau banyak yang `FAILED` dengan kode 421, 450, atau 454, artinya kamu kena throttle. Turunkan `--rate`, lalu jalankan ulang. Baris yang gagal akan otomatis dicoba lagi.

## Supaya tidak masuk spam
- Kirim hanya ke kontak yang memberi izin (opt-in), dan sediakan link berhenti berlangganan. Orang yang berhenti berlangganan ditandai `UNSUBSCRIBED` di sheet.
- Pakai domain sendiri dan atur **SPF, DKIM, DMARC**. Gmail dan Yahoo mewajibkan ini untuk pengirim massal.
- Untuk domain baru, naikkan volume secara bertahap (warm-up).
