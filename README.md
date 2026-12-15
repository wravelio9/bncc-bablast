# BNCC Bablast: Automated Blast Tools by BNCC

Develop by: Wilson as FAVE Staff 38

## Apa itu BNCC Bablast?

Bablast adalah alat **mail merge** (kirim email massal yang isinya disesuaikan per penerima) yang berjalan langsung di Google Sheets. Daftar kontak ada di Sheet, isi email dibuat sekali, lalu Bablast mengirim satu email untuk setiap baris dari akun Gmail yang sedang login.

Tidak butuh server, SMTP, atau service account.

## Fitur

- Variabel `{{ nama_kolom }}` di Subject, isi email, Cc, dan Bcc
- Editor template di dalam dialog (bisa paste email yang sudah diformat), atau pakai draft Gmail
- Lampiran dari Google Drive
- Kirim langsung, buat draft dulu, atau kirim tes ke diri sendiri
- Jadwal kirim otomatis
- Filter baris yang dikirim
- Status pengiriman ditulis di Sheet
- Mode **WhatsApp**: pilih Email atau WhatsApp di atas dialog. Mode WA membuat link wa.me berisi pesan per kontak

## Dokumentasi

| Dokumen | Isi |
|---|---|
| [INSTALL.md](INSTALL.md) | Cara pasang, dari `git clone` sampai siap pakai |
| [HOW-TO-USE.md](HOW-TO-USE.md) | Panduan memakai Bablast, batasan, dan pemecahan masalah |

Baru pertama kali? Mulai dari [INSTALL.md](INSTALL.md).
