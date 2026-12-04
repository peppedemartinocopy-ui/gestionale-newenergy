/* New Energy Gestionale · collegamento al database del CRM (Supabase)
   Regole:
   - i clienti li scrive SOLO il CRM: qui si leggono (nome, telefono, email, comune, archiviato, stato);
   - qui si scrivono solo i preventivi inviati (tabella quotes) e i loro PDF (bucket "offerte");
   - i dati utili solo all'offerta (CF, P.IVA, indirizzi…) restano in questo archivio, per cliente. */
(function () {
  'use strict';
  const SUPABASE_URL = 'https://wsmxluwfggnysmjiqxtr.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_K_mXRu0GXECqZfU-mspuMw_u8MybrQh';
  const EXTRA_KEYS = ['tax', 'vatnum', 'address', 'cap', 'province', 'siteAddress', 'siteCap', 'siteCity', 'siteProvince', 'pec', 'sdi', 'referent'];
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  window.__crmSb = sb;
  window.__crm = { sb, isOnline: () => online, getContracts: () => crmContracts, fetchAll: (t, c) => fetchAll(t, c) };
  let online = false, lastSig = '', crmContracts = [];

  if (!db.clientExtra) db.clientExtra = {};
  if (!db.quoteRemote) db.quoteRemote = {};

  const setStatus = (t) => { const s = document.getElementById('status'); if (s) s.textContent = t; };
  const last9 = (p) => String(p || '').replace(/\D/g, '').slice(-9);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

  // ── Accesso ─────────────────────────────────────────────────────────
  // Il Gestionale usa utenti dedicati (…+gestionale@…), diversi da quelli del CRM: i permessi del database dipendono da questo.
  const WRONG_USER = 'Questo è l’accesso del CRM. Per il Gestionale usa l’utente con “+gestionale” (es. nome+gestionale@gmail.com).';
  async function allowedUser() {
    const { data } = await sb.auth.getSession();
    const em = data.session && data.session.user && data.session.user.email || '';
    return /\+gestionale@/i.test(em);
  }
  function loginView(msg) {
    let o = document.getElementById('crmLogin');
    if (!o) { o = document.createElement('div'); o.id = 'crmLogin'; o.style.cssText = 'position:fixed;inset:0;z-index:200;background:#f6f8f5;display:grid;place-items:center;padding:18px'; document.body.append(o); }
    o.innerHTML = `<form class="card" id="crmLoginForm" style="width:min(400px,100%)"><img class="brandlogo" src="img/logo.png" alt="New Energy" style="height:96px;margin:0 auto 12px"><h1 style="text-align:center">Gestionale</h1><p class="note" style="text-align:center">Accesso riservato</p><div class="field"><label>Email</label><input name="email" type="email" autocomplete="username" required></div><div class="field" style="margin-top:10px"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div><p><button class="action" style="width:100%">Entra</button></p><p class="note" id="crmLoginErr" style="color:#a72d35;min-height:1em">${msg || ''}</p></form>`;
    o.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const { error } = await sb.auth.signInWithPassword({ email: String(f.get('email')).trim(), password: String(f.get('password')) });
      if (error) { document.getElementById('crmLoginErr').textContent = 'Email o password non corretti.'; return; }
      if (!(await allowedUser())) { await sb.auth.signOut(); document.getElementById('crmLoginErr').textContent = WRONG_USER; return; }
      o.remove(); await start();
    };
  }

  function addHeaderButtons(email) {
    const h = document.querySelector('header'); if (!h || document.getElementById('crmLogout')) return;
    const b = document.createElement('button'); b.id = 'crmLogout'; b.className = 'secondary'; b.textContent = 'Esci'; b.title = email || '';
    b.onclick = async () => { await sb.auth.signOut(); location.reload(); };
    const p = document.createElement('button'); p.id = 'crmPwd'; p.className = 'secondary'; p.textContent = 'Cambia password';
    p.onclick = async () => { const n = prompt('Nuova password (almeno 8 caratteri):'); if (!n) return; if (n.length < 8) return alert('Troppo corta.'); const { error } = await sb.auth.updateUser({ password: n }); alert(error ? 'Non riuscito: ' + error.message : 'Password cambiata.'); };
    const who = document.createElement('span'); who.id = 'crmWho'; who.className = 'muted'; who.style.cssText = 'font-size:12px;max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; who.textContent = email || ''; who.title = email || '';
    const w = document.createElement('div'); w.style.cssText = 'display:flex;gap:8px;align-items:center'; w.append(who, document.getElementById('status'), p, b); h.append(w);
  }

  // ── Lettura dal CRM ─────────────────────────────────────────────────
  async function fetchAll(table, cols) {
    let out = [], from = 0;
    for (;;) {
      const { data, error } = await sb.from(table).select(cols).range(from, from + 999);
      if (error) throw error;
      out = out.concat(data); if (data.length < 1000) break; from += 1000;
    }
    return out;
  }
  function mapClient(r) {
    return Object.assign({}, db.clientExtra[r.id] || {}, {
      id: r.id, name: r.name, phone: r.phone, email: r.email, city: r.city, notes: r.description,
      archived: !!r.archived, archivedAt: r.archived ? String(r.updated_at || '').slice(0, 10) : '', crmStatus: r.status, _crm: true
    });
  }
  function relink(oldId, newId) {
    for (const k of ['quotes', 'orders', 'jobs', 'freeOrders']) for (const x of db[k] || []) if (x.clientId === oldId) x.clientId = newId;
  }
  function migrateLegacy(crm) {
    const legacy = db.clients.filter((c) => !c._crm);
    if (!legacy.length) return [];
    if (!localStorage.getItem(KEY + '_pre_crm')) { try { localStorage.setItem(KEY + '_pre_crm', JSON.stringify(db)); } catch (e) { /* copia non possibile: si prosegue */ } }
    const matched = [], byPhone = {};
    for (const r of crm) { const k = last9(r.phone); if (k.length >= 7) (byPhone[k] = byPhone[k] || []).push(r); }
    for (const c of legacy) {
      const m = byPhone[last9(c.phone)];
      if (m && m.length === 1) {            // un solo cliente con quel telefono: collegamento automatico
        const ex = db.clientExtra[m[0].id] = db.clientExtra[m[0].id] || {};
        for (const k of EXTRA_KEYS) if (c[k] && !ex[k]) ex[k] = c[k];
        relink(c.id, m[0].id); c._merged = true; matched.push(m[0].id);
      }
    }
    db.clients = db.clients.filter((c) => c._crm || !c._merged);
    return matched;
  }
  const isUuid = (x) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x || ''));
  async function fetchIn(table, col, ids, cols) {
    let out = [];
    for (let k = 0; k < ids.length; k += 100) {
      const { data, error } = await sb.from(table).select(cols).in(col, ids.slice(k, k + 100));
      if (error) throw error; out = out.concat(data);
    }
    return out;
  }
  let allCrm = [], needSql = false;
  // Nel Gestionale entrano solo i clienti per cui si fa un preventivo: quelli importati, quelli con preventivi e quelli collegati dal vecchio archivio.
  async function sync() {
    try {
      const [gc, rq] = await Promise.all([
        fetchAll('gestionale_clients', 'client_id').catch(() => { needSql = true; return []; }),
        fetchAll('quotes', 'client_id,deleted').catch(() => [])
      ]);
      const legacy0 = db.clients.filter((c) => !c._crm);
      if (legacy0.length) { allCrm = await fetchAll('clients', 'id,name,phone'); const matched = migrateLegacy(allCrm); if (matched.length) await sb.from('gestionale_clients').upsert(matched.map((x) => ({ client_id: x }))); }
      else allCrm = [];
      const wanted = new Set(gc.map((x) => x.client_id));
      rq.filter((x) => !x.deleted).forEach((x) => wanted.add(x.client_id));
      db.quotes.forEach((q) => { if (isUuid(q.clientId)) wanted.add(q.clientId); });
      const ids = [...wanted];
      const [crm, contracts] = await Promise.all([
        fetchIn('clients', 'id', ids, 'id,name,phone,email,city,description,status,archived,updated_at'),
        fetchIn('contracts', 'client_id', ids, 'id,client_id,signed_at,amount,system_type,stage').catch(() => [])
      ]);
      crmContracts = contracts;
      const legacy = db.clients.filter((c) => !c._crm);
      db.clients = crm.map(mapClient).concat(legacy);
      online = true; save();
      let qsErr = '';
      if (window.__qs) { try { await window.__qs.pull(); await window.__qs.pushAll(); } catch (e) { console.warn('Preventivi non sincronizzati:', e); qsErr = e.message || String(e); } }
      if (qsErr) setStatus('Collegato al CRM · preventivi NON sincronizzati: ' + qsErr); else setStatus(needSql ? 'Collegato al CRM · manca l’SQL gestionale_clienti.sql su Supabase' : 'Collegato al CRM · aggiornato alle ' + new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }));
      const sg = crm.map((r) => r.id + r.updated_at).join() + contracts.length + legacy.length;
      if (sg !== lastSig) { lastSig = sg; if (!document.querySelector('#clientForm,#back,#jobForm,#crmImport')) render(); }
    } catch (e) {
      online = false; setStatus('Offline: clienti dall’ultimo aggiornamento (' + (e.message || e) + ')');
    }
    patch();
  }

  // ── Importare un cliente dal CRM, a mano o da un link del CRM ───────
  async function addClient(cid) {
    const { error } = await sb.from('gestionale_clients').upsert({ client_id: cid });
    if (error) throw error;
    await sync();
    return getClient(cid);
  }
  async function importDialog() {
    if (!online) return alert('Serve la connessione al CRM.');
    let all;
    try { all = await fetchAll('clients', 'id,name,phone,city,status,archived'); } catch (e) { return alert('Elenco clienti non disponibile: ' + (e.message || e)); }
    const have = new Set(db.clients.map((c) => c.id));
    const o = document.createElement('div'); o.id = 'crmImport';
    o.style.cssText = 'position:fixed;inset:0;z-index:150;background:#0c223a80;overflow:auto;padding:5vh 15px';
    o.innerHTML = `<div class="card" style="max-width:760px;margin:auto"><div class="bar"><h2>Importa un cliente dal CRM</h2><button class="secondary" id="ciClose">Chiudi</button></div><p class="note">Scegli il cliente per cui devi fare il preventivo. Nel Gestionale entrano solo i clienti che importi.</p><input id="ciSearch" placeholder="Cerca per nome, telefono o comune" style="width:100%;margin:8px 0 12px"><div class="tablewrap" style="max-height:55vh"><table><tbody id="ciRows"></tbody></table></div></div>`;
    document.body.append(o);
    const close = () => o.remove();
    o.querySelector('#ciClose').onclick = close;
    const draw = () => {
      const t = o.querySelector('#ciSearch').value.toLowerCase();
      const list = all.filter((c) => !have.has(c.id) && !c.archived && [c.name, c.phone, c.city].join(' ').toLowerCase().includes(t)).sort((a, b) => a.name.localeCompare(b.name, 'it')).slice(0, 60);
      o.querySelector('#ciRows').innerHTML = list.map((c) => `<tr><td><strong>${esc(c.name)}</strong><br><small class="muted">${esc(c.city || '')} · ${esc(c.phone || '')}</small></td><td><span class="badge">${esc(c.status || '')}</span></td><td><button class="secondary" data-imp="${c.id}">Importa</button> <button class="action" data-impq="${c.id}">Importa e crea preventivo</button></td></tr>`).join('') || '<tr><td colspan="3">Nessun cliente da importare con questa ricerca.</td></tr>';
      const go = async (cid, quote) => {
        try { const c = await addClient(cid); close(); if (quote && c) await newQuote(cid); else render(); } catch (e) { alert('Importazione non riuscita: ' + (e.message || e)); }
      };
      o.querySelectorAll('[data-imp]').forEach((b) => b.onclick = () => go(b.dataset.imp, false));
      o.querySelectorAll('[data-impq]').forEach((b) => b.onclick = () => go(b.dataset.impq, true));
    };
    o.querySelector('#ciSearch').oninput = draw; draw(); o.querySelector('#ciSearch').focus();
  }
  async function deepLink() {
    const cid = new URLSearchParams(location.search).get('cliente');
    if (!cid) return;
    history.replaceState(null, '', location.pathname);
    if (!isUuid(cid)) return;
    try {
      const c = await addClient(cid);
      if (!c) return alert('Cliente non trovato nel CRM.');
      if (confirm('Creare un nuovo preventivo per ' + c.name + '?')) await newQuote(cid); else { view('clients'); }
    } catch (e) { alert('Non riesco ad aprire il cliente dal CRM: ' + (e.message || e)); }
  }
  window.__crm.importDialog = importDialog;
  window.__crm.deepLink = deepLink;

  // ── Sola lettura dei clienti ────────────────────────────────────────
  function crmOnly() { alert('I clienti si gestiscono dal CRM. Qui puoi solo compilare i dati dell’offerta.'); }
  window.archiveClient = crmOnly; window.restoreClient = crmOnly; window.deleteClient = crmOnly;
  window.showForm = function (c) {
    if (!c || !c._crm) return crmOnly();
    const ro = ['name', 'phone', 'email', 'city', 'notes'];
    const slot = document.getElementById('formSlot') || document.getElementById('content').firstElementChild;
    slot.innerHTML = `<form id="clientForm" class="card"><div class="bar"><h2>Dati per l’offerta · ${esc(c.name)}</h2><button class="secondary" type="button" id="cancelClient">Chiudi</button></div><p class="note">Nome, telefono, email, comune e note arrivano dal CRM e si modificano là. Qui compili solo ciò che serve all’offerta.</p><div class="grid">${fields.map(([k, t]) => `<div class="field"><label>${t}${ro.includes(k) ? ' · dal CRM' : ''}</label><input name="${k}" value="${esc(c[k] || '')}" ${ro.includes(k) ? 'disabled' : ''}></div>`).join('')}</div><p><button class="action">Salva dati offerta</button></p></form>`;
    document.getElementById('cancelClient').onclick = () => { slot.innerHTML = ''; };
    document.getElementById('clientForm').onsubmit = (e) => {
      e.preventDefault();
      const ex = db.clientExtra[c.id] = db.clientExtra[c.id] || {};
      for (const k of EXTRA_KEYS) { ex[k] = String(new FormData(e.target).get(k) || ''); c[k] = ex[k]; }
      save(); openClient(c.id);
    };
  };

  // ── Preventivo inviato ──────────────────────────────────────────────
  const remote = (q) => db.quoteRemote[q.id];
  async function markSent(q) { await window.__qs.markSent(q); render(); patch(); }
  async function cancelSent(q) { await window.__qs.cancelSent(q); render(); patch(); }

  // ── Interfaccia: ritocchi dopo ogni disegno della pagina ────────────
  function card(cls, html) { const d = document.createElement('div'); d.className = 'card ' + cls; d.innerHTML = html; return d; }
  function patch() {
    const root = document.getElementById('content'); if (!root) return;
    obs.disconnect();
    root.querySelectorAll('#newClient,[data-archive],[data-delete],#toggleArchive,[data-restore],[data-closed-client-delete]').forEach((e) => e.remove());
    root.querySelectorAll('[data-edit]').forEach((b) => { b.textContent = 'Dati offerta'; });

    // clienti vecchi non ancora collegati
    if (root.querySelector('#clientRows') && !root.querySelector('.crm-legacy')) {
      const legacy = db.clients.filter((c) => !c._crm), crm = allCrm.slice().sort((a, b) => a.name.localeCompare(b.name));
      if (legacy.length) {
        const d = card('crm-legacy', `<h2>Clienti del vecchio archivio da collegare al CRM</h2><p class="note">Non risultano nel CRM (o il telefono corrisponde a più clienti). Scegli il cliente del CRM corrispondente: preventivi e ordini passano a lui. Se non esiste, crealo prima nel CRM.</p><div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Telefono</th><th>Preventivi</th><th>Collega a</th></tr></thead><tbody>${legacy.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${db.quotes.filter((q) => q.clientId === c.id).length}</td><td><select data-l="${c.id}"><option value="">— scegli —</option>${crm.map((x) => `<option value="${x.id}">${esc(x.name)} · ${esc(x.phone)}</option>`).join('')}</select> <button class="secondary" data-link="${c.id}">Collega</button></td></tr>`).join('')}</tbody></table></div>`);
        root.append(d);
        d.querySelectorAll('[data-link]').forEach((b) => b.onclick = () => {
          const old = b.dataset.link, to = d.querySelector('[data-l="' + old + '"]').value; if (!to) return;
          const oc = getClient(old), ex = db.clientExtra[to] = db.clientExtra[to] || {};
          for (const k of EXTRA_KEYS) if (oc[k] && !ex[k]) ex[k] = oc[k];
          relink(old, to); db.clients = db.clients.filter((c) => c.id !== old); sb.from('gestionale_clients').upsert({ client_id: to }).then(() => sync()).then(() => render());
        });
      }
    }
    // lavori chiusi: contratti e clienti chiusi dal CRM
    if (page === 'closed' && !root.querySelector('.crm-closed')) {
      const rows = crmContracts.slice().sort((a, b) => String(b.signed_at).localeCompare(String(a.signed_at)));
      const done = db.clients.filter((c) => c._crm && ['Acquisito', 'Concluso'].includes(c.crmStatus) && !crmContracts.some((x) => x.client_id === c.id));
      root.append(card('crm-closed', `<h2>Dal CRM · contratti e clienti chiusi</h2><p class="note">Sola lettura: si gestiscono dal CRM.</p><div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Firmato</th><th>Tipo</th><th>Importo</th><th>Fase</th></tr></thead><tbody>${rows.map((x) => `<tr><td>${esc(clientName(getClient(x.client_id)))}</td><td>${esc(x.signed_at)}</td><td>${esc(x.system_type)}</td><td class="money">${x.amount == null ? '—' : money(x.amount)}</td><td><span class="badge">${esc(x.stage)}</span></td></tr>`).join('')}${done.map((c) => `<tr><td>${esc(c.name)}</td><td>—</td><td>—</td><td>—</td><td><span class="badge">${esc(c.crmStatus)}</span></td></tr>`).join('')}${rows.length + done.length ? '' : '<tr><td colspan="5">Nessun contratto nel CRM.</td></tr>'}</tbody></table></div>`));
    }
    // editor: stato di invio
    if (page === 'editor' && selectedQuote && !root.querySelector('.crm-send')) {
      const q = getQuote(selectedQuote);
      if (q) {
        const r = remote(q), sent = r && r.status === 'Inviato';
        const d = card('crm-send noprint', `<div class="bar"><div><strong>Stato nel CRM:</strong> ${sent ? '<span class="badge">Inviato il ' + new Date(r.sentAt).toLocaleDateString('it-IT') + '</span> <span class="muted">Per modificare, duplica il preventivo.</span>' : r && r.status === 'Annullato' ? '<span class="badge" style="background:#fff1f2;color:#a72d35">Annullato</span>' : '<span class="muted">Bozza · il CRM non lo vede ancora</span>'}${r && r.conflict ? ' <span class="badge" style="background:#fff1f2;color:#a72d35">Modificato da un altro computer</span> <button class="secondary" id="crmTake">Scarica la versione condivisa</button>' : ''}</div><div class="row">${sent ? '<button class="danger" id="crmCancel">Annulla invio</button>' : '<button class="action" id="crmSend">Segna come inviato</button>'}</div></div>`);
        const hb = root.querySelector('.bar'); if (hb) hb.insertAdjacentElement('afterend', d); else root.prepend(d);
        const tk = d.querySelector('#crmTake'); if (tk) tk.onclick = async () => { await window.__qs.takeRemote(q); render(); patch(); };
        const bs = d.querySelector('#crmSend'), bc = d.querySelector('#crmCancel');
        if (bs) bs.onclick = () => markSent(q).catch((e) => alert('Errore: ' + e.message));
        if (bc) bc.onclick = () => cancelSent(q).catch((e) => alert('Errore: ' + e.message));
      }
    }
    // elenco preventivi del cliente: badge di invio
    root.querySelectorAll('[data-q]').forEach((b) => {
      const q = getQuote(b.dataset.q), r = q && remote(q), td = b.closest('tr') && b.closest('tr').children[0];
      if (r && r.status === 'Inviato' && td && !td.querySelector('.crm-b')) td.insertAdjacentHTML('beforeend', ' <span class="badge crm-b">Inviato</span>');
    });
    obs.observe(root, { childList: true, subtree: true });
  }
  const obs = new MutationObserver(() => patch());

  async function start() {
    const { data } = await sb.auth.getSession();
    addHeaderButtons(data.session && data.session.user.email);
    obs.observe(document.getElementById('content'), { childList: true, subtree: true });
    await sync(); render(); patch();
    await deepLink();
    setInterval(() => { if (!document.hidden) sync(); }, 120000);
    window.addEventListener('focus', () => sync());
  }

  // Importando un backup (es. quello del titolare) i dati vengono sostituiti: teniamo i collegamenti col CRM
  // e ricolleghiamo subito i clienti del backup a quelli del CRM (per telefono).
  const origImport = window.importFullBackup;
  window.importFullBackup = async function (file) {
    const keepE = db.clientExtra || {}, keepQ = db.quoteRemote || {};
    await origImport(file);
    db.clientExtra = Object.assign({}, keepE, db.clientExtra || {});
    db.quoteRemote = Object.assign({}, keepQ, db.quoteRemote || {});
    save(); await sync(); render(); patch();
  };

  (async function boot() {
    const { data } = await sb.auth.getSession();
    if (data.session && (await allowedUser())) start();
    else { if (data.session) { await sb.auth.signOut(); loginView(WRONG_USER); } else loginView(); }
  })();
})();
