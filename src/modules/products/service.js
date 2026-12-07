import { getPool, withTransaction } from '../../config/db.js';
import { audit } from '../../services/audit.js';
import { nextSku } from '../../services/sequence.js';
import { today } from '../../services/stock.js';
import { fuzzyProductIds, invalidateProductSearchCache } from '../../services/search.js';
import { HttpError } from '../../lib/http-error.js';
import { isDuplicateKey, isReferenced, duplicateKeyName } from '../../lib/db-errors.js';

export const PRODUCT_FIELDS = [
  'sku', 'barcode', 'name', 'generic_name', 'strength', 'dosage_form', 'manufacturer', 'category_id', 'drug_class',
  'is_owa', 'is_precursor', 'is_oot', 'max_qty_per_sale', 'cold_storage', 'nie', 'base_unit', 'min_stock', 'het',
  'location', 'is_active',
];

/** Error validasi bisnis yang ditampilkan di field form. */
export class FieldError extends HttpError {
  constructor(errors, status = 422) {
    super(status, Object.values(errors)[0]);
    this.fieldErrors = errors;
  }
}

// ---------- Baca ----------

export async function listProducts({ q, drugClass, categoryId, status, location, limit, offset }) {
  const where = [];
  const params = [];
  if (q) {
    where.push(
      `(p.name LIKE ? OR p.generic_name LIKE ? OR p.sku LIKE ? OR p.barcode = ?
        OR EXISTS (SELECT 1 FROM product_units bu WHERE bu.product_id = p.id AND bu.barcode = ?))`,
    );
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, q, q);
  }
  if (drugClass) {
    if (drugClass === 'prekursor') where.push('p.is_precursor = 1');
    else if (drugClass === 'oot') where.push('p.is_oot = 1');
    else if (drugClass === 'owa') where.push('p.is_owa = 1');
    else {
      where.push('p.drug_class = ?');
      params.push(drugClass);
    }
  }
  if (categoryId) {
    where.push('p.category_id = ?');
    params.push(categoryId);
  }
  if (location) {
    where.push('p.location = ?');
    params.push(location);
  }
  if (status !== 'semua') {
    where.push('p.is_active = ?');
    params.push(status === 'nonaktif' ? 0 : 1);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const pool = getPool();
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM products p ${whereSql}`, params);
  const [rows] = await pool.query(
    `SELECT p.id, p.sku, p.barcode, p.name, p.generic_name, p.strength, p.dosage_form, p.drug_class, p.is_owa,
            p.is_precursor, p.is_oot, p.cold_storage, p.location, p.min_stock, p.base_unit, p.is_active,
            c.name AS category_name,
            (SELECT b.cost_per_base_unit FROM batches b WHERE b.product_id = p.id ORDER BY b.id DESC LIMIT 1) AS latest_cost
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       ${whereSql}
      ORDER BY p.name ASC, p.id ASC
      LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  if (rows.length) {
    const [units] = await pool.query(
      `SELECT product_id, unit_name, conversion_qty, sell_price, is_base
         FROM product_units WHERE product_id IN (?) ORDER BY conversion_qty ASC`,
      [rows.map((r) => r.id)],
    );
    const byProduct = new Map();
    for (const u of units) {
      if (!byProduct.has(u.product_id)) byProduct.set(u.product_id, []);
      byProduct.get(u.product_id).push(u);
    }
    for (const r of rows) r.units = byProduct.get(r.id) || [];
  }
  return { total: Number(total), rows };
}

export async function getProduct(id, conn = getPool()) {
  const [rows] = await conn.execute(
    `SELECT p.*, c.name AS category_name
       FROM products p LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.id = ?`,
    [id],
  );
  if (!rows.length) return null;
  const product = rows[0];
  const [units] = await conn.execute(
    'SELECT id, unit_name, conversion_qty, sell_price, is_base, barcode FROM product_units WHERE product_id = ? ORDER BY conversion_qty ASC',
    [id],
  );
  product.units = units;
  return product;
}

export async function listCategoryOptions(includeId = null) {
  const [rows] = await getPool().execute(
    'SELECT id, name, is_active FROM categories WHERE is_active = 1 OR id = ? ORDER BY name',
    [includeId ?? 0],
  );
  return rows;
}

export async function listLocations() {
  const [rows] = await getPool().query(
    "SELECT DISTINCT location FROM products WHERE location IS NOT NULL AND location <> '' ORDER BY location",
  );
  return rows.map((r) => r.location);
}

// ---------- Tulis ----------

/** Barcode harus unik di seluruh produk & satuan (scanner memetakan barcode -> satuan). */
export async function findBarcodeConflicts(conn, codes, excludeProductId = 0) {
  const list = [...new Set(codes.filter(Boolean))];
  if (!list.length) return [];
  const [a] = await conn.query('SELECT barcode, name FROM products WHERE barcode IN (?) AND id <> ?', [list, excludeProductId]);
  const [b] = await conn.query(
    `SELECT u.barcode, p.name FROM product_units u JOIN products p ON p.id = u.product_id
      WHERE u.barcode IN (?) AND u.product_id <> ?`,
    [list, excludeProductId],
  );
  return [...a, ...b];
}

async function assertBarcodesFree(conn, data, excludeProductId = 0) {
  const conflicts = await findBarcodeConflicts(conn, [data.barcode, ...data.units.map((u) => u.barcode)], excludeProductId);
  if (!conflicts.length) return;
  const errors = {};
  for (const c of conflicts) {
    const msg = `Barcode sudah dipakai "${c.name}"`;
    if (c.barcode === data.barcode) errors.barcode = msg;
    data.units.forEach((u) => {
      if (u.barcode === c.barcode) errors[`unit_barcode_${u.slot}`] = msg;
    });
  }
  throw new FieldError(errors, 409);
}

async function assertSkuFree(conn, sku, excludeProductId = 0) {
  const [rows] = await conn.execute('SELECT id FROM products WHERE sku = ? AND id <> ?', [sku, excludeProductId]);
  if (rows.length) throw new FieldError({ sku: 'SKU sudah dipakai obat lain' }, 409);
}

async function assertCategory(conn, categoryId, currentCategoryId = null) {
  if (!categoryId) return;
  const [rows] = await conn.execute('SELECT id, is_active FROM categories WHERE id = ?', [categoryId]);
  if (!rows.length || (!rows[0].is_active && categoryId !== currentCategoryId)) {
    throw new FieldError({ category_id: 'Kategori tidak ditemukan atau nonaktif' });
  }
}

const productRow = (data) => ({
  ...Object.fromEntries(PRODUCT_FIELDS.map((f) => [f, data[f] ?? null])),
  base_unit: data.units[0].unit_name,
  is_owa: data.is_owa ? 1 : 0,
  is_precursor: data.is_precursor ? 1 : 0,
  is_oot: data.is_oot ? 1 : 0,
  cold_storage: data.cold_storage ? 1 : 0,
  is_active: data.is_active ? 1 : 0,
  min_stock: data.min_stock ?? 0,
});

function translateDbError(err) {
  if (isDuplicateKey(err)) {
    const key = duplicateKeyName(err);
    if (key === 'uq_products_sku') return new FieldError({ sku: 'SKU sudah dipakai obat lain' }, 409);
    if (key === 'uq_products_barcode') return new FieldError({ barcode: 'Barcode sudah dipakai obat lain' }, 409);
    if (key === 'uq_product_units_barcode') return new FieldError({ _form: 'Barcode satuan sudah dipakai obat lain' }, 409);
    if (key === 'uq_product_units_name') return new FieldError({ _form: 'Nama satuan tidak boleh sama' }, 409);
  }
  return err;
}

async function insertUnits(conn, productId, units) {
  for (const [i, u] of units.entries()) {
    await conn.execute(
      'INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price, is_base, barcode) VALUES (?, ?, ?, ?, ?, ?)',
      [productId, u.unit_name, u.conversion_qty, u.sell_price, i === 0 ? 1 : 0, i === 0 ? null : u.barcode],
    );
  }
}

/** Insert produk di dalam transaksi yang sudah berjalan (dipakai form & import). */
export async function insertProduct(conn, data, { userId, ip, auditAction = 'product_create' } = {}) {
  const sku = data.sku || (await nextSku(conn));
  if (data.sku) await assertSkuFree(conn, sku);
  await assertBarcodesFree(conn, data);
  await assertCategory(conn, data.category_id);
  const row = productRow({ ...data, sku });
  const cols = Object.keys(row);
  const [res] = await conn.execute(
    `INSERT INTO products (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    cols.map((c) => row[c]),
  );
  await insertUnits(conn, res.insertId, data.units);
  invalidateProductSearchCache();
  if (auditAction) {
    await audit(
      { userId, action: auditAction, entity: 'products', entityId: res.insertId, after: { ...row, units: data.units.map(unitAudit) }, ip },
      conn,
    );
  }
  return { id: res.insertId, sku };
}

const unitAudit = (u) => ({ unit_name: u.unit_name, conversion_qty: u.conversion_qty, sell_price: u.sell_price, barcode: u.barcode ?? null });

export async function createProduct(data, ctx) {
  try {
    return await withTransaction((conn) => insertProduct(conn, data, ctx));
  } catch (err) {
    throw translateDbError(err);
  }
}

/**
 * Ubah produk + satuannya. `canEditPrice=false` (apoteker): harga satuan yang sudah ada
 * dipertahankan; harga hanya boleh diisi untuk satuan baru (lihat DECISIONS.md D-21).
 */
export async function updateProduct(id, data, removeUnitIds, { userId, ip }) {
  try {
    return await withTransaction(async (conn) => {
      const [locked] = await conn.execute('SELECT id FROM products WHERE id = ? FOR UPDATE', [id]);
      if (!locked.length) throw new HttpError(404, 'Obat tidak ditemukan.');
      const before = await getProduct(id, conn);
      const existingIds = new Set(before.units.map((u) => Number(u.id)));
      const baseUnit = before.units.find((u) => u.is_base);

      // Satuan dasar selalu baris pertama dan id-nya tidak bisa diganti.
      data.units[0].id = baseUnit ? Number(baseUnit.id) : null;
      for (const u of data.units.slice(1)) {
        if (u.id && !existingIds.has(u.id)) throw new HttpError(400, 'Data satuan tidak valid. Muat ulang halaman.');
      }
      for (const rid of removeUnitIds) {
        if (!existingIds.has(rid) || rid === data.units[0].id) throw new HttpError(400, 'Data satuan tidak valid. Muat ulang halaman.');
      }

      const sku = data.sku || before.sku;
      await assertSkuFree(conn, sku, id);
      await assertBarcodesFree(conn, data, id);
      await assertCategory(conn, data.category_id, before.category_id);

      const row = productRow({ ...data, sku });
      const cols = Object.keys(row);
      await conn.execute(`UPDATE products SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
        ...cols.map((c) => row[c]),
        id,
      ]);

      // Urutan: hapus -> ubah -> tambah, agar nama/barcode yang dipindah tidak bentrok.
      for (const rid of removeUnitIds) {
        try {
          await conn.execute('DELETE FROM product_units WHERE id = ? AND product_id = ?', [rid, id]);
        } catch (err) {
          if (isReferenced(err)) {
            const name = before.units.find((u) => Number(u.id) === rid)?.unit_name;
            throw new FieldError({ _form: `Satuan "${name}" sudah dipakai di transaksi sehingga tidak bisa dihapus.` }, 409);
          }
          throw err;
        }
      }
      for (const u of data.units.filter((x) => x.id)) {
        await conn.execute(
          'UPDATE product_units SET unit_name = ?, conversion_qty = ?, sell_price = ?, barcode = ? WHERE id = ? AND product_id = ?',
          [u.unit_name, u.conversion_qty, u.sell_price, u === data.units[0] ? null : u.barcode, u.id, id],
        );
      }
      for (const u of data.units.filter((x) => !x.id)) {
        await conn.execute(
          'INSERT INTO product_units (product_id, unit_name, conversion_qty, sell_price, is_base, barcode) VALUES (?, ?, ?, ?, 0, ?)',
          [id, u.unit_name, u.conversion_qty, u.sell_price, u.barcode],
        );
      }

      const beforeRow = Object.fromEntries(PRODUCT_FIELDS.map((f) => [f, before[f]]));
      await audit(
        {
          userId,
          action: 'product_update',
          entity: 'products',
          entityId: id,
          before: { ...beforeRow, units: before.units.map(unitAudit) },
          after: { ...row, units: data.units.map(unitAudit) },
          ip,
        },
        conn,
      );

      // R22: perubahan harga dicatat terpisah agar mudah ditelusuri.
      const priceChanges = [];
      for (const u of before.units) {
        const now = data.units.find((x) => x.id === Number(u.id));
        if (!now) priceChanges.push({ unit: u.unit_name, before: Number(u.sell_price), after: null });
        else if (Number(u.sell_price) !== now.sell_price) priceChanges.push({ unit: now.unit_name, before: Number(u.sell_price), after: now.sell_price });
      }
      for (const u of data.units.filter((x) => !x.id)) priceChanges.push({ unit: u.unit_name, before: null, after: u.sell_price });
      if (Number(before.het ?? -1) !== Number(row.het ?? -1)) priceChanges.push({ field: 'het', before: before.het, after: row.het });
      if (priceChanges.length) {
        await audit(
          { userId, action: 'price_change', entity: 'products', entityId: id, before: { product: before.name }, after: { changes: priceChanges }, ip },
          conn,
        );
      }
      invalidateProductSearchCache();
      return { id, sku };
    });
  } catch (err) {
    throw translateDbError(err);
  }
}

export async function setProductActive(id, active, { userId, ip }) {
  await getPool().execute('UPDATE products SET is_active = ? WHERE id = ?', [active ? 1 : 0, id]);
  invalidateProductSearchCache();
  await audit({
    userId,
    action: active ? 'product_activate' : 'product_deactivate',
    entity: 'products',
    entityId: id,
    before: { is_active: !active },
    after: { is_active: active },
    ip,
  });
}

/** Hapus permanen hanya jika belum pernah dirujuk (R23). Mengembalikan false jika sudah dipakai. */
export async function deleteProduct(product, { userId, ip }) {
  try {
    await withTransaction(async (conn) => {
      await conn.execute('DELETE FROM products WHERE id = ?', [product.id]);
      invalidateProductSearchCache();
      await audit(
        { userId, action: 'product_delete', entity: 'products', entityId: product.id, before: { sku: product.sku, name: product.name }, ip },
        conn,
      );
    });
    return true;
  } catch (err) {
    if (isReferenced(err)) return false;
    throw err;
  }
}

// ---------- Pencarian cepat (API) ----------

/**
 * Cari obat aktif untuk form penerimaan & kasir. Barcode yang cocok persis (obat atau satuan)
 * didahulukan dan mengisi `matched_unit_id`. Harga pokok hanya disertakan bila `includeCost`.
 */
export async function searchProducts({ q, limit = 20, includeCost = false, onDate }) {
  const pool = getPool();
  const term = String(q || '').trim().slice(0, 100);
  if (!term) return [];

  const [byCode] = await pool.query(
    `SELECT p.id, NULL AS unit_id FROM products p WHERE p.barcode = ? AND p.is_active = 1
     UNION ALL
     SELECT u.product_id, u.id FROM product_units u JOIN products p ON p.id = u.product_id
      WHERE u.barcode = ? AND p.is_active = 1
     LIMIT 1`,
    [term, term],
  );
  let ids;
  let matchedUnitId = null;
  if (byCode.length) {
    ids = [Number(byCode[0].id)];
    matchedUnitId = byCode[0].unit_id ? Number(byCode[0].unit_id) : 'base';
  } else {
    const like = `%${term}%`;
    const [rows] = await pool.query(
      `SELECT p.id FROM products p
        WHERE p.is_active = 1 AND (p.name LIKE ? OR p.generic_name LIKE ? OR p.sku = ?)
        ORDER BY (p.name LIKE ?) DESC, p.name ASC
        LIMIT ?`,
      [like, like, term.toUpperCase(), `${term}%`, limit],
    );
    ids = rows.map((r) => Number(r.id));
    // Toleran salah ketik: hasil LIKE < 3 -> tambah hasil mirip (trigram) dari cache nama produk.
    if (ids.length < 3 && term.length >= 3) {
      ids = ids.concat(await fuzzyProductIds(term, { limit: limit - ids.length, excludeIds: ids }));
    }
  }
  return loadSearchItems(ids, { includeCost, onDate, matchedUnitId });
}

/** Muat data tampilan (stok bisa dijual, satuan & harga) untuk daftar id, mempertahankan urutan id. */
async function loadSearchItems(ids, { includeCost = false, onDate, matchedUnitId = null } = {}) {
  if (!ids.length) return [];
  const pool = getPool();
  const day = onDate || today();
  const [products] = await pool.query(
    `SELECT p.id, p.sku, p.name, p.generic_name, p.strength, p.dosage_form, p.drug_class, p.is_owa, p.is_precursor,
            p.is_oot, p.max_qty_per_sale, p.cold_storage, p.base_unit, p.het, p.location,
            COALESCE((SELECT SUM(b.qty_on_hand) FROM batches b
                       WHERE b.product_id = p.id AND b.status = 'active' AND b.expiry_date > ?), 0) AS stock
            ${includeCost ? `, (SELECT b2.cost_per_base_unit FROM batches b2 WHERE b2.product_id = p.id ORDER BY b2.id DESC LIMIT 1) AS last_cost` : ''}
       FROM products p WHERE p.id IN (?)`,
    [day, ids],
  );
  const [units] = await pool.query(
    `SELECT id, product_id, unit_name, conversion_qty, sell_price, is_base, barcode
       FROM product_units WHERE product_id IN (?) ORDER BY conversion_qty ASC`,
    [ids],
  );
  const order = new Map(ids.map((id, i) => [id, i]));
  return products
    .sort((a, b) => order.get(Number(a.id)) - order.get(Number(b.id)))
    .map((p) => {
      const pu = units.filter((u) => Number(u.product_id) === Number(p.id));
      const base = pu.find((u) => u.is_base);
      return {
        ...p,
        stock: Number(p.stock),
        ...(includeCost ? { last_cost: p.last_cost === null || p.last_cost === undefined ? null : Number(p.last_cost) } : {}),
        units: pu.map(({ product_id, ...u }) => u),
        matched_unit_id: matchedUnitId === 'base' ? (base ? Number(base.id) : null) : matchedUnitId,
      };
    });
}

/**
 * Saran pengganti (5.6): obat aktif lain dengan nama generik, kekuatan, dan bentuk sediaan yang sama
 * (tanpa membedakan huruf besar/kecil) dan masih punya stok yang bisa dijual.
 */
export async function findSubstitutes(productId, { limit = 10, onDate = today() } = {}) {
  const [[p]] = await getPool().query('SELECT generic_name, strength, dosage_form FROM products WHERE id = ?', [productId]);
  if (!p || !p.generic_name) return [];
  const [rows] = await getPool().query(
    `SELECT p.id FROM products p
      WHERE p.is_active = 1 AND p.id <> ?
        AND LOWER(TRIM(p.generic_name)) = LOWER(TRIM(?))
        AND LOWER(TRIM(COALESCE(p.strength, ''))) = LOWER(TRIM(COALESCE(?, '')))
        AND LOWER(TRIM(COALESCE(p.dosage_form, ''))) = LOWER(TRIM(COALESCE(?, '')))
        AND EXISTS (SELECT 1 FROM batches b WHERE b.product_id = p.id AND b.status = 'active'
                     AND b.expiry_date > ? AND b.qty_on_hand > 0)
      ORDER BY p.name LIMIT ?`,
    [productId, p.generic_name, p.strength, p.dosage_form, onDate, limit],
  );
  return loadSearchItems(rows.map((r) => Number(r.id)), { onDate });
}

/** Ringkasan stok untuk halaman detail obat. */
export async function getProductStockSummary(productId, onDate = today()) {
  const [[row]] = await getPool().query(
    `SELECT COALESCE(SUM(CASE WHEN expiry_date > ? THEN qty_on_hand END), 0) AS sellable,
            COALESCE(SUM(CASE WHEN expiry_date <= ? THEN qty_on_hand END), 0) AS expired,
            SUM(qty_on_hand > 0 AND expiry_date > ?) AS batch_count,
            MIN(CASE WHEN expiry_date > ? AND qty_on_hand > 0 THEN expiry_date END) AS nearest_expiry,
            (SELECT cost_per_base_unit FROM batches WHERE product_id = ? ORDER BY id DESC LIMIT 1) AS latest_cost
       FROM batches WHERE product_id = ? AND status = 'active'`,
    [onDate, onDate, onDate, onDate, productId, productId],
  );
  return {
    sellable: Number(row.sellable),
    expired: Number(row.expired),
    batchCount: Number(row.batch_count || 0),
    nearestExpiry: row.nearest_expiry,
    latestCost: row.latest_cost === null ? null : Number(row.latest_cost),
  };
}
