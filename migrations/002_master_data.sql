-- 002_master_data: kategori, supplier (PBF), dokter, obat/produk, dan satuan bertingkat (Bagian 5.3)

CREATE TABLE IF NOT EXISTS categories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_categories_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS suppliers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  license_number VARCHAR(100) NULL,
  address VARCHAR(255) NULL,
  phone VARCHAR(30) NULL,
  email VARCHAR(150) NULL,
  payment_term_days INT UNSIGNED NOT NULL DEFAULT 30,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_suppliers_name (name),
  KEY idx_suppliers_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS doctors (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  sip_number VARCHAR(100) NULL,
  practice_place VARCHAR(255) NULL,
  phone VARCHAR(30) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_doctors_name (name),
  KEY idx_doctors_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS products (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(50) NOT NULL,
  barcode VARCHAR(64) NULL,
  name VARCHAR(200) NOT NULL,
  generic_name VARCHAR(255) NULL,
  strength VARCHAR(100) NULL,
  dosage_form VARCHAR(50) NULL,
  manufacturer VARCHAR(150) NULL,
  category_id BIGINT UNSIGNED NULL,
  drug_class ENUM('bebas','bebas_terbatas','keras','psikotropika','narkotika','alkes','suplemen','lainnya') NOT NULL DEFAULT 'bebas',
  is_owa TINYINT(1) NOT NULL DEFAULT 0,
  is_precursor TINYINT(1) NOT NULL DEFAULT 0,
  is_oot TINYINT(1) NOT NULL DEFAULT 0,
  max_qty_per_sale INT UNSIGNED NULL,
  cold_storage TINYINT(1) NOT NULL DEFAULT 0,
  nie VARCHAR(100) NULL,
  base_unit VARCHAR(30) NOT NULL,
  min_stock INT UNSIGNED NOT NULL DEFAULT 0,
  het DECIMAL(15,0) NULL,
  location VARCHAR(50) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_products_sku (sku),
  UNIQUE KEY uq_products_barcode (barcode),
  KEY idx_products_name (name),
  KEY idx_products_generic (generic_name),
  KEY idx_products_category (category_id),
  KEY idx_products_class (drug_class),
  KEY idx_products_location (location),
  KEY idx_products_active (is_active),
  CONSTRAINT fk_products_category FOREIGN KEY (category_id) REFERENCES categories (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_units (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  product_id BIGINT UNSIGNED NOT NULL,
  unit_name VARCHAR(30) NOT NULL,
  conversion_qty INT UNSIGNED NOT NULL DEFAULT 1,
  sell_price DECIMAL(15,0) NOT NULL DEFAULT 0,
  is_base TINYINT(1) NOT NULL DEFAULT 0,
  barcode VARCHAR(64) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_product_units_name (product_id, unit_name),
  UNIQUE KEY uq_product_units_barcode (barcode),
  KEY idx_product_units_product (product_id, conversion_qty),
  CONSTRAINT fk_product_units_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kategori dasar (Bagian 12). Bisa diubah/dinonaktifkan pengguna; tidak dibuat ulang.
INSERT IGNORE INTO categories (name) VALUES
  ('Analgesik & Antipiretik'),
  ('Antibiotik & Antiinfeksi'),
  ('Batuk, Pilek & Flu'),
  ('Saluran Cerna'),
  ('Kardiovaskular'),
  ('Diabetes'),
  ('Vitamin & Suplemen'),
  ('Kulit & Topikal'),
  ('Mata & Telinga'),
  ('Ibu & Anak'),
  ('Alat Kesehatan'),
  ('Lainnya');
