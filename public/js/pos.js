/* MediQu POS (Bagian 5.6): pencarian, keranjang, aturan golongan (R5), diskon (R12), pembayaran, struk.
   Server selalu menghitung ulang harga & stok; perhitungan di sini hanya untuk tampilan. */
(function () {
  'use strict';

  const root = document.getElementById('pos');
  if (!root) return;

  const M = window.MediQu;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const config = JSON.parse(root.dataset.config);
  const drugLabels = JSON.parse(root.dataset.drugLabels);
  const approvers = JSON.parse(root.dataset.approvers);

  const numberFmt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
  const rupiah = (n) => `${n < 0 ? '-' : ''}Rp ${numberFmt.format(Math.abs(Math.round(n || 0)))}`;
  const parseMoney = (v) => {
    const digits = String(v ?? '').replace(/[^\d]/g, '');
    return digits ? Math.min(Number(digits), 1e9) : 0;
  };
  const parseDecimal = (v) => {
    const s = String(v ?? '').trim().replace(',', '.').replace(/[^\d.]/g, '');
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };

  // ---------- Id keranjang (idempoten) ----------
  function uuid() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    const b = window.crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  // ---------- State (disimpan di sessionStorage agar tidak hilang saat muat ulang) ----------
  const STORE_KEY = `mediqu.pos.${config.userId}`;
  let state = load();

  function emptyState() {
    return { cartId: uuid(), items: [], customerName: '', transactionDiscount: 0, discountGrant: null, discountApprover: null };
  }
  function load() {
    try {
      const s = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
      if (s && s.cartId && Array.isArray(s.items)) return s;
    } catch (e) {
      /* abaikan */
    }
    return emptyState();
  }
  function save() {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {
      /* abaikan */
    }
  }

  // ---------- Perhitungan (sama dengan services/pricing.js) ----------
  function lineAmounts(it) {
    const unit = it.units.find((u) => u.id === it.unitId);
    const price = unit ? Number(unit.sell_price) : 0;
    const gross = it.qty * price;
    const discount = Math.min(Math.max(0, it.discount || 0), gross);
    return { price, gross, discount, total: gross - discount, conversion: unit ? unit.conversion_qty : 1 };
  }
  function totals(method = 'tunai') {
    let subtotal = 0;
    let itemDiscountTotal = 0;
    for (const it of state.items) {
      const a = lineAmounts(it);
      subtotal += a.gross;
      itemDiscountTotal += a.discount;
    }
    const after = subtotal - itemDiscountTotal;
    const trx = Math.min(state.transactionDiscount || 0, after);
    const before = after - trx;
    const rounding = method === 'tunai' && config.cashRounding ? Math.round(before / 100) * 100 - before : 0;
    const pct = subtotal ? Math.round(((itemDiscountTotal + trx) / subtotal) * 10000) / 100 : 0;
    return { subtotal, itemDiscountTotal, transactionDiscount: trx, rounding, total: before + rounding, pct };
  }
  const needsDiscountApproval = (pct) => pct > config.discountLimitPct + 1e-9;
  const discountApproved = (pct) => !needsDiscountApproval(pct) || (state.discountGrant && state.discountGrantPct + 1e-9 >= pct);

  // ---------- Elemen ----------
  const q = $('#pos-q');
  const results = $('#pos-results');
  const status = $('[data-search-status]');
  const itemsEl = $('[data-items]');
  const emptyEl = $('[data-items-empty]');
  const customer = $('#pos-customer');
  const payBtn = $('[data-pay-open]');
  const cart = $('#pos-cart');
  const resultTpl = $('#pos-result-template');
  const itemTpl = $('#pos-item-template');

  const nameOf = (p) => [p.name, p.strength].filter(Boolean).join(' ');
  const baseUnitOf = (p) => (p.units || []).find((u) => u.is_base) || (p.units || [])[0];

  function badgesFor(p, el) {
    el.innerHTML = '';
    const add = (cls, text) => {
      const b = document.createElement('span');
      b.className = `badge badge--${cls}`;
      b.textContent = text;
      el.append(b);
    };
    add(p.drug_class, drugLabels[p.drug_class] || p.drug_class);
    if (p.is_owa) add('info', 'OWA');
    if (p.is_precursor) add('prekursor', 'Prekursor');
    if (p.is_oot) add('oot', 'OOT');
    if (p.cold_storage) add('info', 'Suhu dingin');
  }

  // ---------- Pencarian ----------
  let searchSeq = 0;
  let lastItems = [];
  let activeIndex = -1;
  let debounce = null;

  // force: hasil tetap dipakai walau ada pencarian lain sesudahnya (alur Enter/scan barcode).
  async function search(term, { force = false } = {}) {
    const seq = ++searchSeq;
    try {
      const data = await M.fetchJSON(`/api/products/search?q=${encodeURIComponent(term)}&limit=20`);
      if (!force && seq !== searchSeq) return null;
      return data.items || [];
    } catch (err) {
      if (seq === searchSeq) status.textContent = err.message;
      return null;
    }
  }

  function renderResults(items, term) {
    lastItems = items;
    if (term) results.dataset.term = term;
    else delete results.dataset.term;
    results.innerHTML = '';
    activeIndex = items.length ? 0 : -1;
    items.forEach((p, i) => {
      const li = resultTpl.content.firstElementChild.cloneNode(true);
      li.id = `pos-r-${i}`;
      li.dataset.index = i;
      $('[data-name]', li).textContent = p.name;
      $('[data-strength]', li).textContent = p.strength || '';
      $('[data-sub]', li).textContent = [p.generic_name, p.dosage_form, p.sku].filter(Boolean).join(' · ');
      badgesFor(p, $('[data-badges]', li));
      const base = baseUnitOf(p);
      const stock = $('[data-stock]', li);
      stock.textContent = p.stock > 0 ? `Stok ${numberFmt.format(p.stock)} ${p.base_unit}` : 'Stok habis';
      stock.classList.toggle('is-empty', p.stock <= 0);
      $('[data-prices]', li).textContent = (p.units || [])
        .slice()
        .reverse()
        .map((u) => `${rupiah(u.sell_price)}/${u.unit_name}`)
        .join(' · ');
      $('[data-loc]', li).textContent = p.location ? `Rak ${p.location}` : '';
      if (p.rule?.status === 'blocked') li.classList.add('is-blocked');
      li.setAttribute('aria-selected', String(i === activeIndex));
      if (!base) li.classList.add('is-blocked');
      results.append(li);
    });
    q.setAttribute('aria-expanded', String(items.length > 0));
    q.setAttribute('aria-activedescendant', activeIndex >= 0 ? `pos-r-${activeIndex}` : '');
    if (!term) status.textContent = 'Ketik minimal 2 huruf, atau scan barcode lalu Enter.';
    else if (!items.length) status.textContent = `Tidak ada obat yang cocok dengan "${term}".`;
    else status.textContent = `${items.length} hasil. Panah atas/bawah untuk memilih, Enter untuk menambahkan.`;
  }

  function highlight(i) {
    const lis = $$('.pos-result', results);
    if (!lis.length) return;
    activeIndex = (i + lis.length) % lis.length;
    lis.forEach((li, idx) => li.setAttribute('aria-selected', String(idx === activeIndex)));
    lis[activeIndex].scrollIntoView({ block: 'nearest' });
    q.setAttribute('aria-activedescendant', `pos-r-${activeIndex}`);
  }

  q.addEventListener('input', () => {
    clearTimeout(debounce);
    const term = q.value.trim();
    if (term.length < 2) {
      searchSeq += 1;
      renderResults([], '');
      return;
    }
    status.textContent = 'Mencari…';
    debounce = setTimeout(async () => {
      const items = await search(term);
      if (items) renderResults(items, term);
    }, 200);
  });

  q.addEventListener('keydown', async (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      highlight(activeIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight(activeIndex - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const term = q.value.trim();
      if (!term) return;
      clearTimeout(debounce);
      // Kosongkan segera supaya ketikan/scan berikutnya tidak tersambung ke kata ini.
      q.value = '';
      // Antre: scan beruntun (Enter cepat berkali-kali) diproses satu per satu sesuai urutan.
      enterQueue = enterQueue.then(() => submitTerm(term)).catch((err) => M.toast(err.message, 'error'));
    } else if (e.key === 'Escape' && q.value) {
      e.preventDefault();
      e.stopPropagation();
      resetSearch();
    }
  });

  results.addEventListener('click', async (e) => {
    const li = e.target.closest('.pos-result');
    if (!li) return;
    const p = lastItems[Number(li.dataset.index)];
    if (p) {
      await addProduct(p);
      resetSearch();
    }
  });

  let enterQueue = Promise.resolve();
  // Scanner barcode: ketik cepat lalu Enter -> cari langsung; cocok persis -> masuk keranjang dengan satuannya.
  async function submitTerm(term) {
    let items = lastItems;
    if (results.dataset.term !== term || !items.length) {
      clearTimeout(debounce);
      items = await search(term, { force: true });
      if (!items) return;
      renderResults(items, term);
    }
    const exact = items.find((p) => p.matched_unit_id);
    const pick = exact || items[activeIndex];
    if (!pick) {
      // Tidak ditemukan: kembalikan kata ke kotak cari (bila belum diisi lagi) agar bisa diperbaiki.
      if (!q.value) {
        q.value = term;
        q.select();
      }
      return;
    }
    if (exact) await addProduct(exact, exact.matched_unit_id);
    else await addProduct(pick);
    resetSearch(term);
  }

  // term: dari alur Enter; kalau kasir sudah mengetik/scan item berikutnya, ketikan itu dibiarkan.
  function resetSearch(term) {
    if (term !== undefined && q.value.trim()) {
      q.focus();
      q.dispatchEvent(new Event('input')); // tampilkan hasil untuk ketikan terbaru
      return;
    }
    q.value = '';
    searchSeq += 1;
    renderResults([], '');
    q.focus();
  }

  // ---------- Tambah ke keranjang (R5 + stok) ----------
  const qtyBaseInCart = (productId, exceptItem) =>
    state.items.filter((it) => it.productId === productId && it !== exceptItem).reduce((s, it) => s + it.qty * lineAmounts(it).conversion, 0);

  async function addProduct(p, unitId) {
    const rule = p.rule || { status: 'allowed' };
    if (rule.status === 'blocked') {
      M.toast(`${nameOf(p)}: ${rule.message}`, 'error');
      return;
    }
    const base = baseUnitOf(p);
    if (!base) {
      M.toast(`${nameOf(p)} belum punya harga jual.`, 'error');
      return;
    }
    const unit = (p.units || []).find((u) => u.id === unitId) || base;
    if (state.items.length >= config.maxItems && !state.items.some((it) => it.productId === p.id && it.unitId === unit.id)) {
      M.toast(`Maksimal ${config.maxItems} item per transaksi.`, 'error');
      return;
    }
    const needed = qtyBaseInCart(p.id) + unit.conversion_qty;
    if (p.stock <= 0 || needed > p.stock) {
      openStockout(p, p.stock <= 0 ? `Stok ${nameOf(p)} habis.` : `Stok ${nameOf(p)} tersisa ${numberFmt.format(p.stock)} ${p.base_unit}.`);
      return;
    }

    const existing = state.items.find((it) => it.productId === p.id && it.unitId === unit.id);
    if (existing) {
      existing.qty += 1;
      existing.stock = p.stock;
      render();
      flashItem(existing);
      return;
    }

    let grant = null;
    let approvedBy = null;
    const owaGrant = state.items.find((it) => it.productId === p.id && it.grant);
    if (rule.status === 'needs_approval') {
      if (owaGrant) {
        grant = owaGrant.grant;
        approvedBy = owaGrant.approvedBy;
      } else {
        const a = await M.requestApproval({
          action: 'owa',
          message: `${nameOf(p)} adalah obat keras OWA. Apoteker perlu menyetujui penyerahan tanpa resep.`,
          approvers: approvers.owa,
          context: { product_id: p.id },
        });
        if (!a) {
          q.focus();
          return;
        }
        try {
          const g = await M.fetchJSON('/api/pos/grants', { method: 'POST', body: { token: a.token, cart_id: state.cartId, action: 'owa' } });
          grant = g.grant;
          approvedBy = g.approver.name;
        } catch (err) {
          M.toast(err.message, 'error');
          return;
        }
      }
    }
    if (rule.requiresCustomerName && !customer.value.trim()) {
      M.toast(`${nameOf(p)} termasuk prekursor/OOT: isi nama pelanggan.`, 'warning');
    }

    const item = {
      key: uuid(),
      productId: p.id,
      name: nameOf(p),
      drugClass: p.drug_class,
      isOwa: Boolean(p.is_owa),
      isPrecursor: Boolean(p.is_precursor),
      isOot: Boolean(p.is_oot),
      maxQtyBase: rule.maxQtyBase || null,
      baseUnit: p.base_unit,
      stock: p.stock,
      units: (p.units || []).map((u) => ({ id: u.id, unit_name: u.unit_name, conversion_qty: u.conversion_qty, sell_price: Number(u.sell_price) })),
      unitId: unit.id,
      qty: 1,
      discount: 0,
      grant,
      approvedBy,
      error: null,
    };
    state.items.push(item);
    render();
    flashItem(item);
  }

  function flashItem(item) {
    const el = itemsEl.querySelector(`[data-key="${item.key}"]`);
    if (!el) return;
    el.classList.remove('is-flash');
    void el.offsetWidth; // mulai ulang animasi
    el.classList.add('is-flash');
    el.scrollIntoView({ block: 'nearest' });
  }

  // ---------- Render keranjang ----------
  function render() {
    $$('.pos-item', itemsEl).forEach((el) => el.remove());
    emptyEl.hidden = state.items.length > 0;
    for (const it of state.items) itemsEl.append(renderItem(it));
    customer.value = state.customerName || '';
    renderSummary();
    save();
  }

  function renderItem(it) {
    const el = itemTpl.content.firstElementChild.cloneNode(true);
    el.dataset.key = it.key;
    $('[data-name]', el).textContent = it.name;
    const badges = $('[data-badges]', el);
    badgesFor({ drug_class: it.drugClass, is_owa: it.isOwa, is_precursor: it.isPrecursor, is_oot: it.isOot }, badges);
    if (it.approvedBy) {
      const b = document.createElement('span');
      b.className = 'badge badge--success';
      b.textContent = `Disetujui ${it.approvedBy}`;
      badges.append(b);
    }
    const sel = $('[data-unit]', el);
    const uid = `u-${it.key}`;
    sel.id = uid;
    $('[data-unit-label]', el).htmlFor = uid;
    for (const u of it.units) {
      const o = document.createElement('option');
      o.value = u.id;
      o.textContent = u.conversion_qty > 1 ? `${u.unit_name} (${u.conversion_qty})` : u.unit_name;
      sel.append(o);
    }
    sel.value = String(it.unitId);
    const qty = $('[data-qty]', el);
    qty.id = `q-${it.key}`;
    $('[data-qty-label]', el).htmlFor = qty.id;
    qty.value = it.qty;
    const disc = $('[data-discount]', el);
    disc.id = `d-${it.key}`;
    $('[data-disc-label]', el).htmlFor = disc.id;
    disc.value = it.discount ? numberFmt.format(it.discount) : '';
    const a = lineAmounts(it);
    $('[data-price]', el).textContent = `${it.qty} × ${rupiah(a.price)}${a.discount ? ` − ${rupiah(a.discount)}` : ''}`;
    $('[data-line-total]', el).textContent = rupiah(a.total);
    const err = $('[data-error]', el);
    err.hidden = !it.error;
    err.textContent = it.error || '';
    el.classList.toggle('is-error', Boolean(it.error));
    return el;
  }

  function renderSummary() {
    const t = totals('tunai');
    const set = (k, v) => {
      const el = $(`[data-sum="${k}"]`);
      if (el) el.textContent = v;
    };
    set('subtotal', rupiah(t.subtotal));
    set('itemDiscountTotal', `− ${rupiah(t.itemDiscountTotal)}`);
    set('transactionDiscount', t.transactionDiscount ? `− ${rupiah(t.transactionDiscount)}` : rupiah(0));
    set('rounding', `${t.rounding >= 0 ? '+' : '−'} ${rupiah(Math.abs(t.rounding))}`);
    set('total', rupiah(t.total));
    $('[data-sum-row="itemDiscountTotal"]').hidden = !t.itemDiscountTotal;
    $('[data-sum-row="rounding"]').hidden = !t.rounding;
    const note = $('[data-discount-note]');
    if (t.pct > 0) {
      note.hidden = false;
      const approved = state.discountGrant && state.discountGrantPct + 1e-9 >= t.pct;
      note.textContent = needsDiscountApproval(t.pct)
        ? `Total diskon ${t.pct.toLocaleString('id-ID')}% melebihi batas ${config.discountLimitPct}%${approved ? ` · disetujui ${state.discountApprover}` : ' · perlu PIN saat bayar'}.`
        : `Total diskon ${t.pct.toLocaleString('id-ID')}% (batas kasir ${config.discountLimitPct}%).`;
    } else note.hidden = true;
    const count = state.items.reduce((s, it) => s + it.qty, 0);
    $('[data-cart-count]').textContent = `${state.items.length} item${count !== state.items.length ? ` · ${count} qty` : ''}`;
    $('[data-cart-bar-total]').textContent = rupiah(t.total);
    payBtn.disabled = state.items.length === 0;
  }

  const itemOf = (el) => state.items.find((it) => it.key === el.closest('.pos-item')?.dataset.key);

  function setQty(it, qty) {
    const n = Math.max(1, Math.min(100000, Math.floor(qty) || 1));
    const conv = lineAmounts(it).conversion;
    const otherBase = qtyBaseInCart(it.productId, it);
    if (otherBase + n * conv > it.stock) {
      const maxQty = Math.max(1, Math.floor((it.stock - otherBase) / conv));
      M.toast(`Stok ${it.name} tersisa ${numberFmt.format(it.stock)} ${it.baseUnit}.`, 'warning');
      it.qty = Math.min(n, maxQty);
    } else it.qty = n;
    if (it.maxQtyBase && otherBase + it.qty * conv > it.maxQtyBase) {
      it.error = `Maksimal ${numberFmt.format(it.maxQtyBase)} ${it.baseUnit} per penjualan (prekursor/OOT).`;
    } else it.error = null;
    render();
  }

  itemsEl.addEventListener('click', (e) => {
    const it = itemOf(e.target);
    if (!it) return;
    if (e.target.closest('[data-remove]')) {
      state.items = state.items.filter((x) => x !== it);
      render();
      q.focus();
    } else if (e.target.closest('[data-inc]')) setQty(it, it.qty + 1);
    else if (e.target.closest('[data-dec]')) setQty(it, it.qty - 1);
  });
  itemsEl.addEventListener('change', (e) => {
    const it = itemOf(e.target);
    if (!it) return;
    if (e.target.matches('[data-unit]')) {
      it.unitId = Number(e.target.value);
      // Gabungkan jika satuan yang sama sudah ada di baris lain.
      const twin = state.items.find((x) => x !== it && x.productId === it.productId && x.unitId === it.unitId);
      if (twin) {
        twin.qty += it.qty;
        state.items = state.items.filter((x) => x !== it);
        setQty(twin, twin.qty);
      } else setQty(it, it.qty);
    } else if (e.target.matches('[data-qty]')) setQty(it, parseMoney(e.target.value));
    else if (e.target.matches('[data-discount]')) {
      it.discount = Math.min(parseMoney(e.target.value), lineAmounts({ ...it, discount: 0 }).gross);
      render();
    }
  });
  itemsEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) {
      e.preventDefault();
      e.target.dispatchEvent(new Event('change', { bubbles: true }));
      q.focus();
    }
  });

  customer.addEventListener('input', () => {
    state.customerName = customer.value;
    save();
  });

  $('[data-cart-clear]').addEventListener('click', () => {
    if (!state.items.length) return;
    if (!window.confirm('Kosongkan keranjang?')) return;
    newTransaction();
  });

  function newTransaction() {
    state = emptyState();
    render();
    resetSearch();
  }

  // ---------- Keranjang di layar kecil ----------
  $('[data-cart-toggle]').addEventListener('click', () => {
    const open = !cart.classList.contains('is-open');
    cart.classList.toggle('is-open', open);
    $('[data-cart-toggle]').setAttribute('aria-expanded', String(open));
  });

  // ---------- Diskon transaksi (F6) ----------
  const discountModal = $('#discount-modal');
  const discountInput = $('#discount-input');
  const discountHint = $('[data-discount-hint]');
  const discountType = () => $('input[name="discount_type"]:checked', discountModal).value;

  function discountValueFromInput() {
    const t = totals();
    const base = t.subtotal - t.itemDiscountTotal;
    if (discountType() === 'pct') return Math.round((base * Math.min(100, parseDecimal(discountInput.value))) / 100);
    return Math.min(parseMoney(discountInput.value), base);
  }
  function updateDiscountHint() {
    const t = totals();
    const value = discountValueFromInput();
    const pct = t.subtotal ? Math.round(((t.itemDiscountTotal + value) / t.subtotal) * 10000) / 100 : 0;
    discountHint.textContent = `= ${rupiah(value)} · total diskon ${pct.toLocaleString('id-ID')}% (batas kasir ${config.discountLimitPct}%${needsDiscountApproval(pct) ? ', perlu PIN admin/apoteker' : ''})`;
  }
  function openDiscount() {
    if (!state.items.length) {
      M.toast('Keranjang masih kosong.', 'info');
      return;
    }
    $('input[name="discount_type"][value="rp"]', discountModal).checked = true;
    discountInput.value = state.transactionDiscount ? numberFmt.format(state.transactionDiscount) : '';
    updateDiscountHint();
    M.openModal(discountModal);
    discountInput.focus();
    discountInput.select();
  }
  async function applyDiscount() {
    const value = discountValueFromInput();
    const t = totals();
    const pct = t.subtotal ? Math.round(((t.itemDiscountTotal + value) / t.subtotal) * 10000) / 100 : 0;
    state.transactionDiscount = value;
    if (needsDiscountApproval(pct) && !(state.discountGrant && state.discountGrantPct + 1e-9 >= pct)) {
      const ok = await approveDiscount(pct);
      if (!ok) {
        state.transactionDiscount = 0;
        render();
        return;
      }
    }
    M.closeModal(discountModal);
    render();
    q.focus();
  }
  async function approveDiscount(pct) {
    const a = await M.requestApproval({
      action: 'discount',
      message: `Total diskon ${pct.toLocaleString('id-ID')}% melebihi batas kasir ${config.discountLimitPct}%. Perlu persetujuan admin atau apoteker.`,
      approvers: approvers.discount,
      context: { discount_pct: pct },
    });
    if (!a) return false;
    try {
      const g = await M.fetchJSON('/api/pos/grants', { method: 'POST', body: { token: a.token, cart_id: state.cartId, action: 'discount' } });
      state.discountGrant = g.grant;
      state.discountGrantPct = pct;
      state.discountApprover = g.approver.name;
      save();
      return true;
    } catch (err) {
      M.toast(err.message, 'error');
      return false;
    }
  }
  $('[data-discount-open]').addEventListener('click', openDiscount);
  discountInput.addEventListener('input', updateDiscountHint);
  $$('input[name="discount_type"]', discountModal).forEach((r) => r.addEventListener('change', updateDiscountHint));
  $('[data-discount-apply]').addEventListener('click', applyDiscount);
  discountInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyDiscount();
    }
  });
  $('[data-discount-reset]').addEventListener('click', () => {
    state.transactionDiscount = 0;
    M.closeModal(discountModal);
    render();
    q.focus();
  });

  // ---------- Pembayaran (F8) ----------
  const payModal = $('#pay-modal');
  const paid = $('#pay-paid');
  const payError = $('[data-pay-error]');
  const method = () => $('input[name="pay_method"]:checked', payModal).value;

  function showPayError(msg) {
    payError.hidden = !msg;
    $('p', payError).textContent = msg || '';
  }
  function updatePay() {
    const m = method();
    const t = totals(m);
    $('[data-pay-total]').textContent = rupiah(t.total);
    const inline = $('[data-pay-total-inline]');
    if (inline) inline.textContent = rupiah(t.total);
    const r = $('[data-pay-rounding]');
    r.hidden = !t.rounding;
    r.textContent = t.rounding ? `Termasuk pembulatan tunai ${t.rounding > 0 ? '+' : '−'}${rupiah(Math.abs(t.rounding))}` : '';
    $('[data-pay-panel="tunai"]').hidden = m !== 'tunai';
    $('[data-pay-panel="qris"]').hidden = m !== 'qris';
    $('[data-pay-panel="ref"]').hidden = !['transfer', 'debit'].includes(m);
    $('[data-pay-submit-label]').textContent = m === 'qris' ? 'Pembayaran diterima' : 'Simpan transaksi';
    const change = parseMoney(paid.value) - t.total;
    const ch = $('[data-pay-change]');
    ch.textContent = m === 'tunai' && paid.value ? (change >= 0 ? rupiah(change) : `Kurang ${rupiah(-change)}`) : rupiah(0);
    ch.classList.toggle('text-danger', m === 'tunai' && paid.value !== '' && change < 0);
  }

  async function openPay() {
    if (!state.items.length) return;
    const bad = state.items.find((it) => it.error);
    if (bad) {
      M.toast(bad.error, 'error');
      return;
    }
    const needName = state.items.find((it) => it.isPrecursor || it.isOot);
    if (needName && !customer.value.trim()) {
      M.toast(`${needName.name} termasuk prekursor/OOT: nama pelanggan wajib diisi.`, 'error');
      customer.focus();
      customer.classList.add('is-invalid');
      return;
    }
    customer.classList.remove('is-invalid');
    const t = totals();
    if (!discountApproved(t.pct)) {
      const ok = await approveDiscount(t.pct);
      if (!ok) return;
      renderSummary();
    }
    showPayError('');
    paid.value = '';
    $('#pay-ref').value = '';
    updatePay();
    M.openModal(payModal);
    if (method() === 'tunai') paid.focus();
    else $('[data-pay-submit]').focus();
  }

  $('[data-pay-open]').addEventListener('click', openPay);
  $$('input[name="pay_method"]', payModal).forEach((r) =>
    r.addEventListener('change', () => {
      showPayError('');
      updatePay();
      if (method() === 'tunai') paid.focus();
      else if (method() === 'qris') $('[data-pay-submit]').focus();
      else $('#pay-ref').focus();
    }),
  );
  paid.addEventListener('input', () => {
    const n = parseMoney(paid.value);
    paid.value = n ? numberFmt.format(n) : '';
    updatePay();
  });
  $('[data-quick-cash]').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cash]');
    if (!b) return;
    const t = totals('tunai');
    const v = b.dataset.cash === 'exact' ? t.total : Number(b.dataset.cash);
    paid.value = numberFmt.format(v);
    updatePay();
    paid.focus();
  });
  payModal.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.target === paid || e.target.id === 'pay-ref')) {
      e.preventDefault();
      submitSale();
    }
  });
  $('[data-pay-submit]').addEventListener('click', submitSale);

  let submitting = false;
  async function submitSale() {
    if (submitting) return;
    const m = method();
    const t = totals(m);
    if (m === 'tunai' && parseMoney(paid.value) < t.total) {
      showPayError(paid.value ? 'Nominal yang dibayar kurang dari total.' : 'Isi uang yang diterima, atau tekan "Uang pas".');
      paid.focus();
      return;
    }
    const body = {
      cart_id: state.cartId,
      customer_name: customer.value.trim(),
      transaction_discount: state.transactionDiscount || 0,
      discount_grant: state.discountGrant,
      items: state.items.map((it) => ({ product_id: it.productId, unit_id: it.unitId, qty: it.qty, discount: it.discount || 0, grant: it.grant })),
      payment: { method: m, paid_amount: m === 'tunai' ? parseMoney(paid.value) : t.total, ref: $('#pay-ref').value.trim() },
    };
    submitting = true;
    const btn = $('[data-pay-submit]');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    showPayError('');
    try {
      const res = await M.fetchJSON('/api/sales', { method: 'POST', body, timeout: 30000 });
      M.closeModal(payModal);
      showSuccess(res.sale, m);
    } catch (err) {
      handleSaleError(err);
    } finally {
      submitting = false;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  }

  function handleSaleError(err) {
    const data = err.data || {};
    const errors = data.errors || {};
    if (data.code === 'NO_SHIFT') {
      window.location.reload();
      return;
    }
    let msg = err.message;
    if (errors.items) {
      for (const [idx, fields] of Object.entries(errors.items)) {
        const it = state.items[Number(idx)];
        if (it) it.error = Object.values(fields)[0];
      }
      render();
    }
    if (data.code === 'INSUFFICIENT_STOCK' && data.productId) {
      for (const it of state.items) {
        if (it.productId === data.productId) {
          it.error = msg;
          it.stock = data.available;
        }
      }
      render();
    }
    if (errors.customer_name) {
      customer.classList.add('is-invalid');
      M.closeModal(payModal);
      customer.focus();
      M.toast(msg, 'error');
      return;
    }
    if (errors.transaction_discount && data.code === 'APPROVAL_REQUIRED') {
      state.discountGrant = null;
      save();
    }
    if (errors.paid_amount) msg = errors.paid_amount;
    showPayError(msg);
  }

  // ---------- Selesai & struk ----------
  const successModal = $('#success-modal');
  let lastSale = null;

  function showSuccess(sale, m) {
    lastSale = sale;
    $('[data-success-invoice]').textContent = `${sale.invoiceNo}${sale.duplicate ? ' (sudah tersimpan sebelumnya)' : ''}`;
    $('[data-success-total]').textContent = rupiah(sale.total);
    $('[data-success-paid]').textContent = rupiah(sale.paid);
    $('[data-success-change]').textContent = rupiah(sale.change);
    $('[data-success-change-row]').hidden = m !== 'tunai';
    $('[data-success-detail]').href = `/penjualan/${sale.id}`;
    $('[data-success-print-status]').textContent = '';
    // Keranjang selesai: siapkan keranjang baru sekarang, agar muat ulang tidak mengirim ulang.
    state = emptyState();
    render();
    M.openModal(successModal);
    $('[data-success-new]').focus();
    if (config.autoPrint) printReceipt();
  }

  function printReceipt() {
    if (!lastSale) return;
    const frame = $('#print-frame');
    $('[data-success-print-status]').textContent = 'Menyiapkan struk…';
    frame.onload = () => {
      $('[data-success-print-status]').textContent = 'Struk dikirim ke printer.';
    };
    frame.src = `/penjualan/${lastSale.id}/struk?t=${Date.now()}`;
  }

  $('[data-success-print]').addEventListener('click', printReceipt);
  $('[data-success-new]').addEventListener('click', () => {
    M.closeModal(successModal);
    newTransaction();
  });

  // ---------- Stok habis: pengganti & permintaan tidak terlayani ----------
  const stockoutModal = $('#stockout-modal');
  let stockoutProduct = null;

  async function openStockout(p, message) {
    stockoutProduct = p;
    $('[data-stockout-message]').textContent = message;
    const list = $('[data-substitutes]');
    list.innerHTML = '<li class="text-muted">Mencari pengganti…</li>';
    $('[data-substitutes-empty]').hidden = true;
    M.openModal(stockoutModal);
    try {
      const data = await M.fetchJSON(`/api/products/${p.id}/substitutes`);
      list.innerHTML = '';
      const items = data.items || [];
      $('[data-substitutes-empty]').hidden = items.length > 0;
      items.forEach((s) => {
        const li = resultTpl.content.firstElementChild.cloneNode(true);
        $('[data-name]', li).textContent = s.name;
        $('[data-strength]', li).textContent = s.strength || '';
        $('[data-sub]', li).textContent = [s.generic_name, s.dosage_form].filter(Boolean).join(' · ');
        badgesFor(s, $('[data-badges]', li));
        $('[data-stock]', li).textContent = `Stok ${numberFmt.format(s.stock)} ${s.base_unit}`;
        $('[data-prices]', li).textContent = (s.units || []).slice().reverse().map((u) => `${rupiah(u.sell_price)}/${u.unit_name}`).join(' · ');
        $('[data-loc]', li).textContent = s.location ? `Rak ${s.location}` : '';
        li.tabIndex = 0;
        li.addEventListener('click', async () => {
          M.closeModal(stockoutModal);
          await addProduct(s);
          q.focus();
        });
        li.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') li.click();
        });
        list.append(li);
      });
    } catch (err) {
      list.innerHTML = '';
      $('[data-substitutes-empty]').hidden = false;
    }
  }

  $('[data-unmet-record]').addEventListener('click', async () => {
    if (!stockoutProduct) return;
    try {
      await M.fetchJSON('/api/unmet-requests', {
        method: 'POST',
        body: { product_id: stockoutProduct.id, requested_name: nameOf(stockoutProduct), qty: 1 },
      });
      M.toast(`Permintaan ${nameOf(stockoutProduct)} dicatat.`, 'success');
      M.closeModal(stockoutModal);
      q.focus();
    } catch (err) {
      M.toast(err.message, 'error');
    }
  });

  // ---------- Pintasan keyboard ----------
  const anyModalOpen = () => $$('.modal:not([hidden])').length > 0;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !successModal.hidden && document.activeElement?.tagName !== 'BUTTON' && document.activeElement?.tagName !== 'A') {
      e.preventDefault();
      $('[data-success-new]').click();
      return;
    }
    if (!['F2', 'F4', 'F6', 'F8'].includes(e.key)) return;
    e.preventDefault();
    if (anyModalOpen()) return;
    if (e.key === 'F2') {
      q.focus();
      q.select();
    } else if (e.key === 'F4') {
      cart.classList.add('is-open');
      customer.focus();
    } else if (e.key === 'F6') openDiscount();
    else if (e.key === 'F8') openPay();
  });

  // Kembalikan fokus ke pencarian setelah modal ditutup.
  new MutationObserver(() => {
    if (!anyModalOpen() && document.activeElement === document.body) q.focus();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });

  // Keranjang tersimpan di sessionStorage: pindah halaman lalu kembali ke Kasir tidak menghilangkan isinya.
  render();
  q.focus();
})();
