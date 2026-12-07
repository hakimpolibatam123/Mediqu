/* Void transaksi (R13): alasan -> PIN admin/apoteker -> POST /api/sales/:id/void. */
(function () {
  'use strict';
  const form = document.getElementById('void-form');
  if (!form) return;
  const M = window.MediQu;
  const approvers = JSON.parse(form.dataset.approvers || '[]');
  const userId = Number(form.dataset.userId);
  const reason = form.querySelector('#void-reason');
  const errBox = form.querySelector('[data-void-error]');
  const fieldErr = form.querySelector('[data-error-for="reason"]');

  function showError(msg) {
    errBox.hidden = !msg;
    errBox.querySelector('p').textContent = msg || '';
  }
  function setReasonError(msg) {
    fieldErr.hidden = !msg;
    fieldErr.textContent = msg || '';
    reason.classList.toggle('is-invalid', Boolean(msg));
  }

  let busy = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    showError('');
    const text = reason.value.trim();
    if (text.length < 5) {
      setReasonError('Alasan void wajib diisi (minimal 5 karakter).');
      reason.focus();
      return;
    }
    setReasonError('');
    const a = await M.requestApproval({
      action: 'void',
      message: 'Void transaksi memerlukan PIN admin atau apoteker.',
      approvers,
      defaultApproverId: userId,
      context: { sale_id: Number(form.dataset.saleId) },
    });
    if (!a) return;
    busy = true;
    try {
      const res = await M.fetchJSON(`/api/sales/${form.dataset.saleId}/void`, { method: 'POST', body: { reason: text, approval_token: a.token } });
      window.location.href = res.redirect;
    } catch (err) {
      if (err.data?.errors?.reason) setReasonError(err.data.errors.reason);
      showError(err.message);
    } finally {
      busy = false;
    }
  });
})();
