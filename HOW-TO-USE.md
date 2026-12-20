# Cara Pakai BNCC Bablast

Belum terpasang? Ikuti [INSTALL.md](INSTALL.md) dulu.

## Alur singkat

1. Siapkan kontak di Sheet.
2. Buka tab kontak, lalu **BABLAST!! → Buka**.
3. Buat atau pilih template.
4. Isi pengaturan email.
5. **Send Test**, cek hasilnya di inbox.
6. **Merge Emails**.

## 1. Siapkan kontak

- Baris 1 berisi header, data mulai baris 2.
- Harus ada satu kolom berisi alamat email (satu alamat per sel).
- Kolom lain bebas, dan namanya bisa dipakai sebagai variabel.

| email | name | divisi |
|---|---|---|
| budi@example.com | Budi | RnD |
| sari@example.com | Sari | PR |

## 2. Variabel

Tulis `{{ nama_kolom }}` di Subject, isi email, Cc, atau Bcc. Nilainya diganti sesuai baris masing-masing.

```
Halo {{ name }}, kamu terdaftar di divisi {{ divisi }}.
```

Nama variabel harus **sama persis** dengan header, termasuk huruf besar dan kecil. Kalau salah ketik, baris yang dikirim akan gagal dengan pesan `Variabel ... tidak ada di kolom sheet`.

## 3. Buat template

Pilih salah satu.

### Template Bablast

1. Klik **New** (atau tab **✎ Template**).
2. Isi **Nama template**.
3. Ketik atau paste isi email. Paste dari tampilan yang sudah jadi (email, Google Docs, halaman web) supaya formatnya ikut. Kalau yang di-paste adalah kode HTML mentah, kodenya akan tampil sebagai teks.
4. Klik **Simpan Template**. Klik **Kembali** tanpa menyimpan akan membuang perubahan.

**Edit** dan **Delete** berlaku untuk template yang sedang dipilih. Template dipakai bersama oleh semua editor Sheet itu.

### Draft Gmail

Buat draft di Gmail, lalu pilih di **Body Template** (kelompok *Draft Gmail*). Subject, lampiran, dan gambar draft ikut terpakai. Draft diedit dan dihapus di Gmail.

Kalau kolom **Subject** di Bablast terisi, isinya menggantikan subject draft. Kosongkan untuk memakai subject draft.

## 4. Isi pengaturan email

| Kontrol | Fungsi |
|---|---|
| From Email Account | Akunmu sendiri, atau alias Gmail ("Send mail as") |
| From Display Name | Nama pengirim yang dilihat penerima |
| Reply-to | Alamat tujuan balasan (klik link **Reply-to** untuk memunculkan) |
| Email To (kolom) | Kolom berisi email penerima |
| Cc / Bcc | Alamat tetap, atau `{{ kolom }}` (klik link **Cc** / **Bcc**) |
| Subject | Judul email, boleh memakai variabel |
| Body Template | Template yang dipakai |
| Kirim ulang baris SENT / DRAFT | Ikut memproses baris yang sudah pernah diproses |

**From Display Name** dan **Subject** otomatis terisi dengan isian terakhirmu.

### Filter Rows to Merge

Hanya mengirim ke baris dengan nilai tertentu, misalnya `divisi` = `RnD`. Huruf besar dan kecil tidak dibedakan.

### Attachments

Upload file ke Google Drive, lalu paste link-nya, satu per baris. Total maksimal 24 MB. Akunmu harus punya akses ke file tersebut.

### Save dan Reset

**Save** menyimpan pengaturan untuk tab ini. **Reset** menghapusnya, termasuk isian terakhir From Display Name dan Subject.

## 5. Kirim

| Tombol | Hasil |
|---|---|
| **Send Test** | 1 email contoh (memakai data baris pertama yang lolos) ke emailmu sendiri, tanpa Cc/Bcc |
| **Merge to Drafts** | Membuat draft di Gmail, tidak mengirim |
| **Merge Emails** | Mengirim ke semua baris yang lolos |

Selalu **Send Test** dulu. Email yang sudah terkirim tidak bisa ditarik kembali.

**Kalau sudah memakai Merge to Drafts:** barisnya ditandai `DRAFT` dan dilewati oleh **Merge Emails**. Kirim draft-nya dari Gmail. Kalau mau dikirim lewat Bablast, centang **Kirim ulang** (baris `SENT` juga akan terkirim lagi, jadi pakai filter bila perlu).

## 6. Jadwal kirim

1. Lengkapi pengaturan seperti biasa.
2. Klik **Schedule**, pilih tanggal dan jam, lalu **Jadwalkan**.
3. **Batalkan jadwal** untuk membatalkan.

Yang perlu diketahui:

- Satu jadwal per pengguna. Jadwal baru menggantikan yang lama.
- Email dikirim dari akun yang membuat jadwal. Komputer boleh mati.
- Waktu kirim bisa meleset beberapa menit.
- Isi Sheet dan template dibaca **saat jadwal berjalan**, jadi jangan menghapus template yang sedang dijadwalkan.
- Hasil atau kegagalan dikirim ke emailmu.
- Kalau kuota habis, sisanya dicoba lagi 24 jam kemudian (tidak berlaku kalau **Kirim ulang** dicentang).

### Follow-up

Untuk mengingatkan penerima yang belum membalas. Follow-up dikirim sebagai balasan atas email pertama.

1. Buat template follow-up lewat **New** (gambar harus dari URL).
2. Klik **Follow-up**, pilih template dan jeda hari, lalu **Kirim Follow-up**.

- Hanya baris `SENT` yang belum membalas, sekali per baris. Filter Rows ikut berlaku.
- Email yang dikirim sebelum fitur ini ada tidak punya `thread_id`, jadi tidak ikut.
- Tanpa lampiran, Cc, dan Bcc. Subject otomatis `Re: ...`.
- Kalau email awal memakai Reply-to alamat lain, follow-up ditolak karena balasan tidak bisa dicek.

## 7. Status di Sheet

Bablast menambahkan kolom `status` dan `sent_at`.

| Status | Arti | Pada pengiriman berikutnya |
|---|---|---|
| `SENT` | Terkirim | Dilewati, kecuali **Kirim ulang** dicentang |
| `FOLLOWED_UP` / `REPLIED` / `BOUNCED` | Sudah di-follow-up / sudah dibalas / email mental | Dilewati, kecuali **Kirim ulang** dicentang |
| `DRAFT` | Draft sudah dibuat | Dilewati, kecuali **Kirim ulang** dicentang |
| `FAILED: ...` | Gagal, alasannya tertulis | Dicoba lagi |
| `INVALID_EMAIL` | Format email salah | Diperiksa lagi |
| `DUPLICATE` | Alamat yang sama sudah ada di baris lain | **Diproses lagi** (lihat peringatan di bawah) |
| `UNSUBSCRIBED` | Diisi manual olehmu | Selalu dilewati |

> **Peringatan duplikat:** duplikat hanya dicegah dalam satu kali jalan. Sebelum menekan **Merge Emails** lagi, hapus baris berstatus `DUPLICATE`, atau ubah statusnya menjadi `UNSUBSCRIBED`.

> **Berhenti berlangganan:** tulis `UNSUBSCRIBED` di kolom `status`. Nama kolomnya harus huruf kecil semua; kolom bernama `Status` tidak dibaca.

## 8. Blast WhatsApp

Pilih **💬 WhatsApp** di bagian atas dialog (warna berubah hijau). Satu kali blast hanya lewat satu jalur: Email atau WhatsApp.

Apps Script tidak bisa mengirim WhatsApp sendiri, jadi Bablast membuat link `wa.me` untuk tiap kontak. Pesannya sudah terisi; kamu tinggal klik dan tekan **Send**. Tidak butuh API atau akun WhatsApp Business, dan nomormu tidak berisiko diblokir karena blast otomatis.

1. Siapkan kolom nomor WA di Sheet (misalnya `hp`).
2. Pilih **Nomor WA (kolom)**, lalu tulis **Pesan**. Variabel `{{ kolom }}` dan format WhatsApp (`*tebal*`, `_miring_`) bisa dipakai.
3. Klik **Buat Daftar Link**.
4. Klik **Buka WA** per baris, lalu tekan **Send** di WhatsApp.

Format nomor yang diterima: `0812...`, `812...`, `+62 812...`, `62812...`. Nomor yang diawali `0` dianggap nomor Indonesia.

| Status | Arti |
|---|---|
| `OPENED` | Link sudah diklik (belum tentu kamu menekan Send). Dilewati, kecuali **Buat ulang** dicentang |
| `INVALID_PHONE` | Nomor tidak valid |

`DUPLICATE` dan `UNSUBSCRIBED` berlaku sama seperti email. Attachments, Schedule, dan Send Test hanya ada di mode Email.

> Kolom `status` dipakai bersama. Kalau satu tab dipakai untuk email **dan** WA, status terakhir menimpa yang sebelumnya: baris `OPENED` tidak dianggap `SENT` oleh email, begitu juga sebaliknya. Pakai tab terpisah per jalur.

## Batasan Google

| | Gmail biasa | Google Workspace |
|---|---|---|
| Penerima per hari | 100 | 1.500 |
| Lama 1 kali jalan | 6 menit | 6 menit |

Sisa kuota tampil di kanan atas dialog. Bablast berhenti sendiri sebelum batas waktu atau saat kuota habis. Klik **Merge Emails** lagi untuk melanjutkan (baca peringatan duplikat di atas).

## Pemecahan masalah

| Pesan / gejala | Solusi |
|---|---|
| `Pilih Body Template dulu` | Pilih atau buat template |
| `Subject wajib diisi` | Isi **Subject** |
| `Variabel {{ x }} tidak ada di kolom sheet` | Samakan nama variabel dengan header |
| `Merge lain sedang berjalan` | Tunggu sebentar, lalu coba lagi |
| `Link Drive tidak valid` | Paste link file Drive lengkap, satu per baris |
| `Pindah ke tab berisi kontak dulu` | Buka tab kontak, lalu buka dialog lagi |
| Jumlah terkirim lebih sedikit dari jumlah baris | Cek filter, kolom `status`, dan sisa kuota |
| Email masuk spam | Kurangi link dan gambar, pakai subject yang jelas, kirim hanya ke orang yang mengharapkan emailmu |
