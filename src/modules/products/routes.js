import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../../middleware/auth.js';
import { requireMenu, requireRole } from '../../middleware/roles.js';
import { getPool } from '../../config/db.js';
import { DRUG_CLASSES, DRUG_CLASS_LABELS, DOSAGE_FORMS, UNIT_SUGGESTIONS } from '../../config/drug.js';
import { buildPagination, parsePage } from '../../lib/pagination.js';
import { parseId } from '../../lib/validation.js';
import { HttpError, notFound } from '../../lib/http-error.js';
import { backTo } from '../../lib/redirect.js';
import { productSchema, formToProductInput, productFieldErrors, MAX_UNITS } from './validators.js';
import * as products from './service.js';
import * as importer from './import.js';
import { drugClassRule } from '../pos/rules.js';

const router = Router();

/** Master obat: kasir hanya melihat; admin & apoteker mengelola; harga hanya diubah admin (Bagian 4). */
export const PRODUCT_MANAGERS = ['admin', 'apoteker'];
export const PRICE_EDITORS = ['admin'];

const view = [requireAuth, requireMenu('obat')];
const manage = [requireAuth, requireRole(PRODUCT_MANAGERS)];
const canEditPrice = (user) => user.roles.some((r) => PRICE_EDITORS.includes(r));
const canManage = (user) => user.roles.some((r) => PRODUCT_MANAGERS.includes(r));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(xlsx|csv)$/i.test(file.originalname);
    cb(ok ? null : new HttpError(400, 'Format file harus .xlsx atau .csv.'), ok);
  },
});

function uploadSingle(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(400, 'Ukuran file maksimal 5 MB.'));
    return next(err instanceof HttpError ? err : new HttpError(400, 'File gagal diunggah. Coba lagi.'));
  });
}

async function loadProduct(req) {
  const id = parseId(req.params.id);
  const product = id ? await products.getProduct(id) : null;
  if (!product) throw notFound('Obat tidak ditemukan.');
  return product;
}

/** Produk -> nilai field datar untuk form. */
function productToFormValues(p) {
  const values = {
    sku: p.sku, barcode: p.barcode, name: p.name, generic_name: p.generic_name, strength: p.strength,
    dosage_form: p.dosage_form, manufacturer: p.manufacturer, category_id: p.category_id, drug_class: p.drug_class,
    is_owa: p.is_owa, is_precursor: p.is_precursor, is_oot: p.is_oot, max_qty_per_sale: p.max_qty_per_sale,
    cold_storage: p.cold_storage, nie: p.nie, location: p.location, min_stock: p.min_stock, het: p.het, is_active: p.is_active,
  };
  p.units.forEach((u, i) => {
    const slot = i + 1;
    values[`unit_id_${slot}`] = u.id;
    values[`unit_name_${slot}`] = u.unit_name;
    values[`conversion_${slot}`] = u.conversion_qty;
    values[`price_${slot}`] = u.sell_price;
    values[`unit_barcode_${slot}`] = u.barcode;
  });
  return values;
}

async function renderForm(req, res, { product = null, values, errors = {}, status = 200 }) {
  const categories = await products.listCategoryOptions(product?.category_id);
  res.page(
    'products/form',
    {
      title: product ? `Ubah obat` : 'Tambah obat',
      product,
      values,
      errors,
      categories,
      drugClasses: DRUG_CLASSES,
      dosageForms: DOSAGE_FORMS,
      unitSuggestions: UNIT_SUGGESTIONS,
      maxUnits: MAX_UNITS,
      canEditPrice: canEditPrice(req.user),
      scripts: ['/js/product-form.js'],
    },
    { status },
  );
}

// ---------- Daftar ----------
router.get('/obat', ...view, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const golongan = typeof req.query.golongan === 'string' ? req.query.golongan : '';
  const drugClass = [...DRUG_CLASSES.map((c) => c.value), 'owa', 'prekursor', 'oot'].includes(golongan) ? golongan : '';
  const categoryId = parseId(req.query.kategori);
  const location = typeof req.query.lokasi === 'string' ? req.query.lokasi.slice(0, 50) : '';
  const status = ['aktif', 'nonaktif', 'semua'].includes(req.query.status) ? req.query.status : 'aktif';
  const page = parsePage(req.query.page);

  const perPage = 25;
  const [{ total, rows }, categories, locations] = await Promise.all([
    products.listProducts({ q, drugClass, categoryId, status, location, limit: perPage, offset: (page - 1) * perPage }),
    products.listCategoryOptions(categoryId),
    products.listLocations(),
  ]);
  const pagination = buildPagination({
    page,
    perPage,
    total,
    basePath: '/obat',
    query: { q, golongan: drugClass, kategori: categoryId, lokasi: location, status: status === 'aktif' ? '' : status },
  });

  res.page('products/list', {
    title: 'Obat',
    rows,
    q,
    filters: { golongan: drugClass, kategori: categoryId, lokasi: location, status },
    categories,
    locations,
    drugClasses: DRUG_CLASSES,
    drugClassLabels: DRUG_CLASS_LABELS,
    pagination,
    canManage: canManage(req.user),
  });
});

// ---------- Tambah ----------
router.get('/obat/baru', ...manage, (req, res) => renderForm(req, res, { values: { is_active: 1, drug_class: 'bebas' } }));

router.post('/obat', ...manage, async (req, res) => {
  const { input } = formToProductInput(req.body);
  const parsed = productSchema.safeParse(input);
  if (!parsed.success) {
    return renderForm(req, res, { values: req.body, errors: productFieldErrors(parsed.error, input), status: 422 });
  }
  try {
    const { id } = await products.createProduct(parsed.data, { userId: req.user.id, ip: req.ip });
    req.flash('success', `Obat "${parsed.data.name}" berhasil ditambahkan.`);
    return res.redirect(`/obat/${id}`);
  } catch (err) {
    if (err.fieldErrors) return renderForm(req, res, { values: req.body, errors: err.fieldErrors, status: err.status });
    throw err;
  }
});

// ---------- Import Excel/CSV ----------
router.get('/obat/import', ...manage, (req, res) => {
  res.page('products/import', { title: 'Import obat', maxRows: importer.MAX_IMPORT_ROWS });
});

router.get('/obat/import/template', ...manage, async (req, res) => {
  const [cats] = await getPool().query('SELECT name FROM categories WHERE is_active = 1 ORDER BY name');
  const buffer = await importer.buildTemplate(cats);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', 'attachment; filename="template-import-obat-mediqu.xlsx"');
  res.send(Buffer.from(buffer));
});

router.post('/obat/import', ...manage, uploadSingle, async (req, res) => {
  if (!req.file) {
    req.flash('error', 'Pilih file .xlsx atau .csv terlebih dahulu.');
    return res.redirect('/obat/import');
  }
  let rows;
  try {
    rows = await importer.readImportFile(req.file.buffer, req.file.originalname);
  } catch (err) {
    if (err instanceof HttpError) {
      req.flash('error', err.message);
      return res.redirect('/obat/import');
    }
    throw err;
  }
  const result = await importer.validateImportRows(rows);
  if (req.session.importToken) await importer.dropStash(req.session.importToken);
  req.session.importToken = result.validCount
    ? await importer.stashImport({ userId: req.user.id, fileName: req.file.originalname, items: result.items })
    : null;
  return res.page('products/import-preview', {
    title: 'Pratinjau import obat',
    fileName: req.file.originalname,
    ...result,
    invalid: result.items.filter((i) => !i.data || i.errors.length).slice(0, 500),
    valid: result.items.filter((i) => i.data && !i.errors.length).slice(0, 300),
    drugClassLabels: DRUG_CLASS_LABELS,
  });
});

router.post('/obat/import/konfirmasi', ...manage, async (req, res) => {
  const token = req.session.importToken;
  const stash = await importer.loadStash(token, req.user.id);
  if (!stash) {
    req.flash('error', 'Data pratinjau sudah tidak tersedia. Unggah ulang file.');
    return res.redirect('/obat/import');
  }
  try {
    const { count, categoriesCreated } = await importer.commitImport(stash, { userId: req.user.id, ip: req.ip });
    req.flash(
      'success',
      `${count.toLocaleString('id-ID')} obat berhasil diimport${categoriesCreated ? `, ${categoriesCreated} kategori baru dibuat` : ''}.`,
    );
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    req.flash('error', err.message);
    return res.redirect('/obat/import');
  } finally {
    await importer.dropStash(token);
    req.session.importToken = null;
  }
  return res.redirect('/obat');
});

router.post('/obat/import/batal', ...manage, async (req, res) => {
  await importer.dropStash(req.session.importToken);
  req.session.importToken = null;
  res.redirect('/obat/import');
});

// ---------- API pencarian (form penerimaan, kasir) ----------
router.get('/api/products/search', requireAuth, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 20, 1), 50);
  const items = await products.searchProducts({ q, limit, includeCost: canManage(req.user) });
  // R5: aturan golongan disertakan agar POS bisa langsung menolak / meminta PIN saat item ditambahkan.
  res.json({ items: items.map((i) => ({ ...i, rule: drugClassRule(i) })) });
});

// Saran pengganti saat stok habis (5.6): generik, kekuatan, dan bentuk sediaan sama, yang ada stok.
router.get('/api/products/:id/substitutes', requireAuth, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Obat tidak ditemukan.' });
  const items = await products.findSubstitutes(id);
  return res.json({ items: items.map((i) => ({ ...i, rule: drugClassRule(i) })) });
});

// ---------- Detail ----------
router.get('/obat/:id', ...view, async (req, res) => {
  const product = await loadProduct(req);
  const stock = await products.getProductStockSummary(product.id);
  res.page('products/detail', {
    title: product.name,
    product,
    stock,
    drugClassLabels: DRUG_CLASS_LABELS,
    canManage: canManage(req.user),
  });
});

// ---------- Ubah ----------
router.get('/obat/:id/ubah', ...manage, async (req, res) => {
  const product = await loadProduct(req);
  renderForm(req, res, { product, values: productToFormValues(product) });
});

router.post('/obat/:id', ...manage, async (req, res) => {
  const product = await loadProduct(req);
  const { input, removeUnitIds } = formToProductInput(req.body);

  if (!canEditPrice(req.user)) {
    // Apoteker: harga satuan yang sudah ada tidak boleh berubah (server yang menentukan, bukan form).
    for (const u of input.units) {
      const existing = product.units.find((x) => String(x.id) === String(u.id) || (u.slot === 1 && x.is_base));
      if (existing) u.sell_price = existing.sell_price;
    }
  }

  const parsed = productSchema.safeParse(input);
  if (!parsed.success) {
    return renderForm(req, res, { product, values: req.body, errors: productFieldErrors(parsed.error, input), status: 422 });
  }
  try {
    await products.updateProduct(product.id, parsed.data, removeUnitIds, { userId: req.user.id, ip: req.ip });
  } catch (err) {
    if (err.fieldErrors) return renderForm(req, res, { product, values: req.body, errors: err.fieldErrors, status: err.status });
    throw err;
  }
  req.flash('success', `Obat "${parsed.data.name}" berhasil disimpan.`);
  return res.redirect(`/obat/${product.id}`);
});

router.post('/obat/:id/status', ...manage, async (req, res) => {
  const product = await loadProduct(req);
  const next = !product.is_active;
  await products.setProductActive(product.id, next, { userId: req.user.id, ip: req.ip });
  req.flash('success', `Obat "${product.name}" ${next ? 'diaktifkan' : 'dinonaktifkan'}.`);
  res.redirect(backTo(req, `/obat/${product.id}`));
});

router.post('/obat/:id/hapus', ...manage, async (req, res) => {
  const product = await loadProduct(req);
  const ok = await products.deleteProduct(product, { userId: req.user.id, ip: req.ip });
  if (ok) {
    req.flash('success', `Obat "${product.name}" dihapus.`);
    return res.redirect('/obat');
  }
  req.flash('error', `Obat "${product.name}" sudah dipakai di transaksi sehingga tidak bisa dihapus. Nonaktifkan saja.`);
  return res.redirect(`/obat/${product.id}`);
});

export default router;
