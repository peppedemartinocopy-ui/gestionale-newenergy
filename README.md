# New Energy · Gestionale

Preventivi e offerte. Base: Gestionale V70 del titolare. Collegato al database del CRM (stesso progetto Supabase).

## Regole
- I **clienti** li scrive solo il CRM. Qui si leggono (sola lettura). Nel Gestionale entrano **solo i clienti per cui si fa un preventivo**: importati a mano (pulsante *Importa cliente dal CRM*) o aperti dal pulsante *Crea preventivo* del CRM (link `?cliente=<id>`). Elenco condiviso nella tabella `gestionale_clients` (`supabase/gestionale_clienti.sql` nel repo del CRM).
- Il Gestionale scrive solo i **preventivi inviati** (tabella `quotes`) e i loro **PDF** (bucket privato `offerte`).
- "Segna come inviato" nel foglio preventivo porta il cliente a "Preventivo inviato" nel CRM (lo fa il database, `supabase/preventivi.sql` nel repo del CRM).
- **Tutti i preventivi** (bozze comprese) e i loro PDF/Word stanno su Supabase (`quote-sync.js`): titolare e collaboratori vedono lo stesso archivio da qualunque computer. Numerazione condivisa, controllo di versione contro le sovrascritture, preventivo inviato non più modificabile. Richiede `supabase/preventivi_condivisi.sql` (repo CRM).
- Listino, ordini e fogli ordine restano nel browser (localStorage / IndexedDB). I dati solo-offerta del cliente (CF, P.IVA, indirizzi) restano qui.
- Accesso con gli utenti dedicati `…+gestionale@gmail.com` (diversi da quelli del CRM): i permessi li fa rispettare il database.

## File
- `index.html` + `data.js`, `energy.js`, `bills.js`, `offer*.js`: l'applicazione.
- `quote-sync.js`: archivio condiviso dei preventivi.
- `crm-sync.js`: login, lettura clienti, collegamento dei clienti vecchi (per telefono), invio preventivo.
- `vendor/`: libreria Supabase.

## Attenzione
Nessun dato di clienti va in questo repository. Il sito contiene listino e prezzi: va protetto all'accesso (vedi sotto), non basta il login.
