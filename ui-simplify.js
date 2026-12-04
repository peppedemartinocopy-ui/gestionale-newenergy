/* Interfaccia semplificata: "Crea preventivo" e "Crea ordine" guidati, partendo dall'elenco clienti. */
(function () {
  'use strict';
  let intent = null, quoteChooser = false, orderChooser = false, ow = { step: 1, clientId: '', quoteId: '' }, qSearch = '', oSearch = '';

  // etichette del menu
  const navBtn = (p) => document.querySelector('nav button[data-page="' + p + '"] span');
  const rename = () => { const a = navBtn('editor'), b = navBtn('orderEditor'), c = navBtn('quotes'); if (a) a.textContent = 'Crea preventivo'; if (b) b.textContent = 'Crea ordine'; if (c) c.textContent = 'Clienti attivi'; };
  rename();
  document.querySelector('nav').addEventListener('click', (e) => { const b = e.target.closest('button[data-page]'); intent = b ? b.dataset.page : null; if (b && b.dataset.page === 'orderEditor') ow = { step: 1, clientId: '', quoteId: '' }; }, true);

  const origView = window.view;
  window.view = function (p) { quoteChooser = intent === 'editor' && p === 'editor'; orderChooser = intent === 'orderEditor' && p === 'orderEditor'; intent = null; return origView(p); };

  const clients = () => db.clients.filter((c) => !c.archived).sort((a, b) => a.name.localeCompare(b.name, 'it'));
  const match = (c, s) => [c.name, c.phone, c.city].join(' ').toLowerCase().includes(s.toLowerCase());
  const steps = (n, labels) => `<div class="row" style="margin:6px 0 16px;gap:8px">${labels.map((l, i) => `<span class="badge" style="${i + 1 === n ? 'background:#3f7a1f;color:#fff' : i + 1 < n ? '' : 'background:#f1f3f5;color:#728195'}">${i + 1}. ${l}</span>`).join('')}</div>`;
  const clientRows = (list, btnLabel, attr) => list.map((c) => `<tr><td><strong>${esc(c.name)}</strong>${c._crm ? '' : ' <span class="badge" style="background:#fff2df;color:#a8640d">non collegato al CRM</span>'}</td><td>${esc(c.city)}</td><td>${esc(c.phone)}</td><td>${db.quotes.filter((q) => q.clientId === c.id).length}</td><td><button class="action" ${attr}="${c.id}">${btnLabel}</button></td></tr>`).join('') || '<tr><td colspan="5">Nessun cliente nel Gestionale. Importa un cliente dal CRM.</td></tr>';
  const clientTable = (rowsHtml) => `<div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Comune</th><th>Telefono</th><th>Preventivi</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;

  // ── Crea preventivo ───────────────────────────────────────────────
  const origEditor = window.renderEditor;
  window.renderEditor = function (root) {
    if (!quoteChooser && getQuote(selectedQuote)) return origEditor(root);
    const cur = getQuote(selectedQuote), recent = db.quotes.slice(-5).reverse();
    root.innerHTML = `<div class="bar"><div><h1>Crea preventivo</h1><p class="note">Scegli il cliente: il preventivo viene creato per lui e si apre subito. Se non lo trovi, importalo dal CRM.</p></div><button class="action" id="qImport">+ Importa cliente dal CRM</button></div>
    ${cur ? `<div class="card"><div class="bar"><div><strong>Preventivo in corso:</strong> ${esc(cur.numberLabel)} · ${esc(clientName(getClient(cur.clientId)))}</div><button class="secondary" id="qContinue">Continua questo preventivo</button></div></div>` : ''}
    <div class="card"><h2>Per quale cliente?</h2>${steps(1, ['Scegli il cliente', 'Compila il preventivo', 'Genera l’offerta'])}<input id="qSearch" placeholder="Cerca per nome, telefono o comune" style="width:100%;max-width:460px;margin-bottom:12px" value="${esc(qSearch)}"><div id="qList"></div></div>
    ${recent.length ? `<div class="card"><h2>Preventivi recenti</h2><div class="tablewrap"><table><tbody>${recent.map((q) => `<tr><td><b>${esc(q.numberLabel)}</b></td><td>${esc(clientName(getClient(q.clientId)))}</td><td>${esc(q.title)}</td><td class="money">${money(totals(q).total)}</td><td><button class="secondary" data-q="${q.id}">Apri</button></td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
    const draw = () => { qSearch = root.querySelector('#qSearch').value; root.querySelector('#qList').innerHTML = clientTable(clientRows(clients().filter((c) => match(c, qSearch)), '+ Crea preventivo', 'data-newq')); root.querySelectorAll('[data-newq]').forEach((b) => b.onclick = () => { quoteChooser = false; newQuote(b.dataset.newq); }); };
    root.querySelector('#qSearch').oninput = draw; draw();
    root.querySelector('#qImport').onclick = () => window.__crm.importDialog();
    const k = root.querySelector('#qContinue'); if (k) k.onclick = () => { quoteChooser = false; view('editor'); };
    root.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => { quoteChooser = false; openQuote(b.dataset.q); });
  };

  // ── Clienti attivi (ex “Tutti i preventivi”): i clienti che hanno almeno un preventivo ──
  window.renderQuotes = function (root) {
    const list = db.clients.filter((c) => !c.archived && db.quotes.some((q) => q.clientId === c.id))
      .map((c) => ({ c, qs: db.quotes.filter((q) => q.clientId === c.id).sort((a, b) => b.number - a.number) }))
      .sort((a, b) => b.qs[0].number - a.qs[0].number);
    root.innerHTML = `<div class="bar"><div><h1>Clienti attivi</h1><p class="note">I clienti per cui hai fatto almeno un preventivo.</p></div><button class="action" id="caNew">+ Crea preventivo</button></div><div class="card"><input id="caSearch" placeholder="Cerca per nome, telefono o comune" style="width:100%;max-width:460px"><div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Comune</th><th>Telefono</th><th>Preventivi</th><th>Ultimo</th><th>Azioni</th></tr></thead><tbody id="caRows"></tbody></table></div></div>`;
    const draw = () => {
      const t = root.querySelector('#caSearch').value.toLowerCase();
      root.querySelector('#caRows').innerHTML = list.filter((x) => [x.c.name, x.c.phone, x.c.city].join(' ').toLowerCase().includes(t)).map(({ c, qs }) => { const sent = qs.filter(isSent).length, l = qs[0]; return `<tr><td><strong>${esc(c.name)}</strong></td><td>${esc(c.city)}</td><td>${esc(c.phone)}</td><td>${qs.length}${sent ? ' · ' + sent + ' inviat' + (sent === 1 ? 'o' : 'i') : ''}</td><td>${esc(l.numberLabel)}<br><small class="muted">${money(totals(l).total)}${isSent(l) ? ' · inviato' : ' · bozza'}</small></td><td><button class="secondary" data-open="${c.id}">Apri scheda</button> <button class="secondary" data-newq="${c.id}">+ Preventivo</button></td></tr>`; }).join('') || '<tr><td colspan="6">Nessun cliente con preventivi. Usa “Crea preventivo”.</td></tr>';
      root.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => openClient(b.dataset.open));
      root.querySelectorAll('[data-newq]').forEach((b) => b.onclick = () => newQuote(b.dataset.newq));
    };
    root.querySelector('#caSearch').oninput = draw; draw();
    root.querySelector('#caNew').onclick = () => { intent = 'editor'; view('editor'); };
  };

  // ── Crea ordine ───────────────────────────────────────────────────
  function newFreeOrder(c) {
    const o = { id: id(), date: date(), clientName: c ? c.name : '', siteAddress: c ? (c.siteAddress || c.address || '') : '', siteCap: c ? (c.siteCap || c.cap || '') : '', siteCity: c ? (c.siteCity || c.city || '') : '', siteProvince: c ? (c.siteProvince || c.province || '') : '', siteContact: '', sitePhone: c ? c.phone || '' : '', supplier: '', transportPct: 0, vatRate: 22, delivery: '', notes: '', status: 'Bozza', rows: [] };
    const year = o.date.slice(0, 4); let hi = Number(db.nextOrderByYear[year] || 0);
    for (const h of Object.values(db.orderHeaders)) { const m = String(h.number || '').match(/^ORD-(\d{4})-(\d+)$/); if (m && m[1] === year) hi = Math.max(hi, Number(m[2])); }
    for (const r of db.freeOrders) { const m = String(r.number || '').match(/^ORD-(\d{4})-(\d+)$/); if (m && m[1] === year) hi = Math.max(hi, Number(m[2])); }
    db.nextOrderByYear[year] = hi + 1; o.number = 'ORD-' + year + '-' + String(hi + 1).padStart(4, '0');
    db.freeOrders.push(o); selectedOrderKey = 'FREE|||' + o.id; save(); orderChooser = false; view('orderEditor');
  }
  const origOrderEditor = window.renderOrderEditor;
  window.renderOrderEditor = function (root) {
    if (!orderChooser && selectedOrderKey) return origOrderEditor(root);
    const c = getClient(ow.clientId), q = getQuote(ow.quoteId);
    const head = (t, sub) => `<div class="bar"><div><h1>Crea ordine</h1><p class="note">${sub}</p></div></div><div class="card"><h2>${t}</h2>${steps(ow.step, ['Cliente', 'Preventivo', 'Fornitore e materiali'])}`;
    if (ow.step === 1 || !c) {
      root.innerHTML = head('Per quale cliente è l’ordine?', 'Scegli il cliente, poi il preventivo da cui prendere i materiali.') + `<div class="row" style="margin-bottom:12px"><input id="oSearch" placeholder="Cerca per nome, telefono o comune" style="width:100%;max-width:460px" value="${esc(oSearch)}"><button class="secondary" id="oFree">Ordine libero, senza cliente</button></div><div id="oList"></div></div>`;
      const draw = () => { oSearch = root.querySelector('#oSearch').value; root.querySelector('#oList').innerHTML = clientTable(clientRows(clients().filter((x) => match(x, oSearch)), 'Scegli', 'data-oc')); root.querySelectorAll('[data-oc]').forEach((b) => b.onclick = () => { ow = { step: 2, clientId: b.dataset.oc, quoteId: '' }; renderOrderEditor(root); }); };
      root.querySelector('#oSearch').oninput = draw; draw();
      root.querySelector('#oFree').onclick = () => newFreeOrder(null);
      return;
    }
    if (ow.step === 2 || !q) {
      const qs = db.quotes.filter((x) => x.clientId === c.id).sort((a, b) => b.number - a.number);
      root.innerHTML = head('Da quale preventivo di ' + esc(c.name) + '?', 'L’ordine usa i materiali del preventivo che scegli.') + `<div class="tablewrap"><table><thead><tr><th>Offerta</th><th>Data</th><th>Descrizione</th><th>Totale</th><th></th></tr></thead><tbody>${qs.map((x) => `<tr><td><b>${esc(x.numberLabel)}</b></td><td>${esc(x.date)}</td><td>${esc(x.title)}</td><td class="money">${money(totals(x).total)}</td><td><button class="action" data-oq="${x.id}">Scegli</button></td></tr>`).join('') || '<tr><td colspan="5">Questo cliente non ha ancora preventivi.</td></tr>'}</tbody></table></div><div class="row" style="margin-top:14px"><button class="secondary" id="oBack">← Cambia cliente</button><button class="secondary" id="oFreeC">Ordine libero per ${esc(c.name)}</button></div></div>`;
      root.querySelectorAll('[data-oq]').forEach((b) => b.onclick = () => { ow.quoteId = b.dataset.oq; ow.step = 3; renderOrderEditor(root); });
      root.querySelector('#oBack').onclick = () => { ow = { step: 1, clientId: '', quoteId: '' }; renderOrderEditor(root); };
      root.querySelector('#oFreeC').onclick = () => newFreeOrder(c);
      return;
    }
    const done = new Set(db.orders.filter((o) => o.quoteId === q.id).map((o) => o.rowId));
    const items = q.rows.filter((r) => String(r.desc || '').trim() && num(r.qty) > 0);
    const existing = [...new Set(db.orders.filter((o) => o.quoteId === q.id).map((o) => o.supplier))];
    root.innerHTML = head('Fornitore e materiali · ' + esc(c.name) + ' · offerta ' + esc(q.numberLabel), 'Scegli il fornitore e spunta i materiali da ordinargli. Il resto resta disponibile per un altro fornitore.') +
      `<div class="field" style="max-width:420px"><label>Fornitore</label><input id="oSup" list="oSupList" placeholder="Scrivi o scegli il fornitore"><datalist id="oSupList">${allSuppliers().map((s) => `<option value="${esc(s)}">`).join('')}</datalist></div>
      <div class="tablewrap" style="margin-top:12px"><table><thead><tr><th></th><th>Materiale</th><th>Codice</th><th>Quantità</th><th>Già in un ordine</th></tr></thead><tbody>${items.map((r, i) => `<tr><td><input type="checkbox" data-pick="${i}" ${done.has(r.rowId) ? '' : 'checked'}></td><td>${esc(r.desc)}</td><td>${esc(r.code || '')}</td><td>${esc(r.qty)} ${esc(r.um || '')}</td><td>${done.has(r.rowId) ? 'sì' : '—'}</td></tr>`).join('') || '<tr><td colspan="5">Il preventivo non ha ancora materiali con quantità.</td></tr>'}</tbody></table></div>
      <div class="row" style="margin-top:14px"><button class="secondary" id="oBack">← Cambia preventivo</button><button class="action" id="oCreate">Crea ordine</button></div>
      ${existing.length ? `<p class="note" style="margin-top:14px">Ordini già creati per questo preventivo: ${existing.map((s) => `<button class="secondary" data-ex="${esc(s)}">${esc(s)}</button>`).join(' ')}</p>` : ''}</div>`;
    root.querySelector('#oBack').onclick = () => { ow.step = 2; ow.quoteId = ''; renderOrderEditor(root); };
    root.querySelectorAll('[data-ex]').forEach((b) => b.onclick = () => { selectedOrderKey = q.id + '|||' + b.dataset.ex; orderChooser = false; view('orderEditor'); });
    root.querySelector('#oCreate').onclick = () => {
      const supplier = root.querySelector('#oSup').value.trim(); if (!supplier) return alert('Indica il fornitore.');
      const sel = [...root.querySelectorAll('[data-pick]:checked')].map((el) => items[+el.dataset.pick]); if (!sel.length) return alert('Spunta almeno un materiale.');
      rememberSupplier(supplier);
      for (const r of sel) {
        const rowId = bulkRowKey(r), qty = num(r.qty), unitCost = num(r.price) * (1 - num(r.discount));
        const o = db.orders.find((x) => x.quoteId === q.id && x.rowId === rowId && x.supplier === supplier && x.status === 'Bozza');
        if (o) Object.assign(o, { qty, unitCost, desc: r.desc, code: r.code || '', um: r.um || 'PZ' });
        else db.orders.push({ id: id(), quoteId: q.id, clientId: q.clientId, rowId, desc: r.desc, code: r.code || '', um: r.um || 'PZ', qty, unitCost, supplier, status: 'Bozza', date: date(), notes: '' });
      }
      save(); selectedOrderKey = q.id + '|||' + supplier; orderChooser = false; view('orderEditor');
    };
  };

  // ── Clienti: prima la scelta, poi l'elenco ────────────────────────
  let clientsMode = '';
  const isSent = (q) => { const r = db.quoteRemote && db.quoteRemote[q.id]; return !!r && r.status === 'Inviato'; };
  const activeIds = () => {
    const ids = new Set();
    for (const q of db.quotes) if (isSent(q)) ids.add(q.clientId);
    for (const c of db.clients) if (c.crmStatus === 'Preventivo inviato') ids.add(c.id);
    return ids;
  };
  const prevView = window.view;
  window.view = function (p) { if (intent === 'clients' && p === 'clients') clientsMode = ''; return prevView(p); };
  const origClients = window.renderClients;
  window.renderClients = function (root) {
    clientsMode = 'all';
    const base = db.clients.filter((c) => !c.archived), act = activeIds();
    if (!clientsMode) {
      root.innerHTML = `<div class="bar"><div><h1>Clienti</h1><p class="note">Nel Gestionale ci sono solo i clienti per cui fai un preventivo.</p></div><button class="action" id="cmImport">+ Importa cliente dal CRM</button></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px">
        <button class="card" data-mode="all" style="text-align:left;cursor:pointer;margin:0"><h2 style="margin:0 0 6px">Tutti i clienti</h2><p class="note" style="margin:0 0 14px">Tutti i clienti presenti nel Gestionale.</p><strong style="font-size:30px;color:#3f7a1f">${base.length}</strong></button>
        <button class="card" data-mode="active" style="text-align:left;cursor:pointer;margin:0"><h2 style="margin:0 0 6px">Clienti attivi</h2><p class="note" style="margin:0 0 14px">Clienti a cui hai già inviato un preventivo.</p><strong style="font-size:30px;color:#3f7a1f">${base.filter((c) => act.has(c.id)).length}</strong></button>
      </div>`;
      root.querySelectorAll('[data-mode]').forEach((b) => b.onclick = () => { clientsMode = b.dataset.mode; search = ''; render(); });
      root.querySelector('#cmImport').onclick = () => window.__crm.importDialog();
      return;
    }
    const title = clientsMode === 'all' ? 'Tutti i clienti' : 'Clienti attivi';
    root.innerHTML = `<div class="bar"><div><h1>Clienti</h1><p class="note">I clienti presenti nel Gestionale. Quelli con un preventivo sono anche in “Clienti attivi”.</p></div><button class="action" id="cmImport2">+ Importa cliente dal CRM</button></div><div id="formSlot"></div><div class="card"><input id="clientSearch" placeholder="Cerca per nome, telefono o comune" style="width:100%;max-width:460px" value="${esc(search)}"><div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Comune</th><th>Telefono</th><th>Stato nel CRM</th><th>Preventivi</th><th>Azioni</th></tr></thead><tbody id="clientRows"></tbody></table></div></div>`;
    const draw = () => {
      const t = ($('#clientSearch').value || '').toLowerCase(); search = $('#clientSearch').value;
      const list = base.filter((c) => (clientsMode === 'all' || act.has(c.id)) && [c.name, c.phone, c.city].join(' ').toLowerCase().includes(t)).sort((a, b) => a.name.localeCompare(b.name, 'it'));
      $('#clientRows').innerHTML = list.map((c) => { const qs = db.quotes.filter((q) => q.clientId === c.id); return `<tr><td><strong>${esc(c.name)}</strong></td><td>${esc(c.city)}</td><td>${esc(c.phone)}</td><td>${c.crmStatus ? '<span class="badge">' + esc(c.crmStatus) + '</span>' : '—'}</td><td>${qs.length}${qs.some(isSent) ? ' · ' + qs.filter(isSent).length + ' inviat' + (qs.filter(isSent).length === 1 ? 'o' : 'i') : ''}</td><td><button class="secondary" data-open="${c.id}">Apri scheda</button> <button class="secondary" data-edit="${c.id}">Dati offerta</button></td></tr>`; }).join('') || `<tr><td colspan="6">${clientsMode === 'active' ? 'Nessun cliente con preventivo inviato.' : 'Nessun cliente.'}</td></tr>`;
      root.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => openClient(b.dataset.open));
      root.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => showForm(getClient(b.dataset.edit)));
    };
    $('#clientSearch').oninput = draw; draw();
    $('#cmImport2').onclick = () => window.__crm.importDialog();
  };
  window.__uiSimplifyRename = rename;
})();
