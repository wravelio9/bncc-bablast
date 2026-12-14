# Bablast: Automated Blast Tools by BNCC

Develop by: Wilson as FAVE Staff 38

Bablast adalah mail merge yang berjalan langsung di Google Sheets. Tidak butuh server, SMTP, atau service account. Email dikirim dari akun Gmail yang sedang login.

## Cara pasang (±3 menit)

1. Buka Google Sheet berisi daftar kontak. Baris 1 harus berisi header (misalnya `email`, `name`, `company`).
2. Klik **Extensions → Apps Script**.
3. Salin isi file dari folder ini:
   - `Code.gs`: hapus isi default `Code.gs` di editor, lalu paste.
   - `Sidebar.html`: klik **+ → HTML**, beri nama `Sidebar` (tanpa `.html`), lalu paste.
   - `appsscript.json`: buka **Project Settings (⚙)**, centang *Show "appsscript.json" manifest file in editor*, buka file itu, lalu ganti isinya.
4. Klik **Save** (ikon disket, atau Ctrl+S) untuk setiap file.
5. **Pindah ke tab Google Sheet**, lalu **refresh halaman (F5)**. Tidak perlu klik Run atau Deploy.
6. Tunggu 5–10 detik sampai menu **Bablast** muncul di baris menu atas, di sebelah **Help**.
7. Klik **Bablast → Buka**. Pertama kali akan muncul permintaan izin:
   1. **Authorization required** → klik **OK** / **Continue**.
   2. Pilih akun Google kamu.
   3. **Google hasn't verified this app** → klik **Advanced** → **Go to (nama project) (unsafe)**. Ini wajar karena script buatan sendiri.
   4. Centang **Select all** (kalau ada), lalu klik **Allow** / **Continue**.
8. Klik **Bablast → Buka** sekali lagi. Dialog Mail Merge muncul di tengah layar.

**Menu tidak muncul?** Pastikan editor Apps Script dibuka dari **Extensions** di Sheet itu (bukan dari script.google.com), semua file sudah di-Save, lalu refresh Sheet lagi.

## Cara pakai

Buka tab berisi kontak (header di baris 1), lalu **Bablast → Buka**.

| Kontrol | Fungsi |
|---|---|
| From Email Account | Akun sendiri atau alias Gmail ("Send mail as") |
| From Display Name / Reply-to | Nama pengirim dan alamat balasan |
| Email To, Cc, Bcc | Kolom email penerima; Cc/Bcc bisa alamat tetap atau `{{ kolom }}` |
| Subject | Boleh memakai `{{ kolom }}`. Boleh kosong kalau template-nya draft |
| Body Template | **New** / **Edit** / **Delete** untuk template Bablast, atau pilih draft Gmail |
| Filter Rows to Merge | Hanya proses baris dengan kolom = nilai tertentu |
| Attachments | Paste link file Google Drive |
| Schedule | Kirim otomatis pada waktu tertentu (satu jadwal per pengguna). Hasilnya dikirim ke email kamu; kalau kuota habis, sisanya dicoba lagi 24 jam kemudian |
| Save / Reset | Simpan atau hapus pengaturan untuk tab ini |

**From Display Name** dan **Subject** otomatis terisi dengan isian terakhir kamu (**Reset** menghapusnya).

**Merge Emails** mengirim, **Merge to Drafts** hanya membuat draft, **Send Test** mengirim 1 contoh ke email kamu.

Status ditulis ke kolom `status` (`SENT`, `DRAFT`, `FAILED`, `INVALID_EMAIL`, `DUPLICATE`) dan `sent_at`. Baris `SENT` dan `DRAFT` dilewati kecuali opsi kirim ulang dicentang. Baris `UNSUBSCRIBED` selalu dilewati.

Template Bablast disimpan di tab tersembunyi `_bablast_templates`, jadi dipakai bersama semua editor sheet.

## Batasan Google

| | Gmail biasa | Google Workspace (misal email kampus/organisasi) |
|---|---|---|
| Penerima per hari | 100 | 1.500 |
| Lama 1 kali jalan | 6 menit | 6 menit |

Script berhenti sendiri sebelum 6 menit atau saat kuota habis. Klik **Merge Emails** lagi untuk melanjutkan, karena baris yang sudah `SENT` tidak dikirim ulang.

Bablast **hanya bisa mengirim dari Gmail atau Google Workspace**.

## Test

```
npm install
npm test
```
