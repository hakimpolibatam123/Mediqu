-- 004_sales: shift kasir, penjualan (POS), alokasi batch per item, permintaan tidak terlayani
-- (Bagian 5.6, 5.7, 5.10, R3, R8, R9, R12–R14, R21)

CREATE TABLE IF NOT EXISTS shifts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  opened_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  opening_cash DECIMAL(15,0) NOT NULL DEFAULT 0,
  closed_at DATETIME NULL,
  expected_cash DECIMAL(15,0) NULL,
  counted_cash DECIMAL(15,0) NULL,
  difference DECIMAL(15,0) NULL,
  note VARCHAR(255) NULL,
  status ENUM('open','closed') NOT NULL DEFAULT 'open',
  -- R14: satu kasir hanya boleh punya satu shift terbuka (NULL tidak dihitung di UNIQUE).
  open_user_id BIGINT UNSIGNED AS (IF(status = 'open', user_id, NULL)) STORED,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_shifts_open_user (open_user_id),
  KEY idx_shifts_user (user_id, opened_at),
  KEY idx_shifts_opened (opened_at),
  CONSTRAINT fk_shifts_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sales (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  invoice_no VARCHAR(30) NOT NULL,
  client_ref CHAR(36) NULL, -- id keranjang dari POS: mencegah transaksi ganda saat klik/kirim ulang
  shift_id BIGINT UNSIGNED NOT NULL,
  cashier_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NULL,     -- foreign key ke customers ditambahkan di Tahap 6
  customer_name VARCHAR(100) NULL,      -- nama pembeli (wajib untuk prekursor/OOT, R5)
  prescription_id BIGINT UNSIGNED NULL, -- foreign key ke prescriptions ditambahkan di Tahap 6
  subtotal DECIMAL(15,0) NOT NULL DEFAULT 0,
  item_discount_total DECIMAL(15,0) NOT NULL DEFAULT 0,
  transaction_discount DECIMAL(15,0) NOT NULL DEFAULT 0,
  discount_approved_by BIGINT UNSIGNED NULL,
  service_fee_total DECIMAL(15,0) NOT NULL DEFAULT 0,
  rounding DECIMAL(15,0) NOT NULL DEFAULT 0,
  total DECIMAL(15,0) NOT NULL DEFAULT 0,
  cost_total DECIMAL(15,4) NOT NULL DEFAULT 0,
  payment_method ENUM('tunai','qris','transfer','debit') NOT NULL,
  payment_confirmation ENUM('otomatis','manual') NULL,
  payment_intent_id BIGINT UNSIGNED NULL, -- foreign key ke payment_intents ditambahkan di Tahap 5
  payment_ref VARCHAR(100) NULL,
  paid_amount DECIMAL(15,0) NOT NULL DEFAULT 0,
  change_amount DECIMAL(15,0) NOT NULL DEFAULT 0,
  points_earned INT NOT NULL DEFAULT 0,
  points_redeemed INT NOT NULL DEFAULT 0,
  status ENUM('completed','void') NOT NULL DEFAULT 'completed',
  void_reason VARCHAR(255) NULL,
  voided_by BIGINT UNSIGNED NULL,       -- pemberi persetujuan (PIN)
  void_requested_by BIGINT UNSIGNED NULL,
  voided_at DATETIME NULL,
  void_shift_id BIGINT UNSIGNED NULL,   -- shift yang laci kasnya dipakai mengembalikan uang tunai
  print_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sales_invoice (invoice_no),
  UNIQUE KEY uq_sales_client_ref (client_ref),
  KEY idx_sales_created (created_at),
  KEY idx_sales_cashier (cashier_id, created_at),
  KEY idx_sales_shift (shift_id),
  KEY idx_sales_void_shift (void_shift_id),
  KEY idx_sales_status (status, created_at),
  KEY idx_sales_customer (customer_id),
  KEY idx_sales_prescription (prescription_id),
  CONSTRAINT fk_sales_shift FOREIGN KEY (shift_id) REFERENCES shifts (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sales_cashier FOREIGN KEY (cashier_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sales_discount_by FOREIGN KEY (discount_approved_by) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sales_voided_by FOREIGN KEY (voided_by) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sales_void_requested_by FOREIGN KEY (void_requested_by) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sales_void_shift FOREIGN KEY (void_shift_id) REFERENCES shifts (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sale_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sale_id BIGINT UNSIGNED NOT NULL,
  item_kind ENUM('product','compound') NOT NULL DEFAULT 'product',
  product_id BIGINT UNSIGNED NULL,
  unit_id BIGINT UNSIGNED NULL,
  -- R8: salinan data saat transaksi (struk & laporan lama tidak berubah walau master berubah)
  name_snapshot VARCHAR(200) NOT NULL,
  unit_snapshot VARCHAR(30) NOT NULL,
  drug_class_snapshot VARCHAR(20) NULL,
  conversion_qty INT UNSIGNED NOT NULL DEFAULT 1,
  qty INT UNSIGNED NOT NULL,
  qty_base INT UNSIGNED NOT NULL,
  unit_price DECIMAL(15,0) NOT NULL,
  discount DECIMAL(15,0) NOT NULL DEFAULT 0,
  line_total DECIMAL(15,0) NOT NULL,
  cost_total DECIMAL(15,4) NOT NULL DEFAULT 0,
  is_prescription TINYINT(1) NOT NULL DEFAULT 0,
  prescription_item_id BIGINT UNSIGNED NULL, -- foreign key ditambahkan di Tahap 6
  approved_by BIGINT UNSIGNED NULL,          -- persetujuan OWA (R5)
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_sale_items_sale (sale_id),
  KEY idx_sale_items_product (product_id),
  CONSTRAINT fk_sale_items_sale FOREIGN KEY (sale_id) REFERENCES sales (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sale_items_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sale_items_unit FOREIGN KEY (unit_id) REFERENCES product_units (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sale_items_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sale_item_batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sale_item_id BIGINT UNSIGNED NOT NULL,
  batch_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  qty_base INT UNSIGNED NOT NULL,
  cost_per_base_unit DECIMAL(15,4) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_sib_item (sale_item_id),
  KEY idx_sib_batch (batch_id),
  KEY idx_sib_product (product_id),
  CONSTRAINT fk_sib_item FOREIGN KEY (sale_item_id) REFERENCES sale_items (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sib_batch FOREIGN KEY (batch_id) REFERENCES batches (id) ON DELETE RESTRICT,
  CONSTRAINT fk_sib_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS unmet_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  product_id BIGINT UNSIGNED NULL,
  requested_name VARCHAR(200) NOT NULL,
  qty INT UNSIGNED NOT NULL DEFAULT 1,
  note VARCHAR(255) NULL,
  user_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_unmet_created (created_at),
  KEY idx_unmet_product (product_id),
  CONSTRAINT fk_unmet_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE SET NULL,
  CONSTRAINT fk_unmet_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
