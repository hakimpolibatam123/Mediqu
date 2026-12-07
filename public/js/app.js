/* MediQu: perilaku dasar UI (tanpa library). Tersedia global sebagai window.MediQu. */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const csrfToken = () => $('meta[name="csrf-token"]')?.content || '';

  /** fetch JSON dengan header CSRF dan batas waktu 15 detik. */
  async function fetchJSON(url, { method = 'GET', body, headers = {}, timeout = 15000 } = {}) {
    const opts = { method, credentials: 'same-origin', headers: { Accept: 'application/json', ...headers } };
    if (!['GET', 'HEAD'].includes(method.toUpperCase())) opts.headers['X-CSRF-Token'] = csrfToken();
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    opts.signal = controller.signal;
    try {
      const res = await fetch(url, opts);
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        window.location.href = '/login';
      }
      if (!res.ok) {
        const err = new Error(data.error || 'Permintaan gagal diproses.');
        err.status = res.status;
        err.data = data;
        throw err;
      }
      return data;
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('Server tidak merespons. Periksa koneksi lalu coba lagi.');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- Toast ---------- */
  function dismissToast(el) {
    if (!el || el.classList.contains('is-leaving')) return;
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 200);
  }

  function scheduleDismiss(el) {
    const ms = el.classList.contains('toast--error') ? 8000 : 5000;
    setTimeout(() => dismissToast(el), ms);
  }

  function toast(message, type = 'info') {
    const region = $('#toast-region');
    if (!region) return;
    const el = document.createElement('div');
    el.className = `toast toast--${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const iconTpl = $(`template[data-toast-icon="${type}"]`) || $('template[data-toast-icon="info"]');
    const icon = document.createElement('span');
    icon.className = 'toast__icon';
    if (iconTpl) icon.append(iconTpl.content.cloneNode(true));
    const msg = document.createElement('p');
    msg.className = 'toast__message';
    msg.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-btn icon-btn--sm toast__close';
    close.setAttribute('data-toast-close', '');
    close.setAttribute('aria-label', 'Tutup pemberitahuan');
    const closeTpl = $('template[data-toast-close-icon]');
    if (closeTpl) close.append(closeTpl.content.cloneNode(true));
    el.append(icon, msg, close);
    region.append(el);
    scheduleDismiss(el);
  }

  /* ---------- Overlay (modal & bottom sheet) ---------- */
  let lastFocus = null;

  function openOverlay(el) {
    if (!el) return;
    lastFocus = document.activeElement;
    el.hidden = false;
    document.body.classList.add('has-overlay');
    const focusable = el.querySelector('[autofocus], a[href], button:not([disabled]), input, select, textarea');
    focusable?.focus();
  }

  function closeOverlay(el) {
    if (!el || el.hidden) return;
    el.hidden = true;
    if (!$$('.modal:not([hidden]), .sheet:not([hidden])').length) document.body.classList.remove('has-overlay');
    lastFocus?.focus?.();
  }

  /* ---------- Sidebar tablet ---------- */
  const SIDEBAR_KEY = 'mediqu.sidebarExpanded';
  function setSidebar(expanded) {
    document.body.classList.toggle('sidebar-expanded', expanded);
    $$('[data-sidebar-toggle]').forEach((b) => b.setAttribute('aria-expanded', String(expanded)));
    try {
      localStorage.setItem(SIDEBAR_KEY, expanded ? '1' : '0');
    } catch (e) {
      /* abaikan */
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    try {
      if (localStorage.getItem(SIDEBAR_KEY) === '1') setSidebar(true);
    } catch (e) {
      /* abaikan */
    }
    $$('.toast').forEach(scheduleDismiss);
  });

  document.addEventListener('click', (e) => {
    const t = e.target;

    if (t.closest('[data-toast-close]')) return dismissToast(t.closest('.toast'));

    if (t.closest('[data-print]')) return window.print();

    if (t.closest('[data-sidebar-toggle]')) {
      return setSidebar(!document.body.classList.contains('sidebar-expanded'));
    }

    const sheetOpen = t.closest('[data-sheet-open]');
    if (sheetOpen) return openOverlay(document.getElementById(sheetOpen.dataset.sheetOpen));
    if (t.closest('[data-sheet-close]')) return closeOverlay(t.closest('.sheet'));

    const modalOpen = t.closest('[data-modal-open]');
    if (modalOpen) return openOverlay(document.getElementById(modalOpen.dataset.modalOpen));
    if (t.closest('[data-modal-close]')) return closeOverlay(t.closest('.modal'));

    const pwToggle = t.closest('[data-toggle-password]');
    if (pwToggle) {
      const input = document.getElementById(pwToggle.dataset.togglePassword);
      if (!input) return undefined;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      pwToggle.setAttribute('aria-pressed', String(show));
      pwToggle.querySelector('[data-show-icon]').hidden = show;
      pwToggle.querySelector('[data-hide-icon]').hidden = !show;
      return undefined;
    }

    // Tutup menu pengguna saat klik di luar
    $$('details.user-menu[open]').forEach((d) => {
      if (!d.contains(t)) d.removeAttribute('open');
    });
    return undefined;
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const overlays = $$('.modal:not([hidden]), .sheet:not([hidden])');
    if (overlays.length) {
      closeOverlay(overlays[overlays.length - 1]);
      return;
    }
    $$('details.user-menu[open]').forEach((d) => {
      d.removeAttribute('open');
      d.querySelector('summary')?.focus();
    });
  });

  /* ---------- Konfirmasi tindakan (form[data-confirm]) ---------- */
  let pendingConfirm = null;
  document.addEventListener(
    'submit',
    (e) => {
      const form = e.target;
      if (!form.matches('form[data-confirm]') || form.dataset.confirmed === '1') return;
      const modal = $('#confirm-modal');
      if (!modal) return; // tanpa modal: kirim biasa
      e.preventDefault();
      e.stopImmediatePropagation();
      pendingConfirm = form;
      $('#confirm-message', modal).textContent = form.dataset.confirm;
      openOverlay(modal);
      $('[data-confirm-accept]', modal)?.focus();
    },
    true,
  );
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-confirm-accept]') || !pendingConfirm) return;
    const form = pendingConfirm;
    pendingConfirm = null;
    closeOverlay(e.target.closest('.modal'));
    form.dataset.confirmed = '1';
    form.requestSubmit ? form.requestSubmit() : form.submit();
  });

  /* ---------- Filter: kirim otomatis saat pilihan berubah ---------- */
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (el.matches('select[data-autosubmit], input[data-autosubmit]') && el.form) el.form.requestSubmit ? el.form.requestSubmit() : el.form.submit();
  });

  // Cegah klik ganda pada form yang mengubah data
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!form.matches('form[data-once]')) return;
    if (form.dataset.submitting === '1') {
      e.preventDefault();
      return;
    }
    form.dataset.submitting = '1';
    $$('button[type="submit"]', form).forEach((b) => {
      b.setAttribute('aria-disabled', 'true');
      b.setAttribute('aria-busy', 'true');
    });
  });

  window.MediQu = { fetchJSON, toast, openModal: openOverlay, closeModal: closeOverlay, csrfToken };
})();
