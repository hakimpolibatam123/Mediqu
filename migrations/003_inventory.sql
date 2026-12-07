-- 003_inventory: penerimaan barang, batch, dan ledger mutasi stok (Bagian 5.4, 5.5, R1–R4, R10)

CREATE TABLE IF NOT EXISTS goods_receipts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  receipt_no VARCHAR(30) NOT NULL,
  supplier_id BIGINT UNSIGNED NOT NULL,
  purchase_order_id BIGINT UNSIGNED NULL, -- foreign key ke purchase_orders ditambahkan saat modul SP dibuat (Tahap 7)
  invoice_no VARCHAR(50) NOT NULL,
  invoice_date DATE NOT NULL,
  received_date DATE NOT NULL,
  due_date DATE NULL,
  subtotal DECIMAL(15,2) NOT NULL DEFAULT 0,
  discount_total DECIMAL(15,2) NOT NULL DEFAULT 0,
  ppn_total DECIMAL(15,2) NOT NULL DEFAULT 0,
  total DECIMAL(15,2) NOT NULL DEFAULT 0,
  paid_total DECIMAL(15,2) NOT NULL DEFAULT 0,
  payment_status ENUM('unpaid','partial','paid') NOT NULL DEFAULT 'unpaid',
  notes VARCHAR(255) NULL,
  received_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_goods_receipts_no (receipt_no),
  UNIQUE KEY uq_goods_receipts_invoice (supplier_id, invoice_no),
  KEY idx_goods_receipts_received (received_date),
  KEY idx_goods_receipts_due (due_date),
  KEY idx_goods_receipts_payment (payment_status),
  KEY idx_goods_receipts_po (purchase_order_id),
  CONSTRAINT fk_goods_receipts_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_goods_receipts_user FOREIGN KEY (received_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS goods_receipt_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  goods_receipt_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  unit_id BIGINT UNSIGNED NOT NULL,
  unit_name VARCHAR(30) NOT NULL,        -- salinan nama satuan saat diterima
  qty INT UNSIGNED NOT NULL,
  conversion_qty INT UNSIGNED NOT NULL,  -- salinan isi satuan saat diterima
  qty_base INT UNSIGNED NOT NULL,        -- R1: qty × conversion_qty
  unit_cost DECIMAL(15,2) NOT NULL,
  discount_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
  ppn_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
  cost_per_base_unit DECIMAL(15,4) NOT NULL, -- R10
  batch_no VARCHAR(50) NOT NULL,
  expiry_date DATE NOT NULL,
  batch_id BIGINT UNSIGNED NULL,
  line_total DECIMAL(15,2) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_gri_receipt (goods_receipt_id),
  KEY idx_gri_product (product_id),
  CONSTRAINT fk_gri_receipt FOREIGN KEY (goods_receipt_id) REFERENCES goods_receipts (id) ON DELETE RESTRICT,
  CONSTRAINT fk_gri_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT,
  CONSTRAINT fk_gri_unit FOREIGN KEY (unit_id) REFERENCES product_units (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS batches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  product_id BIGINT UNSIGNED NOT NULL,
  batch_no VARCHAR(50) NOT NULL,
  expiry_date DATE NOT NULL,
  cost_per_base_unit DECIMAL(15,4) NOT NULL DEFAULT 0,
  qty_on_hand INT NOT NULL DEFAULT 0,
  status ENUM('active','destroyed') NOT NULL DEFAULT 'active',
  goods_receipt_item_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_batches_product_expiry (product_id, expiry_date),
  KEY idx_batches_expiry (expiry_date),
  KEY idx_batches_no (batch_no),
  CONSTRAINT chk_batches_qty CHECK (qty_on_hand >= 0),
  CONSTRAINT fk_batches_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT,
  CONSTRAINT fk_batches_gri FOREIGN KEY (goods_receipt_item_id) REFERENCES goods_receipt_items (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE goods_receipt_items
  ADD CONSTRAINT fk_gri_batch FOREIGN KEY (batch_id) REFERENCES batches (id) ON DELETE RESTRICT;

-- Ledger (R2): setiap perubahan batches.qty_on_hand wajib punya satu baris di sini. Tidak pernah diubah/dihapus.
CREATE TABLE IF NOT EXISTS stock_movements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  batch_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  type ENUM('receive','sale','sale_void','return_supplier','opname','destroy') NOT NULL,
  qty_change INT NOT NULL,
  qty_after INT NOT NULL,
  ref_type VARCHAR(30) NULL,
  ref_id BIGINT UNSIGNED NULL,
  note VARCHAR(255) NULL,
  user_id BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_movements_product (product_id, id),
  KEY idx_movements_batch (batch_id, id),
  KEY idx_movements_ref (ref_type, ref_id),
  KEY idx_movements_created (created_at),
  CONSTRAINT fk_movements_batch FOREIGN KEY (batch_id) REFERENCES batches (id) ON DELETE RESTRICT,
  CONSTRAINT fk_movements_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE RESTRICT,
  CONSTRAINT fk_movements_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
