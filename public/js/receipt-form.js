/* MediQu: form penerimaan barang — cari/scan obat, baris dinamis, hitung total & harga pokok (R10), kirim JSON. */
(function () {
  'use strict';

  const form = document.getElementById('receipt-form');
  if (!form) return;
  const { fetchJSON, toast } = window.MediQu;
  const $ = (sel, root = form) => root.querySelector(sel);
  const $$ = (sel, root = form) => Array.from(root.querySelectorAll(sel));

  const MAX_ITEMS = Number(form.dataset.maxItems) || 200;
  const SHORT_MONTHS = Number(form.dataset.shortExpiryMonths) || 6;
  const itemsBox = $('[data-items]');
  const emptyBox = $('[data-items-empty]');
  const template = document.getElementById('receipt-row-template');
  let rowSeq = 0;

  /* ---------- Angka ---------- */
  function toInt(value) {
    const s = String(value ?? '').trim().replace(/^rp\.?/i, '').replace(/\s/g, '').replace(/,0+$/, '');
    if (s === '') return null;
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ''));
    return /^\d+$/.test(s) ? Number(s) : NaN;
  }
  function toPct(value) {
    const s = String(value ?? '').trim().replace(/%$/, '').replace(',', '.');
    if (s === '') return 0;
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  const fmt = (n) => Math.round(n).toLocaleString('id-ID');
  const rupiah = (n) => `Rp ${fmt(n)}`;
  const rupiahDec = (n) => `Rp ${n.toLocaleString('id-ID', { maximumFractionDigits: 2 })}`;

  /** Sama dengan server (services/stock.js). */
  function lineAmounts(qty, cost, disc, ppn) {
    const gross = qty * cost;
    const discount = Math.round((gross * disc) / 100);
    const tax = Math.round(((gross - discount) * ppn) / 100);
    return { gross, discount, tax, total: gross - discount + tax };
  }
  const costPerBase = (cost, disc, ppn, conv) => (cost * (100 - disc) * (100 + ppn)) / (10000 * conv);

  function addMonths(dateStr, months) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + months, 1));
    const last = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
    dt.setUTCDate(Math.min(d, last));
    return dt.toISOString().slice(0, 10);
  }
  function addDays(dateStr, days) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }
  const fmtDate = (s) => (s ? s.split('-').reverse().join('/') : '');

  /* ---------- Jatuh tempo otomatis ---------- */
  const supplierSel = $('[data-field="supplier_id"]');
  const invoiceDate = $('[data-field="invoice_date"]');
  const receivedDate = $('[data-field="received_date"]');
  const dueDate = $('[data-field="due_date"]');
  const dueHint = $('[data-due-hint]');
  let dueTouched = false;

  function updateDue() {
    const opt = supplierSel.selectedOptions[0];
    const term = opt && opt.dataset.term ? Number(opt.dataset.term) : null;
    if (term === null || !invoiceDate.value) {
      dueHint.textContent = 'Otomatis dari termin supplier.';
      return;
    }
    dueHint.textContent = `Termin ${opt.textContent.trim()}: ${term} hari dari tanggal faktur.`;
    if (!dueTouched) dueDate.value = addDays(invoiceDate.value, term);
  }
  supplierSel.addEventListener('change', updateDue);
  invoiceDate.addEventListener('change', updateDue);
  dueDate.addEventListener('input', () => {
    dueTouched = dueDate.value !== '';
  });

  /* ---------- Baris obat ---------- */
  function rows() {
    return $$('[data-row]', itemsBox);
  }

  function addRow(product, unitId) {
    if (rows().length >= MAX_ITEMS) {
      toast(`Maksimal ${MAX_ITEMS} baris per faktur.`, 'warning');
      return null;
    }
    rowSeq += 1;
    const frag = template.content.cloneNode(true);
    const row = frag.querySelector('[data-row]');
    row.product = product;
    row.dataset.productId = product.id;
    $('[data-row-name]', row).textContent = product.name;
    $('[data-row-meta]', row).textContent = [product.sku, product.generic_name, product.strength, `stok ${fmt(product.stock)} ${product.base_unit}`]
      .filter(Boolean)
      .join(' · ');

    const sel = $('[data-item="unit_id"]', row);
    product.units.forEach((u) => {
      const o = document.createElement('option');
      o.value = u.id;
      o.textContent = u.conversion_qty > 1 ? `${u.unit_name} (isi ${fmt(u.conversion_qty)} ${product.base_unit})` : u.unit_name;
      sel.append(o);
    });
    // Default: satuan dari barcode yang di-scan, atau satuan terbesar (umumnya pembelian per box).
    const largest = product.units[product.units.length - 1];
    sel.value = String(unitId || (largest && largest.id) || '');

    // Hubungkan label dengan input (aksesibilitas).
    $$('.field', row).forEach((field) => {
      const input = field.querySelector('[data-item]');
      const label = field.querySelector('.label');
      input.id = `r${rowSeq}-${input.dataset.item}`;
      label.htmlFor = input.id;
    });

    emptyBox.hidden = true;
    itemsBox.append(frag);
    renumber();
    recalc();
    $('[data-item="qty"]', row).focus();
    return row;
  }

  function renumber() {
    rows().forEach((r, i) => {
      $('[data-row-no]', r).textContent = String(i + 1);
    });
    const n = rows().length;
    emptyBox.hidden = n > 0;
    $('[data-item-count]').textContent = `${n} baris`;
  }

  itemsBox.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-row-remove]');
    if (!btn) return;
    btn.closest('[data-row]').remove();
    renumber();
    recalc();
    searchInput.focus();
  });
  itemsBox.addEventListener('input', recalc);
  itemsBox.addEventListener('change', recalc);
  form.addEventListener('input', (e) => {
    if (e.target.matches('[data-field="ppn_pct"], [data-field="received_date"]')) recalc();
  });

  function readRow(row) {
    const get = (f) => $(`[data-item="${f}"]`, row).value;
    const unit = row.product.units.find((u) => String(u.id) === get('unit_id'));
    return {
      unit,
      qty: toInt(get('qty')),
      unitCost: toInt(get('unit_cost')),
      disc: toPct(get('discount_pct')),
      batch: get('batch_no').trim(),
      expiry: get('expiry_date'),
    };
  }

  function recalc() {
    const ppn = toPct($('[data-field="ppn_pct"]').value);
    const received = receivedDate.value;
    const sum = { gross: 0, discount: 0, tax: 0, total: 0 };
    rows().forEach((row) => {
      const p = row.product;
      const r = readRow(row);
      const calc = $('[data-row-calc]', row);
      const totalEl = $('[data-row-total]', row);
      const warnBox = $('[data-row-warnings]', row);
      const warnings = [];
      const ok = r.unit && Number.isInteger(r.qty) && r.qty > 0 && Number.isInteger(r.unitCost) && !Number.isNaN(r.disc) && !Number.isNaN(ppn);
      if (ok) {
        const a = lineAmounts(r.qty, r.unitCost, r.disc, ppn);
        sum.gross += a.gross;
        sum.discount += a.discount;
        sum.tax += a.tax;
        sum.total += a.total;
        const qtyBase = r.qty * r.unit.conversion_qty;
        const cpb = costPerBase(r.unitCost, r.disc, ppn, r.unit.conversion_qty);
        calc.textContent = `${fmt(qtyBase)} ${p.base_unit} · pokok ${rupiahDec(Math.round(cpb * 100) / 100)}/${p.base_unit}`;
        totalEl.textContent = rupiah(a.total);
        const base = p.units.find((u) => u.is_base);
        if (base && Number(base.sell_price) < cpb) {
          warnings.push(`Harga jual ${rupiah(base.sell_price)}/${base.unit_name} lebih rendah dari harga pokok baru.`);
        }
        if (p.last_cost && cpb > p.last_cost * 1.2) {
          warnings.push(`Harga pokok naik lebih dari 20% dari pembelian terakhir (${rupiahDec(Math.round(p.last_cost * 100) / 100)}/${p.base_unit}).`);
        }
      } else {
        calc.textContent = 'Isi satuan, jumlah, dan harga beli.';
        totalEl.textContent = rupiah(0);
      }
      if (r.expiry && received) {
        if (r.expiry <= received) warnings.push('Tanggal kedaluwarsa harus setelah tanggal terima.');
        else if (r.expiry < addMonths(received, SHORT_MONTHS)) warnings.push(`ED ${fmtDate(r.expiry)} kurang dari ${SHORT_MONTHS} bulan dari tanggal terima.`);
      }
      warnBox.replaceChildren(...warnings.map((w) => Object.assign(document.createElement('li'), { textContent: w })));
      warnBox.hidden = !warnings.length;
    });
    $('[data-sum="subtotal"]').textContent = rupiah(sum.gross);
    $('[data-sum="discount"]').textContent = sum.discount ? `− ${rupiah(sum.discount)}` : rupiah(0);
    $('[data-sum="ppn"]').textContent = rupiah(sum.tax);
    $('[data-sum="total"]').textContent = rupiah(sum.total);
  }

  /* ---------- Cari / scan obat ---------- */
  const searchBox = $('[data-product-search]');
  const searchInput = $('#product-search');
  const list = $('#product-results');
  const status = $('[data-search-status]');
  let results = [];
  let active = -1;
  let timer = null;
  let seq = 0;

  function closeList() {
    list.hidden = true;
    searchInput.setAttribute('aria-expanded', 'false');
    searchInput.removeAttribute('aria-activedescendant');
    active = -1;
  }

  function renderList() {
    list.replaceChildren();
    results.forEach((p, i) => {
      const li = document.createElement('li');
      li.id = `product-opt-${i}`;
      li.className = 'combobox__option';
      li.setAttribute('role', 'option');
      li.dataset.index = String(i);
      const name = document.createElement('strong');
      name.textContent = p.name;
      const meta = document.createElement('span');
      meta.className = 'cell-sub';
      meta.textContent = [p.sku, p.generic_name, p.strength, `stok ${fmt(p.stock)} ${p.base_unit}`].filter(Boolean).join(' · ');
      li.append(name, meta);
      list.append(li);
    });
    list.hidden = !results.length;
    searchInput.setAttribute('aria-expanded', String(!list.hidden));
    setActive(results.length ? 0 : -1);
  }

  function setActive(i) {
    active = i;
    $$('.combobox__option', list).forEach((li, idx) => li.classList.toggle('is-active', idx === i));
    if (i >= 0) {
      searchInput.setAttribute('aria-activedescendant', `product-opt-${i}`);
      list.children[i]?.scrollIntoView({ block: 'nearest' });
    }
  }

  async function search(term, { pick = false } = {}) {
    const mine = (seq += 1);
    status.textContent = 'Mencari…';
    try {
      const data = await fetchJSON(`/api/products/search?q=${encodeURIComponent(term)}&limit=15`);
      if (mine !== seq) return;
      results = data.items || [];
      status.textContent = results.length ? '' : `Tidak ditemukan obat untuk "${term}". Tambahkan dulu di menu Obat.`;
      // Barcode cocok persis: langsung tambahkan baris (alur scanner).
      if (results.length === 1 && results[0].matched_unit_id && pick !== false) {
        choose(0);
        return;
      }
      renderList();
      if (pick && results.length) choose(0);
    } catch (err) {
      if (mine === seq) status.textContent = err.message;
    }
  }

  function choose(i) {
    const p = results[i];
    if (!p) return;
    addRow(p, p.matched_unit_id);
    searchInput.value = '';
    results = [];
    closeList();
    status.textContent = `${p.name} ditambahkan.`;
  }

  searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    const term = searchInput.value.trim();
    if (term.length < 2) {
      closeList();
      status.textContent = '';
      return;
    }
    timer = setTimeout(() => search(term, { pick: null }), 250);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault();
      if (list.hidden) renderList();
      else setActive(Math.min(active + 1, results.length - 1));
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault();
      setActive(Math.max(active - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault(); // jangan kirim form
      clearTimeout(timer);
      const term = searchInput.value.trim();
      if (!list.hidden && active >= 0) choose(active);
      else if (term) search(term, { pick: true });
    } else if (e.key === 'Escape') {
      closeList();
    }
  });

  list.addEventListener('mousedown', (e) => e.preventDefault()); // fokus tetap di input
  list.addEventListener('click', (e) => {
    const li = e.target.closest('[data-index]');
    if (li) choose(Number(li.dataset.index));
  });
  searchInput.addEventListener('blur', () => setTimeout(closeList, 150));
  document.addEventListener('click', (e) => {
    if (!searchBox.contains(e.target)) closeList();
  });

  // Enter di dalam baris pindah ke isian berikutnya, bukan mengirim form (scanner sering mengirim Enter).
  itemsBox.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName === 'BUTTON') return;
    e.preventDefault();
    const fields = $$('[data-item]', e.target.closest('[data-row]'));
    const next = fields[fields.indexOf(e.target) + 1];
    if (next) next.focus();
    else searchInput.focus();
  });

  /* ---------- Kirim ---------- */
  const formError = $('[data-form-error]');
  const itemsError = $('[data-items-error]');
  const submitBtn = $('[data-submit]');

  function clearErrors() {
    formError.hidden = true;
    itemsError.hidden = true;
    $$('.is-invalid').forEach((el) => {
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
    });
    $$('.field__error[data-generated]').forEach((el) => el.remove());
  }

  function markInvalid(input, message) {
    if (!input) return;
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
    const p = document.createElement('p');
    p.className = 'field__error';
    p.dataset.generated = '';
    p.textContent = message;
    input.closest('.field').append(p);
  }

  function showErrors(message, errors = {}) {
    formError.querySelector('p').textContent = message;
    formError.hidden = false;
    let first = null;
    for (const [field, msg] of Object.entries(errors)) {
      if (field === 'items') continue;
      const input = $(`[data-field="${field}"]`);
      if (input) {
        markInvalid(input, msg);
        first = first || input;
      } else if (field === '_form') {
        formError.querySelector('p').textContent = msg;
      }
    }
    if (typeof errors.items === 'string') {
      itemsError.textContent = errors.items;
      itemsError.hidden = false;
    } else if (errors.items) {
      const all = rows();
      for (const [idx, fields] of Object.entries(errors.items)) {
        const row = all[Number(idx)];
        if (!row) continue;
        for (const [field, msg] of Object.entries(fields)) {
          const input = $(`[data-item="${field}"]`, row) || $('[data-item="qty"]', row);
          markInvalid(input, msg);
          first = first || input;
        }
      }
    }
    (first || formError).scrollIntoView({ behavior: 'smooth', block: 'center' });
    first?.focus({ preventScroll: true });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (form.dataset.submitting === '1') return;
    clearErrors();
    const data = Object.fromEntries(['supplier_id', 'invoice_no', 'invoice_date', 'received_date', 'due_date', 'ppn_pct', 'notes'].map((f) => [f, $(`[data-field="${f}"]`).value]));
    data.items = rows().map((row) => {
      const get = (f) => $(`[data-item="${f}"]`, row).value;
      return {
        product_id: row.dataset.productId,
        unit_id: get('unit_id'),
        qty: get('qty'),
        unit_cost: get('unit_cost'),
        discount_pct: get('discount_pct'),
        batch_no: get('batch_no'),
        expiry_date: get('expiry_date'),
      };
    });
    if (!data.items.length) {
      showErrors('Tambahkan minimal satu obat.', { items: 'Tambahkan minimal satu obat.' });
      return;
    }

    form.dataset.submitting = '1';
    submitBtn.setAttribute('aria-busy', 'true');
    submitBtn.setAttribute('aria-disabled', 'true');
    try {
      const res = await fetchJSON(form.action, { method: 'POST', body: data, timeout: 30000 });
      window.location.href = res.redirect;
    } catch (err) {
      form.dataset.submitting = '';
      submitBtn.removeAttribute('aria-busy');
      submitBtn.removeAttribute('aria-disabled');
      showErrors(err.message, err.data && err.data.errors);
    }
  });

  // Peringatan saat meninggalkan halaman dengan isian belum tersimpan.
  window.addEventListener('beforeunload', (e) => {
    if (rows().length && form.dataset.submitting !== '1') {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  updateDue();
  renumber();
})();
