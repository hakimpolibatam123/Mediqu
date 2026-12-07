/* MediQu: perilaku form obat — satuan bertingkat, ringkasan konversi, dan tanda OWA. */
(function () {
  'use strict';

  const form = document.querySelector('.product-form');
  if (!form) return;
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /** "12.500" / "12500" / "Rp 12.500" -> 12500 (null bila kosong/tidak valid). */
  function toInt(value) {
    const s = String(value || '').replace(/rp/i, '').replace(/\s/g, '').replace(/\./g, '').replace(/,00$/, '');
    if (!/^\d+$/.test(s)) return null;
    return Number(s);
  }
  const rupiah = (n) => `Rp ${Math.round(n).toLocaleString('id-ID')}`;

  /* ---------- Satuan bertingkat ---------- */
  const units = form.querySelector('[data-units]');
  const rows = $$('[data-unit-slot]', units);
  const addBtn = units.querySelector('[data-unit-add]');

  function baseName() {
    return rows[0].querySelector('[data-unit-name]').value.trim() || 'satuan dasar';
  }

  function updateHints() {
    const base = baseName();
    rows.forEach((row, i) => {
      const hint = row.querySelector('[data-unit-hint]');
      const name = row.querySelector('[data-unit-name]').value.trim();
      const price = toInt(row.querySelector('[data-unit-price]').value);
      if (i === 0) {
        hint.textContent = name && price !== null ? `${rupiah(price)} per ${name}` : '';
        return;
      }
      const conv = toInt(row.querySelector('[data-unit-conversion]').value);
      if (!name || !conv) {
        hint.textContent = '';
        return;
      }
      let text = `1 ${name} = ${conv.toLocaleString('id-ID')} ${base}`;
      if (price !== null && conv > 0) text += ` · ${rupiah(price / conv)}/${base}`;
      hint.textContent = text;
    });
  }

  function refreshAdd() {
    addBtn.hidden = rows.every((r) => !r.hidden);
  }

  addBtn.addEventListener('click', () => {
    const next = rows.find((r) => r.hidden);
    if (!next) return;
    next.hidden = false;
    const flag = next.querySelector('[data-unit-remove-flag]');
    if (flag) flag.value = '0';
    next.querySelector('[data-unit-name]').focus();
    refreshAdd();
  });

  units.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-unit-remove]');
    if (!btn) return;
    const row = btn.closest('[data-unit-slot]');
    // Kosongkan isian; satuan lama (punya id) ditandai untuk dihapus saat disimpan.
    $$('input[type="text"]', row).forEach((i) => {
      i.value = '';
      i.classList.remove('is-invalid');
    });
    $$('.field__error', row).forEach((el) => el.remove());
    const flag = row.querySelector('[data-unit-remove-flag]');
    if (flag) flag.value = '1';
    row.hidden = true;
    refreshAdd();
    updateHints();
    addBtn.focus();
  });

  units.addEventListener('input', updateHints);
  updateHints();
  refreshAdd();

  /* ---------- OWA hanya untuk golongan keras ---------- */
  const cls = form.querySelector('[data-drug-class]');
  const owa = form.querySelector('[data-owa]');
  const owaInput = owa?.querySelector('input');
  function syncOwa() {
    if (!owa) return;
    const keras = cls.value === 'keras';
    owaInput.disabled = !keras;
    owa.classList.toggle('is-disabled', !keras);
    if (!keras) owaInput.checked = false;
  }
  cls?.addEventListener('change', syncOwa);
  syncOwa();
})();
