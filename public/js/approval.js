/* MediQu: modal persetujuan PIN (Bagian 4). window.MediQu.requestApproval(...) -> Promise<{token, approver}|null> */
(function () {
  'use strict';

  let pending = null; // { resolve, opts }

  function modal() {
    return document.getElementById('approval-modal');
  }

  function setError(field, message) {
    const m = modal();
    const p = m.querySelector(`[data-error-for="${field}"]`);
    const input = m.querySelector(`[data-field="${field}"]`);
    if (p) {
      p.textContent = message || '';
      p.hidden = !message;
    }
    if (input) {
      input.classList.toggle('is-invalid', Boolean(message));
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }

  function finish(result) {
    const m = modal();
    if (!pending) return;
    const { resolve } = pending;
    pending = null;
    if (!m.hidden) window.MediQu.closeModal(m);
    resolve(result);
  }

  /**
   * opts: { action, message, approvers: [{id,name}], context, defaultApproverId }
   */
  function requestApproval(opts) {
    const m = modal();
    if (!m) return Promise.resolve(null);
    if (pending) finish(null);
    return new Promise((resolve) => {
      pending = { resolve, opts };
      m.querySelector('#approval-message').textContent = opts.message || 'Aksi ini memerlukan persetujuan.';
      const select = m.querySelector('#approval-approver');
      select.innerHTML = '';
      const list = opts.approvers || [];
      for (const a of list) {
        const o = document.createElement('option');
        o.value = a.id;
        o.textContent = a.name;
        select.append(o);
      }
      if (opts.defaultApproverId && list.some((a) => a.id === opts.defaultApproverId)) select.value = String(opts.defaultApproverId);
      const empty = m.querySelector('[data-approval-empty]');
      empty.hidden = list.length > 0;
      empty.textContent = list.length ? '' : 'Belum ada pengguna berwenang yang membuat PIN. Minta mereka membuat PIN lewat menu akun → PIN persetujuan.';
      m.querySelector('[data-approval-submit]').disabled = list.length === 0;
      const pin = m.querySelector('#approval-pin');
      pin.value = '';
      setError('pin', '');
      setError('approver_id', '');
      window.MediQu.openModal(m);
      (list.length > 1 && !opts.defaultApproverId ? select : pin).focus();
    });
  }

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-approval-form]');
    if (!form) return;
    e.preventDefault();
    if (!pending) return;
    const m = modal();
    const pin = m.querySelector('#approval-pin').value.trim();
    const approverId = Number(m.querySelector('#approval-approver').value);
    if (!/^\d{6}$/.test(pin)) {
      setError('pin', 'PIN harus 6 digit angka.');
      m.querySelector('#approval-pin').focus();
      return;
    }
    const btn = m.querySelector('[data-approval-submit]');
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      const res = await window.MediQu.fetchJSON('/api/approvals', {
        method: 'POST',
        body: { action: pending.opts.action, approver_id: approverId, pin, context: pending.opts.context || {} },
      });
      finish({ token: res.token, approver: res.approver });
    } catch (err) {
      const errors = err.data?.errors || {};
      if (errors.approver_id) setError('approver_id', errors.approver_id);
      setError('pin', errors.pin || (!errors.approver_id ? err.message : ''));
      const input = m.querySelector('#approval-pin');
      input.value = '';
      input.focus();
    } finally {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
  });

  // Tutup modal (tombol, backdrop, Esc) = batal.
  const observer = new MutationObserver(() => {
    const m = modal();
    if (m && m.hidden && pending) finish(null);
  });
  document.addEventListener('DOMContentLoaded', () => {
    const m = modal();
    if (m) observer.observe(m, { attributes: true, attributeFilter: ['hidden'] });
  });

  window.MediQu = Object.assign(window.MediQu || {}, { requestApproval });
})();
