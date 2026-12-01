'use strict';
/* Tonies-Sammler – privat, offline. Daten liegen lokal in IndexedDB (dieses Gerät). */

const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());   // läuft als Android-App
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const norm = s => (s || '').toLowerCase().replace(/ß/g, 'ss').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const de = new Intl.Collator('de', {sensitivity: 'base', numeric: true});

const TABS = [
  {id: 'besitz', label: 'Im Besitz'},
  {id: 'alle', label: 'Alle Tonies'},
  {id: 'raritaet', label: 'Raritäten'},
  {id: 'bald', label: 'Bald Raritäten'},
];
const STATUS = {aktuell: 'Aktuell', letzte_chance: 'Bald Rarität', raritaet: 'Rarität'};
const QUELLE = {shop: 'Tonies-Shop', support: 'Liste „nicht mehr verfügbar“', manuell: 'Selbst angelegt', extern: 'Zusatzquelle (bitte prüfen)'};
const ACCENTS = [['#1f7a6b', 'Petrol'], ['#2f6fdd', 'Blau'], ['#e0731d', 'Orange'], ['#d6457a', 'Rosa'], ['#7a4fd1', 'Violett'], ['#3f8f3a', 'Grün']];
const BGS = [['#f6f4ef', 'Hell'], ['#fbf1de', 'Creme'], ['#e8f3ee', 'Mint'], ['#e8f0f8', 'Himmel'], ['#171b1e', 'Dunkel'], ['#000000', 'Schwarz']];

/* ---------- lokale Datenbank ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('tonies-sammler', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('tonies', {keyPath: 'id'});
        d.createObjectStore('besitz');
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  store(n, mode = 'readonly') { return this.db.transaction(n, mode).objectStore(n); },
  req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  all(n) { return this.req(this.store(n).getAll()); },
  keys(n) { return this.req(this.store(n).getAllKeys()); },
  put(n, v, k) { const s = this.store(n, 'readwrite'); return this.req(k === undefined ? s.put(v) : s.put(v, k)); },
  del(n, k) { return this.req(this.store(n, 'readwrite').delete(k)); },
  putMany(n, items) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(n, 'readwrite');
      items.forEach(i => t.objectStore(n).put(i));
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
  },
};

/* ---------- Zustand ---------- */
function load0(k) { try { return JSON.parse(localStorage.getItem(k)) || []; } catch { return []; } }
const S = {tonies: [], byId: new Map(), besitz: new Set(), tab: 'alle', group: 'none', art: '', q: '', closed: new Set(), urls: new Map(), alias: new Map(), deleted: new Set(load0('deleted'))};
const settings = {accent: ACCENTS[0][0], bg: BGS[0][0]};
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const saveDeleted = () => { try { localStorage.setItem('deleted', JSON.stringify([...S.deleted])); } catch { /* ohne Speicher weiterlaufen */ } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ohne Speicher weiterlaufen */ } };

function prep(t) { t.key = norm(`${t.serie} ${t.titel}`); return t; }
function label(t) { return t.serie ? `${t.serie} - ${t.titel}` : t.titel; }

function imgSrc(t) {
  if (t.bild instanceof Blob) {
    const c = S.urls.get(t.id);
    if (c && c.blob === t.bild) return c.url;
    if (c) URL.revokeObjectURL(c.url);
    const url = URL.createObjectURL(t.bild);
    S.urls.set(t.id, {blob: t.bild, url});
    return url;
  }
  return placeholder(t);
}
function placeholder(t) {   // Platzhalter, bis ein Bild vorhanden ist: eigene Figur-Silhouette, Farbe je Serie
  let h = 0; for (const ch of t.serie || t.titel) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const letter = esc((t.serie || t.titel || '?').trim().charAt(0).toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 90"><rect width="120" height="90" fill="hsl(${h} 45% 93%)"/>` +
    `<ellipse cx="60" cy="74" rx="28" ry="7" fill="hsl(${h} 35% 78%)"/><rect x="40" y="30" width="40" height="44" rx="15" fill="hsl(${h} 50% 62%)"/>` +
    `<circle cx="60" cy="24" r="14" fill="hsl(${h} 55% 72%)"/><text x="60" y="61" font-family="sans-serif" font-size="22" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`;
  return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
}

/* ---------- Filter & Gruppen ---------- */
const tabTest = {
  besitz: t => S.besitz.has(t.id),
  alle: () => true,
  raritaet: t => t.status === 'raritaet',
  bald: t => t.status === 'letzte_chance',
};
function cmp(a, b) { return de.compare(a.serie || a.titel, b.serie || b.titel) || de.compare(a.titel, b.titel); }
function visible() {
  let l = S.tonies.filter(tabTest[S.tab]);
  if (S.art) l = l.filter(t => (t.gruppe || 'Sonstige') === S.art);
  const q = norm(S.q);
  if (q) l = l.filter(t => q.split(' ').every(w => t.key.includes(w)));
  return l.sort(cmp);
}
function groupOf(t) {
  switch (S.group) {
    case 'serie': return t.serie || '(ohne Serie)';
    case 'status': return STATUS[t.status] || t.status;
    case 'art': return t.gruppe || 'Sonstige';
    case 'besitz': return S.besitz.has(t.id) ? 'Im Besitz' : 'Nicht im Besitz';
    case 'buchstabe': { const c = (t.serie || t.titel).trim().charAt(0).toUpperCase(); return /[A-ZÄÖÜ]/.test(c) ? c : '#'; }
    default: return '';
  }
}
const GROUP_ORDER = {status: ['Aktuell', 'Bald Rarität', 'Rarität'], besitz: ['Im Besitz', 'Nicht im Besitz']};

/* ---------- Anzeige ---------- */
function renderTabs() {
  const nav = $('#tabs');
  nav.innerHTML = TABS.map(tb => {
    const items = S.tonies.filter(tabTest[tb.id]);
    const marked = items.filter(t => t.markierung);
    const dot = marked.length ? `<span class="dot ${marked.some(t => t.markierung === 'pruefen') ? 'pruefen' : ''}" title="${marked.length} Neuheit(en)"></span>` : '';
    return `<button class="tab" role="tab" data-tab="${tb.id}" aria-selected="${S.tab === tb.id}">${tb.label}<small>${items.length}</small>${dot}</button>`;
  }).join('');
}
function renderArtFilter() {
  const arts = [...new Set(S.tonies.map(t => t.gruppe || 'Sonstige'))].sort(de.compare);
  const sel = $('#artFilter');
  sel.innerHTML = '<option value="">Alle</option>' + arts.map(a => `<option ${a === S.art ? 'selected' : ''}>${esc(a)}</option>`).join('');
}
function cardHtml(t) {
  const has = S.besitz.has(t.id);
  const pill = t.status === 'raritaet' ? '<span class="pill">Rarität</span>' : t.status === 'letzte_chance' ? '<span class="pill bald">Bald Rarität</span>' : '';
  const flag = t.markierung ? `<span class="flag ${t.markierung === 'pruefen' ? 'pruefen' : ''}">${{neu: 'Neu', status: 'Status neu', pruefen: 'Prüfen', geaendert: 'Geändert'}[t.markierung]}</span>` : '';
  const cap = t.serie ? `<b>${esc(t.serie)}</b> - ${esc(t.titel)}` : `<b>${esc(t.titel)}</b>`;
  return `<div class="card ${has ? 'has' : ''}" data-id="${esc(t.id)}" role="button" tabindex="0">` +
    `<div class="pic"><img loading="lazy" decoding="async" alt="" src="${imgSrc(t)}">${pill}${flag}` +
    `<button class="own" data-own="${esc(t.id)}" aria-label="Im Besitz umschalten" aria-pressed="${has}">✓</button></div>` +
    `<div class="cap">${cap}</div></div>`;
}
function renderList() {
  const main = $('#list');
  if (!S.tonies.length) {
    main.innerHTML = `<div class="empty"><h2>Noch kein Katalog</h2><p>Lies die Katalogdatei <b>katalog_export.json</b> ein oder lege Tonies selbst an.</p>` +
      `<p><button class="btn solid" data-act="import">Katalog aus Datei einlesen</button> ${NATIVE ? '' : '<button class="btn" data-act="server">Vom Server laden</button>'}</p></div>`;
    $('#count').textContent = '';
    return;
  }
  const list = visible();
  $('#count').textContent = `${list.length}/${S.tonies.filter(tabTest[S.tab]).length}`;
  if (!list.length) {
    main.innerHTML = `<div class="empty"><h2>Nichts gefunden</h2><p>${S.tab === 'besitz' && !S.besitz.size ? 'Du hast noch keine Tonies als „Im Besitz“ markiert.' : 'Für diese Auswahl gibt es keine Tonies.'}</p></div>`;
    return;
  }
  if (S.group === 'none') { main.innerHTML = `<div class="grid">${list.map(cardHtml).join('')}</div>`; return; }
  const groups = new Map();
  list.forEach(t => { const g = groupOf(t); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); });
  const order = GROUP_ORDER[S.group];
  const names = [...groups.keys()].sort((a, b) => order ? order.indexOf(a) - order.indexOf(b) : de.compare(a, b));
  main.innerHTML = names.map(g => {
    const closed = S.closed.has(S.group + '|' + g);
    return `<button class="ghead ${closed ? 'closed' : ''}" data-g="${esc(g)}"><span class="chev">▾</span>${esc(g)} <span class="n">(${groups.get(g).length})</span></button>` +
      (closed ? '' : `<div class="grid">${groups.get(g).map(cardHtml).join('')}</div>`);
  }).join('');
}
function render() { renderTabs(); renderArtFilter(); renderList(); $('#info').textContent = infoText(); }
function infoText() {
  const stand = load('stand', null);
  return `${S.tonies.length} Tonies, ${S.besitz.size} im Besitz.` + (stand ? ` Katalogstand: ${stand}.` : '');
}
function sizeHeader() { document.documentElement.style.setProperty('--headh', $('#top').offsetHeight + 'px'); }

function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------- Besitz ---------- */
async function toggleOwn(id) {
  if (S.besitz.has(id)) { S.besitz.delete(id); await DB.del('besitz', id); } else { S.besitz.add(id); await DB.put('besitz', true, id); }
  render();
  if (!$('#sheetWrap').hidden) openSheet(id, true);
}

/* ---------- Überlagerungen (Zurück-Taste schließt sie) ---------- */
const overlays = [];
let skipPop = 0;
function pushOverlay(name, closeFn) { overlays.push({name, closeFn}); history.pushState({o: name}, ''); }
window.addEventListener('popstate', () => {
  if (skipPop > 0) { skipPop--; return; }          // von uns ausgelöstes history.back()
  const o = overlays.pop(); if (o) o.closeFn();     // Zurück-Taste schließt die oberste Überlagerung
});
function closeOverlay(name) {
  const i = overlays.findIndex(o => o.name === name);
  if (i < 0) return;
  overlays.splice(i, 1)[0].closeFn();
  skipPop++; history.back();
}

function openSide() { $('#side').hidden = false; $('#scrim').hidden = false; pushOverlay('side', hideSide); }
function hideSide() { $('#side').hidden = true; $('#scrim').hidden = true; }
function closeSide() { closeOverlay('side'); }

/* ---------- Detailblatt ---------- */
function eur(v) { return v != null && v !== '' ? `${Number(v).toFixed(2).replace('.', ',')} €` : null; }
function openSheet(id, refresh = false) {
  const t = S.byId.get(id); if (!t) return;
  const has = S.besitz.has(id);
  if (t.markierung) { delete t.markierung; DB.put('tonies', t); renderTabs(); }
  const hinw = (t.hinweise || []).map(h => `<div class="note">${esc(h)}</div>`).join('');
  const zeile = (k, v) => v ? `<div class="row"><span>${k}</span><span>${v}</span></div>` : '';
  const markt = t.marktpreis != null && t.marktpreis !== '' ? `${eur(t.marktpreis)}${t.marktpreis_quelle || t.marktpreis_datum ? ` <small>(${esc([t.marktpreis_quelle, t.marktpreis_datum && t.marktpreis_datum.split('-').reverse().join('.')].filter(Boolean).join(', '))})</small>` : ''}` : '';
  const datum = d => d ? d.split('-').reverse().join('.') : '';
  const prot = (t.protokoll || []).slice(0, 6).map(p => `<li><small>${esc(datum(p.datum))}</small> ${esc(p.text)}</li>`).join('');
  const q = encodeURIComponent(t.titel);
  const links = [t.seite ? `<a href="${esc(t.seite)}" target="_blank" rel="noopener">tonies.com</a>` : '',
    t.club_seite ? `<a href="${esc(t.club_seite)}" target="_blank" rel="noopener">tonies.club</a>` : '',
    `<a href="https://toytales.eu/wiki?suche=${q}" target="_blank" rel="noopener">ToyTales nachschlagen</a>`].filter(Boolean).join(' · ');
  $('#sheet').innerHTML =
    `<div class="big"><img alt="" src="${imgSrc(t)}">${t.status === 'raritaet' ? '<span class="pill">Rarität</span>' : t.status === 'letzte_chance' ? '<span class="pill bald">Bald Rarität</span>' : ''}</div>` +
    `<h2>${esc(t.titel)}</h2><p class="sub">${esc(t.serie || '')}</p>` +
    `<button class="ownbtn ${has ? 'on' : ''}" data-own="${esc(id)}">${has ? '✓ Im Besitz' : 'Als „Im Besitz“ markieren'}</button>` +
    hinw +
    `<div class="rows">` +
    zeile('Status', STATUS[t.status] || esc(t.status)) +
    zeile('Originalpreis', eur(t.preis) || 'unbekannt') +
    zeile('Marktpreis', markt) +
    zeile('Art', esc(t.gruppe || '–')) +
    zeile('Erschienen', esc(datum(t.launch))) +
    zeile('Alter / Dauer', esc([t.alter && (/^\d+$/.test(t.alter) ? `ab ${t.alter} J.` : t.alter), t.laufzeit && /\d/.test(t.laufzeit) ? `${t.laufzeit} min` : ''].filter(Boolean).join(' · '))) +
    zeile('EAN', esc(t.ean)) +
    zeile('Quelle', (QUELLE[t.quelle] || esc(t.quelle || '')) + (t.quellen && t.quellen.length ? `<br><small>${esc(t.quellen.join(', '))}</small>` : '')) + `</div>` +
    (t.notiz ? `<div class="mynote">${esc(t.notiz).replace(/\n/g, '<br>')}</div>` : '') +
    `<p class="links">${links}</p>` +
    (prot ? `<details class="prot"><summary>Änderungen (${t.protokoll.length})</summary><ul>${prot}</ul></details>` : '') +
    `<div class="btnrow"><button class="btn" data-sheet="photo">${t.bild ? 'Bild ändern' : 'Bild hinzufügen'}</button>` +
    `<button class="btn" data-sheet="own">Notiz / Marktpreis</button>` +
    `<button class="btn" data-sheet="merge">Mit anderem verbinden …</button>` +
    `<button class="btn" data-sheet="edit">Name / Angaben ändern</button><button class="btn danger" data-sheet="delete">Löschen</button>` +
    `<button class="btn solid" data-sheet="close">Schließen</button></div>`;
  $('#sheet').dataset.id = id;
  if (!refresh) { $('#sheetWrap').hidden = false; pushOverlay('sheet', () => { $('#sheetWrap').hidden = true; }); }
}
const closeSheet = () => closeOverlay('sheet');

/* ---------- Bilder ---------- */
async function shrink(file, maxW = 480) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxW / bmp.width);
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
}
async function setPhoto(id, file) {
  const t = S.byId.get(id); if (!t || !file) return;
  t.bild = await shrink(file); t.bildManuell = true;
  await DB.put('tonies', t); render(); if (!$('#sheetWrap').hidden) openSheet(id, true);
  toast('Bild gespeichert');
}
const blobToDataUrl = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
const dataUrlToBlob = u => fetch(u).then(r => r.blob());

/* ---------- Tonie anlegen / bearbeiten ---------- */
let editing = null;
function openForm(t) {
  editing = t || null;
  const f = $('#formEl'); f.reset();
  $('#formTitle').textContent = t ? 'Tonie bearbeiten' : 'Neuer Tonie';
  $('#serienListe').innerHTML = [...new Set(S.tonies.map(x => x.serie).filter(Boolean))].sort(de.compare).map(s => `<option value="${esc(s)}">`).join('');
  f.status.disabled = !!(t && t.quelle !== 'manuell');
  if (t) { f.serie.value = t.serie || ''; f.titel.value = t.titel; f.status.value = t.status; f.gruppe.value = t.gruppe || 'Einzelne Tonies'; f.preis.value = t.preis ?? ''; }
  $('#form').showModal();
}
async function submitForm(ev) {
  ev.preventDefault();
  const f = $('#formEl');
  const titel = f.titel.value.trim(); if (!titel) return;
  const t = editing || {id: 'man:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), quelle: 'manuell', hinweise: [], bildManuell: true};
  const neuSerie = f.serie.value.trim();
  if (editing && editing.quelle !== 'manuell' && (neuSerie !== (t.serie || '') || titel !== t.titel)) { t.nameManuell = true; logChange(t, `Name geändert: „${label(t)}“ → „${neuSerie ? neuSerie + ' - ' : ''}${titel}“`); }
  Object.assign(t, {serie: neuSerie, titel, gruppe: f.gruppe.value, preis: f.preis.value ? parseFloat(f.preis.value) : null});
  if (t.quelle === 'manuell') t.status = f.status.value;
  const file = f.bild.files[0]; if (file) t.bild = await shrink(file);
  prep(t); await DB.put('tonies', t);
  if (!S.byId.has(t.id)) { S.tonies.push(t); S.byId.set(t.id, t); }
  $('#form').close(); render(); toast(editing ? 'Gespeichert' : 'Tonie angelegt');
}
async function deleteTonie(id) {
  const t = S.byId.get(id); if (!t) return;
  const katalog = t.quelle !== 'manuell';
  if (!confirm(`„${label(t)}“ wirklich löschen?` + (katalog ? '\n\nDer Eintrag kommt bei Katalog-Updates nicht wieder (Menü: „Gelöschte Einträge zurückholen“).' : ''))) return;
  await removeEntry(id, katalog);
  closeSheet(); render(); toast('Gelöscht');
}
async function removeEntry(id, tombstone) {
  await DB.del('tonies', id); await DB.del('besitz', id); S.besitz.delete(id);
  S.byId.delete(id); S.tonies = S.tonies.filter(x => x.id !== id);
  const c = S.urls.get(id); if (c) { URL.revokeObjectURL(c.url); S.urls.delete(id); }
  if (tombstone) { S.deleted.add(id); saveDeleted(); }
}
async function restoreDeleted() {
  const n = S.deleted.size;
  if (!n) return toast('Keine gelöschten Katalog-Einträge vorhanden');
  if (!confirm(`${n} gelöschte Katalog-Einträge zurückholen? Sie erscheinen beim nächsten Einlesen des Katalogs wieder.`)) return;
  S.deleted.clear(); saveDeleted(); toast('Zurückgeholt – bitte den Katalog neu einlesen', 5000);
}

/* ---------- Import / Export ---------- */
const FELD_NAME = {serie: 'Serie', titel: 'Titel', status: 'Status', gruppe: 'Art', preis: 'Originalpreis'};
const EXTRA = ['ean', 'launch', 'alter', 'laufzeit', 'club_seite'];
const EIGEN = ['notiz', 'marktpreis', 'marktpreis_quelle', 'marktpreis_datum'];
const fmtVal = (k, v) => v == null || v === '' ? '–' : k === 'preis' ? eur(v) : k === 'status' ? (STATUS[v] || v) : v;
const heute = () => new Date().toISOString().slice(0, 10);
function logChange(t, text) { t.protokoll = [{datum: heute(), text}, ...(t.protokoll || [])].slice(0, 20); }
const sauber = (t, hw) => (t.ersetzt && t.ersetzt.length ? hw.filter(h => !/Duplikat|^Nur in /.test(h)) : hw);

async function importCatalog(data) {
  if (!data || data.format !== 'tonies-katalog' || !Array.isArray(data.tonies)) throw new Error('Das ist keine Tonies-Katalogdatei.');
  const first = S.tonies.length === 0;
  let neu = 0, geaendert = 0, gleich = 0, uebersprungen = 0;
  const out = [];
  for (const e of data.tonies) {
    if (!e.id || !e.titel) continue;
    if (S.alias.has(e.id) || (S.deleted.has(e.id) && e.quelle !== 'manuell')) { uebersprungen++; continue; }       // vom Nutzer mit einem anderen Eintrag verbunden
    const bild = e.bild_daten ? await dataUrlToBlob(e.bild_daten) : null;
    let t = S.byId.get(e.id);
    if (!t) {
      t = {id: e.id, serie: e.serie || '', titel: e.titel, status: e.status, gruppe: e.gruppe || '', preis: e.preis ?? null, seite: e.seite || null,
           quelle: e.quelle || 'shop', hinweise: e.hinweise || [], bild, bildManuell: !!e.bildManuell || e.quelle === 'manuell', quellen: e.quellen || [],
           ersetzt: e.ersetzt || [], nameManuell: !!e.nameManuell};
      EXTRA.forEach(k => { if (e[k]) t[k] = e[k]; });
      EIGEN.forEach(k => { if (e[k] != null && e[k] !== '') t[k] = e[k]; });
      if (!first) t.markierung = (t.hinweise.length ? 'pruefen' : 'neu');
      neu++;
    } else {
      const alt = JSON.stringify([t.serie, t.titel, t.status, t.gruppe, t.preis, t.hinweise, t.ean, t.quellen]);
      const hw = sauber(t, e.hinweise || []);
      const catalogWins = t.quelle !== 'manuell' || e.quelle === 'manuell';
      const nv = {serie: e.serie || '', titel: e.titel, status: e.status, gruppe: e.gruppe || t.gruppe, preis: e.preis ?? t.preis};
      if (e.nameManuell && !t.nameManuell) { t.nameManuell = true; t.serie = e.serie || ''; t.titel = e.titel; }   // Name von anderem Gerät übernehmen
      if (t.nameManuell) { nv.serie = t.serie; nv.titel = t.titel; }                                          // eigener Name bleibt
      // echte Änderungen (alter Wert war gesetzt) ins Protokoll; bloßes Auffüllen leerer Felder nicht
      const diffs = catalogWins ? Object.keys(FELD_NAME).filter(k => nv[k] !== t[k] && t[k] != null && t[k] !== '') : [];
      if (t.status !== e.status && t.quelle !== 'manuell') t.markierung = 'status';
      else if (hw.length && JSON.stringify(hw) !== JSON.stringify(t.hinweise)) t.markierung = 'pruefen';
      else if (diffs.length && !first) t.markierung = 'geaendert';
      if (catalogWins) {
        if (!first) diffs.forEach(k => logChange(t, `${FELD_NAME[k]}: ${fmtVal(k, t[k])} → ${fmtVal(k, nv[k])}`));
        Object.assign(t, nv, {seite: e.seite || t.seite, hinweise: hw});
        EXTRA.forEach(k => { if (e[k]) t[k] = e[k]; });
        if (e.quellen) t.quellen = e.quellen;
      }
      EIGEN.forEach(k => { if (e[k] != null && e[k] !== '' && (t[k] == null || t[k] === '')) t[k] = e[k]; });
      if (e.ersetzt && e.ersetzt.length) t.ersetzt = [...new Set([...(t.ersetzt || []), ...e.ersetzt])];
      const gleichesBild = !bild || (t.bild instanceof Blob && t.bild.size === bild.size);
      if (!gleichesBild && (!t.bildManuell || e.bildManuell)) { t.bild = bild; if (e.bildManuell) t.bildManuell = true; }
      alt === JSON.stringify([t.serie, t.titel, t.status, t.gruppe, t.preis, t.hinweise, t.ean, t.quellen]) && gleichesBild ? gleich++ : geaendert++;
    }
    prep(t); out.push(t);
  }
  for (const id of data.geloescht || []) { S.deleted.add(id); if (S.byId.has(id) && !out.some(o => o.id === id)) await removeEntry(id, true); }
  saveDeleted();
  await DB.putMany('tonies', out.filter(t => !S.deleted.has(t.id) || t.quelle === 'manuell'));
  out.forEach(t => { if (!S.byId.has(t.id)) S.tonies.push(t); S.byId.set(t.id, t); (t.ersetzt || []).forEach(i => S.alias.set(i, t.id)); });
  const verbunden = await applyAliases();
  if (data.stand) save('stand', data.stand);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  render();
  toast(`Eingelesen: ${neu} neu, ${geaendert} geändert, ${gleich} unverändert` + (verbunden ? `, ${verbunden} verbunden` : ''), 5000);
}
async function importFile(file) {
  try { await importCatalog(JSON.parse(await file.text())); }
  catch (e) { toast('Fehler: ' + (e.message || e), 6000); }
}
async function loadFromServer() {
  try {
    const r = await fetch('katalog_export.json', {cache: 'no-store'});
    if (!r.ok) throw new Error('Auf dem Server liegt keine katalog_export.json.');
    toast('Lade Katalog …'); await importCatalog(await r.json());
  } catch (e) { toast(navigator.onLine ? (e.message || 'Fehler beim Laden') : 'Keine Internetverbindung – die App arbeitet mit den gespeicherten Daten.', 5000); }
}
async function download(name, text) {
  if (NATIVE) {   // WebView kann keine Downloads: Datei zwischenspeichern, dann Teilen-Dialog (Drive, Mail, „Speichern unter“ …)
    const {Filesystem, Share} = window.Capacitor.Plugins;
    const f = await Filesystem.writeFile({path: name, data: text, directory: 'CACHE', encoding: 'utf8'});
    await Share.share({title: name, url: f.uri, dialogTitle: 'Datei speichern oder senden'});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], {type: 'application/json'})); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
async function exportLibrary() {
  toast('Exportiere …');
  const tonies = [];
  for (const t of S.tonies) {
    tonies.push({id: t.id, serie: t.serie, titel: t.titel, status: t.status, gruppe: t.gruppe, preis: t.preis, seite: t.seite, quelle: t.quelle,
                 hinweise: t.hinweise || [], bildManuell: !!t.bildManuell,
                 ean: t.ean, launch: t.launch, alter: t.alter, laufzeit: t.laufzeit, club_seite: t.club_seite, quellen: t.quellen, ersetzt: t.ersetzt,
                 nameManuell: !!t.nameManuell, notiz: t.notiz, marktpreis: t.marktpreis, marktpreis_quelle: t.marktpreis_quelle, marktpreis_datum: t.marktpreis_datum, bild_daten: t.bild instanceof Blob ? await blobToDataUrl(t.bild) : null});
  }
  const d = new Date().toISOString().slice(0, 10);
  try {
    await download(`tonies-bibliothek-${d}.json`, JSON.stringify({format: 'tonies-katalog', version: 1, stand: load('stand', d), geloescht: [...S.deleted], tonies}));
    toast('Bibliothek exportiert (ohne Besitz-Markierung)');
  } catch (e) { toast('Export abgebrochen: ' + (e.message || e), 6000); }
}
async function exportOwn() {
  const d = new Date().toISOString().slice(0, 10);
  try {
    await download(`tonies-besitz-${d}.json`, JSON.stringify({format: 'tonies-besitz', version: 1, ids: [...S.besitz]}));
    toast(S.besitz.size === 1 ? "1 Eintrag gesichert" : `${S.besitz.size} Einträge gesichert`);
  } catch (e) { toast('Sichern abgebrochen: ' + (e.message || e), 6000); }
}
async function importOwn(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.format !== 'tonies-besitz') throw new Error('Das ist keine Besitz-Datei.');
    const ids = [...new Set(d.ids.map(id => S.alias.get(id) || id))].filter(id => S.byId.has(id));
    for (const id of ids) { S.besitz.add(id); await DB.put('besitz', true, id); }
    render(); toast(`${ids.length} Tonies als „Im Besitz“ übernommen` + (ids.length < d.ids.length ? ` (${d.ids.length - ids.length} nicht im Katalog)` : ''), 5000);
  } catch (e) { toast('Fehler: ' + (e.message || e), 6000); }
}
async function markAllSeen() {
  const m = S.tonies.filter(t => t.markierung); m.forEach(t => delete t.markierung);
  await DB.putMany('tonies', m); render(); toast(m.length ? `${m.length} als gesehen markiert` : 'Keine Neuheiten offen');
}

/* ---------- Verbinden (Duplikate zusammenführen) ---------- */
const RANG = {shop: 4, support: 3, extern: 2, manuell: 1};
async function absorb(keepId, dropId, nameFrom = 'keep') {
  const k = S.byId.get(keepId), d = S.byId.get(dropId);
  if (!k || !d || k === d) return;
  if (nameFrom === 'drop') { k.serie = d.serie || ''; k.titel = d.titel; k.nameManuell = true; }
  for (const f of ['serie', 'gruppe', 'preis', 'seite', 'ean', 'launch', 'alter', 'laufzeit', 'club_seite', 'marktpreis', 'marktpreis_quelle', 'marktpreis_datum'])
    if ((k[f] == null || k[f] === '') && d[f] != null && d[f] !== '') k[f] = d[f];
  if (!(k.bild instanceof Blob) && d.bild instanceof Blob) { k.bild = d.bild; k.bildManuell = d.bildManuell; }
  if (d.notiz && d.notiz !== k.notiz) k.notiz = k.notiz ? k.notiz + '\n' + d.notiz : d.notiz;
  k.quellen = [...new Set([...(k.quellen || []), ...(d.quellen || [])])];
  k.ersetzt = [...new Set([...(k.ersetzt || []), dropId, ...(d.ersetzt || [])])];
  k.hinweise = (k.hinweise || []).filter(h => !/Duplikat|^Nur in /.test(h));
  if (k.markierung === 'pruefen' && !k.hinweise.length) delete k.markierung;
  logChange(k, `Verbunden mit „${label(d)}“`);
  if (S.besitz.has(dropId)) { S.besitz.add(keepId); await DB.put('besitz', true, keepId); }
  await DB.del('besitz', dropId); S.besitz.delete(dropId);
  await DB.del('tonies', dropId); S.byId.delete(dropId); S.tonies = S.tonies.filter(x => x !== d);
  const c = S.urls.get(dropId); if (c) { URL.revokeObjectURL(c.url); S.urls.delete(dropId); }
  S.alias.set(dropId, keepId); (d.ersetzt || []).forEach(i => S.alias.set(i, keepId));
  prep(k); await DB.put('tonies', k);
}
async function applyAliases() {   // Verbindungen aus einem importierten Katalog/einer anderen Bibliothek lokal nachvollziehen
  let n = 0;
  for (const t of [...S.tonies]) {
    if (S.byId.get(t.id) !== t) continue;
    for (const id of t.ersetzt || []) if (id !== t.id && S.byId.has(id)) { await absorb(t.id, id); n++; }
  }
  return n;
}
const bigr = s => { const b = new Set(); for (let i = 0; i < s.length - 1; i++) b.add(s.slice(i, i + 2)); return b; };
function dice(a, b) { if (!a.size || !b.size) return 0; let n = 0; for (const x of a) if (b.has(x)) n++; return 2 * n / (a.size + b.size); }
const ziffern = t => (label(t).match(/\d+/g) || []).join(',');
function keepFirst(a, b) {   // Standard: der „offiziellere“ Eintrag bleibt
  const ra = (RANG[a.quelle] || 0) * 2 + (a.bild instanceof Blob ? 1 : 0), rb = (RANG[b.quelle] || 0) * 2 + (b.bild instanceof Blob ? 1 : 0);
  return ra >= rb ? [a, b] : [b, a];
}
function findDupes() {
  const ign = new Set(load('dupIgnore', []));
  const buckets = new Map(), bg = new Map();
  for (const t of S.tonies) {
    bg.set(t.id, bigr(t.key.replace(/ /g, '')));
    for (const w of new Set(norm(label(t)).split(' ').filter(x => x.length >= 5))) { if (!buckets.has(w)) buckets.set(w, []); buckets.get(w).push(t); }
  }
  const seen = new Set(), pairs = [];
  for (const arr of buckets.values()) {
    if (arr.length > 90) continue;
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i], b = arr[j], key = [a.id, b.id].sort().join('|');
      if (seen.has(key) || ign.has(key)) continue; seen.add(key);
      let sc = 0;
      if (a.ean && a.ean === b.ean) sc = 1;
      else if (a.key === b.key) sc = 0.99;
      else if (ziffern(a) === ziffern(b) && (a.quelle === 'extern' || b.quelle === 'extern' || a.quelle === 'manuell' || b.quelle === 'manuell')) {
        const d = dice(bg.get(a.id), bg.get(b.id)); if (d >= 0.85) sc = d;
      }
      if (sc) pairs.push({a, b, sc, key});
    }
  }
  return pairs.sort((x, y) => y.sc - x.sc).slice(0, 150);
}
const M = {mode: 'dupes', id: null, q: '', pair: null};
function pairHtml(a, b, key) {
  const nm = 'nm' + Math.random().toString(36).slice(2, 7);
  const side = (t, cap) => `<div class="pc"><img alt="" src="${imgSrc(t)}"><b>${cap}</b><span>${esc(label(t))}</span><small>${QUELLE[t.quelle] || ''}${S.besitz.has(t.id) ? ' · im Besitz' : ''}</small></div>`;
  return `<div class="pair" data-a="${esc(a.id)}" data-b="${esc(b.id)}" data-key="${esc(key || '')}"><div class="pcols">${side(a, 'Bleibt')}${side(b, 'Geht auf in Bleibt')}</div>` +
    (label(a) !== label(b) ? `<div class="namepick"><span>Name behalten von:</span><label><input type="radio" name="${nm}" value="keep" checked> links</label><label><input type="radio" name="${nm}" value="drop"> rechts</label></div>` : '') +
    `<div class="btnrow"><button class="btn solid" data-m="do">Verbinden</button><button class="btn" data-m="swap">Tauschen</button>` +
    (key ? `<button class="btn" data-m="no">Kein Duplikat</button>` : `<button class="btn" data-m="back">Zurück</button>`) + `</div></div>`;
}
function renderMerge() {
  const body = $('#mergeBody');
  if (M.pair) { const [a, b] = M.pair; body.innerHTML = pairHtml(a, b, ''); return; }
  if (M.mode === 'dupes') {
    const p = findDupes();
    body.innerHTML = `<h2>Doppelte Einträge</h2><p class="muted">Besitz, Notizen und Bild werden übernommen. ${p.length ? p.length + ' Vorschläge:' : 'Keine Vorschläge gefunden.'}</p>` +
      p.map(x => { const [a, b] = keepFirst(x.a, x.b); return pairHtml(a, b, x.key); }).join('');
    return;
  }
  const t = S.byId.get(M.id), q = norm(M.q);
  const bt = bigr(t.key.replace(/ /g, ''));
  let l = S.tonies.filter(x => x !== t);
  l = q ? l.filter(x => q.split(' ').every(w => x.key.includes(w))) : l.map(x => ({x, d: dice(bt, bigr(x.key.replace(/ /g, '')))})).sort((u, v) => v.d - u.d).slice(0, 12).map(o => o.x);
  body.innerHTML = `<h2>Verbinden: ${esc(label(t))}</h2><input id="mergeQ" type="search" placeholder="Anderen Eintrag suchen …" value="${esc(M.q)}" autocomplete="off">` +
    `<div class="mlist">${l.slice(0, 40).map(x => `<button class="mrow" data-pick="${esc(x.id)}"><img alt="" src="${imgSrc(x)}"><span>${esc(label(x))}<small>${QUELLE[x.quelle] || ''}</small></span></button>`).join('') || '<p class="muted">Nichts gefunden.</p>'}</div>`;
}
function openMerge(mode, id) {
  M.mode = mode; M.id = id || null; M.q = ''; M.pair = null;
  renderMerge();
  if (!$('#merge').open) { $('#merge').showModal(); pushOverlay('merge', () => { if ($('#merge').open) $('#merge').close(); }); }
}
async function mergeClick(e) {
  const pick = e.target.closest('[data-pick]');
  if (pick) { M.pair = keepFirst(S.byId.get(M.id), S.byId.get(pick.dataset.pick)); return renderMerge(); }
  const b = e.target.closest('[data-m]'); if (!b) return;
  const pr = b.closest('.pair'); const a = S.byId.get(pr.dataset.a), c = S.byId.get(pr.dataset.b);
  if (b.dataset.m === 'swap') { if (M.pair) M.pair = [c, a]; else { pr.dataset.a = c.id; pr.dataset.b = a.id; pr.outerHTML = pairHtml(c, a, pr.dataset.key); } return M.pair ? renderMerge() : undefined; }
  if (b.dataset.m === 'back') { M.pair = null; return renderMerge(); }
  if (b.dataset.m === 'no') { const ig = load('dupIgnore', []); ig.push(pr.dataset.key); save('dupIgnore', ig); return renderMerge(); }
  if (b.dataset.m === 'do') {
    const nf = pr.querySelector('.namepick input:checked'); await absorb(a.id, c.id, nf ? nf.value : 'keep'); render(); toast('Verbunden');
    if (!$('#sheetWrap').hidden) { const cur = $('#sheet').dataset.id; if (S.byId.has(cur)) openSheet(cur, true); else closeSheet(); }
    if (M.mode === 'pick') { M.id = a.id; M.pair = null; M.q = ''; renderMerge(); } else renderMerge();
  }
}
function closeMerge() { if ($('#merge').open) closeOverlay('merge'); }

/* ---------- Eigene Angaben (Notiz, Marktpreis) ---------- */
function openOwn(id) {
  const t = S.byId.get(id), f = $('#ownEl'); f.reset(); f.dataset.id = id;
  f.notiz.value = t.notiz || ''; f.marktpreis.value = t.marktpreis ?? ''; f.quelle.value = t.marktpreis_quelle || '';
  $('#own').showModal();
}
async function submitOwn(ev) {
  ev.preventDefault();
  const f = $('#ownEl'), t = S.byId.get(f.dataset.id); if (!t) return;
  const mp = f.marktpreis.value === '' ? null : parseFloat(f.marktpreis.value);
  if (mp !== (t.marktpreis ?? null) || f.quelle.value.trim() !== (t.marktpreis_quelle || '')) t.marktpreis_datum = mp == null ? '' : heute();
  Object.assign(t, {notiz: f.notiz.value.trim(), marktpreis: mp, marktpreis_quelle: f.quelle.value.trim()});
  await DB.put('tonies', t); $('#own').close(); openSheet(t.id, true); toast('Gespeichert');
}

/* ---------- Darstellung ---------- */
function lum(hex) { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; }
function applySettings() {
  const r = document.documentElement;
  r.style.setProperty('--accent', settings.accent); r.style.setProperty('--bg', settings.bg);
  r.dataset.theme = lum(settings.bg) < 0.45 ? 'dark' : 'light';
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = settings.bg;
  document.querySelectorAll('#accentRow .sw').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === settings.accent));
  document.querySelectorAll('#bgRow .sw').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === settings.bg));
}
function buildSwatches() {
  $('#accentRow').innerHTML = ACCENTS.map(([c, n]) => `<button class="sw" data-k="accent" data-c="${c}" style="background:${c}" aria-label="Akzent ${n}" aria-pressed="false"></button>`).join('');
  $('#bgRow').innerHTML = BGS.map(([c, n]) => `<button class="sw" data-k="bg" data-c="${c}" style="background:${c}" aria-label="Hintergrund ${n}" aria-pressed="false"></button>`).join('');
}

/* ---------- Ereignisse ---------- */
function act(name) {
  if (name === 'new') { closeSide(); setTimeout(() => openForm(null), 30); }
  else if (name === 'import') { closeSide(); $('#fileCatalog').click(); }
  else if (name === 'server') { closeSide(); loadFromServer(); }
  else if (name === 'export') { closeSide(); exportLibrary(); }
  else if (name === 'seen') { closeSide(); markAllSeen(); }
  else if (name === 'dupes') { closeSide(); setTimeout(() => openMerge('dupes'), 30); }
  else if (name === 'restore') { closeSide(); restoreDeleted(); }
  else if (name === 'ownexport') { closeSide(); exportOwn(); }
  else if (name === 'ownimport') { closeSide(); $('#fileOwn').click(); }
}
function bind() {
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) { S.tab = b.dataset.tab; save('tab', S.tab); render(); window.scrollTo(0, 0); } });
  $('#groupBy').addEventListener('change', e => { S.group = e.target.value; save('group', S.group); renderList(); });
  $('#artFilter').addEventListener('change', e => { S.art = e.target.value; renderList(); });
  $('#search').addEventListener('input', e => { S.q = e.target.value; renderList(); });
  $('#menuBtn').addEventListener('click', openSide);
  $('#sideClose').addEventListener('click', closeSide);
  $('#scrim').addEventListener('click', closeSide);
  $('#side').addEventListener('click', e => {
    const a = e.target.closest('[data-act]'); if (a) return act(a.dataset.act);
    const sw = e.target.closest('.sw'); if (sw) { settings[sw.dataset.k] = sw.dataset.c; save('settings', settings); applySettings(); }
  });
  $('#list').addEventListener('click', e => {
    const a = e.target.closest('[data-act]'); if (a) return act(a.dataset.act);
    const own = e.target.closest('[data-own]'); if (own) { e.stopPropagation(); return toggleOwn(own.dataset.own); }
    const g = e.target.closest('.ghead'); if (g) { const k = S.group + '|' + g.dataset.g; S.closed.has(k) ? S.closed.delete(k) : S.closed.add(k); return renderList(); }
    const c = e.target.closest('.card'); if (c) openSheet(c.dataset.id);
  });
  $('#list').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('card')) { e.preventDefault(); openSheet(e.target.dataset.id); } });
  $('#sheetBack').addEventListener('click', closeSheet);
  $('#sheet').addEventListener('click', e => {
    const id = $('#sheet').dataset.id;
    const own = e.target.closest('[data-own]'); if (own) return toggleOwn(own.dataset.own);
    const s = e.target.closest('[data-sheet]'); if (!s) return;
    if (s.dataset.sheet === 'close') closeSheet();
    else if (s.dataset.sheet === 'photo') { $('#filePhoto').dataset.id = id; $('#filePhoto').click(); }
    else if (s.dataset.sheet === 'edit') { const t = S.byId.get(id); closeSheet(); setTimeout(() => openForm(t), 30); }
    else if (s.dataset.sheet === 'delete') deleteTonie(id);
    else if (s.dataset.sheet === 'own') openOwn(id);
    else if (s.dataset.sheet === 'merge') openMerge('pick', id);
  });
  $('#filePhoto').addEventListener('change', e => { const f = e.target.files[0]; if (f) setPhoto(e.target.dataset.id, f); e.target.value = ''; });
  $('#fileCatalog').addEventListener('change', e => { const f = e.target.files[0]; if (f) importFile(f); e.target.value = ''; });
  $('#fileOwn').addEventListener('change', e => { const f = e.target.files[0]; if (f) importOwn(f); e.target.value = ''; });
  $('#formEl').addEventListener('submit', submitForm);
  $('#ownEl').addEventListener('submit', submitOwn);
  $('#ownCancel').addEventListener('click', () => $('#own').close());
  $('#merge').addEventListener('click', mergeClick);
  $('#merge').addEventListener('input', e => { if (e.target.id === 'mergeQ') { M.q = e.target.value; const pos = e.target.selectionStart; renderMerge(); const i = $('#mergeQ'); i.focus(); i.setSelectionRange(pos, pos); } });
  $('#mergeClose').addEventListener('click', closeMerge);
  $('#merge').addEventListener('cancel', ev => { ev.preventDefault(); closeMerge(); });
  $('#formCancel').addEventListener('click', () => $('#form').close());
  window.addEventListener('resize', sizeHeader);
}

/* ---------- Start ---------- */
(async function start() {
  Object.assign(settings, load('settings', {}));
  S.tab = load('tab', 'alle'); S.group = load('group', 'none');
  if (NATIVE) document.querySelectorAll('[data-act=server]').forEach(b => b.remove());
  buildSwatches(); applySettings(); bind();
  $('#groupBy').value = S.group;
  try {
    await DB.open();
    S.tonies = (await DB.all('tonies')).map(prep);
    S.tonies.forEach(t => { S.byId.set(t.id, t); (t.ersetzt || []).forEach(i => S.alias.set(i, t.id)); });
    (await DB.keys('besitz')).forEach(k => S.besitz.add(k));
  } catch (e) { toast('Lokaler Speicher nicht verfügbar: ' + e.message, 8000); }
  render(); sizeHeader();
  if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
