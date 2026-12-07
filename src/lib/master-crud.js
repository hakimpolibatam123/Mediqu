import { Router } from 'express';
import { getPool, withTransaction } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { requireMenu } from '../middleware/roles.js';
import { audit } from '../services/audit.js';
import { buildPagination, parsePage } from './pagination.js';
import { fieldErrors, parseId } from './validation.js';
import { isDuplicateKey, isReferenced } from './db-errors.js';
import { notFound } from './http-error.js';
import { backTo } from './redirect.js';

/**
 * CRUD sederhana untuk data master satu tabel (kategori, supplier, dokter).
 *
 * config:
 *  - menuKey: kunci menu di navigation.js (menentukan hak akses)
 *  - basePath: '/supplier'
 *  - table / entity: nama tabel (konstanta kode, bukan input pengguna)
 *  - labels: { singular: 'supplier', title: 'Supplier', icon }
 *  - fields: [{ name, label, type, required, hint, placeholder, maxlength, min, full }]
 *  - columns: [{ name, label, format }] untuk tabel daftar
 *  - searchColumns: kolom untuk pencarian LIKE
 *  - schema: skema zod untuk form
 *  - uniqueMessages: { indexName: { field, message } } untuk pelanggaran index unik
 */
export function createMasterCrud(config) {
  const {
    menuKey,
    basePath,
    table,
    entity = table,
    labels,
    fields,
    columns,
    searchColumns,
    schema,
    uniqueMessages = {},
    orderBy = 'name ASC',
  } = config;

  const router = Router();
  const guard = [requireAuth, requireMenu(menuKey)];
  const columnList = ['id', 'is_active', ...fields.map((f) => f.name)].join(', ');

  const findById = async (id, conn = getPool()) => {
    const [rows] = await conn.execute(`SELECT ${columnList}, created_at, updated_at FROM ${table} WHERE id = ?`, [id]);
    return rows[0] || null;
  };

  const loadOr404 = async (req) => {
    const id = parseId(req.params.id);
    const row = id ? await findById(id) : null;
    if (!row) throw notFound(`Data ${labels.singular} tidak ditemukan.`);
    return row;
  };

  const renderForm = (res, { record, values, errors = {}, status = 200 }) =>
    res.page(
      'master/form',
      {
        title: record ? `Ubah ${labels.singular}` : `Tambah ${labels.singular}`,
        labels,
        basePath,
        fields,
        record,
        values: values || record || {},
        errors,
      },
      { status },
    );

  const mapDuplicate = (err) => {
    for (const [key, info] of Object.entries(uniqueMessages)) {
      if ((err.sqlMessage || '').includes(key)) return { [info.field]: info.message };
    }
    return { _form: `Data ${labels.singular} yang sama sudah ada.` };
  };

  // ----- Daftar -----
  router.get(basePath, ...guard, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const status = ['aktif', 'nonaktif', 'semua'].includes(req.query.status) ? req.query.status : 'aktif';
    const where = [];
    const params = [];
    if (q) {
      where.push(`(${searchColumns.map((c) => `${c} LIKE ?`).join(' OR ')})`);
      searchColumns.forEach(() => params.push(`%${q}%`));
    }
    if (status !== 'semua') {
      where.push('is_active = ?');
      params.push(status === 'aktif' ? 1 : 0);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [[{ total }]] = await getPool().execute(`SELECT COUNT(*) AS total FROM ${table} ${whereSql}`, params);
    const pagination = buildPagination({
      page: parsePage(req.query.page),
      total: Number(total),
      basePath,
      query: { q, status: status === 'aktif' ? '' : status },
    });
    const [rows] = await getPool().query(
      `SELECT ${columnList} FROM ${table} ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...params, pagination.perPage, pagination.offset],
    );
    res.page('master/list', {
      title: labels.title,
      labels,
      basePath,
      columns,
      rows,
      q,
      status,
      pagination,
    });
  });

  // ----- Tambah -----
  router.get(`${basePath}/baru`, ...guard, (req, res) => renderForm(res, { record: null, values: {} }));

  router.post(basePath, ...guard, async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return renderForm(res, { record: null, values: req.body, errors: fieldErrors(parsed.error), status: 422 });
    }
    const data = parsed.data;
    const names = Object.keys(data);
    try {
      const [result] = await getPool().execute(
        `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        names.map((n) => data[n]),
      );
      await audit({ userId: req.user.id, action: `${entity}_create`, entity, entityId: result.insertId, after: data, ip: req.ip });
      req.flash('success', `${labels.title} "${data.name}" berhasil ditambahkan.`);
      return res.redirect(basePath);
    } catch (err) {
      if (isDuplicateKey(err)) return renderForm(res, { record: null, values: req.body, errors: mapDuplicate(err), status: 409 });
      throw err;
    }
  });

  // ----- Ubah -----
  router.get(`${basePath}/:id/ubah`, ...guard, async (req, res) => {
    const record = await loadOr404(req);
    renderForm(res, { record });
  });

  router.post(`${basePath}/:id`, ...guard, async (req, res) => {
    const record = await loadOr404(req);
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return renderForm(res, { record, values: req.body, errors: fieldErrors(parsed.error), status: 422 });
    }
    const data = parsed.data;
    const names = Object.keys(data);
    try {
      await getPool().execute(`UPDATE ${table} SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`, [
        ...names.map((n) => data[n]),
        record.id,
      ]);
    } catch (err) {
      if (isDuplicateKey(err)) return renderForm(res, { record, values: req.body, errors: mapDuplicate(err), status: 409 });
      throw err;
    }
    const before = Object.fromEntries(names.map((n) => [n, record[n]]));
    await audit({ userId: req.user.id, action: `${entity}_update`, entity, entityId: record.id, before, after: data, ip: req.ip });
    req.flash('success', `${labels.title} "${data.name}" berhasil disimpan.`);
    return res.redirect(basePath);
  });

  // ----- Aktif / nonaktif -----
  router.post(`${basePath}/:id/status`, ...guard, async (req, res) => {
    const record = await loadOr404(req);
    const next = record.is_active ? 0 : 1;
    await getPool().execute(`UPDATE ${table} SET is_active = ? WHERE id = ?`, [next, record.id]);
    await audit({
      userId: req.user.id,
      action: `${entity}_${next ? 'activate' : 'deactivate'}`,
      entity,
      entityId: record.id,
      before: { is_active: Boolean(record.is_active) },
      after: { is_active: Boolean(next) },
      ip: req.ip,
    });
    req.flash('success', `${labels.title} "${record.name}" ${next ? 'diaktifkan' : 'dinonaktifkan'}.`);
    res.redirect(backTo(req, basePath));
  });

  // ----- Hapus (hanya jika belum pernah dirujuk; R23) -----
  router.post(`${basePath}/:id/hapus`, ...guard, async (req, res) => {
    const record = await loadOr404(req);
    try {
      await withTransaction(async (conn) => {
        await conn.execute(`DELETE FROM ${table} WHERE id = ?`, [record.id]);
        await audit({ userId: req.user.id, action: `${entity}_delete`, entity, entityId: record.id, before: record, ip: req.ip }, conn);
      });
      req.flash('success', `${labels.title} "${record.name}" dihapus.`);
    } catch (err) {
      if (!isReferenced(err)) throw err;
      req.flash('error', `${labels.title} "${record.name}" sudah dipakai di data lain sehingga tidak bisa dihapus. Nonaktifkan saja.`);
    }
    res.redirect(basePath);
  });

  return router;
}
