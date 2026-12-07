# MediQu: Sistem Manajemen Apotek

Aplikasi web manajemen apotek untuk satu apotek mandiri. Berjalan di PC apotek (localhost) dan bisa dibuka dari perangkat lain di jaringan lokal.

> **Status:** Tahap 1 (Fondasi) dan Tahap 2 (Master data: obat + satuan bertingkat, kategori, supplier, dokter, import Excel) selesai. Modul lain menyusul sesuai `docs/PRD.md` Bagian 14. Panduan instalasi lengkap (`setup.bat`, Windows Service, Apache, Gmail, Midtrans, WhatsApp) ditulis di Tahap 12.

## Prasyarat

- XAMPP (MySQL/MariaDB 10.4+) dengan MySQL dalam keadaan **Start**
- Node.js 22 LTS (minimal 20.19)

## Menjalankan (sementara, sebelum `setup.bat` tersedia)

```powershell
npm install
npm start
```

Buka `http://localhost:3000`.

Saat pertama kali dinyalakan, aplikasi otomatis:

1. membuat file `.env` (dengan kunci acak) jika belum ada,
2. membuat database `mediqu` jika belum ada,
3. menjalankan migrasi di folder `migrations/`,
4. membuat akun admin awal jika belum ada pengguna.

Jika MySQL belum dinyalakan, aplikasi tidak berhenti. Halaman "Menunggu database…" tampil dan aplikasi tersambung sendiri begitu MySQL di XAMPP di-Start.

## Akun admin awal

| Username | Password |
|---|---|
| `admin` | `mediqu123` |

Saat login pertama, Anda **wajib mengganti password** sebelum bisa memakai aplikasi. Setelah masuk, buat juga **PIN persetujuan** 6 digit lewat menu akun (pojok kanan atas) → *PIN persetujuan*.

## Master data (Tahap 2)

| Menu | Alamat | Siapa |
|---|---|---|
| Obat | `/obat` | Semua peran melihat; admin & apoteker menambah/mengubah; hanya admin mengubah harga |
| Kategori | `/kategori` | Admin, apoteker |
| Supplier | `/supplier` | Admin, apoteker |
| Dokter | `/dokter` | Admin, apoteker |

**Import obat dari Excel:** menu Obat → *Import Excel* → unduh template → isi → unggah → periksa pratinjau → *Import*. Baris bermasalah ditandai merah beserta alasannya dan dilewati; baris valid disimpan sekaligus. Import hanya menambah obat baru.

Stok tidak diisi di master obat: stok masuk per batch lewat penerimaan barang (Tahap 3).

## Stok masuk (Tahap 3)

| Menu | Alamat | Siapa |
|---|---|---|
| Penerimaan Barang | `/pengadaan/penerimaan` | Admin, apoteker |
| Daftar Stok | `/stok` | Semua peran (kasir hanya melihat jumlah) |
| Batch & kartu stok per obat | `/stok/<id obat>` | Admin, apoteker (bisa cetak & unduh Excel) |

**Menerima barang:** Pengadaan → *Penerimaan Barang* → *Terima barang* → pilih supplier, isi no. & tanggal faktur → cari obat (ketik nama atau scan barcode, tekan Enter) → isi satuan, jumlah, harga beli, diskon, no. batch, dan tanggal kedaluwarsa → *Simpan penerimaan*. Setiap baris menjadi satu batch; stok langsung bertambah dan tercatat di kartu stok. Penerimaan yang sudah disimpan tidak bisa diubah (koreksi lewat retur / stock opname di tahap berikutnya).

Stok yang **bisa dijual** hanya dari batch yang belum kedaluwarsa; penjualan nanti mengambil batch dengan ED terdekat lebih dulu (FEFO).

## Kasir (Tahap 4)

| Menu | Alamat | Siapa |
|---|---|---|
| Kasir (POS) | `/kasir` | Semua peran |
| Riwayat Penjualan | `/penjualan` | Semua peran (kasir hanya transaksinya sendiri) |
| Shift Kasir | `/kasir/shift` | Semua peran (admin & apoteker melihat semua shift) |

**Sebelum mulai:** pengguna yang akan menyetujui (apoteker untuk obat OWA; admin/apoteker untuk diskon besar dan void) harus membuat **PIN 6 digit** di menu akun (pojok kanan atas) → *PIN persetujuan*.

**Alur harian:**

1. Buka *Kasir* → isi **modal awal** (uang di laci) → *Buka shift*.
2. Cari obat (ketik nama/generik/SKU, salah ketik sedikit tetap ketemu) atau **scan barcode**, tekan **Enter** untuk menambahkan. Atur satuan, jumlah, dan diskon per item di keranjang.
3. Obat keras OWA meminta **PIN apoteker**; obat keras non-OWA dan psikotropika/narkotika ditolak (harus lewat resep). Prekursor/OOT wajib isi nama pembeli dan ada batas jumlah.
4. **Bayar** (F8): pilih tunai / QRIS statis / transfer / debit → *Simpan transaksi*. Struk tercetak otomatis (58 atau 80 mm sesuai pengaturan); bisa dicetak ulang dari layar sukses atau detail transaksi.
5. Akhir shift: *Shift Kasir* → *Tutup shift* → hitung uang di laci. Sistem menampilkan kas seharusnya dan selisihnya; laporan shift bisa dicetak.

**Pintasan keyboard:** F2 cari · F4 nama pembeli · F6 diskon transaksi · F8 bayar · Esc tutup · Enter (setelah transaksi tersimpan) transaksi baru.

**Aturan penting:** diskon total di atas batas kasir (default 10%) butuh PIN admin/apoteker. **Void** hanya bisa di hari yang sama oleh admin/apoteker dengan alasan + PIN; stok kembali ke batch asalnya dan transaksi tetap tercatat dengan status VOID. Struk yang dicetak lebih dari sekali diberi tanda *CETAK ULANG*.

## Pengujian otomatis

```powershell
npm test
```

Uji integrasi stok (FEFO, penjualan bersamaan, batch kedaluwarsa) memakai database MySQL terpisah yang **dihapus dan dibuat ulang**; namanya wajib berakhiran `_test`:

```powershell
$env:MEDIQU_TEST_DB = "mediqu_test"; node --test tests/stock.integration.test.js
```

## Konfigurasi `.env`

| Kunci | Default | Keterangan |
|---|---|---|
| `PORT` | `3000` | Port aplikasi |
| `DB_HOST` / `DB_PORT` | `127.0.0.1` / `3306` | Alamat MySQL XAMPP |
| `DB_USER` / `DB_PASSWORD` | `root` / (kosong) | Akun MySQL |
| `DB_NAME` | `mediqu` | Nama database (dibuat otomatis) |
| `SESSION_SECRET`, `APP_KEY` | (acak) | Diisi otomatis. **Jangan diubah** setelah aplikasi dipakai: `APP_KEY` dipakai untuk mengenkripsi kredensial Midtrans/WhatsApp/Gmail. |
| `XAMPP_PATH` | `C:\xampp` | Lokasi XAMPP (untuk backup & Apache) |
| `SEED_DEMO` | `false` | Isi data contoh (Tahap 13) |

## Struktur

Lihat `docs/PRD.md` Bagian 8. Keputusan yang tidak tertulis di PRD dicatat di `DECISIONS.md`.
