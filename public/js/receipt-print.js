/* Struk: cetak otomatis setelah halaman siap (ukuran kertas diatur lewat CSS @page). */
(function () {
  'use strict';
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-print]')) window.print();
  });
  if (document.body.dataset.autoPrint === '1') {
    window.addEventListener('load', () => setTimeout(() => window.print(), 50));
  }
})();
