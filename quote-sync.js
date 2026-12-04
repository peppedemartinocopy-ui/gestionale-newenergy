/* Archivio condiviso dei preventivi su Supabase.
   - ogni preventivo (bozza o inviato) viene salvato sul database e ricompare su ogni computer;
   - controllo di versione: se due persone modificano lo stesso preventivo, nessuno sovrascrive l'altro in silenzio;
   - numerazione condivisa; i PDF/Word delle offerte salgono sullo storage e si scaricano quando servono;
   - un preventivo INVIATO non viene più riscritto (si duplica per una revisione). */
(function () {
  'use strict';
  const crm = window.__crm, sb = window.__crmSb;
  if (!crm || !sb) return;
  if (!db.quoteRemote) db.quoteRemote = {};
  const origSave = window.save, origDA = window.documentAction, origOfferDocs = window.offerDocuments;
  const COLS = 'id,local_id,client_id,number,version,status,sent_at,deleted,docs,pdf_path,updated_by';
  let timer = null, running = false, again = false;

  const hs = (s) => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return s.length + ':' + x; };
  const hashQ = (q) => hs(JSON.stringify(q));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const R = (qid) => db.quoteRemote[qid];
  const setStatus = (t) => { const s = document.getElementById('status'); if (s) s.textContent = t; };
  const ext = (n) => { const m = String(n).match(/\.(pdf|docx)$/i); return m ? m[1].toLowerCase() : 'bin'; };
  const amountOf = (q) => { try { return Math.round(totals(q).total * 100) / 100; } catch (e) { return null; } };

  // ── Documenti (PDF / Word) ──────────────────────────────────────────
  async function pushDocs(q, r) {
    const c = getClient(q.clientId);
    const rec = await origOfferDocs(q.id);
    r.docs = r.docs || {};
    for (const d of rec.documents) {
      if (r.docs[d.id]) continue;
      const path = c.id + '/' + r.id + '/' + d.id + '.' + ext(d.name);
      const up = await sb.storage.from('offerte').upload(path, d.file, { upsert: true, contentType: d.file.type || (ext(d.name) === 'pdf' ? 'application/pdf' : 'application/octet-stream') });
      if (up.error) throw up.error;
      r.docs[d.id] = path;
    }
    return rec.documents.filter((d) => r.docs[d.id]).map((d) => ({ id: d.id, name: d.name, savedAt: d.savedAt, path: r.docs[d.id] }));
  }
  const sig = (m) => JSON.stringify(m.map((x) => x.id));

  window.offerDocuments = async function (qid) {
    const rec = await origOfferDocs(qid), r = R(qid);
    if (!r || !r.remoteDocs || !crm.isOnline()) return rec;
    let changed = false;
    for (const d of r.remoteDocs) {
      if (rec.documents.some((x) => x.id === d.id)) continue;
      const { data, error } = await sb.storage.from('offerte').download(d.path);
      if (error || !data) continue;
      rec.documents.push({ id: d.id, name: d.name, savedAt: d.savedAt, file: new File([data], d.name, { type: data.type }) });
      r.docs = r.docs || {}; r.docs[d.id] = d.path; changed = true;
    }
    if (changed) { await origDA('put', rec); origSave(); }
    return rec;
  };
  window.documentAction = async function (mode, value) {
    const res = await origDA(mode, value);
    if (mode === 'put' && value && value.quoteId && !String(value.quoteId).startsWith('bill:')) schedule(true);
    return res;
  };

  // ── Invio al database ───────────────────────────────────────────────
  async function pushQuote(q, opt) {
    opt = opt || {};
    const c = getClient(q.clientId);
    if (!c || !c._crm) return 'client';
    const r = db.quoteRemote[q.id] || (db.quoteRemote[q.id] = { id: uuid(), version: 0, hash: '', status: 'Bozza' });
    if (r.deleted || r.conflict) return 'skip';
    const hash = hashQ(q);
    const sent = r.status === 'Inviato';
    const dataChanged = !r.version || (hash !== r.hash && !sent);
    let manifest = r.remoteDocs || [];
    let docsChanged = false;
    try { manifest = await pushDocs(q, r); docsChanged = sig(manifest) !== sig(r.remoteDocs || []); } catch (e) { if (opt.strict) throw e; console.warn('Documenti non caricati:', e.message); }
    if (!dataChanged && !docsChanged) return 'same';
    const row = sent ? { docs: manifest } : { local_id: q.id, client_id: c.id, number: q.number, code: q.numberLabel, title: q.title || '', amount: amountOf(q), power_kwp: num(q.pvkwp) || null, battery_kwh: num(q.battery) || null, data: q, docs: manifest };
    if (!r.version) {
      const ins = await sb.from('quotes').insert({ id: r.id, status: 'Bozza', ...row }).select('version').single();
      if (ins.error) { if (/duplicate|23505/.test(ins.error.message + ins.error.code)) { r.conflict = true; return 'conflict'; } throw ins.error; }
      r.version = ins.data.version;
    } else {
      const up = await sb.from('quotes').update(row).eq('id', r.id).eq('version', r.version).select('version');
      if (up.error) throw up.error;
      if (!up.data.length) { r.conflict = true; return 'conflict'; }
      r.version = up.data[0].version;
    }
    if (!sent) r.hash = hash;
    r.remoteDocs = manifest;
    return 'pushed';
  }

  async function pushDeleted() {
    for (const id of db.quoteDeleted || []) {
      const r = R(id); if (!r || !r.version || r.deleted) continue;
      const up = await sb.from('quotes').update({ deleted: true, status: r.status === 'Inviato' ? 'Annullato' : r.status }).eq('id', r.id).select('version');
      if (up.error) throw up.error;
      r.deleted = true;
    }
    db.quoteDeleted = (db.quoteDeleted || []).filter((id) => !(R(id) && R(id).deleted));
  }

  async function pushAll() {
    if (!crm.isOnline()) return;
    const n = Math.max(0, ...db.quotes.map((q) => num(q.number)), num(db.nextQuote) - 1);
    if (n > (db.counterSeen || 0)) { const b = await sb.rpc('bump_quote_counter', { n }); if (!b.error) db.counterSeen = n; }
    let conflicts = 0, pushed = 0, unlinked = 0;
    for (const q of db.quotes.slice()) {
      const res = await pushQuote(q);
      if (res === 'conflict') conflicts++; else if (res === 'pushed') pushed++; else if (res === 'client') unlinked++;
    }
    await pushDeleted();
    origSave();
    const bits = ['Collegato al CRM · preventivi sincronizzati'];
    if (conflicts) bits.push(conflicts + ' modificat' + (conflicts === 1 ? 'o' : 'i') + ' da un altro computer');
    if (unlinked) bits.push(unlinked + ' di clienti non collegati');
    setStatus(bits.join(' · '));
  }

  function schedule(immediate) {
    clearTimeout(timer);
    timer = setTimeout(run, immediate ? 600 : 2500);
  }
  async function run() {
    if (running) { again = true; return; }
    running = true;
    try { await pushAll(); } catch (e) { setStatus('Preventivi non sincronizzati: ' + (e.message || e)); }
    running = false;
    if (again) { again = false; schedule(); }
  }
  window.save = function () { const res = origSave.apply(this, arguments); if (crm.isOnline()) schedule(); return res; };

  // ── Lettura dal database ────────────────────────────────────────────
  async function fetchRows(ids) {
    let out = [];
    for (let i = 0; i < ids.length; i += 15) {
      const { data, error } = await sb.from('quotes').select(COLS + ',data').in('id', ids.slice(i, i + 15));
      if (error) throw error; out = out.concat(data);
    }
    return out;
  }
  function apply(row, force) {
    const lid = row.local_id; if (!lid) return;
    const local = db.quotes.find((q) => q.id === lid), r = R(lid);
    if (row.deleted) { if (local) db.quotes = db.quotes.filter((q) => q.id !== lid); db.quoteRemote[lid] = Object.assign(r || {}, { id: row.id, version: row.version, deleted: true }); return; }
    const dirty = local && r && r.version && r.status !== 'Inviato' && hashQ(local) !== r.hash;
    if (dirty && !force) { r.conflict = true; r.remoteDocs = row.docs; return; }
    const q = row.data; if (!q) return;
    q.id = lid; q.clientId = row.client_id; q.number = row.number != null ? row.number : q.number;
    if (local) db.quotes[db.quotes.indexOf(local)] = q; else db.quotes.push(q);
    db.nextQuote = Math.max(num(db.nextQuote), num(q.number) + 1);
    db.quoteRemote[lid] = { id: row.id, version: row.version, hash: hashQ(q), status: row.status, sentAt: row.sent_at, remoteDocs: row.docs || [], docs: Object.fromEntries((row.docs || []).map((d) => [d.id, d.path])) };
  }
  async function pull() {
    const heads = await crm.fetchAll('quotes', 'id,local_id,version,status,sent_at,deleted,docs');
    const need = [];
    for (const h of heads) {
      if (!h.local_id) continue;
      const r = R(h.local_id);
      if (!r || r.version < h.version) need.push(h.id);
      else if (r) { r.status = h.status; r.sentAt = h.sent_at; if (h.deleted) r.deleted = true; }
    }
    let n = 0;
    if (need.length) for (const row of await fetchRows(need)) { apply(row, false); n++; }
    // un preventivo cancellato altrove sparisce anche qui
    origSave();
    return n;
  }

  // ── Azioni dell'interfaccia ─────────────────────────────────────────
  async function markSent(q) {
    if (!crm.isOnline()) return alert('Serve la connessione al CRM per segnare il preventivo come inviato.');
    const c = getClient(q.clientId);
    if (!c || !c._crm) return alert('Questo preventivo è di un cliente non collegato al CRM. Collegalo prima dalla sezione Clienti.');
    const rec = await origOfferDocs(q.id);
    if (!rec.documents.some((d) => /\.pdf$/i.test(d.name)) && !confirm('Non c’è nessun PDF archiviato per questo preventivo: nel CRM si vedranno solo i dati, senza il file.\n\nSegnarlo comunque come inviato?')) return;
    if (!confirm('Segnare come INVIATO il preventivo ' + q.numberLabel + ' di ' + c.name + '?\nNel CRM il cliente passerà a “Preventivo inviato”. Dopo l’invio il preventivo non si modifica più: per una revisione si duplica.')) return;
    try {
      const res = await pushQuote(q, { strict: true });
      const r = R(q.id);
      if (res === 'conflict' || (r && r.conflict)) return alert('Il preventivo è stato modificato da un altro computer. Scarica prima la versione condivisa.');
      const pdf = (r.remoteDocs || []).filter((d) => /\.pdf$/i.test(d.name)).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)))[0];
      const summary = { numberLabel: q.numberLabel, date: q.date, code: q.code, righe: (q.rows || []).filter((x) => num(x.qty) > 0).map((x) => ({ desc: x.desc, qty: x.qty, um: x.um })) };
      const up = await sb.from('quotes').update({ status: 'Inviato', pdf_path: pdf ? pdf.path : null, summary }).eq('id', r.id).eq('version', r.version).select('version,sent_at');
      if (up.error) return alert('Salvataggio non riuscito: ' + up.error.message);
      if (!up.data.length) { r.conflict = true; return alert('Il preventivo è cambiato nel frattempo. Riprova.'); }
      r.version = up.data[0].version; r.status = 'Inviato'; r.sentAt = up.data[0].sent_at || new Date().toISOString();
      origSave();
    } catch (e) { alert('Errore: ' + (e.message || e)); }
  }
  async function cancelSent(q) {
    const r = R(q.id); if (!r) return;
    if (!confirm('Annullare l’invio del preventivo ' + q.numberLabel + '? Nel CRM risulterà annullato (lo stato del cliente non cambia da solo).')) return;
    const up = await sb.from('quotes').update({ status: 'Annullato' }).eq('id', r.id).select('version');
    if (up.error) return alert('Non riuscito: ' + up.error.message);
    r.status = 'Annullato'; if (up.data[0]) r.version = up.data[0].version; origSave();
  }
  async function takeRemote(q) {
    const r = R(q.id); if (!r) return;
    const rows = await fetchRows([r.id]);
    r.conflict = false; if (rows[0]) apply(rows[0], true); origSave();
  }

  // numerazione condivisa
  async function nextNumber() { const { data, error } = await sb.rpc('next_quote_number'); if (error) throw error; return data; }
  for (const name of ['newQuote', 'duplicate']) {
    const orig = window[name];
    window[name] = async function () {
      if (!crm.isOnline()) return alert('Serve la connessione al CRM per creare un preventivo: il numero è condiviso con gli altri computer.');
      try { db.nextQuote = await nextNumber(); } catch (e) { return alert('Numerazione non disponibile: ' + (e.message || e)); }
      return orig.apply(this, arguments);
    };
  }
  // cancellazione: la propaghiamo solo se l'utente l'ha confermata davvero
  const origDelQ = window.deleteQuote;
  window.deleteQuote = function (qid) {
    const had = !!getQuote(qid); const res = origDelQ.apply(this, arguments);
    if (had && !getQuote(qid)) { db.quoteDeleted = (db.quoteDeleted || []).concat(qid); schedule(true); }
    return res;
  };

  window.__qs = { pull, pushAll, markSent, cancelSent, takeRemote, hashQ };
})();
