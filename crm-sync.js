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
  let online = false, lastSig = '', crmContracts = [];

  if (!db.clientExtra) db.clientExtra = {};
  if (!db.quoteRemote) db.quoteRemote = {};

  const setStatus = (t) => { const s = document.getElementById('status'); if (s) s.textContent = t; };
  const last9 = (p) => String(p || '').replace(/\D/g, '').slice(-9);
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

  // ── Accesso ─────────────────────────────────────────────────────────
  function loginView(msg) {
    let o = document.getElementById('crmLogin');
    if (!o) { o = document.createElement('div'); o.id = 'crmLogin'; o.style.cssText = 'position:fixed;inset:0;z-index:200;background:#f6f8f5;display:grid;place-items:center;padding:18px'; document.body.append(o); }
    o.innerHTML = `<form class="card" id="crmLoginForm" style="width:min(400px,100%)"><img class="brandlogo" src="img/logo.png" alt="New Energy" style="height:96px;margin:0 auto 12px"><h1 style="text-align:center">Gestionale</h1><p class="note" style="text-align:center">Accesso riservato</p><div class="field"><label>Email</label><input name="email" type="email" autocomplete="username" required></div><div class="field" style="margin-top:10px"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div><p><button class="action" style="width:100%">Entra</button></p><p class="note" id="crmLoginErr" style="color:#a72d35;min-height:1em">${msg || ''}</p></form>`;
    o.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const { error } = await sb.auth.signInWithPassword({ email: String(f.get('email')).trim(), password: String(f.get('password')) });
      if (error) { document.getElementById('crmLoginErr').textContent = 'Email o password non corretti.'; return; }
      o.remove(); await start();
    };
  }

  function addHeaderButtons(email) {
    const h = document.querySelector('header'); if (!h || document.getElementById('crmLogout')) return;
    const b = document.createElement('button'); b.id = 'crmLogout'; b.className = 'secondary'; b.textContent = 'Esci'; b.title = email || '';
    b.onclick = async () => { await sb.auth.signOut(); location.reload(); };
    const p = document.createElement('button'); p.id = 'crmPwd'; p.className = 'secondary'; p.textContent = 'Cambia password';
    p.onclick = async () => { const n = prompt('Nuova password (almeno 8 caratteri):'); if (!n) return; if (n.length < 8) return alert('Troppo corta.'); const { error } = await sb.auth.updateUser({ password: n }); alert(error ? 'Non riuscito: ' + error.message : 'Password cambiata.'); };
    const w = document.createElement('div'); w.style.cssText = 'display:flex;gap:8px;align-items:center'; w.append(document.getElementById('status'), p, b); h.append(w);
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
    if (!legacy.length) return;
    if (!localStorage.getItem(KEY + '_pre_crm')) { try { localStorage.setItem(KEY + '_pre_crm', JSON.stringify(db)); } catch (e) { /* copia non possibile: si prosegue */ } }
    const byPhone = {};
    for (const r of crm) { const k = last9(r.phone); if (k.length >= 7) (byPhone[k] = byPhone[k] || []).push(r); }
    for (const c of legacy) {
      const m = byPhone[last9(c.phone)];
      if (m && m.length === 1) {            // un solo cliente con quel telefono: collegamento automatico
        const ex = db.clientExtra[m[0].id] = db.clientExtra[m[0].id] || {};
        for (const k of EXTRA_KEYS) if (c[k] && !ex[k]) ex[k] = c[k];
        relink(c.id, m[0].id); c._merged = true;
      }
    }
    db.clients = db.clients.filter((c) => c._crm || !c._merged);
  }
  async function sync() {
    try {
      const [crm, contracts] = await Promise.all([
        fetchAll('clients', 'id,name,phone,email,city,description,status,archived,updated_at'),
        fetchAll('contracts', 'id,client_id,signed_at,amount,system_type,stage').catch(() => [])
      ]);
      crmContracts = contracts;
      migrateLegacy(crm);
      const legacy = db.clients.filter((c) => !c._crm);
      db.clients = crm.map(mapClient).concat(legacy);
      online = true; save();
      setStatus('Collegato al CRM · aggiornato alle ' + new Date().toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }));
      const sig = crm.map((r) => r.id + r.updated_at).join() + contracts.length + legacy.length;
      if (sig !== lastSig) { lastSig = sig; if (!document.querySelector('#clientForm,#back,#jobForm')) render(); }
    } catch (e) {
      online = false; setStatus('Offline: clienti dall’ultimo aggiornamento (' + (e.message || e) + ')');
    }
    patch();
  }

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
  async function markSent(q) {
    const c = getClient(q.clientId);
    if (!online) return alert('Serve la connessione al CRM per segnare il preventivo come inviato.');
    if (!c || !c._crm) return alert('Questo preventivo è di un cliente non collegato al CRM. Collegalo prima dalla sezione Clienti.');
    const rec = await offerDocuments(q.id);
    const pdf = rec.documents.filter((d) => /\.pdf$/i.test(d.name)).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)))[0];
    if (!pdf && !confirm('Non c’è nessun PDF archiviato per questo preventivo: nel CRM si vedranno solo i dati, senza il file.\n\nSegnarlo comunque come inviato?')) return;
    if (!confirm('Segnare come INVIATO il preventivo ' + q.numberLabel + ' di ' + c.name + '?\nNel CRM il cliente passerà a “Preventivo inviato”.')) return;
    const rid = (remote(q) && remote(q).id) || uuid();
    let path = null;
    if (pdf) {
      path = c.id + '/' + rid + '.pdf';
      const up = await sb.storage.from('offerte').upload(path, pdf.file, { upsert: true, contentType: 'application/pdf' });
      if (up.error) return alert('Caricamento PDF non riuscito: ' + up.error.message);
    }
    const t = totals(q);
    const row = { id: rid, client_id: c.id, code: q.numberLabel, title: q.title || '', amount: Math.round(t.total * 100) / 100, power_kwp: num(q.pvkwp) || null, battery_kwh: num(q.battery) || null, status: 'Inviato', pdf_path: path,
      summary: { numberLabel: q.numberLabel, date: q.date, code: q.code, righe: (q.rows || []).filter((r) => num(r.qty) > 0).map((r) => ({ desc: r.desc, qty: r.qty, um: r.um })) } };
    const { error } = await sb.from('quotes').upsert(row);
    if (error) return alert('Salvataggio non riuscito: ' + error.message);
    db.quoteRemote[q.id] = { id: rid, status: 'Inviato', sentAt: new Date().toISOString() }; save();
    render(); patch();
  }
  async function cancelSent(q) {
    if (!confirm('Annullare l’invio del preventivo ' + q.numberLabel + '? Nel CRM risulterà annullato (lo stato del cliente non cambia da solo).')) return;
    const { error } = await sb.from('quotes').update({ status: 'Annullato' }).eq('id', remote(q).id);
    if (error) return alert('Non riuscito: ' + error.message);
    db.quoteRemote[q.id].status = 'Annullato'; save(); render(); patch();
  }

  // ── Interfaccia: ritocchi dopo ogni disegno della pagina ────────────
  function card(cls, html) { const d = document.createElement('div'); d.className = 'card ' + cls; d.innerHTML = html; return d; }
  function patch() {
    const root = document.getElementById('content'); if (!root) return;
    obs.disconnect();
    root.querySelectorAll('#newClient,[data-archive],[data-delete],#toggleArchive,[data-restore],[data-closed-client-delete]').forEach((e) => e.remove());
    root.querySelectorAll('[data-edit]').forEach((b) => { b.textContent = 'Dati offerta'; });

    // clienti vecchi non ancora collegati
    if (root.querySelector('#clientRows') && !root.querySelector('.crm-legacy')) {
      const legacy = db.clients.filter((c) => !c._crm), crm = db.clients.filter((c) => c._crm).sort((a, b) => a.name.localeCompare(b.name));
      if (legacy.length) {
        const d = card('crm-legacy', `<h2>Clienti del vecchio archivio da collegare al CRM</h2><p class="note">Non risultano nel CRM (o il telefono corrisponde a più clienti). Scegli il cliente del CRM corrispondente: preventivi e ordini passano a lui. Se non esiste, crealo prima nel CRM.</p><div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Telefono</th><th>Preventivi</th><th>Collega a</th></tr></thead><tbody>${legacy.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${db.quotes.filter((q) => q.clientId === c.id).length}</td><td><select data-l="${c.id}"><option value="">— scegli —</option>${crm.map((x) => `<option value="${x.id}">${esc(x.name)} · ${esc(x.phone)}</option>`).join('')}</select> <button class="secondary" data-link="${c.id}">Collega</button></td></tr>`).join('')}</tbody></table></div>`);
        root.append(d);
        d.querySelectorAll('[data-link]').forEach((b) => b.onclick = () => {
          const old = b.dataset.link, to = d.querySelector('[data-l="' + old + '"]').value; if (!to) return;
          const oc = getClient(old), ex = db.clientExtra[to] = db.clientExtra[to] || {};
          for (const k of EXTRA_KEYS) if (oc[k] && !ex[k]) ex[k] = oc[k];
          relink(old, to); db.clients = db.clients.filter((c) => c.id !== old); sync().then(() => render());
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
        const d = card('crm-send noprint', `<div class="bar"><div><strong>Stato nel CRM:</strong> ${sent ? '<span class="badge">Inviato il ' + new Date(r.sentAt).toLocaleDateString('it-IT') + '</span> <span class="muted">Per modificare, duplica il preventivo.</span>' : r && r.status === 'Annullato' ? '<span class="badge" style="background:#fff1f2;color:#a72d35">Annullato</span>' : '<span class="muted">Bozza · il CRM non lo vede ancora</span>'}</div><div class="row">${sent ? '<button class="danger" id="crmCancel">Annulla invio</button>' : '<button class="action" id="crmSend">Segna come inviato</button>'}</div></div>`);
        const hb = root.querySelector('.bar'); if (hb) hb.insertAdjacentElement('afterend', d); else root.prepend(d);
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
    if (data.session) start(); else loginView();
  })();
})();
