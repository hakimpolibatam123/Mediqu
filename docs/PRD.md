# MASTER BUILD PROMPT — MediQu (Sistem Manajemen Apotek)

## 0. Instruksi untuk agen
- Bangun aplikasi web baru dari nol sesuai dokumen ini. Dokumen ini adalah satu-satunya sumber kebenaran.
- Kerjakan sesuai urutan di Bagian 14. Setelah setiap tahap: jalankan aplikasi, uji alurnya, perbaiki error, baru lanjut.
- Jangan bertanya ke user kecuali ada konflik di dokumen ini. Untuk hal yang tidak disebut, ambil keputusan paling sederhana yang konsisten dengan dokumen ini, lalu catat di `DECISIONS.md`.
- Seluruh teks UI dalam Bahasa Indonesia. Nama kode, tabel, dan kolom dalam bahasa Inggris (snake_case untuk database, camelCase untuk JavaScript).
- "Selesai" berarti semua skenario di Bagian 15 lolos, bukan sekadar kode bisa dijalankan.

## 1. Ringkasan produk
MediQu adalah aplikasi web manajemen apotek untuk **satu apotek mandiri (1 cabang)**, klien nyata. Aplikasi berjalan di PC apotek (localhost) dan bisa diakses dari perangkat lain di jaringan lokal yang sama.

Masalah yang diselesaikan: pencatatan stok manual/Excel yang menyebabkan obat kedaluwarsa terbuang, selisih stok, laporan narkotika/psikotropika yang merepotkan, dan kebocoran kas kasir.

Ruang lingkup inti: obat masuk-keluar per batch dan tanggal kedaluwarsa (ED), kasir dengan cetak struk dan pembayaran QRIS dinamis, resep termasuk racikan, data pasien dan alergi, pengadaan ke supplier (PBF), stok opname, pemusnahan, laporan, serta notifikasi dan pengingat otomatis via Gmail dan WhatsApp.

Metrik keberhasilan:
- Transaksi kasir non-resep 3 item selesai < 30 detik.
- Nol penjualan obat kedaluwarsa (diblokir sistem).
- Saldo setiap batch selalu sama dengan total mutasinya (kartu stok selalu bisa direkonsiliasi).
- Pembayaran QRIS dinamis terkonfirmasi otomatis ≤ 5 detik setelah pelanggan membayar.
- Laporan narkotika/psikotropika bulanan bisa dihasilkan < 1 menit.

## 2. Batasan teknis (WAJIB)
- **Runtime:** Node.js 22 LTS (minimal 20.19). JavaScript ESM (`"type": "module"`), tanpa TypeScript, tanpa build step frontend.
- **Server:** Express 5, server-side rendering dengan EJS. Interaktivitas memakai vanilla JavaScript (fetch ke endpoint JSON) di halaman yang membutuhkannya (POS, form dinamis).
- **Database:** MySQL dari XAMPP. Catatan: XAMPP biasanya berisi **MariaDB 10.4+**, jadi hanya gunakan fitur SQL yang kompatibel dengan MariaDB 10.4+ dan MySQL 8. Engine InnoDB, charset `utf8mb4`, collation `utf8mb4_unicode_ci`. Data JSON disimpan di kolom `LONGTEXT`. Driver: `mysql2/promise` dengan connection pool dan prepared statement.
- **Library yang diizinkan (semua via npm, dilayani dari server lokal, TANPA CDN):** express, ejs, mysql2, express-session, express-mysql-session, bcryptjs (bukan bcrypt native, agar tidak butuh build tools Windows), zod, helmet, express-rate-limit, multer, nodemailer, node-cron, exceljs, dotenv, dayjs, node-windows, qrcode, @fontsource/plus-jakarta-sans, lucide-static, chart.js. Dev: nodemon. Panggilan HTTP ke layanan luar memakai `fetch` bawaan Node 22 dengan timeout 10 detik.
- **Integrasi luar yang diizinkan (hanya dipanggil dari server, tidak pernah dari browser):**
  1. **Midtrans Core API** untuk QRIS dinamis. Bungkus dalam interface `services/payments/` (`createQris`, `getStatus`, `cancel`) agar penyedia lain (misal Xendit) bisa ditambahkan nanti tanpa mengubah modul POS.
  2. **WhatsApp Business Platform Cloud API (Meta)** untuk pesan keluar berbasis template.
  3. **Gmail SMTP** untuk email.
- **Dilarang:** CDN; integrasi BPJS; layanan luar selain tiga di atas; framework CSS (Tailwind/Bootstrap); TypeScript; ORM berat.
- **Zona waktu:** set `process.env.TZ = 'Asia/Jakarta'` dan opsi `timezone: '+07:00'` di mysql2. Simpan waktu sebagai `DATETIME` WIB.
- **Format:** mata uang `Rp 12.500` (id-ID, tanpa desimal di tampilan), tanggal `dd/mm/yyyy`, jam 24 jam.
- **Tanpa internet:** aplikasi tetap berjalan penuh. QRIS otomatis beralih ke QRIS statis dengan konfirmasi manual; email dan WhatsApp masuk antrean dan dikirim saat internet kembali.
- **Keterbatasan localhost:** aplikasi tidak bisa menerima webhook. Status pembayaran dicek dengan polling ke Midtrans, dan pesan WhatsApp hanya satu arah (keluar).

## 3. Cara menjalankan di Windows (tanpa mengetik di terminal)
Prasyarat sekali pasang: XAMPP (Apache + MySQL), Node.js 22 LTS, Google Chrome atau Microsoft Edge.

### 3.1 `setup.bat` (dijalankan sekali dengan klik dua kali)
Script harus otomatis meminta hak Administrator (self-elevate), lalu:
1. Cek Node.js terpasang dan versinya ≥ 20.19. Jika tidak, tampilkan pesan jelas dan berhenti.
2. Jalankan `npm install --omit=dev`.
3. Jalankan `node scripts/setup.js` yang:
   - Membuat `.env` dari `.env.example` jika belum ada, dengan `SESSION_SECRET` dan `APP_KEY` (32 byte, hex) acak.
   - Mengonfigurasi Apache XAMPP (path default `C:\xampp`, bisa diubah di `.env`): backup `httpd.conf`, aktifkan `mod_proxy` dan `mod_proxy_http`, buat file `conf\extra\httpd-mediqu.conf`, dan tambahkan baris `Include` jika belum ada. Isi file:
     ```
     ProxyPreserveHost On
     ProxyPass /phpmyadmin !
     ProxyPass /dashboard !
     ProxyPass / http://127.0.0.1:3000/
     ProxyPassReverse / http://127.0.0.1:3000/
     ```
   - Memasang aplikasi sebagai **Windows Service** bernama "MediQu" memakai `node-windows`: start otomatis saat Windows menyala, restart otomatis jika crash.
   - Membuat shortcut desktop "MediQu" yang membuka Chrome (atau Edge jika Chrome tidak ada) dengan argumen `--app=http://localhost --kiosk-printing` agar struk langsung tercetak tanpa dialog print.
4. Tampilkan pesan sukses beserta username dan password awal.

Script pendukung (klik dua kali): `restart.bat`, `update.bat` (stop service → npm install → start service; migrasi berjalan otomatis), `uninstall.bat` (hapus service, kembalikan `httpd.conf` dari backup, hapus shortcut).

### 3.2 Pemakaian harian
Buka XAMPP Control Panel → Start Apache dan MySQL → klik shortcut "MediQu" (atau buka `http://localhost`). Jika Apache tidak dijalankan, aplikasi tetap bisa diakses di `http://localhost:3000`.

### 3.3 Perilaku saat startup aplikasi
- Jika MySQL belum menyala, jangan crash. Coba sambungkan ulang setiap 5 detik, dan tampilkan halaman "Menunggu database… Pastikan MySQL di XAMPP sudah dijalankan" yang me-refresh otomatis.
- Setelah tersambung: buat database `mediqu` jika belum ada, jalankan migrasi SQL yang belum diterapkan (folder `migrations/`, dicatat di tabel `schema_migrations`), lalu buat akun admin awal jika tabel `users` kosong.
- Set `app.set('trust proxy', 'loopback')`.
- Default `.env`: `DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_USER=root`, `DB_PASSWORD=` (kosong), `DB_NAME=mediqu`, `PORT=3000`, `XAMPP_PATH=C:\xampp`, `SEED_DEMO=false`.

### 3.4 Dokumentasi
Buat `README.md` berbahasa Indonesia berisi: instalasi, pemakaian harian, cara membuat Gmail App Password, cara menyiapkan Midtrans (sandbox dan production, letak Server Key), cara menyiapkan WhatsApp Cloud API (Phone Number ID, WABA ID, access token permanen System User) beserta contoh teks dan variabel ketiga template pesan, backup dan restore lewat phpMyAdmin, mengatasi konflik port 80 (IIS/Skype), dan cara akses dari perangkat lain di jaringan lokal.

## 4. Aktor dan hak akses
Tiga peran: **admin** (pemilik), **apoteker**, **kasir**. Satu pengguna boleh memiliki lebih dari satu peran (contoh: pemilik yang juga apoteker). Pengguna berperan apoteker wajib mengisi nomor SIPA.

| Fitur | Admin | Apoteker | Kasir |
|---|---|---|---|
| Dashboard | Bisnis lengkap | Kefarmasian | Shift & transaksi sendiri |
| POS, shift, struk | ✓ | ✓ | ✓ |
| Lihat riwayat penjualan | Semua | Semua | Milik sendiri |
| Void transaksi | ✓ (PIN) | ✓ (PIN) | ✗ |
| Master obat, kategori, harga | ✓ | ✓ (tanpa ubah harga) | Lihat |
| Supplier, dokter | ✓ | ✓ | ✗ |
| Surat pesanan, penerimaan, retur supplier | ✓ | ✓ | ✗ |
| Tanda tangan SP narkotika/psikotropika/prekursor | ✗ | ✓ | ✗ |
| Resep: buat & verifikasi & serahkan | ✗ | ✓ | ✗ |
| Resep: bayar di POS | ✓ | ✓ | ✓ |
| Persetujuan OWA & override alergi (PIN) | ✗ | ✓ | ✗ |
| Stok, kartu stok, defecta | ✓ | ✓ | Lihat stok saja |
| Stok opname: input | ✓ | ✓ | ✗ |
| Stok opname: setujui | ✓ | ✓ | ✗ |
| Pemusnahan: setujui | ✗ | ✓ | ✗ |
| Pasien: data lengkap & alergi | ✓ | ✓ | Nama, HP, poin |
| Hutang supplier, biaya operasional | ✓ | ✗ | ✗ |
| Laporan keuangan (laba rugi, nilai persediaan) | ✓ | ✗ | ✗ |
| Laporan stok & narkotika/psikotropika | ✓ | ✓ | ✗ |
| Pengguna, pengaturan (termasuk pembayaran & WhatsApp), backup, log audit | ✓ | ✗ | ✗ |

Akses ke halaman atau endpoint tanpa hak menghasilkan HTTP 403 dengan halaman "Akses ditolak". Menu yang tidak diizinkan tidak ditampilkan.

**Persetujuan dengan PIN:** aksi tertentu membutuhkan PIN 6 digit dari pengguna dengan peran yang berwenang (bisa orang lain yang sedang berada di dekat kasir). Endpoint `POST /api/approvals` memverifikasi PIN dan mengembalikan token persetujuan sekali pakai, berlaku 2 menit, terikat pada jenis aksi tertentu. Siapa yang menyetujui dicatat di data transaksi dan log audit.

## 5. Kebutuhan fungsional

### 5.1 Autentikasi dan pengguna
- Login dengan username + password. Kunci akun 15 menit setelah 5 kali gagal. Rate limit endpoint login.
- Admin awal: username `admin`, password `mediqu123`, wajib ganti password saat login pertama.
- Admin mengelola pengguna: tambah, ubah, nonaktifkan (tidak dihapus), reset password, atur peran, atur PIN.
- Pengguna bisa ganti password dan PIN sendiri.
- Sesi berakhir setelah 12 jam atau saat logout.

### 5.2 Dashboard
- **Admin:** omzet hari ini, jumlah transaksi, laba kotor bulan berjalan, nilai persediaan, grafik penjualan 30 hari, jumlah stok kritis, jumlah obat ED ≤ 90 hari, faktur jatuh tempo ≤ 7 hari, peringatan pembayaran `paid_unfulfilled` (jika ada).
- **Apoteker:** resep menunggu verifikasi, resep siap diserahkan, defecta, obat ED ≤ 90 hari, pengingat laporan narkotika/psikotropika bulanan.
- **Kasir:** status shift (buka/tutup), transaksi saya hari ini, tombol besar "Buka Kasir".
- Kartu highlight utama di bagian atas memakai latar biru solid (lihat Bagian 9).

### 5.3 Master data
- **Obat/produk:** SKU (otomatis, bisa diubah), barcode (opsional, unik), nama dagang, nama generik/kandungan, kekuatan (misal 500 mg), bentuk sediaan, pabrik, kategori, golongan (`bebas`, `bebas_terbatas`, `keras`, `psikotropika`, `narkotika`, `alkes`, `suplemen`, `lainnya`), flag `is_owa` (Obat Wajib Apotek), flag `is_precursor`, flag `is_oot` (obat-obat tertentu), `max_qty_per_sale` (opsional), flag penyimpanan suhu dingin, nomor izin edar, lokasi rak, stok minimum (satuan dasar), HET (opsional), status aktif.
- **Satuan bertingkat:** satu satuan dasar (terkecil, misal tablet) dan sampai dua satuan lebih besar (misal strip = 10 tablet, box = 100 tablet). Setiap satuan punya harga jual sendiri dan barcode opsional.
- **Import obat dari Excel/CSV:** unduh template, unggah file, pratinjau dengan validasi per baris (baris bermasalah ditandai merah beserta alasannya), lalu konfirmasi import.
- **Kategori, supplier (PBF), dokter:** CRUD sederhana. Supplier: nama, nomor izin, alamat, telepon, email, termin pembayaran (hari). Dokter: nama, nomor SIP, tempat praktik, telepon.
- Data yang sudah dipakai di transaksi tidak bisa dihapus, hanya dinonaktifkan.

### 5.4 Pengadaan
- **Surat Pesanan (SP):** jenis `regular`, `narkotika`, `psikotropika`, `prekursor`, `oot`. Bisa dibuat manual atau dari defecta (obat di bawah stok minimum, dengan saran jumlah). SP khusus (non-regular) wajib ditandatangani apoteker dan dicetak dengan format A4 berisi identitas apotek, nama apoteker, nomor SIPA, supplier, daftar obat, dan tempat tanda tangan. SP narkotika hanya boleh berisi 1 item. Status: draft → terkirim → diterima sebagian → diterima / dibatalkan.
- **Penerimaan barang:** pilih supplier (opsional tautkan ke SP), nomor dan tanggal faktur, tanggal jatuh tempo (otomatis dari termin supplier, bisa diubah). Per item: obat, satuan beli, jumlah, harga beli per satuan, diskon %, PPN % (default dari pengaturan, bisa diubah per faktur), **nomor batch dan tanggal ED (wajib)**. Saat disimpan: buat batch, tambah stok, catat mutasi, hitung harga pokok per satuan dasar (aturan R10). Peringatan jika ED < 6 bulan dari tanggal terima, atau jika harga jual saat ini lebih rendah dari harga pokok baru.
- **Retur ke supplier:** pilih supplier dan batch, jumlah, alasan (rusak, salah kirim, mendekati ED). Mengurangi stok dan dicatat sebagai mutasi.
- **Hutang supplier:** daftar faktur belum lunas dengan umur hutang (belum jatuh tempo, 1–30, 31–60, >60 hari), catat pembayaran (sebagian/lunas).

### 5.5 Stok
- **Daftar stok:** per obat, menampilkan total stok yang bisa dijual, jumlah batch, ED terdekat, status (aman/kritis/habis), filter golongan, kategori, lokasi.
- **Detail batch:** nomor batch, ED, sisa, harga pokok, status.
- **Kartu stok per obat:** riwayat mutasi (tanggal, jenis, referensi dokumen, masuk, keluar, saldo, petugas), filter periode dan batch, bisa dicetak dan diekspor ke Excel.
- **Defecta:** obat dengan stok ≤ minimum, dengan tombol "Buat SP".
- **Permintaan tidak terlayani:** daftar obat yang dicari pelanggan tetapi tidak tersedia (diinput dari POS), direkap per nama dengan jumlah permintaan.
- **Stok opname:** buat sesi (filter kategori/lokasi), sistem menampilkan batch beserta jumlah sistem, petugas mengisi jumlah fisik dan alasan selisih, kirim, lalu disetujui admin/apoteker (aturan R18). Cetak lembar hitung kosong untuk dihitung manual.
- **Pemusnahan:** pilih batch (otomatis menyarankan batch kedaluwarsa), jumlah, alasan, metode, dua nama saksi. Setelah disetujui apoteker, stok berkurang dan berita acara A4 bisa dicetak.

### 5.6 Kasir (POS)
Halaman paling penting. Harus cepat dan bisa dioperasikan penuh dengan keyboard.

- Wajib shift terbuka. Jika belum, tampilkan form buka shift (modal awal kas).
- **Layout desktop:** kiri = kolom pencarian + hasil; kanan = keranjang + ringkasan + tombol bayar. **Mobile/tablet:** pencarian di atas, keranjang sebagai panel bawah yang bisa dibuka.
- **Pencarian:** berdasarkan nama dagang, nama generik, SKU, barcode. Scanner barcode (yang bekerja sebagai keyboard) diketik ke kolom pencarian; jika cocok persis dengan barcode lalu Enter, item langsung masuk keranjang dengan satuan sesuai barcode. Toleran salah ketik: jika hasil LIKE < 3, lakukan pencocokan fuzzy (similaritas trigram) terhadap cache nama produk di memori. Target respons < 300 ms untuk 10.000 produk.
- Setiap hasil menampilkan: nama, kekuatan, badge golongan, stok yang bisa dijual, harga per satuan, lokasi rak.
- **Keranjang:** pilih satuan per item, ubah jumlah, diskon per item, hapus item. Validasi stok mengikuti FEFO saat transaksi disimpan.
- **Aturan golongan** diterapkan saat item ditambahkan (aturan R5).
- **Stok habis:** tampilkan saran pengganti (generik, kekuatan, dan bentuk sediaan sama, yang ada stok) dan tombol "Catat permintaan tidak terlayani".
- **Pelanggan/member (opsional):** cari berdasarkan nama atau HP, atau daftarkan cepat. Jika pelanggan dipilih: tampilkan poin dan jalankan cek alergi (aturan R17).
- **Muat resep:** daftar resep berstatus `verified`; memuat resep mengunci item resep (tidak bisa diubah kasir) dan menambahkan biaya racik/embalase.
- **Diskon transaksi** (aturan R12) dan **tukar poin** (aturan R16).
- **Pembayaran:** tombol metode Tunai, QRIS, Transfer, Debit.
  - **Tunai:** input nominal dengan tombol cepat (Uang pas, 50.000, 100.000), kembalian dihitung otomatis, tidak bisa disimpan jika nominal < total.
  - **QRIS dinamis** (default jika diaktifkan di pengaturan dan internet tersedia): server membuat transaksi QRIS di Midtrans dengan `order_id` unik dan nominal persis. QR dirender secara lokal dari `qr_string` memakai library `qrcode` (jangan memuat gambar QR dari domain luar). Tampilkan QR berukuran besar, total, dan hitung mundur masa berlaku (default 15 menit). Browser mengecek status ke server setiap 3 detik; server mengecek ke Midtrans. Saat status `settlement`, transaksi tersimpan otomatis dan panel sukses muncul. Tombol "Batalkan" membatalkan transaksi di Midtrans (aturan R24–R27).
  - **QRIS statis (cadangan):** dipakai jika QRIS dinamis nonaktif, gagal dibuat, atau internet mati. Tampilkan gambar QRIS statis apotek (diunggah di pengaturan) + total, kasir menekan "Pembayaran diterima" setelah memastikan dana masuk. Transaksi ditandai konfirmasi manual.
  - **Transfer dan Debit:** input nomor referensi (opsional).
- **Setelah transaksi tersimpan:** panel sukses dengan tombol Cetak struk (otomatis jika diaktifkan), Kirim struk via WhatsApp (lewat API jika pelanggan punya nomor dan persetujuan WhatsApp; jika WhatsApp API belum dikonfigurasi, gunakan tautan `https://wa.me/<nomor>?text=<struk teks>`), Kirim struk via email (jika pelanggan punya email), dan Transaksi baru.
- **Pintasan keyboard:** F2 fokus pencarian, F4 pilih pelanggan, F6 diskon, F8 bayar, Esc tutup modal/batal, panah + Enter untuk memilih hasil.
- **Riwayat penjualan:** daftar dengan filter, detail transaksi, cetak ulang struk, void (aturan R13).

### 5.7 Struk dan dokumen cetak
- **Struk thermal** 58 mm atau 80 mm (pengaturan). Isi: logo (opsional), nama apotek, alamat, telepon/WA, nama apoteker penanggung jawab dan nomor SIPA, nomor transaksi, tanggal-jam, kasir, pelanggan (nomor HP disamarkan, misal `0812****7890`), daftar item (nama, tanda `(R/)` untuk item resep, jumlah × harga, subtotal), diskon, biaya racik/embalase, total, metode bayar, dibayar, kembalian, poin didapat dan total poin, teks footer dari pengaturan. Jangan pernah mencetak diagnosis atau nama penyakit.
- Implementasi: halaman HTML khusus cetak dengan CSS `@page { size: 58mm auto; margin: 0 }` (atau 80mm), font monospace, lalu `window.print()` setelah render. Lebar konten 48 mm untuk kertas 58 mm dan 72 mm untuk kertas 80 mm.
- **Cetak ulang:** struk diberi label "*** CETAK ULANG ***" dan tercatat di log audit. Struk transaksi void diberi label "VOID".
- **Etiket obat resep:** ukuran mengikuti pengaturan printer thermal. Isi: nama apotek, alamat, nama dan SIPA apoteker, nomor resep, tanggal, nama pasien, nama obat (bisa disembunyikan di pengaturan), aturan pakai (signa), keterangan tambahan (misal "Kocok dahulu", "Sesudah makan"). Header "OBAT DALAM" atau "OBAT LUAR" sesuai jenis pemakaian item.
- **Dokumen A4:** SP, berita acara pemusnahan, lembar hitung opname, laporan shift, semua laporan (cetak via browser).

### 5.8 Resep dan racikan
- **Input resep (apoteker):** pasien (cari/daftar; nama dan alamat wajib untuk narkotika/psikotropika), dokter (cari/daftar), tanggal resep, foto resep (upload jpg/png/webp ≤ 5 MB; wajib jika ada narkotika/psikotropika), catatan.
- **Item resep:**
  - **Obat jadi:** obat, satuan, jumlah, aturan pakai (signa), jenis pemakaian (dalam/luar).
  - **Racikan:** nama racikan (otomatis "Racikan 1", dst.), bentuk (puyer, kapsul, salep, sirup, lainnya), jumlah bagi (misal 10 bungkus), daftar komponen (obat + jumlah dalam satuan dasar), aturan pakai, jenis pemakaian. Biaya racik dan embalase default dari pengaturan, bisa diubah.
- Cek alergi pasien saat item ditambahkan (aturan R17).
- **Alur status:** draft → verified (apoteker memverifikasi) → paid (dibayar di POS) → dispensed (apoteker menandai sudah diserahkan setelah konseling). Bisa dibatalkan saat draft atau verified. Daftar resep dengan tab per status.
- Cetak etiket untuk semua item atau per item.

### 5.9 Pasien, member, dan alergi
- **Data pasien:** kode, nama, HP, email, tanggal lahir, jenis kelamin, alamat, catatan, status member, poin, persetujuan email (`email_consent`) dan persetujuan WhatsApp (`wa_consent`) masing-masing dengan tanggal persetujuan, serta saluran pengingat pilihan (email, WhatsApp, atau keduanya).
- **Alergi:** daftar nama generik/kandungan yang memicu alergi.
- **Riwayat:** riwayat pembelian dan resep pasien.
- **Pengingat tebus obat rutin:** per pasien, pilih obat, interval (hari), dan berapa hari sebelumnya pengingat dikirim. Tanggal jatuh tempo berikutnya diperbarui otomatis setiap kali pasien membeli obat tersebut.

### 5.10 Keuangan
- **Shift kasir:** buka (modal awal), tutup (input uang fisik di laci), sistem menghitung kas seharusnya dan selisihnya (aturan R14). Laporan shift bisa dicetak.
- **Biaya operasional:** tanggal, kategori (listrik, sewa, gaji, ATK, lainnya), keterangan, jumlah, sumber dana (laci kas di shift aktif / rekening).
- **Biaya MDR QRIS dinamis** dihitung otomatis dari persentase di pengaturan dan masuk ke laba rugi sebagai biaya.
- **Laba rugi sederhana** per periode: penjualan bersih − HPP = laba kotor; laba kotor − biaya operasional − biaya MDR = laba bersih.

### 5.11 Laporan
Semua laporan punya filter periode, bisa dicetak (A4) dan diekspor ke Excel.
- Penjualan: per hari, per kasir, per metode bayar (termasuk QRIS otomatis vs manual), per golongan, per obat.
- Laba kotor per obat dan per kategori.
- Nilai persediaan (berdasarkan harga pokok per batch).
- Obat mendekati ED (≤ 30/60/90/180 hari) beserta nilainya.
- Fast moving, slow moving, dan dead stock (ada stok tetapi tidak terjual 90 hari).
- **Narkotika dan psikotropika bulanan:** per obat: stok awal, pemasukan (dari supplier mana), pengeluaran (penjualan resep, pemusnahan, retur), stok akhir. Format Excel memudahkan input ke SIPNAP. Laporan serupa untuk prekursor dan OOT.
- Rekap shift, rekap permintaan tidak terlayani, umur hutang supplier.

### 5.12 Pengingat dan notifikasi (Gmail dan WhatsApp)
- **Konfigurasi Gmail:** host (default `smtp.gmail.com`), port (default 465, secure), alamat Gmail, App Password (terenkripsi), nama pengirim, daftar email penerima internal. Tombol "Kirim email uji". Tampilkan petunjuk singkat bahwa App Password membutuhkan Verifikasi 2 Langkah aktif di akun Google.
- **Konfigurasi WhatsApp Cloud API:** Phone Number ID, WhatsApp Business Account ID, access token permanen (System User, terenkripsi), versi Graph API (bisa diubah di pengaturan), nama template dan kode bahasa `id` per jenis pesan, serta nomor internal untuk ringkasan harian. Tombol "Kirim pesan uji". Nomor telepon dinormalisasi ke format internasional (`08xx` → `628xx`).
- **Template WhatsApp** (kategori Utility, harus dibuat dan disetujui di WhatsApp Manager):
  - `mediqu_struk`: nama apotek, nomor transaksi, tanggal, total, metode bayar, ringkasan item.
  - `mediqu_pengingat_tebus`: nama pasien, nama obat, perkiraan tanggal habis, kontak apotek.
  - `mediqu_ringkasan_harian`: omzet kemarin, jumlah stok kritis, jumlah obat ED dekat, jumlah faktur jatuh tempo.
  - Isi pesan tidak boleh memuat diagnosis atau nama penyakit.
- **Ringkasan harian internal** (jam dari pengaturan, default 07:00): email berisi detail lengkap (penjualan kemarin, stok di bawah minimum, obat ED dalam batas yang diatur dengan default 30/60/90 hari, faktur jatuh tempo ≤ 3 hari, izin yang kedaluwarsa ≤ 60 hari, pengingat laporan narkotika/psikotropika di awal bulan), ditambah pesan WhatsApp singkat ke nomor internal jika diaktifkan. Hanya kirim bagian yang berisi data.
- **Pengingat tebus obat ke pasien** (default 08:00): dikirim lewat saluran pilihan pasien, hanya jika persetujuan untuk saluran tersebut aktif. Email pengingat menyertakan kalimat "Balas email ini jika tidak ingin menerima pengingat lagi."
- **Struk:** lewat WhatsApp dan/atau email, sesuai tombol yang dipilih kasir. Struk email berupa ringkasan transaksi dalam HTML.
- **Antrean pesan:** semua email dan WhatsApp masuk tabel `message_queue`. Worker berjalan setiap 2 menit, maksimal 5 percobaan dengan jeda bertambah, pesan error dari API disimpan. Halaman antrean di pengaturan menampilkan status per saluran dan tombol kirim ulang.
- **Pekerjaan terlewat:** saat aplikasi menyala, cek waktu terakhir setiap pekerjaan terjadwal (disimpan di tabel `settings`). Jika ringkasan hari ini belum terkirim dan jamnya sudah lewat, jalankan saat itu juga.
- **Template email:** HTML sederhana, bersih, warna sesuai Bagian 9, lebar maksimal 600 px.
- **Pesan masuk WhatsApp** tidak diproses aplikasi. README menyarankan nomor khusus untuk notifikasi.

### 5.13 Pengaturan, backup, audit
- **Profil apotek:** nama, alamat, telepon/WA, email, logo, nomor SIA, nama apoteker penanggung jawab dan SIPA.
- **Izin:** daftar izin (SIA, SIPA, STRA, dll.) dengan tanggal kedaluwarsa untuk pengingat.
- **Penjualan:** PPN default, batas diskon kasir (%), aturan poin (earn dan nilai tukar), pembulatan tunai (opsi ke Rp100, default nonaktif), biaya racik dan embalase default.
- **Pembayaran:** aktif/nonaktif QRIS dinamis, mode sandbox/production, Server Key Midtrans (terenkripsi), masa berlaku QR (menit, default 15), biaya MDR %, gambar QRIS statis (cadangan), tombol "Uji koneksi".
- **Struk:** ukuran kertas, tampilkan logo, header/footer, tampilkan poin, cetak otomatis.
- **Notifikasi:** konfigurasi Gmail dan WhatsApp (Bagian 5.12), jam ringkasan harian, batas hari ED, aktif/nonaktif per jenis pengingat dan per saluran.
- **Backup:** otomatis setiap hari jam 22:00 (atau saat startup jika backup terakhir > 24 jam) memakai `mysqldump` dari XAMPP (`XAMPP_PATH\mysql\bin\mysqldump.exe`) ke folder `backups/` dengan nama `mediqu-YYYYMMDD-HHmm.sql`, simpan 14 file terakhir. Tombol "Backup sekarang" dan unduh file backup.
- **Log audit:** daftar dengan filter pengguna, aksi, tanggal; menampilkan data sebelum dan sesudah perubahan.

## 6. Aturan bisnis (wajib diimplementasikan dan diuji)
- **R1 Satuan:** semua stok disimpan dalam satuan dasar (integer). `qty_base = qty × conversion_qty`.
- **R2 Ledger:** stok disimpan per batch. Setiap perubahan `batches.qty_on_hand` WAJIB disertai baris `stock_movements` dalam transaksi database yang sama. Dilarang mengubah saldo tanpa mutasi. Stok produk = jumlah `qty_on_hand` batch berstatus active.
- **R3 FEFO:** penjualan dialokasikan dari batch `active` dengan `expiry_date > hari ini`, urut `expiry_date ASC, id ASC`, dikunci dengan `SELECT ... FOR UPDATE` di dalam transaksi. Satu item boleh mengambil dari beberapa batch (dicatat di `sale_item_batches`). Jika stok tidak cukup, seluruh transaksi di-rollback dengan pesan obat mana yang kurang.
- **R4 Kedaluwarsa:** batch dengan `expiry_date ≤ hari ini` tidak bisa dijual, ditampilkan berlabel "Kedaluwarsa", dan disarankan untuk pemusnahan atau retur.
- **R5 Golongan di POS (penjualan langsung tanpa resep):**
  - `bebas`, `bebas_terbatas`, `alkes`, `suplemen`, `lainnya`: boleh.
  - `keras` dengan `is_owa = true`: boleh dengan persetujuan PIN apoteker (dicatat di `sale_items.approved_by`).
  - `keras` tanpa OWA: ditolak dengan pesan "Obat keras harus melalui resep".
  - `psikotropika`, `narkotika`: ditolak, hanya melalui resep (dengan foto resep, data pasien lengkap, dan dokter).
  - `is_precursor` atau `is_oot`: nama pelanggan wajib diisi dan jumlah tidak boleh melebihi `max_qty_per_sale`.
- **R6 Status resep:** draft → verified → paid → dispensed; cancelled hanya dari draft atau verified. Stok dipotong saat paid.
- **R7 Harga racikan:** Σ (qty_base komponen × harga jual satuan dasar komponen) + biaya racik + embalase. Komponen dipotong dengan FEFO.
- **R8 Snapshot:** `sale_items` menyimpan salinan nama obat, nama satuan, konversi, dan harga saat transaksi. Struk dan laporan lama tidak boleh berubah walaupun data master berubah.
- **R9 HPP:** HPP item = Σ (`sale_item_batches.qty_base × cost_per_base_unit`).
- **R10 Harga pokok saat penerimaan:** `cost_per_base_unit = harga_satuan × (1 − diskon%) × (1 + ppn%) ÷ conversion_qty`, disimpan 4 desimal.
- **R11 Harga:** harga jual disimpan sebagai rupiah bulat. Jika harga jual satuan dasar < harga pokok batch terbaru, tampilkan peringatan di daftar obat dan saat penerimaan. Harga jual > HET ditolak saat disimpan.
- **R12 Diskon:** total diskon transaksi oleh kasir maksimal sesuai pengaturan (default 10%). Di atas batas itu butuh PIN admin atau apoteker.
- **R13 Void:** hanya untuk transaksi hari yang sama, dengan PIN admin atau apoteker dan alasan wajib. Mengembalikan stok ke batch yang sama persis (mutasi `sale_void`), membatalkan poin, dan mengembalikan status resep ke verified. Untuk transaksi QRIS dinamis, tampilkan catatan bahwa pengembalian dana dilakukan manual lewat dashboard Midtrans. Transaksi tidak pernah dihapus.
- **R14 Shift:** satu kasir hanya boleh punya satu shift terbuka. Kas seharusnya = modal awal + total penjualan tunai − void tunai − biaya yang dibayar dari laci selama shift. Selisih = uang fisik − kas seharusnya.
- **R15 Nomor dokumen:** format `PREFIX-YYYYMMDD-####` (INV penjualan, RX resep, SP surat pesanan, GR penerimaan, RS retur supplier, OP opname, PM pemusnahan), dibuat lewat tabel `sequences` dengan row lock, reset harian.
- **R16 Poin:** poin didapat = floor(total item golongan bebas, bebas_terbatas, alkes, suplemen, lainnya ÷ nilai earn di pengaturan). Item resep dan obat keras tidak menghasilkan poin dan tidak bisa dibayar dengan poin. Nilai tukar poin dari pengaturan.
- **R17 Alergi:** jika nama generik obat (lowercase) mengandung salah satu alergen pasien, atau sebaliknya, tampilkan modal peringatan merah. Melanjutkan butuh PIN apoteker, dan kejadian ini dicatat di log audit.
- **R18 Opname:** `system_qty` direkam saat item dihitung. Saat disetujui, penyesuaian = `counted_qty − system_qty`, diterapkan ke saldo saat ini sebagai mutasi `opname`. Tampilkan catatan di UI bahwa opname sebaiknya dilakukan di luar jam operasional.
- **R19 Pemusnahan:** hanya bisa disetujui apoteker, dengan dua saksi wajib diisi. Mutasi `destroy`, status batch menjadi `destroyed` jika saldonya habis.
- **R20 SP khusus:** SP narkotika hanya 1 item. SP non-regular wajib memiliki penandatangan pengguna berperan apoteker dengan SIPA terisi.
- **R21 Uang:** total dibulatkan ke rupiah terdekat. Pembulatan tunai ke Rp100 hanya jika diaktifkan, dan selisihnya dicatat di kolom `rounding`.
- **R22 Audit:** catat create/update/delete master data, perubahan harga, pengguna, pengaturan, void, override diskon, persetujuan OWA, override alergi, persetujuan opname, pemusnahan, cetak ulang struk, konfirmasi manual QRIS statis, login berhasil dan gagal.
- **R23 Penghapusan:** data master yang sudah dirujuk hanya bisa dinonaktifkan. Transaksi tidak pernah di-hard-delete.
- **R24 QRIS dinamis:** sebelum QR dibuat, validasi stok cukup (tanpa memotong stok). Simpan `payment_intents` (status `pending`, `order_id` unik, nominal, salinan isi keranjang). Penjualan hanya difinalisasi jika status dari Midtrans `settlement` dan nominal sama persis.
- **R25 Idempoten:** finalisasi memakai `UPDATE payment_intents SET status='paid' ... WHERE id=? AND status='pending'`; penjualan hanya dibuat jika tepat 1 baris berubah. Pengecekan status berulang tidak boleh menghasilkan transaksi ganda.
- **R26 Stok gagal setelah dibayar** (kasus langka): status `paid_unfulfilled`, tidak ada penjualan dibuat, tampilkan peringatan merah ke kasir dan admin, dan tampilkan di dashboard admin sampai diselesaikan manual.
- **R27 Rekonsiliasi:** setiap 5 menit dan saat aplikasi menyala, cek ulang status semua intent `pending` yang berumur > 1 menit ke Midtrans (menangani browser tertutup saat pembayaran), lalu finalisasi lewat fungsi yang sama. Status `expire`, `cancel`, atau `deny` → intent ditutup, keranjang tetap ada agar kasir bisa memilih metode lain.
- **R28 Persetujuan pesan:** email pengingat hanya dikirim jika `email_consent = true`, pesan WhatsApp ke pelanggan hanya jika `wa_consent = true`. Sistem tidak mengirim pesan promosi lewat WhatsApp atau email.
- **R29 Kredensial:** Server Key Midtrans, access token WhatsApp, dan App Password Gmail dienkripsi AES-256-GCM memakai `APP_KEY` dan tidak pernah dikirim ke browser (ditampilkan sebagai "••••••").

## 7. Model data
Semua tabel memiliki `id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY`, `created_at`, dan `updated_at` (kecuali tabel ledger yang hanya `created_at`). Gunakan foreign key dan index pada kolom pencarian/filter.

| Tabel | Kolom utama |
|---|---|
| users | name, username (unique), email, password_hash, pin_hash, sipa_number, is_active, must_change_password, failed_attempts, locked_until, last_login_at |
| user_roles | user_id, role ENUM('admin','apoteker','kasir'); PK (user_id, role) |
| settings | `key` (PK), value (LONGTEXT JSON) |
| licenses | name, number, holder, expiry_date |
| categories | name |
| suppliers | name, license_number, address, phone, email, payment_term_days, is_active |
| doctors | name, sip_number, practice_place, phone, is_active |
| products | sku (unique), barcode (unique, null), name, generic_name, strength, dosage_form, manufacturer, category_id, drug_class ENUM, is_owa, is_precursor, is_oot, max_qty_per_sale, cold_storage, nie, base_unit, min_stock, het, location, is_active |
| product_units | product_id, unit_name, conversion_qty, sell_price DECIMAL(15,0), is_base, barcode; unique (product_id, unit_name) |
| batches | product_id, batch_no, expiry_date, cost_per_base_unit DECIMAL(15,4), qty_on_hand INT, status ENUM('active','destroyed'), goods_receipt_item_id; index (product_id, expiry_date) |
| stock_movements | batch_id, product_id, type ENUM('receive','sale','sale_void','return_supplier','opname','destroy'), qty_change INT, qty_after INT, ref_type, ref_id, note, user_id, created_at |
| purchase_orders | po_no, supplier_id, po_type ENUM, status ENUM, signed_by_user_id, notes, created_by |
| purchase_order_items | purchase_order_id, product_id, unit_id, qty, notes |
| goods_receipts | receipt_no, supplier_id, purchase_order_id (null), invoice_no, invoice_date, due_date, subtotal, discount_total, ppn_total, total, paid_total, payment_status ENUM('unpaid','partial','paid'), received_by |
| goods_receipt_items | goods_receipt_id, product_id, unit_id, qty, conversion_qty, unit_cost, discount_pct, ppn_pct, batch_no, expiry_date, batch_id, line_total |
| supplier_payments | goods_receipt_id, amount, paid_at, method, note, user_id |
| supplier_returns / supplier_return_items | return_no, supplier_id, goods_receipt_id, status, user_id / supplier_return_id, batch_id, qty_base, reason |
| customers | code, name, phone, email, birth_date, gender, address, notes, is_member, points, email_consent, consent_at, wa_consent, wa_consent_at, reminder_channel ENUM('email','whatsapp','both') |
| customer_allergies | customer_id, allergen (nama generik) |
| refill_reminders | customer_id, product_id, interval_days, remind_days_before, next_due_date, is_active, last_sent_at |
| prescriptions | rx_no, customer_id, doctor_id, rx_date, image_path, status ENUM, verified_by, verified_at, dispensed_by, dispensed_at, notes, sale_id |
| prescription_items | prescription_id, item_type ENUM('product','compound'), product_id (null), unit_id (null), qty, signa, usage_type ENUM('dalam','luar'), compound_name, compound_form ENUM, compound_divisions, compounding_fee, embalase_fee |
| prescription_compound_components | prescription_item_id, product_id, qty_base |
| shifts | user_id, opened_at, opening_cash, closed_at, expected_cash, counted_cash, difference, note, status ENUM('open','closed') |
| payment_intents | order_id (unique), provider, amount, status ENUM('pending','paid','paid_unfulfilled','expired','cancelled','failed'), qr_string, expires_at, cart_json, shift_id, cashier_id, sale_id (null), gateway_transaction_id, last_gateway_status, paid_at |
| sales | invoice_no, shift_id, cashier_id, customer_id (null), prescription_id (null), subtotal, item_discount_total, transaction_discount, discount_approved_by, service_fee_total, rounding, total, payment_method ENUM('tunai','qris','transfer','debit'), payment_confirmation ENUM('otomatis','manual'), payment_intent_id (null), payment_ref, paid_amount, change_amount, points_earned, points_redeemed, status ENUM('completed','void'), void_reason, voided_by, voided_at |
| sale_items | sale_id, item_kind ENUM('product','compound'), product_id (null), unit_id (null), name_snapshot, unit_snapshot, conversion_qty, qty, unit_price, discount, line_total, cost_total, is_prescription, prescription_item_id, approved_by |
| sale_item_batches | sale_item_id, batch_id, product_id, qty_base, cost_per_base_unit |
| expenses | expense_date, category, description, amount, source ENUM('laci','rekening'), shift_id (null), user_id |
| stock_opnames / stock_opname_items | opname_no, status ENUM('draft','submitted','approved','cancelled'), filter_note, created_by, approved_by, approved_at / stock_opname_id, batch_id, system_qty, counted_qty, difference, reason, counted_at |
| destructions / destruction_items | destruction_no, destruction_date, method, witness_1, witness_2, status ENUM('draft','approved'), approved_by, notes / destruction_id, batch_id, qty_base, reason ENUM('expired','rusak','recall','lainnya') |
| unmet_requests | product_id (null), requested_name, qty, note, user_id |
| message_queue | channel ENUM('email','whatsapp'), recipient, subject (null untuk WhatsApp), body (HTML untuk email, JSON parameter template untuk WhatsApp), template_name, type, status ENUM('pending','sent','failed'), attempts, last_error, provider_message_id, scheduled_at, sent_at |
| sequences | name, period, last_value; PK (name, period) |
| audit_logs | user_id, action, entity, entity_id, before_json, after_json, ip, created_at |
| schema_migrations | version, applied_at |
| sessions | dibuat oleh express-mysql-session |

## 8. Struktur proyek dan rute
```
mediqu/
  server.js
  package.json  .env.example  README.md  DECISIONS.md
  setup.bat  restart.bat  update.bat  uninstall.bat
  scripts/      setup.js, configure-apache.js, install-service.js, uninstall-service.js, create-shortcut.js
  migrations/   001_init.sql, 002_..., dst.
  seeds/        demo.js
  src/
    config/       env.js, db.js
    middleware/   auth.js, roles.js, csrf.js, errors.js, locals.js
    services/     stock.js (FEFO & mutasi), sequence.js, pricing.js, approvals.js,
                  payments/ (index.js interface, midtrans.js), whatsapp.js, mailer.js,
                  notifier.js (meneruskan ke antrean email/WhatsApp), scheduler.js,
                  backup.js, audit.js, crypto.js, search.js
    modules/      auth, dashboard, products, suppliers, doctors, purchasing, inventory,
                  pos, sales, prescriptions, customers, finance, reports, settings, users, audit
                  (masing-masing: routes.js, service.js, validators.js)
    views/        layouts/, partials/, pages/<modul>/, print/ (struk, etiket, sp, berita-acara, laporan, opname)
  public/       css/ (tokens.css, base.css, components.css, print.css), js/ (app.js, pos.js, ...), img/
  uploads/      di luar public; foto resep hanya bisa diakses lewat rute terautentikasi
  backups/  logs/
  tests/        node:test untuk services
```

Halaman utama: `/login`, `/` (dashboard), `/kasir`, `/kasir/shift`, `/penjualan`, `/resep`, `/pasien`, `/obat`, `/obat/import`, `/kategori`, `/supplier`, `/dokter`, `/pengadaan/sp`, `/pengadaan/penerimaan`, `/pengadaan/retur`, `/pengadaan/hutang`, `/stok`, `/stok/:productId`, `/stok/opname`, `/stok/pemusnahan`, `/stok/defecta`, `/stok/permintaan`, `/keuangan/biaya`, `/keuangan/laba-rugi`, `/laporan/...`, `/pengguna`, `/pengaturan`, `/pengaturan/antrean-pesan`, `/audit`.

Endpoint JSON utama: `GET /api/products/search?q=`, `GET /api/products/:id/substitutes`, `GET /api/customers/search?q=`, `POST /api/customers` (daftar cepat), `GET /api/prescriptions/ready`, `POST /api/approvals`, `POST /api/sales`, `POST /api/sales/:id/void`, `POST /api/payments/qris`, `GET /api/payments/:id/status`, `POST /api/payments/:id/cancel`, `POST /api/unmet-requests`, `POST /api/email/test`, `POST /api/whatsapp/test`.

## 9. Desain UI
### 9.1 Arah visual
Bersih, tegas, modern, terasa seperti aplikasi kesehatan profesional. Referensi: aplikasi kesehatan mobile dengan latar abu kebiruan sangat terang, kartu putih bersudut membulat, satu kartu highlight biru solid berisi informasi terpenting, chip/pill berwarna lembut, ikon garis tipis, banyak ruang kosong, bottom navigation dengan item aktif berbentuk pill biru solid.

**Dilarang:** gradasi warna dalam bentuk apa pun, glassmorphism/blur, warna neon, ungu, emoji di UI, ikon sparkle/AI, blob dekoratif, ilustrasi stok, bayangan tebal, judul huruf kapital semua, sudut lebih dari 24 px (kecuali pill).

### 9.2 Token warna (`public/css/tokens.css`)
```
--primary-50:#EEF4FF; --primary-100:#DCE8FF; --primary-600:#2F6FED (utama);
--primary-700:#2459C7 (hover); --primary-800:#1D47A0 (active);
--secondary-50:#E6F6F4; --secondary-600:#0E9F8E (teal, aksen pendamping); --secondary-700:#0B8274;
--ink-900:#0F1A33 (judul); --ink-700:#344054 (teks); --ink-500:#667085 (teks sekunder); --ink-300:#D0D5DD;
--border:#E6EBF2; --bg:#F5F7FB; --surface:#FFFFFF; --surface-muted:#F8FAFC;
--success-600:#16A34A; --success-50:#EAF7EE;
--warning-600:#D97706; --warning-50:#FEF4E6;
--danger-600:#E5484D;  --danger-50:#FDECEC;
```
Biru dipakai untuk aksi utama, item navigasi aktif, kartu highlight, dan fokus. Teal (secondary) dipakai hemat (≤ 10% area berwarna): ikon tile aksi cepat, seri kedua grafik, badge "Member", status "Siap diserahkan".

**Badge golongan obat** (mengikuti warna logo kemasan): bebas = hijau, bebas terbatas = biru, keras = merah dengan huruf "K", psikotropika dan narkotika = merah tua `#9F1239`, prekursor/OOT = amber, alkes/suplemen = abu-abu. Badge berbentuk pill: latar warna 50, teks warna 600/700.

### 9.3 Tipografi
Plus Jakarta Sans (dari `@fontsource/plus-jakarta-sans`, berat 400/500/600/700, dilayani lokal). Skala: judul halaman 24/32 bold; subjudul 20/28 semibold; judul kartu 16/24 semibold; isi 14/22 regular-medium; kecil 12/18 medium. Semua angka memakai `font-variant-numeric: tabular-nums`.

### 9.4 Komponen
- **Kartu:** latar putih, radius 16 px, border 1 px `--border`, bayangan `0 1px 2px rgba(16,24,40,.04), 0 4px 16px rgba(16,24,40,.05)`, padding 20–24 px.
- **Kartu highlight:** latar `--primary-600` solid, teks putih, radius 20 px.
- **Tombol:** tinggi 44 px (compact 36 px), radius 12 px, teks 14 semibold. Varian: primary (biru solid), secondary (putih + border), soft (latar primary-50, teks primary-700), ghost, danger.
- **Input:** tinggi 44 px, radius 12 px, border `--ink-300`; fokus: border primary + ring 3 px `rgba(47,111,237,.2)`. Kolom pencarian dengan ikon di kiri dan tombol filter kotak biru di kanan.
- **Pemilih tanggal cepat:** deretan kotak hari/tanggal, yang aktif biru solid (untuk filter laporan dan dashboard).
- **Tabel:** header latar `--surface-muted`, teks 12 semibold `--ink-500`, baris 52 px, hover `#F8FAFF`, tanpa zebra. Di layar < 768 px berubah menjadi daftar kartu.
- **Panel QRIS:** kartu putih di tengah modal, QR minimal 280 px di desktop, total besar di atasnya, hitung mundur dan status ("Menunggu pembayaran…", "Pembayaran diterima") di bawahnya.
- **Modal**, **toast** (pojok kanan atas desktop, bawah di mobile), **empty state** (ikon + satu kalimat + tombol aksi), **skeleton loading**.
- **Ikon:** Lucide (`lucide-static`), 20 px, stroke 1.75.
- **Grafik:** Chart.js; garis/batang biru primary, seri kedua teal, gridline `#EEF1F6`, tanpa isian gradasi.
- **Animasi:** 150–200 ms ease-out untuk hover dan modal; hormati `prefers-reduced-motion`.

### 9.5 Layout responsif
- **≥ 1024 px:** sidebar putih 256 px (logo MediQu, menu dikelompokkan per modul, item aktif latar primary-50 teks primary-700) + topbar 64 px (judul halaman, pencarian global obat, nama pengguna dan peran). Konten maksimal 1440 px, padding 24 px.
- **768–1023 px:** sidebar bisa diciutkan menjadi ikon saja.
- **< 768 px:** sidebar diganti bottom navigation 64 px dengan 4 menu utama sesuai peran + "Lainnya" (bottom sheet). Item aktif: pill biru solid dengan ikon dan label putih.
- Target uji: 360, 768, 1024, 1280, 1440 px. Tidak boleh ada scroll horizontal pada halaman (kecuali tabel lebar yang dibungkus kontainer scroll).
- Aksesibilitas: kontras minimal WCAG AA, fokus keyboard selalu terlihat, target sentuh minimal 44 px, label pada setiap input.

## 10. Kebutuhan non-fungsional
- Halaman biasa dimuat < 1 detik di localhost; pencarian POS < 300 ms untuk 10.000 produk.
- Semua operasi yang mengubah stok atau uang berjalan dalam transaksi database.
- Error ditangani terpusat: halaman error ramah pengguna dalam Bahasa Indonesia, detail teknis dicatat di `logs/app.log` (rotasi harian, simpan 14 hari).
- Browser yang didukung: Chrome dan Edge versi terbaru.

## 11. Keamanan
- Password dan PIN di-hash dengan bcryptjs (cost 10).
- Cookie sesi `httpOnly`, `sameSite=lax`, sesi disimpan di MySQL.
- Proteksi CSRF untuk semua request yang mengubah data: token per sesi di input tersembunyi dan header `X-CSRF-Token` untuk fetch.
- Helmet dengan Content Security Policy yang hanya mengizinkan sumber `'self'` (QR dirender lokal sebagai data URL atau SVG inline).
- Validasi semua input dengan zod di server; semua query memakai parameter.
- Upload: hanya jpg/png/webp, maksimal 5 MB, nama file acak.
- Kredensial layanan luar dienkripsi dan tidak pernah dikirim ke browser (R29).
- Panggilan ke Midtrans dan Meta hanya dari server, dengan timeout 10 detik dan penanganan error yang jelas. Jangan pernah mencatat kredensial ke log.

## 12. Data awal
- Selalu: akun admin awal (Bagian 5.1), kategori dasar, nilai default pengaturan (QRIS dinamis nonaktif, mode sandbox).
- Jika `SEED_DEMO=true`: akun apoteker dan kasir contoh; ±30 produk dari berbagai golongan (termasuk OWA, prekursor, psikotropika) dengan satuan bertingkat; 3 supplier; 2 dokter; batch dengan ED bervariasi (1 kedaluwarsa, 2 kedaluwarsa dalam < 90 hari); 5 pasien (1 dengan alergi amoxicillin, 2 dengan persetujuan WhatsApp dan email); transaksi 30 hari terakhir agar dashboard dan grafik terisi.

## 13. Di luar cakupan (jangan dibangun)
Integrasi BPJS/PRB, SATUSEHAT, marketplace, katalog atau pemesanan online oleh pelanggan, pengantaran, multi-cabang, prediksi stok berbasis AI, salinan resep/iter dan penyerahan sebagian, retur parsial dari pelanggan, penjualan B2B dengan faktur, monitoring suhu, aplikasi mobile native, pemrosesan pesan masuk WhatsApp atau chatbot, dan penerimaan webhook.

## 14. Urutan pengerjaan
1. **Fondasi:** struktur proyek, konfigurasi, koneksi DB dengan retry, runner migrasi, auth, peran, CSRF, layout responsif, design token dan komponen dasar, halaman error.
2. **Master data:** obat + satuan bertingkat, kategori, supplier, dokter, import Excel.
3. **Stok masuk:** penerimaan barang dengan batch/ED, service stok (ledger + FEFO), daftar stok, kartu stok.
4. **Kasir:** shift, POS lengkap, pembayaran tunai/transfer/debit/QRIS statis, struk thermal, riwayat penjualan, void, cetak ulang.
5. **QRIS dinamis Midtrans (mode sandbox):** payment intent, polling, rekonsiliasi, fallback otomatis ke QRIS statis.
6. **Pasien & resep:** pasien, alergi, member/poin, resep + racikan, etiket, aturan golongan dan persetujuan PIN.
7. **Pengadaan:** SP (termasuk format khusus), retur supplier, hutang supplier, defecta, permintaan tidak terlayani.
8. **Kontrol stok:** stok opname, pemusnahan + berita acara.
9. **Keuangan & laporan:** biaya, biaya MDR, laba rugi, semua laporan + ekspor Excel, dashboard per peran.
10. **Notifikasi:** antrean pesan, Gmail, WhatsApp Cloud API, ringkasan harian, pengingat tebus obat, struk via WhatsApp/email, pekerjaan terlewat.
11. **Pengaturan, backup, audit.**
12. **Script Windows dan README:** `setup.bat` dan kawan-kawan, konfigurasi Apache, Windows Service, shortcut, panduan Gmail/Midtrans/WhatsApp.
13. **Seed demo dan QA:** jalankan semua skenario di Bagian 15 dan perbaiki sampai lolos.

## 15. Kriteria selesai (skenario uji)
Buat unit test dengan `node:test` untuk konversi satuan, FEFO, harga pokok, total transaksi, poin, harga racikan, dan finalisasi pembayaran idempoten. Lalu pastikan skenario berikut lolos:
1. Di Windows dengan XAMPP dan Node.js terpasang: klik dua kali `setup.bat` → Start Apache dan MySQL → `http://localhost` menampilkan halaman login, tanpa mengetik perintah apa pun. Setelah PC di-restart, aplikasi tetap berjalan begitu XAMPP dinyalakan.
2. Aplikasi menyala sebelum MySQL → tampil halaman "Menunggu database" → tersambung otomatis setelah MySQL dinyalakan.
3. Terima 2 box (1 box = 10 strip = 100 tablet) batch A ED Maret 2027 dan batch B ED Januari 2027 (masing-masing 1 box) → stok 200 tablet. Jual 150 tablet → batch B habis lebih dulu, lalu 50 dari batch A. Kartu stok cocok.
4. Dua kasir menjual sisa stok terakhir bersamaan → satu berhasil, satu gagal dengan pesan jelas, stok tidak minus.
5. Batch kedaluwarsa tidak muncul sebagai stok yang bisa dijual.
6. Obat keras non-OWA ditolak di POS; OWA meminta PIN apoteker; narkotika hanya bisa lewat resep dengan foto resep.
7. Racikan puyer 3 komponen: stok setiap komponen berkurang sesuai FEFO, harga sesuai R7.
8. Pasien alergi amoxicillin → peringatan muncul saat amoxicillin ditambahkan, lanjut hanya dengan PIN apoteker, tercatat di audit.
9. Void mengembalikan stok ke batch yang sama persis dan membatalkan poin.
10. Selisih kas shift dihitung benar, termasuk biaya yang dibayar dari laci.
11. Struk rapi di kertas 58 mm dan 80 mm; cetak ulang berlabel "CETAK ULANG" dan tercatat di audit.
12. Email uji dan pesan WhatsApp uji berhasil; saat internet mati, keduanya masuk antrean dan terkirim otomatis setelah internet kembali.
13. PC baru dinyalakan jam 10:00 → ringkasan harian yang terlewat tetap terkirim.
14. Laporan narkotika bulanan: stok awal + pemasukan − pengeluaran = stok akhir, cocok dengan kartu stok.
15. Kasir membuka `/keuangan/laba-rugi` → 403.
16. Di lebar 360 px: POS bisa dipakai, tabel menjadi kartu, bottom navigation tampil, tidak ada scroll horizontal.
17. Backup otomatis terbentuk dan bisa di-import kembali lewat phpMyAdmin.
18. Browser tidak memuat apa pun dari domain luar (QR dirender lokal); server hanya menghubungi Gmail SMTP, Midtrans, dan Meta Graph API.
19. Di Midtrans sandbox, pembayaran QRIS lewat simulator → transaksi tersimpan otomatis ≤ 5 detik dan struk tercetak.
20. Browser ditutup saat QR tampil, lalu pembayaran dilakukan → rekonsiliasi membuat transaksi; tidak ada transaksi ganda meski status dicek berulang.
21. QR kedaluwarsa → status expired, keranjang tetap ada, kasir bisa memilih metode lain.
22. Internet mati → QRIS otomatis beralih ke QRIS statis dengan konfirmasi manual.
23. Struk dan pengingat WhatsApp hanya terkirim ke pasien dengan `wa_consent = true`; pengingat email hanya ke pasien dengan `email_consent = true`.