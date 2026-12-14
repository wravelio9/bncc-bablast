# Cara Pasang BNCC Bablast

Dari `git clone` sampai siap pakai, sekitar 5 menit.

## Yang dibutuhkan

- [Git](https://git-scm.com/downloads)
- Akun Google (Gmail atau Google Workspace)
- Browser, dan text editor untuk membuka file (misalnya VS Code atau Notepad)

Node.js **tidak** diperlukan untuk memakai Bablast. Node.js hanya untuk menjalankan test (lihat bagian paling bawah).

## 1. Clone repository

```bash
git clone https://github.com/wravelio9/email-blaster.git
cd email-blaster
```

File yang akan dipasang ke Google Sheets:

| File | Fungsi |
|---|---|
| `Code.gs` | Logika mail merge |
| `Sidebar.html` | Tampilan dialog |
| `appsscript.json` | Daftar izin dan zona waktu (`Asia/Jakarta`) |

## 2. Siapkan Google Sheet

Buat atau buka Google Sheet berisi daftar kontak. **Baris 1 harus header**, data mulai baris 2. Contoh:

| email | name | company |
|---|---|---|
| budi@example.com | Budi | PT Maju |
| sari@example.com | Sari | CV Jaya |

## 3. Buka editor Apps Script

Di Sheet tersebut, klik **Extensions → Apps Script**.

> Editor **harus** dibuka dari menu Sheet. Project yang dibuat langsung di script.google.com tidak terhubung ke Sheet mana pun, sehingga menu Bablast tidak akan muncul.

## 4. Salin ketiga file

1. **`Code.gs`**: hapus seluruh isi `Code.gs` di editor, lalu paste isi file dari repository.
2. **`Sidebar.html`**: klik **+** di samping *Files* → **HTML**, beri nama `Sidebar` (tanpa `.html`, huruf `S` besar), hapus isi bawaannya, lalu paste.
3. **`appsscript.json`**: buka **Project Settings (⚙)**, centang *Show "appsscript.json" manifest file in editor*, kembali ke **Editor**, buka `appsscript.json`, lalu ganti seluruh isinya.

Klik **Save** (ikon disket atau Ctrl+S) di setiap file.

## 5. Munculkan menu

1. Pindah ke tab Google Sheet, lalu **refresh halaman (F5)**. Tidak perlu klik *Run* atau *Deploy*.
2. Tunggu 5–10 detik sampai menu **BABLAST!!** muncul di sebelah **Help**.

## 6. Beri izin (sekali saja)

1. Klik **BABLAST!! → Buka**.
2. Pada **Authorization required**, klik **OK** / **Continue**.
3. Pilih akun Google kamu.
4. Kalau muncul **Google hasn't verified this app**, klik **Advanced** → **Go to (nama project) (unsafe)**. Peringatan ini muncul karena script dipasang sendiri dan belum diverifikasi Google.
5. Centang **Select all** (kalau ada), lalu klik **Allow** / **Continue**.
6. Klik **BABLAST!! → Buka** sekali lagi.

Izin yang diminta dan alasannya:

| Izin | Dipakai untuk |
|---|---|
| Spreadsheet ini | Membaca kontak dan menulis status |
| Gmail | Mengirim email, membuat dan membaca draft |
| Google Drive (hanya baca) | Mengambil lampiran |
| Alamat email kamu | Pengirim, Send Test, dan notifikasi jadwal |
| Trigger | Fitur Schedule |

## 7. Cek hasil pemasangan

1. Di dialog, klik **New**, isi nama template dan isi email, lalu **Simpan Template**.
2. Isi **Subject**.
3. Klik **Send Test**.

Kalau satu email contoh masuk ke inbox kamu, Bablast siap dipakai. Lanjut ke [HOW-TO-USE.md](HOW-TO-USE.md).

## Memasang di Sheet lain

Script menempel pada satu Google Sheet. Untuk Sheet lain, ulangi langkah 3–6, atau pakai **File → Make a copy** pada Sheet yang sudah terpasang (script ikut tersalin).

## Update ke versi terbaru

```bash
git pull
```

Lalu paste ulang file yang berubah di editor Apps Script, **Save**, dan refresh Sheet. Kalau `appsscript.json` berubah, Google mungkin meminta izin lagi.

## Masalah saat pemasangan

| Gejala | Solusi |
|---|---|
| Menu **BABLAST!!** tidak muncul | Pastikan editor dibuka dari **Extensions** di Sheet itu, semua file sudah di-Save, lalu refresh Sheet |
| `Cannot call SpreadsheetApp.getUi() from this context` | Fungsi dijalankan dari editor, atau project tidak terhubung ke Sheet. Buka menu dari Sheet, bukan tombol *Run* |
| `No HTML file named Sidebar was found` | Nama file HTML harus persis `Sidebar` |
| Izin diblokir di akun kampus/organisasi | Minta admin Google Workspace mengizinkan, atau pakai akun lain |

## Untuk developer: menjalankan test

Butuh [Node.js](https://nodejs.org).

```bash
npm install
npm test
```
