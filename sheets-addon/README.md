# Email Blaster — versi Google Sheets

Versi Google Sheets dari email-blaster. Tidak butuh server, SMTP, atau service account. Email dikirim dari akun Gmail yang sedang login.

## Cara pasang (±3 menit)

1. Buka Google Sheet berisi daftar kontak. Baris 1 harus berisi header (misalnya `email`, `name`, `company`).
2. Klik **Extensions → Apps Script**.
3. Salin isi file dari folder ini:
   - `Code.gs`: hapus isi default `Code.gs` di editor, lalu paste.
   - `Sidebar.html`: klik **+ → HTML**, beri nama `Sidebar` (tanpa `.html`), lalu paste.
   - `appsscript.json`: buka **Project Settings (⚙)**, centang *Show "appsscript.json" manifest file in editor*, buka file itu, lalu ganti isinya.
4. Klik **Save** (ikon disket, atau Ctrl+S) untuk setiap file.
5. **Pindah ke tab Google Sheet**, lalu **refresh halaman (F5)**. Tidak perlu klik Run atau Deploy.
6. Tunggu 5–10 detik sampai menu **Email Blaster** muncul di baris menu atas, di sebelah **Help**.
7. Klik **Email Blaster → Buka**. Pertama kali akan muncul permintaan izin:
   1. **Authorization required** → klik **OK** / **Continue**.
   2. Pilih akun Google kamu.
   3. **Google hasn't verified this app** → klik **Advanced** → **Go to (nama project) (unsafe)**. Ini wajar karena script buatan sendiri.
   4. Centang **Select all** (kalau ada), lalu klik **Allow** / **Continue**.
8. Klik **Email Blaster → Buka** sekali lagi. Sidebar muncul di sisi kanan.

**Menu tidak muncul?** Pastikan editor Apps Script dibuka dari **Extensions** di Sheet itu (bukan dari script.google.com), semua file sudah di-Save, lalu refresh Sheet lagi.

## Cara pakai

1. **Buat template di Gmail sebagai draft.** Tulis atau paste isi email berformat, tambahkan gambar dan lampiran PDF. Gunakan `{{ nama_kolom }}` di subject maupun isi, misalnya `Halo {{ name }}`.
2. Di sidebar, pilih draft tersebut, kolom email, dan nama pengirim.
3. **Cek**: menampilkan jumlah baris yang akan dikirim, dilewati, invalid, atau duplikat.
4. **Test ke saya**: mengirim 1 email contoh, berisi data baris pertama, ke email kamu sendiri.
5. **Kirim Semua**: mengirim ke semua baris yang lolos. Status ditulis ke kolom `status` dan `sent_at`, yang dibuat otomatis kalau belum ada.

Aturannya sama dengan versi web: baris berstatus `SENT` dilewati (kecuali opsi kirim ulang dicentang), baris `UNSUBSCRIBED` selalu dilewati, dan baris yang `FAILED` dicoba lagi.

## Batasan Google

| | Gmail biasa | Google Workspace (misal email kampus/organisasi) |
|---|---|---|
| Penerima per hari | 100 | 1.500 |
| Lama 1 kali jalan | 6 menit | 6 menit |

Script berhenti sendiri sebelum 6 menit atau saat kuota habis. Klik **Kirim Semua** lagi untuk melanjutkan, karena baris yang sudah `SENT` tidak dikirim ulang.

Versi ini **hanya bisa mengirim dari Gmail atau Google Workspace**. Untuk Outlook, gunakan versi web (Next.js) di folder utama.

## Test

```
node --test sheets-addon/tests/code.test.mjs
```
