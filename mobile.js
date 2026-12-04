/* Telefono: etichette alle celle (per le schede) e menu "Altro" */
(function () {
  'use strict';
  const mq = window.matchMedia('(max-width:760px)');
  const content = document.getElementById('content');
  function label() {
    if (!mq.matches || !content) return;
    content.querySelectorAll('table:not(.sheet)').forEach((t) => {
      const heads = [...t.querySelectorAll('thead th')].map((h) => h.textContent.trim());
      if (!heads.length) return;
      t.querySelectorAll('tbody tr').forEach((r) => [...r.children].forEach((td, i) => { if (td.dataset.label == null) td.dataset.label = heads[i] || ''; }));
    });
  }
  new MutationObserver(label).observe(content, { childList: true, subtree: true });
  label(); mq.addEventListener && mq.addEventListener('change', label);

  const nav = document.querySelector('nav');
  if (!nav) return;
  const primary = ['clients', 'quotes', 'editor', 'orders'];
  const more = document.createElement('button');
  more.id = 'moreBtn'; more.type = 'button';
  more.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg><span>Altro</span>';
  nav.append(more);
  const sheet = document.createElement('div'); sheet.id = 'moreSheet';
  document.body.append(sheet);
  function closeSheet() { sheet.classList.remove('open'); }
  more.onclick = () => {
    const box = document.createElement('div'); box.className = 'sheetbox'; box.innerHTML = '<h3>Altre sezioni</h3>';
    nav.querySelectorAll('button[data-page]').forEach((b) => {
      if (primary.includes(b.dataset.page)) return;
      const c = document.createElement('button'); c.type = 'button';
      c.innerHTML = (b.querySelector('svg') ? b.querySelector('svg').outerHTML : '') + '<span>' + b.textContent.trim() + '</span>';
      c.onclick = () => { closeSheet(); b.click(); };
      box.append(c);
    });
    const pw = document.getElementById('crmPwd');
    if (pw) { const c = document.createElement('button'); c.type = 'button'; c.innerHTML = '<span>Cambia password</span>'; c.onclick = () => { closeSheet(); pw.click(); }; box.append(c); }
    sheet.replaceChildren(box); sheet.classList.add('open');
  };
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
  // la voce evidenziata "Altro" quando la pagina corrente non è tra le principali
  nav.addEventListener('click', (e) => { const b = e.target.closest('button[data-page]'); if (b) more.classList.toggle('active', !primary.includes(b.dataset.page)); });
})();
