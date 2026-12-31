// Generates dashboard.html (standalone, theme-aware) from data.json.
const fs = require('fs');
const path = require('path');
const d = require('./data.json');
const { ordneZu, ladePlan } = require('./budget');
const { verschluessle, pruefe } = require('./tresor');

const nf = (n) => new Intl.NumberFormat('de-DE').format(Math.round(n || 0));
const pf1 = (n) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n || 0);
/* Google Ads zaehlt Conversions anteilig (datengetriebene Zuordnung), darum
 * kommen krumme Werte wie 1,707883 heraus. Die auf "2" zu runden sah aus wie
 * ein Rechenfehler: 548,95 EUR geteilt durch 2 waeren 274 EUR, angezeigt
 * standen 321 EUR - die stimmten, weil der Schnitt mit der echten Zahl
 * rechnet. Darum zeigen wir ganze Zahlen ganz und krumme mit einer
 * Nachkommastelle. */
const convf = (n) => {
  const z = Number(n) || 0;
  return Math.abs(z - Math.round(z)) < 0.05 ? nf(z) : pf1(z);
};
const eur = (n) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n || 0);
/* Gebaut wird auf einem GitHub-Rechner, der in UTC laeuft. Ohne timeZone zeigte der
 * Stand darum die Londoner Uhr im deutschen Format - im Winter eine Stunde zu frueh,
 * im Sommer zwei. Wer morgens reinschaut, haelt die Seite dann faelschlich fuer alt. */
const dt = (isoStr) => new Date(isoStr).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const dateOnly = (s) => new Date(s).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

// trend vs previous; higherIsBetter=false for e.g. search position
function trendBadge(cur, prev, higherIsBetter = true) {
  if (prev == null || prev === 0) return '<span class="tr tr-flat">neu</span>';
  const pct = (cur - prev) / prev;
  const up = pct > 0.02, down = pct < -0.02;
  const good = higherIsBetter ? up : down;
  const bad = higherIsBetter ? down : up;
  const cls = good ? 'tr-up' : bad ? 'tr-down' : 'tr-flat';
  const arrow = up ? '▲' : down ? '▼' : '▬';
  const val = (pct > 0 ? '+' : '') + pf1(pct * 100) + ' %';
  return `<span class="tr ${cls}">${arrow} ${val}</span>`;
}

function light(state) { return `<span class="dot dot-${state}" aria-hidden="true"></span>`; }

/* ---------------------------------------------------------------------------
 * Kennzahl-Karte im neuen Zuschnitt (Vorbild: die Screenshots vom 30.12.2026).
 * Aufbau von oben nach unten: Icon-Kachel + Trendpille in einer Zeile, dann
 * das kleine Label, dann die grosse Zahl, dann die Erklaerung.
 *
 * Warum diese Reihenfolge: Das Auge faengt oben links beim Icon an, erfasst
 * rechts sofort die Richtung (gruen hoch / rot runter) und landet dann auf der
 * Zahl. Frueher stand das Label ueber der Zahl und der Trend darunter - da
 * musste man zweimal springen.
 * ------------------------------------------------------------------------ */
const IKONEN = {
  menschen: '<path d="M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19"/><circle cx="10" cy="7.5" r="3.2"/><path d="M20 19v-1.4a3.4 3.4 0 0 0-2.6-3.3"/><path d="M15.2 4.6a3.2 3.2 0 0 1 0 5.9"/>',
  anfrage:  '<path d="M20 11.5a7.5 7.5 0 0 1-10.8 6.7L4 19.5l1.4-4.9A7.5 7.5 0 1 1 20 11.5Z"/>',
  lupe:     '<circle cx="10.5" cy="10.5" r="6"/><path d="m15.2 15.2 4.3 4.3"/>',
  zeiger:   '<path d="m5.5 4 12.8 6.2-5.4 1.6-1.6 5.4Z"/><path d="m13.6 13.6 4.6 4.6"/>',
  geld:     '<circle cx="12" cy="12" r="8"/><path d="M15 9.2a3.4 3.4 0 0 0-5.6 1.3M9.4 13.5A3.4 3.4 0 0 0 15 14.8M8 11h5M8 13h5"/>',
  auge:     '<path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  seite:    '<path d="M6 3.5h7.5L19 9v11.5H6Z"/><path d="M13.5 3.5V9H19"/><path d="M9 13h7M9 16.5h5"/>',
  pfeil:    '<path d="M4 16.5 9.5 11l3.5 3.5L20 7"/><path d="M15 7h5v5"/>',
  ziel:     '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',
};
const IKON_FARBEN = ['gold', 'gruen', 'tephrit', 'messing'];

function ikon(name, farbe) {
  const pfad = IKONEN[name] || IKONEN.ziel;
  return `<span class="ikon ikon-${farbe}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" `
    + `stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${pfad}</svg></span>`;
}

/* o = { name, farbe, label, wert, trend, unten, expl, ampel } */
function kpi(o) {
  const kopf = `<div class="kpi-kopf">${ikon(o.name, o.farbe || 'gold')}`
    + (o.trend ? o.trend : '') + '</div>';
  return `<div class="card kpi${o.ampel ? ' ampel-' + o.ampel : ''}">`
    + kopf
    + `<div class="label">${o.label}</div>`
    + `<div class="big">${o.wert}</div>`
    + (o.unten ? `<div class="row2">${o.unten}</div>` : '')
    + (o.expl ? `<div class="expl">${o.expl}</div>` : '')
    + '</div>';
}

/* Die eine herausgehobene Karte eines Bereichs: dunkler Grund, Zahl in Gold.
 * Genau die CI-Regel "Gold als Zahl auf Anthrazit". */
function kpiHaupt(o) {
  return `<div class="card kpi haupt">`
    + `<div class="kpi-kopf">${ikon(o.name, 'auf-dunkel')}${o.trend || ''}</div>`
    + `<div class="label">${o.label}</div>`
    + `<div class="big">${o.wert}</div>`
    + (o.expl ? `<div class="expl">${o.expl}</div>` : '')
    + '</div>';
}


const ga = d.ga4, sc = d.searchConsole;
const GA4_BADWERK_ID = '519485320';
const bw = d.badwerk && d.badwerk.status === 'live' ? d.badwerk : null;

/* Die vierte Karte in "Auf einen Blick": Google-Suche. Die Search Console
 * haengt an meier-shk.com; badwerk-breisgau.de hat eine eigene Property, die
 * noch nicht angebunden ist. Darum steht bei Badwerk dort kein leerer Platz,
 * sondern die Ansage, woran es liegt. */
const suchKarte = kpi({
  name: 'lupe', farbe: 'tephrit',
  label: 'Google-Suche · Klicks (28 T.)', wert: nf(sc.last28.clicks),
  trend: trendBadge(sc.last28.clicks, sc.prev28.clicks),
  expl: 'Aus der unbezahlten Suche auf meier-shk.com. Vorperiode: ' + nf(sc.prev28.clicks) + '.',
});
/* Seit 31.12.2026 ist auch badwerk-breisgau.de angebunden (eigene Domain-Property,
 * Dienstkonto als eingeschraenkter Nutzer). Fehlt der Zugriff doch einmal, faellt
 * die Karte auf den alten Hinweis zurueck, statt eine leere Zahl zu zeigen. */
const bwSc = bw && bw.searchConsole && bw.searchConsole.status === 'live'
  ? bw.searchConsole : null;
/* Beide Marken teilen denselben Zeitraum: bis vor drei Tagen, weil die
 * Search Console so lange nachhinkt. */
const scZeitraum = dateOnly(d.dateInfo.scRange28[0]) + '–' + dateOnly(d.dateInfo.scRange28[1]);
const suchHinweisBadwerk = bwSc
  ? kpi({
      name: 'lupe', farbe: 'tephrit',
      label: 'Google-Suche · Klicks (28 T.)', wert: nf(bwSc.last28.clicks),
      trend: trendBadge(bwSc.last28.clicks, bwSc.prev28.clicks),
      expl: 'Aus der unbezahlten Suche auf badwerk-breisgau.de. Vorperiode: '
          + nf(bwSc.prev28.clicks) + '. Eingeblendet wurde die Marke '
          + nf(bwSc.last28.impressions) + '-mal (vorher ' + nf(bwSc.prev28.impressions)
          + '), Durchschnittsposition ' + pf1(bwSc.last28.position)
          + ' (vorher ' + pf1(bwSc.prev28.position) + ').',
    })
  : kpi({
      name: 'lupe', farbe: 'messing',
      label: 'Google-Suche · Klicks (28 T.)', wert: '—',
      expl: 'Für badwerk-breisgau.de ist die Search Console noch nicht angebunden. '
          + 'Die Zahl oben links kommt aus Analytics und steht schon.',
    });

// --- Budget verschluesseln -------------------------------------------------
// Ohne BUDGET_PASS wird NICHTS eingebettet. Das ist Absicht: lieber ein Reiter,
// der sagt "noch nicht eingerichtet", als Geschaeftszahlen auf einer oeffentlichen
// Seite. Der Build bricht ab, wenn die Gegenprobe fehlschlaegt.
const budgetPass = process.env.BUDGET_PASS || '';
/* Das Budget wird nicht mehr EINZELN verschluesselt: Seit die PIN die ganze
 * Seite sperrt, liegt es im Klartext innerhalb des Gesamtpakets - sonst
 * muesste man zweimal dieselbe PIN eingeben. Die Verschluesselung passiert
 * weiter unten, fuer den gesamten Inhalt auf einmal. */
const appCode = fs.readFileSync(path.join(__dirname, 'stax-app.js'), 'utf8');
const optikCode = fs.readFileSync(path.join(__dirname, 'stax-optik.js'), 'utf8');
const gleiterCode = fs.readFileSync(path.join(__dirname, 'stax-gleiter.js'), 'utf8');
const tabellenCode = fs.readFileSync(path.join(__dirname, 'stax-tabellen.js'), 'utf8');

// ---- KPI values ----
const visYest = ga.yesterday.totalUsers;
const vis7 = ga.week.current.totalUsers, vis7p = ga.week.previous.totalUsers;
const leads28 = ga.leads28.total;
const scClicks = sc.last28.clicks, scClicksP = sc.prev28.clicks;

// traffic lights (simple, honest heuristics)
const kpiLightVisitors = vis7 >= vis7p ? 'green' : (vis7 >= vis7p * 0.8 ? 'amber' : 'red');
const kpiLightLeads = leads28 >= 5 ? 'green' : (leads28 >= 1 ? 'amber' : 'red');
const kpiLightClicks = scClicks >= scClicksP ? 'green' : (scClicks >= scClicksP * 0.8 ? 'amber' : 'red');

const channelsTotal = ga.channels.reduce((s, c) => s + c.value, 0) || 1;
const channelLabel = {
  'Direct': 'Direkt (Name/Lesezeichen)',
  'Organic Search': 'Google-Suche (unbezahlt)',
  'Paid Search': 'Google Ads (bezahlt)',
  'Referral': 'Verweise von anderen Seiten',
  'Organic Social': 'Social Media (unbezahlt)',
  'Paid Social': 'Social Media (bezahlt)',
  'Email': 'Newsletter/E-Mail',
  'Unassigned': 'Nicht zugeordnet',
};

const leadLabel = {
  'bad_angebot_absenden': 'Bad-Angebot abgeschickt',
  'termin_bad_ausstellung': 'Termin Bad-Ausstellung gebucht',
  'termin_heizung_infoabend': 'Termin Heizung/Infoabend gebucht',
  'thementag_anmeldung': 'Anmeldung Thementage',
  'telefon_click': 'Auf Telefonnummer geklickt',
  'mail_click': 'Auf E-Mail-Adresse geklickt',
};
const leadOrder = ['thementag_anmeldung', 'bad_angebot_absenden', 'termin_bad_ausstellung', 'termin_heizung_infoabend', 'telefon_click', 'mail_click'];


/* ===========================================================================
 * Website-Zahlen je Marke
 * ---------------------------------------------------------------------------
 * Meier und Badwerk liegen in zwei getrennten GA4-Properties. Der Reiter
 * "Website & Suche" zeigt wahlweise die eine, die andere oder beide addiert.
 *
 * Warum alle drei Ansichten fertig im HTML stehen und nur umgeschaltet wird:
 * Die Karten, Trendpfeile und Tabellen entstehen hier beim Bauen der Seite.
 * Sie im Browser noch einmal nachzubauen hiesse, jede Formatierung doppelt zu
 * pflegen - und beim naechsten Umbau wuerde genau eine der beiden vergessen.
 * Drei fertige Bloecke kosten ein paar Kilobyte und koennen nicht auseinander
 * laufen.
 * ======================================================================== */

// Zwei GA4-Datensaetze zu einem addieren. Summen werden summiert, Kanaele und
// Seiten nach Schluessel zusammengelegt. Was sich nicht sinnvoll addieren
// laesst, bleibt weg - lieber eine Zahl weniger als eine falsche.
function addiereGa(a, b) {
  const z = (x) => x || 0;
  const paar = (x, y) => ({
    totalUsers: z(x && x.totalUsers) + z(y && y.totalUsers),
    sessions: z(x && x.sessions) + z(y && y.sessions),
    screenPageViews: z(x && x.screenPageViews) + z(y && y.screenPageViews),
  });
  const zeitraum = (x, y) => ({
    current: paar(x && x.current, y && y.current),
    previous: paar(x && x.previous, y && y.previous),
  });
  const listeAddieren = (l1, l2) => {
    const topf = {};
    (l1 || []).concat(l2 || []).forEach((e) => { topf[e.key] = (topf[e.key] || 0) + e.value; });
    return Object.keys(topf).map((k) => ({ key: k, value: topf[k] }))
      .sort((p, q) => q.value - p.value);
  };
  const leadsAddieren = (l1, l2) => {
    const topf = {};
    [l1, l2].forEach((l) => {
      Object.keys((l && l.byEvent) || {}).forEach((k) => { topf[k] = (topf[k] || 0) + l.byEvent[k]; });
    });
    return { total: z(l1 && l1.total) + z(l2 && l2.total), byEvent: topf };
  };
  return {
    yesterday: paar(a.yesterday, b.yesterday),
    dayBefore: paar(a.dayBefore, b.dayBefore),
    week: zeitraum(a.week, b.week),
    month: zeitraum(a.month, b.month),
    channels: listeAddieren(a.channels, b.channels),
    topPages: listeAddieren(a.topPages, b.topPages),
    leads7: leadsAddieren(a.leads7, b.leads7),
    leads28: leadsAddieren(a.leads28, b.leads28),
  };
}

/* Ein kompletter Satz Website-Abschnitte fuer eine Datenquelle.
 * suchzeile: die Google-Suche-Karte gibt es nur fuer Meier - Badwerk hat eine
 * eigene Search-Console-Property, die noch nicht angebunden ist. */
/* Badwerk ist nur dann umschaltbar, wenn die Zahlen wirklich da sind. Fehlen
 * sie (das Dienstkonto braucht Leserechte in der Badwerk-Property), erscheint
 * gar keine Leiste - und der Reiter sieht aus wie bisher, nur mit Hinweis. */
function markenLeiste() {
  if (!bw || !bw.ga4) {
    // bw ist hier absichtlich null - die Begruendung steht trotzdem in
    // d.badwerk, und genau die soll der Nutzer lesen.
    const roh = d.badwerk || {};
    const grund = String(roh.note || '').replace(/GA4-Fehler.*/s, '').trim();
    return `<div class="note"><b>Badwerk ist noch nicht dabei.</b> ${grund}
      Sobald <code>dashboard-reader@meier-marketing-dashboard.iam.gserviceaccount.com</code>
      in der Badwerk-Property (${GA4_BADWERK_ID}) als <b>Betrachter</b> eingetragen ist,
      erscheint hier eine Leiste zum Umschalten zwischen Meier, Badwerk und beiden zusammen.</div>`;
  }
  return `<div class="markenwahl" role="group" aria-label="Marke wählen">
    <span class="gleiter still" aria-hidden="true"></span>
    <button class="mbtn gewaehlt" data-marke="meier" type="button">Meier</button>
    <button class="mbtn" data-marke="badwerk" type="button">Badwerk</button>
    <button class="mbtn" data-marke="beide" type="button">Beide zusammen</button>
  </div>`;
}

/* Der Suchzahlen-Abschnitt, frueher fest an meier-shk.com geklebt. Seit Badwerk
 * eine eigene Search-Console-Property hat, wird er JE MARKE gebaut: sonst stuenden
 * unter dem Badwerk-Reiter die Zahlen von Meier. Summiert wird NICHT - eine
 * addierte Durchschnittsposition waere eine Zahl, die es nicht gibt. */
function suchBlock(s, domain, zeitraum) {
  if (!s) {
    return `
  <h2><span class="em"></span>Google-Suche (Sichtbarkeit)</h2>
  <div class="card pending"><p style="margin:0">Für ${domain} ist die Search Console noch nicht angebunden.</p></div>`;
  }
  const namensHinweis = domain === 'meier-shk.com'
    ? '<div class="note"><b>Wichtig zu verstehen:</b> Die meisten Klicks kommen über deinen <b>Namen</b> („Stefan Meier", „Meier Eichstetten"). Das ist top für Bekanntheit, heißt aber: Bei allgemeinen Suchen wie „Bad sanieren" oder „Wärmepumpe" wirst du noch selten gefunden. Genau da setzen die neuen Google-Ads-Kampagnen an — und langfristig die Suchmaschinen-Optimierung.</div>'
    : '<div class="note"><b>Kurz erklärt:</b> „Anzeigen" heißt, die Seite stand in der Google-Trefferliste — gesehen hat sie deshalb noch niemand zwingend. Eine Ø-Position jenseits der 20 bedeutet: zweite Trefferseite oder weiter hinten, dort wird praktisch nie geklickt.</div>';
  return `
  <h2><span class="em"></span>Google-Suche (Sichtbarkeit) <span class="muted" style="font-weight:400;font-size:.85rem">${domain} · ${zeitraum}</span></h2>
  <div class="grid">
    ${kpi({ name:'auge', farbe:'gold', label:'Impressionen', wert:nf(s.last28.impressions),
      trend:trendBadge(s.last28.impressions, s.prev28.impressions),
      expl:'So oft wurdest du in Google angezeigt.' })}
    ${kpi({ name:'zeiger', farbe:'gruen', label:'Klicks', wert:nf(s.last28.clicks),
      trend:trendBadge(s.last28.clicks, s.prev28.clicks),
      expl:'So oft wurde auf dich geklickt.' })}
    ${kpi({ name:'pfeil', farbe:'tephrit', label:'Klickrate (CTR)', wert:pf1(s.last28.ctr * 100) + ' %',
      trend:trendBadge(s.last28.ctr, s.prev28.ctr),
      expl:'Von 100 Anzeigen bei Google, wie viele klicken.' })}
    ${kpi({ name:'ziel', farbe:'messing', label:'Ø Position', wert:pf1(s.last28.position),
      trend:trendBadge(s.last28.position, s.prev28.position, false),
      expl:'Deine Platzierung (1 = ganz oben). Kleiner ist besser.' })}
  </div>

  <h2 style="margin-top:22px"><span class="em"></span>Top-Suchbegriffe</h2>
  <div class="card">
    <table><thead><tr><th>Suchbegriff bei Google</th><th class="num">Klicks</th><th class="num">Anzeigen</th><th class="num">Ø Pos.</th></tr></thead>
    <tbody>${queryRows(s)}</tbody></table>
  </div>
  ${namensHinweis}`;
}

function websiteBlock(q, suchzeile) {
  const vis7 = q.week.current.totalUsers, vis7p = q.week.previous.totalUsers;
  const visY = q.yesterday.totalUsers, visYp = q.dayBefore.totalUsers;
  const l28 = q.leads28.total, l7 = q.leads7.total;

  return `
  <h2><span class="em"></span>Auf einen Blick</h2>
  <div class="grid">
    ${kpiHaupt({ name:'anfrage', label:'Anfragen · letzte 28 Tage', wert:nf(l28),
      expl:'Angebote, Terminbuchungen &amp; Kontakt-Klicks zusammen. ' + nf(l7) + ' davon in den letzten 7 Tagen.' })}
    ${kpi({ name:'menschen', farbe:'gold', label:'Besucher · letzte 7 Tage', wert:nf(vis7),
      trend:trendBadge(vis7, vis7p),
      expl:'Verschiedene Menschen auf der Website. Vorwoche: ' + nf(vis7p) + '.' })}
    ${kpi({ name:'pfeil', farbe:'gruen', label:'Besucher · gestern', wert:nf(visY),
      trend:trendBadge(visY, visYp),
      expl:'Tagesaktuell. Vortag: ' + nf(visYp) + '.' })}
    ${suchzeile}
  </div>

  <h2><span class="em"></span>Website-Besucher</h2>
  <div class="periods">
    <div class="per"><div class="t">Gestern</div><div class="v">${nf(visY)}</div><div class="row2">${trendBadge(visY, visYp)}</div></div>
    <div class="per"><div class="t">Letzte 7 Tage</div><div class="v">${nf(vis7)}</div><div class="row2">${trendBadge(vis7, vis7p)}</div></div>
    <div class="per"><div class="t">Letzte 28 Tage</div><div class="v">${nf(q.month.current.totalUsers)}</div><div class="row2">${trendBadge(q.month.current.totalUsers, q.month.previous.totalUsers)}</div></div>
  </div>

  <h2><span class="em"></span>Woher kommen die Besucher? <span class="muted" style="font-weight:400;font-size:.85rem">(letzte 28 Tage, nach Sitzungen)</span></h2>
  <div class="card">
    <table><thead><tr><th>Kanal</th><th class="num">Sitzungen</th><th>Anteil</th></tr></thead>
    <tbody>${channelRows(q)}</tbody></table>
  </div>
  <div class="note"><b>Kurz erklärt:</b> „Direkt" = Leute, die deinen Namen kennen (Stammkunden, Lesezeichen). „Google-Suche (unbezahlt)" = kostenlose Treffer. „Google Ads (bezahlt)" = deine Anzeigen. Ein gesunder Mix aus allen dreien ist das Ziel.</div>

  <h2><span class="em"></span>Anfragen &amp; Kontakt-Aktionen <span class="muted" style="font-weight:400;font-size:.85rem">(7 / 28 Tage)</span></h2>
  <div class="card">
    <table><thead><tr><th>Aktion</th><th class="num">7 Tage</th><th class="num">28 Tage</th></tr></thead>
    <tbody>${leadRows(q)}</tbody></table>
  </div>`;
}

function channelRows(q) {
  const quelle = q || ga;
  const gesamt = quelle.channels.reduce((a, c) => a + c.value, 0) || 1;
  return quelle.channels.map((c) => {
    const w = Math.round((c.value / gesamt) * 100);
    return `<tr><td>${channelLabel[c.key] || c.key}</td>
      <td class="num">${nf(c.value)}</td>
      <td class="barcell"><span class="bar" style="width:${w}%"></span><span class="barpct">${w} %</span></td></tr>`;
  }).join('');
}

function leadRows(q) {
  const quelle = q || ga;
  return leadOrder.map((ev) => {
    const c = (quelle.leads28.byEvent[ev] || 0);
    const c7 = (quelle.leads7.byEvent[ev] || 0);
    const zeroNote = (c === 0 && (ev === 'telefon_click' || ev === 'mail_click'))
      ? ' <span class="hint">— zählt erst nach Cookie-Zustimmung</span>' : '';
    return `<tr><td>${leadLabel[ev] || ev}${zeroNote}</td><td class="num">${nf(c7)}</td><td class="num">${nf(c)}</td></tr>`;
  }).join('');
}

function queryRows(quelle) {
  return (quelle || sc).topQueries.slice(0, 8).map((q) =>
    `<tr><td>${q.query}</td><td class="num">${nf(q.clicks)}</td><td class="num">${nf(q.impressions)}</td><td class="num">${pf1(q.position)}</td></tr>`
  ).join('');
}

function topPageRows() {
  return ga.topPages.slice(0, 6).map((p) =>
    `<tr><td>${p.key}</td><td class="num">${nf(p.value)}</td></tr>`
  ).join('');
}

// Alle messbaren Ergebnisse - auch die, die (noch) kein Schluesselereignis sind.
// Gerade das ist die wichtige Information: nur ein Schluesselereignis kann Google Ads
// importieren und als Erfolg verbuchen.
function renderZiele() {
  const e = d.ereignisse;
  if (!e || !e.last28 || !e.last28.length) {
    return '<div class="card pending"><p style="margin:0">📌 <b>Wird ergänzt.</b> Die Ereignisliste folgt beim nächsten Lauf.</p></div>';
  }
  // Technische Ereignisse, die jede Website meldet - sie sagen nichts ueber Anfragen aus.
  const technisch = ['page_view', 'session_start', 'first_visit', 'user_engagement', 'scroll', 'click', 'form_start', 'form_submit'];
  const by7 = {};
  (e.last7 || []).forEach((x) => { by7[x.name] = x.anzahl; });

  const ergebnisse = e.last28.filter((x) => technisch.indexOf(x.name) < 0);
  const rest = e.last28.filter((x) => technisch.indexOf(x.name) >= 0);

  const zeile = (x) => `<tr>
      <td><b>${x.name}</b>${x.istSchluesselereignis ? ' <span class="chip gut">Schlüsselereignis</span>' : ''}</td>
      <td class="num">${nf(x.anzahl)}</td>
      <td class="num muted">${nf(by7[x.name] || 0)}</td>
      <td class="${x.istSchluesselereignis ? 'goodink' : 'muted'}">${x.istSchluesselereignis ? 'zählt in Google Ads' : 'wird nur gemessen'}</td>
    </tr>`;

  const ohne = ergebnisse.filter((x) => !x.istSchluesselereignis);
  const hinweis = ohne.length
    ? `<div class="note warn"><b>${ohne.length === 1 ? 'Ein Ergebnis ist' : ohne.length + ' Ergebnisse sind'} noch kein Schlüsselereignis:</b> ${ohne.map((x) => x.name).join(', ')}. Solange das so bleibt, kann Google Ads ${ohne.length === 1 ? 'es' : 'sie'} nicht als Erfolg verbuchen und steuert die Anzeigen daran vorbei.</div>`
    : '';

  return `
  <div class="card scroll">
    <table><thead><tr><th>Ergebnis</th><th class="num">28 Tage</th><th class="num">7 Tage</th><th>Bedeutung</th></tr></thead>
    <tbody>${ergebnisse.map(zeile).join('') || '<tr><td colspan="4" class="muted">In den letzten 28 Tagen wurde kein Ergebnis gemessen.</td></tr>'}</tbody></table>
  </div>
  ${hinweis}
  <details class="aufklapp"><summary>Technische Ereignisse anzeigen (${rest.length})</summary>
  <div class="card scroll" style="margin-top:10px">
    <table><thead><tr><th>Ereignis</th><th class="num">28 Tage</th><th class="num">7 Tage</th><th>Bedeutung</th></tr></thead>
    <tbody>${rest.map(zeile).join('')}</tbody></table>
  </div>
  <div class="note">Diese meldet jede Website automatisch — Seitenaufrufe, Sitzungsstarts, Scrollen. Sie sind kein Erfolg, sondern Grundrauschen.</div>
  </details>`;
}

function renderAds() {
  const a = d.ads;
  if (!a || a.status !== 'live' || !a.campaigns || !a.campaigns.length) {
    return `<div class="card pending"><p style="margin:0">📌 <b>Wird ergänzt.</b> ${(a && a.note) || 'Ads-Daten folgen.'}</p></div>`;
  }
  const t28 = a.total28, t7 = a.total7;
  const cpc = t28.clicks ? t28.cost / t28.clicks : 0;
  const cpl = t28.conv ? t28.cost / t28.conv : null;
  /* Alte Kampagnen aus frueheren Agenturzeiten ausblenden.
   * Das erweiterte Ads-Skript liefert seit dem 30.12.2026 auch Kampagnen,
   * die es im Konto noch gibt, die aber seit Jahren nichts tun ("JFM -",
   * "Q3_2024_Leads", "Leads-Search-4SEA"). Sie stehen mit lauter Nullen in
   * der Tabelle und verdecken die vier, um die es geht.
   * Die Bedingung ist bewusst eng: BEIDES muss zutreffen - kein bekannter
   * Status UND im Zeitraum kein Geld ausgegeben. Eine pausierte Kampagne
   * mit Kosten bleibt also sichtbar, und "Klima | Suche" und
   * "Badwerk | Dusche | Suche" bleiben es auch: die stehen auf Aktiv und
   * warten nur auf den Start am 1.1.2027. */
  const totOhne = (c) => (c.cost28 || 0) === 0 && (c.cost7 || 0) === 0 && (c.clicks28 || 0) === 0;
  const unbekannt = (c) => {
    const st = String(c.kampagnenstatus || '').toLowerCase();
    return st === '' || st === 'unbekannt' || st === 'entfernt' || st === 'removed';
  };
  const camps = a.campaigns
    .filter((c) => !(unbekannt(c) && totOhne(c)))
    .sort((x, y) => y.cost28 - x.cost28);
  const versteckt = a.campaigns.length - camps.length;
  // Marke aus demselben Zuordnungs-Regelwerk wie das Budget, damit beide Tabs
  // dieselbe Kampagne nie unterschiedlich einsortieren.
  // Ohne Plan (Secret fehlt) bleibt die Marken-Kennzeichnung einfach leer -
  // die Kampagnentabelle selbst funktioniert weiter.
  const geladen = ladePlan();
  const planPosten = geladen ? geladen.posten : [];
  const markeVon = (name) => {
    const id = ordneZu(name, 'Google', planPosten);
    const p = planPosten.find((x) => x.id === id);
    return p ? p.marke : '';
  };
  const rows = camps.map((c) => {
    const ccpc = c.clicks28 ? c.cost28 / c.clicks28 : 0;
    const ccpl = c.conv28 ? c.cost28 / c.conv28 : null;
    const marke = markeVon(c.name);
    const st = c.kampagnenstatus || '';
    const stChip = st && st !== 'Aktiv' ? ` <span class="chip ruht">${st}</span>` : '';
    return `<tr class="${st && st !== 'Aktiv' ? 'ruhend' : ''}">
      <td>${c.name}${marke === 'Badwerk' ? ' <span class="chip">Badwerk</span>' : ''}${stChip}</td>
      <td class="num">${nf(c.clicks28)}</td>
      <td class="num">${eur(c.cost28)}</td>
      <td class="num">${eur(ccpc)}</td>
      <td class="num"><b>${pf1(c.conv28)}</b></td>
      <td class="num muted">${ccpl ? eur(ccpl) : '–'}</td>
    </tr>`;
  }).join('');
  return `
  <div class="grid">
    ${kpiHaupt({ name:'ziel', label:'Anfragen über Ads · 28 Tage', wert:convf(t28.conv),
      expl: cpl ? ('Im Schnitt ' + eur(cpl) + ' pro Anfrage.') : 'In diesem Zeitraum keine gemessen.' })}
    ${kpi({ name:'zeiger', farbe:'gold', label:'Klicks · letzte 28 Tage', wert:nf(t28.clicks),
      expl:'Klicks auf deine Anzeigen. ' + nf(t7.clicks) + ' in den letzten 7 Tagen.' })}
    ${kpi({ name:'geld', farbe:'tephrit', label:'Kosten · letzte 28 Tage', wert:eur(t28.cost),
      expl:'Ausgaben für Anzeigen. ' + eur(t7.cost) + ' in den letzten 7 Tagen.' })}
    ${kpi({ name:'pfeil', farbe:'messing', label:'Ø Kosten pro Klick', wert:eur(cpc),
      expl:'Was dich ein Klick im Schnitt kostet.' })}
  </div>
  <h2 style="margin-top:22px"><span class="em"></span>Kampagnen im Detail <span class="muted" style="font-weight:400;font-size:.85rem">(letzte 28 Tage)</span></h2>
  <div class="card scroll">
    <table><thead><tr><th>Kampagne</th><th class="num">Klicks</th><th class="num">Kosten</th><th class="num">Ø/Klick</th><th class="num">Anfragen</th><th class="num">Ø/Anfrage</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>
  <div class="note">Hier stehen die Kampagnen, die laufen oder im Zeitraum Geld gekostet haben — pausierte und beendete grau und mit Vermerk, damit nichts unbemerkt stillsteht.${
    versteckt > 0
      ? ` Nicht aufgeführt: ${versteckt} alte Kampagne${versteckt === 1 ? '' : 'n'} aus früheren Jahren ohne Status und ohne Kosten.`
      : ''
  } Das <b>Conversion-Tracking läuft seit 08.09.2026</b> — Anfragen werden seitdem gemessen, die Zahl ist aber noch klein und taugt für sich genommen nicht als Urteil über eine Kampagne. Stand der Ads-Zahlen: ${a.stand}.</div>`;
}


function renderMeta() {
  const m = d.meta;
  if (!m || m.status !== 'live') {
    return `<div class="card pending"><p style="margin:0">📌 <b>Wird ergänzt.</b> ${(m && m.note) || 'Meta-Daten folgen.'}</p></div>`;
  }
  if (!m.adsets || !m.adsets.length) {
    return `<div class="card pending"><p style="margin:0">📌 <b>Noch keine Auslieferung.</b> Der Zugriff steht, aber im Zeitraum wurde keine Anzeige ausgespielt.</p></div>`;
  }
  const t30 = m.total30, t7 = m.total7, th = m.totalToday || {};
  const cpv = t30.pageViews ? t30.spend / t30.pageViews : 0;
  // "Heute" nur zeigen, wenn heute wirklich etwas lief - sonst steht ueberall eine 0
  // und der Eindruck entsteht, es sei etwas kaputt.
  const heuteAktiv = (th.impressions || 0) > 0 || (th.spend || 0) > 0;
  const heute = (wert) => heuteAktiv ? `<div class="row2"><span class="muted" style="font-size:.8rem">heute: <b>${wert}</b></span></div>` : '';
  const rows = m.adsets.map((a) => {
    const c = a.pageViews ? a.spend / a.pageViews : 0;
    const label = a.adset
      ? `${a.adset}${a.campaign ? `<br><span class="muted" style="font-size:.78rem">${a.campaign}</span>` : ''}`
      : (a.campaign || '—');
    return `<tr><td>${label}</td><td class="num">${nf(a.reach)}</td><td class="num">${nf(a.impressions)}</td><td class="num">${pf1(a.frequency)}</td><td class="num">${nf(a.pageViews)}${a.pageViewsToday ? `<br><span class="muted" style="font-size:.78rem">heute ${nf(a.pageViewsToday)}</span>` : ''}</td><td class="num">${eur(a.spend)}${a.spendToday ? `<br><span class="muted" style="font-size:.78rem">heute ${eur(a.spendToday)}</span>` : ''}</td><td class="num">${c ? eur(c) : '—'}</td></tr>`;
  }).join('');
  // Frequenz ueber 3 heisst in einem so kleinen Gebiet: dieselben Leute sehen die Anzeige zu oft.
  const maxFreq = m.adsets.reduce((s, a) => Math.max(s, a.frequency || 0), 0);
  const freqHint = maxFreq >= 3
    ? `<br><b>Achtung Ermüdung:</b> Eine Anzeigengruppe kommt auf eine Häufigkeit von ${pf1(maxFreq)}. In einem kleinen Gebiet sehen dieselben Menschen die Anzeige dann oft — die Wirkung lässt nach.`
    : '';
  return `
  <div class="grid">
    ${kpiHaupt({ name:'seite', label:'Seitenaufrufe · 30 Tage', wert:nf(t30.pageViews),
      expl:'So oft wurde die verlinkte Seite wirklich geöffnet. ' + nf(t7.pageViews) + ' in den letzten 7 Tagen.' })}
    ${kpi({ name:'auge', farbe:'gold', label:'Erreichte Menschen · 30 Tage', wert:nf(t30.reach),
      expl:'Verschiedene Personen, die die Anzeige gesehen haben. ' + nf(t7.reach) + ' in den letzten 7 Tagen.' })}
    ${kpi({ name:'geld', farbe:'tephrit', label:'Kosten · 30 Tage', wert:eur(t30.spend),
      expl:'Ausgaben bei Facebook und Instagram. ' + eur(t7.spend) + ' in den letzten 7 Tagen.' })}
    ${kpi({ name:'pfeil', farbe:'messing', label:'Ø Kosten pro Seitenaufruf', wert:cpv ? eur(cpv) : '—',
      expl:'Was ein geöffneter Seitenaufruf im Schnitt kostet.' })}
  </div>
  <h2 style="margin-top:22px"><span class="em"></span>Anzeigengruppen im Detail <span class="muted" style="font-weight:400;font-size:.85rem">(letzte 30 Tage)</span></h2>
  <div class="card scroll">
    <table><thead><tr><th>Anzeigengruppe</th><th class="num">Erreicht</th><th class="num">Eingeblendet</th><th class="num">Häufigkeit</th><th class="num">Seitenaufrufe</th><th class="num">Kosten</th><th class="num">Ø/Aufruf</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>
  <div class="note"><b>Kurz erklärt:</b> „Erreicht" sind verschiedene Menschen, „Eingeblendet" zählt jede Einblendung — dieselbe Person mehrfach. „Häufigkeit" ist beides geteilt: wie oft ein Mensch die Anzeige im Schnitt gesehen hat.${freqHint}<br><b>Warum „30 Tage" den heutigen Tag nicht enthält:</b> Meta rechnet Zeiträume bis gestern ab. Eine Kampagne, die heute startet, taucht in der 30-Tage-Spalte erst morgen auf — deshalb steht der heutige Stand zusätzlich darunter.<br><b>Seitenaufrufe bei 0?</b> Dann verfolgt die laufende Kampagne ein anderes Ziel — etwa Bewerbungen oder Nachrichten statt Klicks auf eine Webseite. Reichweite und Kosten stimmen trotzdem.<br><b>Warum Meta und Google Analytics hier abweichen:</b> Meta zählt jeden Klick selbst, Analytics erst nach Zustimmung zum Cookie-Banner. Die Analytics-Zahl liegt darum systematisch niedriger. Beides ist richtig, es wird nur Unterschiedliches gezählt.</div>`;
}

let html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" type="image/svg+xml" href="stax-icon.svg">
<link rel="manifest" href="stax-manifest.webmanifest">
<meta name="apple-mobile-web-app-title" content="STAX">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#2f2f2f">
<link rel="apple-touch-icon" href="stax-icon-vollflaechig.svg">
<script>(function(){try{var t=localStorage.getItem('meier-theme')||'light';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();</script>
<title>STAX &middot; Meier Sanitär</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:opsz,wght@6..72,500;6..72,600&family=Roboto:wght@400;500;700&display=swap">
<style>
  /* ===================== Meier-CI =====================
     Kalkweiss #fbfaf7 - Sand #f4f1eb - Anthrazit #2b2620 - Gold #dcad61
     Messing #8a6424 (Gold in lesbar) - Tephrit #3d4744 - Rebgruen #3b6e45
     Wichtige CI-Regel: GOLD NIE ALS TEXT AUF HELL - dafuer ist Messing da.
     Gold darf Flaeche, Linie und Zahl auf Dunkel sein. Das Petrol/Teal von
     frueher gehoert zu Badwerk und ist hier bewusst raus. */
  :root{
    --bg:#f2efe9; --card:#fbfaf7; --ink:#2b2620; --muted:#6f6659; --line:#e3ddd2;
    --primary:#8a6424; --primary-soft:#f4f1eb; --heat:#b45309;
    --gold:#dcad61; --sand:#f4f1eb; --tephrit:#3d4744; --rebgruen:#3b6e45;
    --weinlaub:#a9c99a; --blatt:#e8f0e3;
    --dunkel:#2b2620; --dunkel-ink:#fbfaf7;
    /* Feld hinter dem aktiven Reiter: hell genug, um sich vom dunklen Grund
       abzuheben, zu leise, um mit dem Gold des Textes zu streiten. */
    --gleiter:rgba(251,250,247,.13); --gleiter-hell:rgba(43,38,32,.07);
    --green:#3b6e45; --amber:#8a6424; --red:#a33434; --gut-soft:#e8f0e3;
    --green-bg:#e8f0e3; --amber-bg:#f7eedd; --red-bg:#f6e4e2;
    --shadow:0 1px 2px rgba(43,38,32,.05),0 6px 20px rgba(43,38,32,.06);
    --shadow-hoch:0 3px 6px rgba(43,38,32,.07),0 16px 34px rgba(43,38,32,.11);
    --line-stark:#d2c9ba; --ink-weich:#6f6659;
    --primary-schatten:rgba(138,100,36,.22); --puls:rgba(59,110,69,.28);
    --kopf-schein:rgba(220,173,97,.16);
  }
  @media (prefers-color-scheme:dark){:root:not([data-theme=light]){
    --bg:#201c18; --card:#2b2620; --ink:#f2efe9; --muted:#a9a093; --line:#3d362e;
    --primary:#dcad61; --primary-soft:#352e26; --heat:#e0a060;
    --gold:#dcad61; --sand:#352e26; --tephrit:#3d4744; --rebgruen:#a9c99a;
    --weinlaub:#a9c99a; --blatt:#263021;
    --dunkel:#191612; --dunkel-ink:#fbfaf7;
    --gleiter:rgba(251,250,247,.15); --gleiter-hell:rgba(251,250,247,.09);
    /* Auf dunklem Grund traegt Messing nicht - dort steht Gold. */
    --frisch-grund:rgba(220,173,97,.10);
    --frisch-marke:rgba(220,173,97,.18);
    --frisch-text:var(--gold);
    --green:#a9c99a; --amber:#dcad61; --red:#e08b84; --gut-soft:#263021;
    --green-bg:#263021; --amber-bg:#352e26; --red-bg:#38211f;
    --shadow:0 1px 2px rgba(0,0,0,.3),0 6px 20px rgba(0,0,0,.35);
    --shadow-hoch:0 2px 6px rgba(0,0,0,.38),0 14px 34px rgba(0,0,0,.45);
    --line-stark:#4d443a; --ink-weich:#a9a093;
    --primary-schatten:rgba(220,173,97,.26); --puls:rgba(169,201,154,.28);
    --kopf-schein:rgba(220,173,97,.10);
  }}
  :root[data-theme=dark]{
    --frisch-grund:rgba(220,173,97,.10);
    --frisch-marke:rgba(220,173,97,.18);
    --frisch-text:var(--gold);
    --bg:#201c18; --card:#2b2620; --ink:#f2efe9; --muted:#a9a093; --line:#3d362e;
    --primary:#dcad61; --primary-soft:#352e26; --heat:#e0a060;
    --gold:#dcad61; --sand:#352e26; --tephrit:#3d4744; --rebgruen:#a9c99a;
    --weinlaub:#a9c99a; --blatt:#263021;
    --dunkel:#191612; --dunkel-ink:#fbfaf7;
    --green:#a9c99a; --amber:#dcad61; --red:#e08b84; --gut-soft:#263021;
    --green-bg:#263021; --amber-bg:#352e26; --red-bg:#38211f;
    --shadow:0 1px 2px rgba(0,0,0,.3),0 6px 20px rgba(0,0,0,.35);
    --shadow-hoch:0 2px 6px rgba(0,0,0,.38),0 14px 34px rgba(0,0,0,.45);
    --line-stark:#4d443a; --ink-weich:#a9a093;
    --primary-schatten:rgba(220,173,97,.26); --puls:rgba(169,201,154,.28);
    --kopf-schein:rgba(220,173,97,.10);
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
    font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5;
    font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
  /* Das seitliche Polster des Inhalts ist jetzt eine gemeinsame Groesse:
     Die untere Leiste richtet ihre Knoepfe danach aus, damit der aktive
     Knopf genau unter der linken Kante der Kacheln beginnt. */
  :root{--seite:20px;
    --frisch-grund:rgba(220,173,97,.09);
    --frisch-marke:rgba(138,100,36,.14);
    --frisch-text:var(--primary)}
  .wrap{max-width:1000px;margin:0 auto;padding:28px var(--seite) 64px}
  header.top{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:6px}
  h1{font-size:1.6rem;margin:0;letter-spacing:-.025em;font-weight:700}
  .themebtn{background:var(--card);border:1px solid var(--line);color:var(--ink);border-radius:20px;padding:6px 13px;font-size:.82rem;cursor:pointer;font-family:inherit;white-space:nowrap}
  .themebtn:hover{border-color:var(--primary)}
  .sub{color:var(--muted);font-size:.9rem;margin:0 0 4px}
  .sub b{color:var(--ink)}
  h2{font-size:1.06rem;margin:34px 0 12px;display:flex;align-items:center;gap:9px}
  h2 .em{width:5px;height:20px;border-radius:3px;background:var(--primary);display:inline-block}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px}
  /* Das seitliche Polster steht als Variable, weil der Scrollrahmen der
     Tabellen sich genau darauf beziehen muss. Stand es an beiden Stellen
     als feste Zahl, ragte die Tabelle am Handy ueber die Karte hinaus: dort
     ist das Polster schmaler, der Rahmen zog aber weiter nach aussen. */
  .card{--polster:17px;
    background:var(--card);border:1px solid var(--line);border-radius:14px;
    padding:16px var(--polster);box-shadow:var(--shadow)}
  .kpi .label{font-size:.73rem;color:var(--muted);display:flex;align-items:center;gap:7px;
    margin-bottom:6px;font-weight:600;letter-spacing:.045em;text-transform:uppercase}
  .kpi .big{font-size:2.05rem;font-weight:700;letter-spacing:-.03em;line-height:1.05}
  .kpi .row2{display:flex;align-items:center;gap:8px;margin-top:6px;flex-wrap:wrap}
  .kpi .expl{font-size:.8rem;color:var(--muted);margin-top:9px}
  .dot{width:11px;height:11px;border-radius:50%;display:inline-block;flex:none}
  .dot-green{background:var(--green)} .dot-amber{background:var(--amber)} .dot-red{background:var(--red)}
  .tr{font-size:.78rem;font-weight:600;padding:2px 7px;border-radius:20px;white-space:nowrap}
  .tr-up{color:var(--green);background:var(--green-bg)}
  .tr-down{color:var(--red);background:var(--red-bg)}
  .tr-flat{color:var(--muted);background:var(--line)}
  .muted{color:var(--muted)}
  /* Der Scrollrahmen um jede Tabelle.
     Warum nicht die Karte selbst scrollen lassen: Ihr seitliches Polster
     gehoert zum scrollenden Bereich. Die haftende Spalte klebt am Rand des
     Inhalts, und durch das Polster daneben sah man die durchlaufenden Zahlen
     vorbeiziehen - "27", "16", Reste der Klickspalte. Der Rahmen zieht sich
     darum ueber das Polster hinaus bis an die Kante der Karte; den Abstand
     uebernehmen die Randzellen. */
  /* ---- Print-Rechnungen eintragen ---- */
  .print-karte{margin-top:16px}
  .print-titel{margin:0 0 4px;font-size:1.05rem;font-weight:600;letter-spacing:-.01em}
  .print-tor{padding:12px 0 2px}
  .print-tor p{margin:0 0 10px;color:var(--muted);font-size:.9rem;line-height:1.5}
  .print-tor form{display:flex;gap:8px;flex-wrap:wrap}
  .print-tor input{flex:1 1 200px;min-width:0;padding:10px 12px;
    border:1px solid var(--line);border-radius:9px;background:var(--bg);
    color:var(--ink);font:inherit;font-size:.95rem}
  .print-klein{font-size:.82rem;color:var(--muted);margin:10px 0 0;line-height:1.5}
  .print-klein.schlecht{color:var(--red)}
  .print-form{margin:12px 0 4px}
  .print-felder{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
  .print-felder label{display:flex;flex-direction:column;gap:5px;
    font-size:.8rem;font-weight:600;color:var(--muted);letter-spacing:.01em}
  .print-felder label.breit{grid-column:1/-1}
  .print-felder input{padding:9px 11px;border:1px solid var(--line);border-radius:9px;
    background:var(--bg);color:var(--ink);font:inherit;font-size:.95rem;font-weight:400;
    min-width:0;width:100%;box-sizing:border-box}
  .print-felder input:focus-visible,.print-tor input:focus-visible{
    outline:2px solid var(--primary);outline-offset:1px;border-color:transparent}
  .print-zeile-knoepfe{display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap}
  .print-meldung{font-size:.86rem;color:var(--muted);line-height:1.4}
  .print-meldung.gut{color:var(--green)}
  .print-meldung.schlecht{color:var(--red)}
  .pbtn{appearance:none;background:none;border:1px solid var(--line);
    border-radius:8px;padding:6px 11px;font:inherit;font-size:.82rem;font-weight:500;
    color:var(--ink);cursor:pointer;white-space:nowrap}
  .pbtn:hover{border-color:var(--primary);color:var(--primary)}
  .pbtn-weg:hover{border-color:var(--red);color:var(--red)}
  .pbtn[data-sicher=ja]{border-color:var(--red);color:var(--red);font-weight:600}
  .pbtn:disabled{opacity:.55;cursor:default}
  .print-karte tr.frisch td{background:var(--frisch-grund)}
  .merkmal{display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;
    background:var(--frisch-marke);color:var(--frisch-text);
    font-size:.7rem;font-weight:600;letter-spacing:.01em;white-space:nowrap}
  .print-fuss{margin-top:12px;padding-top:10px;border-top:1px solid var(--line)}
  /* Diese Tabelle wird erst im Browser erzeugt und sitzt mitten in der Karte,
     nicht an deren Unterkante. Darum zieht sie sich nicht wie die gebauten
     Tabellen über das Polster hinaus, sondern bleibt bündig im Inhalt - sonst
     klebt die erste Spalte an der Kartenkante statt am Text darüber. */
  .print-karte .tscroll{margin-left:0;margin-right:0;
    border:1px solid var(--line);border-radius:10px;margin-top:12px}
  .print-karte .tscroll th:first-child,
  .print-karte .tscroll td:first-child{padding-left:10px}
  .print-karte .tscroll th:last-child,
  .print-karte .tscroll td:last-child{padding-right:10px}
  .print-karte .tscroll tr:last-child td{border-bottom:0}
  /* "500,00 €" darf nicht zwischen Zahl und Zeichen umbrechen. */
  .print-karte td.r,.print-karte th.r{text-align:right;white-space:nowrap;
    font-variant-numeric:tabular-nums}
  .nowrap{white-space:nowrap}
  @media (max-width:560px){
    .print-felder{grid-template-columns:1fr}
    .print-karte .pbtn{padding:7px 10px}
  }

  .tscroll{overflow-x:auto;margin:0 calc(-1 * var(--polster));padding:0;
    -webkit-overflow-scrolling:touch}
  .tscroll > table{min-width:100%}
  .tscroll th:first-child,.tscroll td:first-child{padding-left:var(--polster)}
  .tscroll th:last-child,.tscroll td:last-child{padding-right:var(--polster)}
  /* Steht die Tabelle zuunterst in der Karte, nimmt der Rahmen deren runde
     Ecken mit. overflow-x:auto schneidet dafuer schon ab - ein eigenes
     overflow:hidden auf der Karte waere hier schaedlich, es wuerde die
     haftende erste Spalte aushebeln. */
  .card > .tscroll:last-child{margin-bottom:-16px;
    border-bottom-left-radius:7px;border-bottom-right-radius:7px}
  @media (max-width:560px){
    .card > .tscroll:last-child{margin-bottom:-14px}
  }

  /* ---- Tabellen: die erste Spalte bleibt beim Schieben stehen ----
     Sonst weiss man am Handy nach zwei Fingerbreiten nicht mehr, ob die Zahl
     zur Waermepumpe oder zum Bad gehoert, oder in welchem Monat man ist.
     Zwei Dinge sind dafuer noetig:
     - border-collapse MUSS separate sein. Bei collapse gehoeren die Raender
       der Tabelle, nicht den Zellen, und Safari laesst die haftende Spalte
       dann beim Schieben mitwandern. Die Trennlinien macht darum jede Zelle
       selbst (border-bottom bleibt, der Rest faellt weg).
     - Die haftende Spalte braucht einen DECKENDEN Hintergrund, sonst scheinen
       die durchlaufenden Zahlen hindurch. --card ist genau der Kartengrund,
       auf dem die Tabelle liegt, in Hell wie in Dunkel. */
  table{width:100%;border-collapse:separate;border-spacing:0;font-size:.9rem;min-width:420px}
  th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line)}
  th:first-child,td:first-child{position:sticky;left:0;z-index:2;
    background:var(--card)}
  /* Die feine Kante nach rechts sagt "dahinter geht es weiter" - darum nur
     dort, wo es das auch tut. Die Klasse setzt stax-tabellen.js. */
  .tscroll.schiebbar th:first-child,
  .tscroll.schiebbar td:first-child{box-shadow:1px 0 0 var(--line)}
  thead th:first-child{z-index:3}
  /* Am Handy teilt die Tabelle die Breite nach Inhalt zu - und quetscht die
     erste Spalte dabei so weit zusammen, dass "Waermepumpe" zu "Waerm epump
     e" zerfaellt. Darum eine Untergrenze in Pixeln UND eine Obergrenze in
     vw: breit genug fuer ein Wort wie "Waermepumpe", schmal genug, dass
     zwei Zahlenspalten danebenpassen.
     overflow-wrap:break-word statt anywhere - break-word trennt nur, wenn
     ein Wort sonst gar nicht passt, anywhere zerhackt schon vorher. */
  @media (max-width:560px){
    th:first-child,td:first-child{min-width:122px;max-width:42vw;
      white-space:normal;overflow-wrap:break-word;hyphens:auto}
  }
  th{font-size:.74rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
  tr:last-child td{border-bottom:none}
  .barcell{width:34%}
  .bar{display:inline-block;height:9px;border-radius:5px;background:var(--primary);vertical-align:middle;min-width:2px}
  .barpct{font-size:.78rem;color:var(--muted);margin-left:8px}
  .hint{font-size:.8rem;color:var(--amber)}
  .note{background:var(--primary-soft);border:1px solid var(--line);border-radius:8px;padding:13px 15px;font-size:.88rem;margin-top:14px}
  .note b{color:var(--primary)}
  .periods{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
  .per{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:13px 15px;box-shadow:var(--shadow)}
  .per .t{font-size:.8rem;color:var(--muted)} .per .v{font-size:1.5rem;font-weight:700} .per .row2{margin-top:5px}
  .pending{opacity:.75;font-style:italic}
  .gloss dt{font-weight:600;margin-top:10px} .gloss dd{margin:2px 0 0;color:var(--muted);font-size:.9rem}
  footer{margin-top:40px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:.82rem}
  .legend{display:flex;gap:16px;flex-wrap:wrap;font-size:.8rem;color:var(--muted);margin-top:8px}
  .legend span{display:flex;align-items:center;gap:6px}
  @media (max-width:600px){
    :root{--seite:13px}
    .wrap{padding:18px var(--seite) 48px}
    h1{font-size:1.32rem}
    .sub{font-size:.84rem}
    h2{font-size:1rem;margin:28px 0 10px}
    .kpi .big{font-size:1.75rem}
    .per .v{font-size:1.35rem}
    .card{--polster:13px;padding:14px var(--polster)}
    th,td{padding:8px 8px}
    .barcell{width:26%}
    .legend{gap:10px 14px}
  }

  /* ---- Reiter ---- */
  /* Reiter als Segmentschalter - eine zusammenhaengende Leiste statt loser Knoepfe */
  .pane[hidden]{display:none}

  /* ---- Budget ---- */
  .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
  .grid3{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px;margin-top:14px}
  .budget-head .label{font-size:.82rem;color:var(--muted);margin-bottom:4px}
  .budget-head .big{font-size:2.1rem;font-weight:700;letter-spacing:-.02em;line-height:1.1}
  .budget-head .expl{font-size:.8rem;color:var(--muted);margin-top:4px}
  .bh-top{display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap}
  .bh-rest{text-align:right}
  .warnink{color:var(--red)} .goodink{color:var(--green)}
  .jahrbar{height:10px;border-radius:999px;background:var(--line);overflow:hidden;margin:16px 0 0}
  .jahrbar-fill{height:100%;background:var(--primary);border-radius:999px;transition:width .4s}
  /* Ohne Akzentlinie links - der Nutzer will keine farbigen Striche.
     Die Lage-Klassen bleiben, damit der Code sie weiter setzen darf; sie
     faerben jetzt nichts mehr. */
  .lage{margin:14px 0 0;font-size:.92rem}
  .note.warn{background:var(--amber-bg);border-color:var(--amber)}
  .kanalkopf{font-weight:700;font-size:.95rem;margin-bottom:8px;color:var(--primary)}
  .tiny{font-size:.75rem}
  .chip{display:inline-block;font-size:.68rem;font-weight:600;padding:1px 7px;border-radius:999px;
    background:var(--primary-soft);color:var(--primary);vertical-align:1px}
  .budget-monate tr.jetzt{background:var(--primary-soft)}
  .budget-monate .mname{white-space:nowrap;font-weight:600}
  .budget-monate,.budget-posten{min-width:460px}
  .bcell{width:42%;min-width:120px}
  .bbar{position:relative;height:16px;border-radius:5px;background:var(--bg);overflow:hidden}
  .bbar-plan{position:absolute;inset:0 auto 0 0;background:var(--line);border-radius:5px}
  .bbar-ist{position:absolute;inset:0 auto 0 0;border-radius:5px;background:var(--primary)}
  .bbar-ist.green{background:var(--green)}
  .bbar-ist.amber{background:var(--amber)}
  .bbar-ist.red{background:var(--red)}
  .bbar-ist.kommt{background:transparent}
  @media (max-width:560px){
    .bh-rest{text-align:left}
  }

  /* ---- Schloss ---- */
  .schloss{text-align:center;padding:34px 22px}
  .schloss-ikon{font-size:2.2rem;line-height:1;margin-bottom:10px;opacity:.85}
  .schloss h3{margin:0 0 6px;font-size:1.15rem}
  .schloss p{margin:0 auto 18px;max-width:46ch;font-size:.9rem}
  #schlossForm{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;align-items:center}
  #budgetPass{font:inherit;padding:10px 13px;border:1px solid var(--line);border-radius:10px;
    background:var(--bg);color:var(--ink);min-width:200px}
  #budgetPass:focus{outline:2px solid var(--primary);outline-offset:1px;border-color:var(--primary)}
  .knopf{font:inherit;font-weight:600;padding:10px 18px;border:0;border-radius:10px;
    background:var(--primary);color:#fff;cursor:pointer}
  .knopf:hover{filter:brightness(1.08)}
  .knopf.still{background:transparent;color:var(--muted);border:1px solid var(--line);font-weight:500;padding:7px 13px}
  .knopf.still:hover{color:var(--ink);background:var(--primary-soft)}
  .merken{flex-basis:100%;font-size:.8rem;color:var(--muted);margin-top:4px}
  .merken input{vertical-align:-1px;margin-right:4px}
  /* Das PIN-Feld bekommt gesperrte Ziffern und eine Mindesthoehe fuer den
     Daumen - es wird vor allem auf dem Handy benutzt. */
  #budgetPass{letter-spacing:.22em;text-align:center;min-height:46px;max-width:100%}
  #budgetPass::placeholder{letter-spacing:normal;text-align:center}
  .schloss p.klein{font-size:.8rem;margin:14px auto 0;max-width:40ch;opacity:.85}
  @media (max-width:620px){
    .schloss{padding:26px 16px}
    #budgetPass{min-width:0;width:100%;flex:1 1 140px}
    .knopf{min-height:46px}
  }
  .fehler{color:var(--red);font-size:.88rem;margin:14px 0 0 !important}

  /* ---- Filterleiste ---- */
  .filterleiste{display:flex;gap:16px;align-items:flex-end;flex-wrap:wrap;
    background:var(--card);border:1px solid var(--line);border-radius:14px;
    padding:13px 16px;margin-bottom:14px;box-shadow:var(--shadow)}
  .fl-feld{display:flex;flex-direction:column;gap:5px}
  .fl-feld>span{font-size:.72rem;font-weight:600;letter-spacing:.04em;
    text-transform:uppercase;color:var(--muted)}
  .fl-feld select{font:inherit;padding:8px 11px;border:1px solid var(--line);border-radius:9px;
    background:var(--bg);color:var(--ink);min-width:172px}
  .fl-feld select:focus{outline:2px solid var(--primary);outline-offset:1px}
  .haken{display:flex;gap:14px;padding:8px 0 7px}
  .haken label{font-size:.9rem;cursor:pointer;white-space:nowrap}
  .haken input{vertical-align:-2px;margin-right:5px;accent-color:var(--primary)}
  .filterleiste .knopf.still{margin-left:auto}

  .kanalsumme{float:right;font-weight:500;font-size:.82rem;color:var(--muted)}
  .budget-monate tbody tr{cursor:pointer}
  .budget-monate tbody tr:hover{background:var(--primary-soft)}
  .budget-monate tbody tr.gewaehlt{background:var(--primary-soft);
    box-shadow:inset 3px 0 0 var(--primary)}
  .note ul{margin:6px 0 0;padding-left:18px}
  .note li+li{margin-top:5px}

  .chip.ruht{background:var(--line);color:var(--muted)}
  .chip.gut{background:var(--gut-soft);color:var(--green)}
  tr.ruhend td:first-child{opacity:.62}
  tr.ruhend td.num{color:var(--muted)}
  .aufklapp{margin-top:14px}
  .aufklapp>summary{cursor:pointer;font-size:.88rem;color:var(--muted);
    padding:7px 11px;border:1px solid var(--line);border-radius:9px;
    display:inline-block;list-style:none;user-select:none}
  .aufklapp>summary::-webkit-details-marker{display:none}
  .aufklapp>summary::before{content:'▸ ';font-size:.8em}
  .aufklapp[open]>summary::before{content:'▾ '}
  .aufklapp>summary:hover{color:var(--ink);background:var(--primary-soft)}
  /* ===================== Bewegung und Feinschliff =====================
     Alles hier ist Zugabe: faellt es aus, bleibt die Seite vollstaendig
     lesbar. Wer weniger Bewegung eingestellt hat, bekommt am Ende gar
     keine - siehe den letzten Block. */

  @keyframes staxRein{
    from{opacity:0;transform:translateY(10px) scale(.994)}
    to  {opacity:1;transform:none}
  }
  .card.rein,.per.rein{animation:staxRein .5s cubic-bezier(.22,.8,.3,1) backwards}

  /* Karten heben leicht an, wenn die Maus darueber liegt - nur auf Geraeten
     mit echtem Zeiger, auf dem Handy waere das Unfug. */
  @media (hover:hover){
    .card,.per{transition:transform .18s cubic-bezier(.22,.8,.3,1),
                          box-shadow .18s,border-color .18s}
    .card:hover,.per:hover{transform:translateY(-2px);
      box-shadow:var(--shadow-hoch);border-color:var(--line-stark)}
  }

  /* Die grossen Zahlen bekommen etwas mehr Gewicht und eine ruhige Kante. */
  .kpi .big{background:linear-gradient(180deg,var(--ink) 0%,var(--ink-weich) 140%);
    -webkit-background-clip:text;background-clip:text;color:transparent;
    padding-bottom:1px}

  /* Der Strich vor den Ueberschriften wischt einmal hoch. */
  @keyframes staxStrich{from{transform:scaleY(0)}to{transform:scaleY(1)}}
  h2 .em{transform-origin:center;animation:staxStrich .45s cubic-bezier(.22,.8,.3,1) backwards}

  /* Reiter: der aktive sitzt auf einem weichen Schatten statt auf Flaeche. */

  /* Balken laufen weich, wenn das Skript ihre Breite setzt. */
  .jahrbar-fill,.bbar-ist{will-change:width}

  /* Der Punkt an einer laufenden Kampagne pulst leise. */
  @keyframes staxPuls{
    0%,100%{box-shadow:0 0 0 0 var(--puls)}
    50%    {box-shadow:0 0 0 5px transparent}
  }
  .dot.gruen,.chip.gut .dot{animation:staxPuls 2.4s ease-in-out infinite}

  /* Zahlen beim Hochzaehlen nicht springen lassen. */
  .kpi .big{font-variant-numeric:tabular-nums}

  @media (prefers-reduced-motion:reduce){
    .card.rein,.per.rein,h2 .em,.dot.gruen,.chip.gut .dot{animation:none}
    .card:hover,.per:hover{transform:none}
    *{transition-duration:.01ms !important}
  }

  /* Der Farbschein hinter dem Seitenkopf ist raus - der Nutzer will eine
     einfarbige Flaeche. Die h1-Regel daneben lief ohnehin ins Leere, seit
     der Banner dem festen Kopf gewichen ist. */
  .wrap{position:relative;z-index:1}

  /* --- Die Ampel an die Kante der Karte, nicht nur in den Punkt.
     :has() koennen alle Browser, die hier infrage kommen; wo nicht,
     bleibt die Karte schlicht - kein Schaden. */
  .card.kpi:has(.dot-green){box-shadow:var(--shadow),inset 0 3px 0 var(--green)}
  .card.kpi:has(.dot-amber){box-shadow:var(--shadow),inset 0 3px 0 var(--amber)}
  .card.kpi:has(.dot-red){box-shadow:var(--shadow),inset 0 3px 0 var(--red)}
  @media (hover:hover){
    .card.kpi:has(.dot-green):hover{box-shadow:var(--shadow-hoch),inset 0 3px 0 var(--green)}
    .card.kpi:has(.dot-amber):hover{box-shadow:var(--shadow-hoch),inset 0 3px 0 var(--amber)}
    .card.kpi:has(.dot-red):hover{box-shadow:var(--shadow-hoch),inset 0 3px 0 var(--red)}
  }

  /* --- Umschalter zwischen den beiden Planfassungen ---------------------- */
  .variantenwahl{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 14px}
  .vbtn{display:flex;align-items:center;gap:9px;flex:1 1 230px;
    background:var(--card);border:1px solid var(--line);border-radius:8px;
    padding:11px 14px;cursor:pointer;font-family:inherit;font-size:.92rem;
    color:var(--muted);text-align:left;box-shadow:var(--shadow);
    transition:border-color .16s,color .16s,box-shadow .16s,transform .16s}
  .vbtn:hover{color:var(--ink);border-color:var(--primary)}
  .vbtn:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
  .vbtn .vname{font-weight:600}
  .vbtn .vsumme{margin-left:auto;font-weight:700;color:var(--ink);
    font-variant-numeric:tabular-nums}
  .vbtn.gewaehlt{color:var(--ink);border-color:var(--primary);
    box-shadow:var(--shadow),inset 0 0 0 1px var(--primary)}
  .vbtn .chip{margin-left:4px}
  .vhinweis{margin:-6px 0 14px;font-size:.86rem;color:var(--amber)}
  @media (max-width:560px){ .vbtn{flex:1 1 100%} }

  /* ===================== Neuer Zuschnitt der Karten =====================
     Vorbild sind die Screenshots vom 30.12.2026: viel Weissraum, grosse
     Radien, farbige Icon-Kachel oben links, Trendpille oben rechts, Label
     klein ueber der grossen Zahl - und EINE herausgehobene dunkle Karte je
     Bereich. Umgesetzt in Meier-Farben statt im Teal der Vorlage. */

  .card{border-radius:20px;padding:18px 19px}
  .grid{gap:16px}

  /* Kopfzeile der Kennzahl: Icon links, Trend rechts */
  .kpi-kopf{display:flex;align-items:center;justify-content:space-between;
    gap:10px;margin-bottom:14px;min-height:38px}
  .ikon{width:38px;height:38px;border-radius:12px;display:inline-flex;
    align-items:center;justify-content:center;flex:none}
  .ikon svg{width:21px;height:21px;display:block}
  .ikon-gold   {background:#f7edd9;color:#8a6424}
  .ikon-gruen  {background:var(--blatt);color:var(--rebgruen)}
  .ikon-tephrit{background:#e7eceb;color:var(--tephrit)}
  .ikon-messing{background:var(--sand);color:var(--primary)}
  .ikon-auf-dunkel{background:rgba(220,173,97,.18);color:var(--gold)}

  .kpi .label{margin-bottom:5px;font-size:.76rem;letter-spacing:.03em}
  .kpi .big{font-size:2.3rem;line-height:1.02;background:none;color:var(--ink);
    -webkit-text-fill-color:currentColor}
  .kpi .expl{margin-top:10px;font-size:.81rem;line-height:1.42}
  .kpi .row2{margin-top:8px}

  /* Die eine dunkle Karte: Zahl in Gold auf Anthrazit - CI-Regel */
  .card.kpi.haupt{background:var(--dunkel);border-color:transparent;color:var(--dunkel-ink)}
  .card.kpi.haupt .label{color:rgba(251,250,247,.72)}
  .card.kpi.haupt .big{color:var(--gold);-webkit-text-fill-color:var(--gold);font-size:2.6rem}
  .card.kpi.haupt .expl{color:rgba(251,250,247,.66)}
  .card.kpi.haupt .tr{background:rgba(251,250,247,.14);color:var(--dunkel-ink)}
  .card.kpi.haupt .tr-up{background:rgba(169,201,154,.2);color:var(--weinlaub)}

  /* Trendpille: rund, farbig hinterlegt, wie in der Vorlage */
  .tr{border-radius:999px;padding:5px 11px;font-size:.78rem;font-weight:600;
    display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
  .tr-up{background:var(--green-bg);color:var(--green)}
  .tr-down{background:var(--red-bg);color:var(--red)}
  .tr-flat{background:var(--sand);color:var(--muted)}

  /* Die Ampel wandert an die obere Kante - der Punkt im Label entfaellt */
  .card.kpi.ampel-green{box-shadow:var(--shadow),inset 0 3px 0 var(--green)}
  .card.kpi.ampel-amber{box-shadow:var(--shadow),inset 0 3px 0 var(--amber)}
  .card.kpi.ampel-red{box-shadow:var(--shadow),inset 0 3px 0 var(--red)}

  /* Balken bekommen eine helle Spur dahinter, wie im Diagramm der Vorlage */
  .bar{border-radius:999px;height:10px}

  /* Zwei Karten nebeneinander auf dem Handy. Die Hauptkarte lief frueher ueber
     die ganze Breite, darunter standen drei - das ergab eine lange Zeile und
     eine halbe. Jetzt zaehlt sie als normale Kachel mit, also 2 x 2. */
  @media (max-width:560px){
    .grid{grid-template-columns:1fr 1fr;gap:11px}
    .card{padding:14px 13px}
    .kpi .big{font-size:1.6rem}
    .card.kpi.haupt .big{font-size:1.75rem}
    .kpi-kopf{margin-bottom:9px;min-height:24px}
    .kpi .expl{font-size:.75rem}
    .kpi .label{font-size:.66rem}
  }

  /* Schriften der Meier-CI: Newsreader fuer Ueberschriften, Roboto fuer Text */
  h1,h2,h3{font-family:Newsreader,Georgia,"Times New Roman",serif;font-weight:600}
  h1{font-size:1.75rem;letter-spacing:-.01em}
  body{font-family:Roboto,system-ui,-apple-system,"Segoe UI",sans-serif}
  .kpi .big,.vbtn .vsumme{font-family:Roboto,system-ui,sans-serif;font-weight:700}

  /* Aktiver Reiter in Anthrazit statt Messing: In der CI ist Anthrazit die
     Farbe des Hauptknopfs, Messing nur fuer Text auf Hell. */
  /* Der Strich vor den Ueberschriften in Gold - die CI-Linie */
  h2 .em{background:var(--gold);width:4px;height:19px;border-radius:2px}
  /* Gewaehlte Planfassung ebenfalls in Anthrazit markieren */
  .vbtn.gewaehlt{border-color:var(--dunkel);box-shadow:var(--shadow),inset 0 0 0 1.5px var(--dunkel)}
  .vbtn:hover{border-color:var(--primary)}

  /* ---- Fester Kopf und feste Leiste unten: STAX soll sich wie eine App
     anfuehlen. Beide gehen randlos von Kante zu Kante - keine schwebende
     Karte, keine runden Ecken, kein Schatten, kein Farbverlauf. Eine ruhige
     Flaeche in Anthrazit, mehr nicht. Am iPhone faerbt padding-top mit
     env(safe-area-inset-top) auch hinter der Statusleiste durch. ---- */
  .kopf{position:fixed;top:0;left:0;right:0;z-index:40;
    background:var(--dunkel);color:var(--dunkel-ink);
    display:flex;align-items:center;gap:12px;
    height:calc(54px + env(safe-area-inset-top,0px));
    padding:env(safe-area-inset-top,0px) 16px 0;
    border-bottom:1px solid rgba(251,250,247,.10)}
  /* Das App-Icon, dasselbe wie auf dem Homescreen. Es traegt den Namen
     bereits in sich, darum steht daneben kein Schriftzug mehr. */
  .wortmarke{flex:0 0 auto;display:flex;align-items:center;gap:7px;line-height:1}
  .wm-zeichen{width:23px;height:21px;display:block;flex:0 0 auto}
  /* Grotesk, nicht Newsreader: das Zeichen daneben ist geometrisch gebaut,
     eine Serifenschrift wuerde sich daran reiben. */
  .wm-text{font-family:Roboto,system-ui,sans-serif;font-weight:700;
    font-size:1.02rem;letter-spacing:.14em;color:currentColor}
  /* Der Stand steht mittig in zwei kleinen Zeilen. */
  .kopf-stand{flex:1 1 auto;display:flex;flex-direction:column;align-items:center;
    justify-content:center;line-height:1.2;min-width:0;text-align:center}
  .ks-label{font-size:.63rem;letter-spacing:.09em;text-transform:uppercase;
    color:rgba(251,250,247,.52)}
  .ks-zeit{font-size:.8rem;color:rgba(251,250,247,.90);white-space:nowrap;
    overflow:hidden;text-overflow:ellipsis;max-width:100%}
  .themebtn{flex:0 0 auto;background:rgba(251,250,247,.10);
    border:1px solid rgba(251,250,247,.20);color:rgba(251,250,247,.88);
    border-radius:8px;padding:7px 11px;font:inherit;font-size:.8rem;cursor:pointer;
    display:inline-flex;align-items:center;gap:6px;line-height:1}
  .themebtn:hover{background:rgba(251,250,247,.17)}
  .themebtn:focus-visible{outline:2px solid var(--gold);outline-offset:2px}

  /* ---- Reiterleiste unten, wie in einer App ---- */
  /* ---- Das gleitende Feld hinter dem aktiven Reiter ----
     Ein einziges Element, das per transform an die neue Stelle faehrt -
     nicht drei Felder, die ein- und ausblenden. Nur transform und width
     werden bewegt, beides laeuft auf der Grafikkarte und ruckelt nicht.
     Beim ersten Laden sitzt es ohne Fahrt an seinem Platz (Klasse "still"),
     sonst sieht man es beim Oeffnen hereinrutschen. */
  /* Position und Groesse kommen vollstaendig aus stax-gleiter.js, damit die
     Luft rundum gleich gross ist und unten der sichere Bereich des iPhones
     richtig mitgerechnet wird. Hier steht nur, wie es aussieht und faehrt. */
  .tabs-innen .gleiter,.markenwahl .gleiter{position:absolute;top:0;left:0;
    background:var(--gleiter);border-radius:9px;
    transition:transform .27s cubic-bezier(.22,.61,.36,1),
               width .27s cubic-bezier(.22,.61,.36,1),
               height .27s cubic-bezier(.22,.61,.36,1);
    pointer-events:none;z-index:0}
  .markenwahl .gleiter{background:var(--dunkel);
    box-shadow:0 2px 10px rgba(43,38,32,.22)}
  .markenwahl .gleiter{border-radius:9px}
  .tabs-innen .gleiter.still,.markenwahl .gleiter.still{transition:none}
  @media (prefers-reduced-motion:reduce){
    .tabs-innen .gleiter,.markenwahl .gleiter{transition:none}
  }
  /* Die dunkle Flaeche bleibt ueber die volle Breite, die Knoepfe darin
     folgen dem Inhalt. Am PC ist der Inhalt auf 1000px begrenzt - die
     innere Leiste nimmt dieselbe Grenze, sonst stuende der Knopf bei
     breitem Fenster weit links von der ersten Kachel. */
  .tabs{position:fixed;left:0;right:0;bottom:0;z-index:40;
    background:var(--dunkel);
    border-top:1px solid rgba(251,250,247,.10);
    padding-bottom:env(safe-area-inset-bottom,0px)}
  .tabs-innen{position:relative;display:flex;
    max-width:1000px;margin:0 auto;padding:0 var(--seite)}
  /* flex:1 1 auto statt 1 1 0 - die Spalten teilen sich die Breite nach
     ihrem Inhalt, nicht zu gleichen Teilen. "WEBSITE & SUCHE" braucht in
     Grossbuchstaben mehr Platz als "BUDGET" und bekommt ihn so, ohne dass
     die Schrift kleiner werden muss. Das gleitende Feld nimmt die Breite
     beim Fahren mit. */
  .tabs .tab{position:relative;z-index:1;flex:1 1 auto;min-width:0;
    appearance:none;background:none;border:0;
    display:flex;flex-direction:column;align-items:center;justify-content:center;
    gap:5px;padding:15px 14px;min-height:71px;cursor:pointer;
    font:inherit;font-size:.82rem;font-weight:600;letter-spacing:.055em;
    text-transform:uppercase;line-height:1.15;text-align:center;
    color:rgba(251,250,247,.6)}
  /* Grossbuchstaben im Stil, nicht im Text: Vorleseprogramme sprechen sonst
     Buchstaben einzeln oder betonen falsch. */
  .tabs .tab span{display:block;white-space:nowrap;max-width:100%}
  .tabs .tab[aria-selected=true]{font-weight:700}
  .tabs .tab .ikon{width:21px;height:21px;background:none;border:0;padding:0;
    display:block;color:inherit}
  .tabs .tab .ikon svg{width:21px;height:21px}
  .tabs .tab[aria-selected=true]{color:var(--gold)}
  .tabs .tab:focus-visible{outline:2px solid var(--gold);outline-offset:-3px}

  /* Der Inhalt braucht oben und unten Luft, damit nichts hinter den festen
     Leisten verschwindet - unten zusaetzlich der Home-Balken des iPhone. */
  .wrap{padding-top:calc(72px + env(safe-area-inset-top,0px)) !important;
    padding-bottom:calc(104px + env(safe-area-inset-bottom,0px)) !important}

  @media (max-width:380px){
    .kopf{gap:8px;padding-left:12px;padding-right:12px}
    .tabs .tab{font-size:.73rem;letter-spacing:.005em;padding:15px 9px}
    .wm-zeichen{width:20px;height:18px}
    .wm-text{font-size:.94rem;letter-spacing:.11em}
    .ks-zeit{font-size:.74rem}
    .ks-label{font-size:.58rem}
    /* Auf sehr schmalen Geraeten nur das Symbol - die Bezeichnung bleibt
       fuer Screenreader ueber aria-label am Knopf erhalten. */
    /* Beschriftung bleibt auch schmal stehen: ein Schalter, der mal "Dunkel"
     sagt und mal nur ein Symbol zeigt, wirkt wie zwei verschiedene Dinge. */
    .themebtn{padding:7px 9px}
  }

  /* ---- Ruhiger, weniger nach Vorlage ----
     Der Nutzer hat gesagt, es sehe "wie KI" aus. Was er damit meint, sind die
     Merkmale, die in jeder generierten Oberflaeche vorkommen: ein farbiger
     Strich vor jeder Ueberschrift, ein buntes Kaestchen hinter jedem Symbol,
     sehr runde Ecken und weiche Schatten ueberall. Die nehmen wir heraus und
     lassen die Zahlen fuer sich stehen. */
  /* Kein Akzentstrich vor Ueberschriften - nur Schrift. */
  h2 .em{display:none}
  /* gap bleibt: er trennt die Ueberschrift vom Zusatz in Klammern. */
  h2{margin:30px 0 11px;gap:8px;font-weight:600;flex-wrap:wrap}
  /* Die erste Ueberschrift eines Bereichs braucht oben keinen Abstand - der
     feste Kopf liefert ihn schon. */
  .pane > h2:first-child,.markenblock > h2:first-child{margin-top:0}
  /* Symbole ohne farbiges Kaestchen: kleiner, einfarbig, am Rand mitlaufend. */
  .ikon{width:auto;height:auto;border-radius:0;background:none !important;
    color:var(--muted);opacity:.7}
  .ikon svg{width:18px;height:18px}
  .card.kpi.haupt .ikon,.ikon-auf-dunkel{color:var(--gold);opacity:.85}
  /* Kanten statt Kissen: kleinere Radien, Schatten nur als feine Linie. */
  .card{border-radius:8px;box-shadow:none;border:1px solid var(--line)}
  .card.kpi.haupt{border-color:var(--dunkel)}
  .tr{border-radius:5px}
  .markenwahl,.tabs-ersatz{box-shadow:none}
  @media (max-width:620px){ .card{border-radius:8px} }

  /* ---- PIN-Seite beim Oeffnen ----
     Sie steht allein da, bis entsperrt ist: kein Inhalt dahinter, nichts
     durchscheinend. Die Reiterleiste unten gehoert zum Inhalt und existiert
     vorher gar nicht, darum braucht die Seite hier den vollen Platz. */
  .pin-seite{min-height:calc(100vh - 54px);display:flex;align-items:center;
    justify-content:center;padding:24px 18px 40px;box-sizing:border-box}
  /* display:flex schlaegt das hidden-Attribut - ohne diese Zeile bleibt die
     Maske nach dem Entsperren sichtbar, obwohl der Inhalt laengst dahinter
     steht. */
  .pin-seite[hidden]{display:none}
  body:not(.offen) .wrap{padding-bottom:24px !important}
  .pin-karte{width:100%;max-width:370px;text-align:center;
    background:var(--card);border:1px solid var(--line);border-radius:10px;
    padding:30px 22px 26px}
  .pin-text{margin:0 0 18px;color:var(--ink);font-size:1.02rem;font-weight:600;letter-spacing:.01em}
  #pinFeld{font:inherit;font-size:1.05rem;letter-spacing:.3em;text-align:center;
    width:100%;box-sizing:border-box;min-height:48px;padding:10px 12px;
    border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink)}
  #pinFeld::placeholder{letter-spacing:normal}
  #pinFeld:focus{outline:2px solid var(--primary);outline-offset:1px;border-color:var(--primary)}
  .pin-karte .knopf{width:100%;margin-top:10px;min-height:48px;border-radius:8px}
  .pin-karte .merken{display:block;margin-top:14px;font-size:.8rem;color:var(--muted)}
  .pin-hinweis{margin:16px 0 0;font-size:.78rem;color:var(--muted);opacity:.85;line-height:1.4}
  .pin-karte .fehler{margin:14px 0 0 !important}
  /* Vor dem Entsperren gibt es unten keine Leiste - der Platz dafuer entfaellt. */
  body:not(.offen){padding-bottom:0}

  /* Markenwahl im Reiter "Website & Suche" */
  .markenwahl{display:flex;gap:7px;flex-wrap:wrap;margin:0 0 18px;background:var(--card);
    border:1px solid var(--line);border-radius:14px;padding:5px;width:fit-content;
    box-shadow:var(--shadow)}
  .mbtn{border:0;background:none;color:var(--muted);font:inherit;font-size:.88rem;font-weight:500;
    padding:9px 16px;border-radius:10px;cursor:pointer;transition:background .15s,color .15s}
  .mbtn:hover{background:var(--sand);color:var(--ink)}
  /* Der aktive Knopf traegt seine Flaeche NICHT mehr selbst - das tut jetzt
     das gleitende Feld dahinter. Sonst saehe man zwei Flaechen: eine, die
     springt, und eine, die faehrt. Nur die Schriftfarbe bleibt beim Knopf,
     die darf sofort wechseln. */
  .mbtn.gewaehlt{background:transparent;color:var(--dunkel-ink)}
  .mbtn:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
  @media (max-width:560px){ .markenwahl{width:auto} .mbtn{flex:1;padding:9px 10px;font-size:.82rem} }

  /* ---- Beide Leisten auf dem Handy ueber die volle Breite ----
     Auf dem Telefon sollen Reiter und Markenwahl so breit sein wie die Karten
     darunter und die Felder gleich breit - sonst sitzt eine schmale Leiste
     links und darunter beginnt eine breite Karte, was unordentlich aussieht.
     flex-wrap muss dabei weg: sonst rutscht ein Feld in die zweite Zeile,
     sobald der Text knapp wird, und die drei sind nicht mehr gleich hoch.
     Der Text darf stattdessen INNERHALB des Feldes umbrechen; abgeschnitten
     wird nie. 46px Mindesthoehe, damit die Flaeche mit dem Daumen sicher zu
     treffen ist (Richtwert 44px). */
  /* Auf JEDER Breite, nicht nur am Telefon: Der Nutzer hat zweimal gesagt,
     die Leisten sollen ueber die ganze Seite gehen - also sind sie so breit
     wie der Banner und die Karten, und die drei Felder teilen sich den Platz
     gleichmaessig. */
  .markenwahl{position:relative;display:flex;width:100%;flex-wrap:nowrap;box-sizing:border-box;gap:4px}
  .mbtn{position:relative;z-index:1;flex:1 1 0;min-width:0;min-height:46px;padding:9px 10px;
    display:flex;align-items:center;justify-content:center;text-align:center;
    line-height:1.18;hyphens:auto}

  /* Sehr schmale Geraete (ab etwa 320px): eine Spur kleiner, damit die
     laengsten Beschriftungen - "Website & Suche", "Beide zusammen" - in zwei
     Zeilen passen, statt das Feld zu sprengen. */
  @media (max-width:380px){
    .tabs .tab{font-size:.8rem;padding:7px 4px}
    .mbtn{font-size:.76rem;padding:7px 4px}
  }

</style>

<header class="kopf">
  <span class="wortmarke">
    <!-- Nur das Balkenzeichen, freigestellt: ohne goldene Kachel und ohne
         Rahmen. currentColor heisst, es nimmt die Schriftfarbe des Kopfes an -
         weiss auf dunklem Grund, dunkel auf hellem. Das App-Icon fuer den
         Homescreen behaelt seine Kachel, das ist eine andere Datei. -->
    <svg class="wm-zeichen" viewBox="180 92 154 138" aria-hidden="true">
      <g fill="currentColor">
        <rect x="190" y="176" width="24" height="42" rx="5"/>
        <rect x="226" y="150" width="24" height="68" rx="5"/>
        <rect x="262" y="124" width="24" height="94" rx="5"/>
        <rect x="298" y="98" width="24" height="120" rx="5"/>
      </g>
      <line x1="184" y1="220" x2="330" y2="220" stroke="currentColor" stroke-width="9" stroke-linecap="round"/>
    </svg><span class="wm-text">STAX</span>
  </span>
  <div class="kopf-stand">
    <span class="ks-label">Aktueller Stand</span>
    <span class="ks-zeit">${dt(d.generatedAt)}</span>
  </div>
  <button id="themeBtn" class="themebtn" type="button" aria-label="Hell oder Dunkel umschalten"><span class="tb-ikon" aria-hidden="true">&#9790;</span><span class="tb-text">Dunkel</span></button>
</header>
<!--STAX-SCHNITT-->
<div class="wrap">

  <section class="pane" id="p-budget" role="tabpanel" hidden>
    <div id="budgetInhalt">${d.budget ? '' : '<div class="card pending"><p style="margin:0">Noch keine Budgetzahlen vorhanden.</p></div>'}</div>
    <div id="printBereich"></div>
  </section>

  <section class="pane" id="p-kampagnen" role="tabpanel" hidden>
    <h2><span class="em"></span>Google Ads (Anzeigen)</h2>
    ${renderAds()}

    <h2 style="margin-top:22px"><span class="em"></span>Meta-Anzeigen (Facebook &amp; Instagram)</h2>
    ${renderMeta()}

    <h2 style="margin-top:22px"><span class="em"></span>Was gemessen wird <span class="muted" style="font-weight:400;font-size:.85rem">(alle Ergebnisse)</span></h2>
    ${renderZiele()}
  </section>

  <section class="pane" id="p-website" role="tabpanel">
  ${markenLeiste()}
  <div id="markenBloecke">
    <div class="markenblock" data-marke="meier">${websiteBlock(ga, suchKarte)}${suchBlock(sc, 'meier-shk.com', scZeitraum)}</div>
    ${bw && bw.ga4 ? `
    <div class="markenblock" data-marke="badwerk" hidden>${websiteBlock(bw.ga4, suchHinweisBadwerk)}${suchBlock(bwSc, 'badwerk-breisgau.de', scZeitraum)}</div>
    <div class="markenblock" data-marke="beide" hidden>${websiteBlock(addiereGa(ga, bw.ga4), suchKarte)}${suchBlock(sc, 'meier-shk.com', scZeitraum)}${suchBlock(bwSc, 'badwerk-breisgau.de', scZeitraum)}</div>` : ''}
  </div>

  <h2><span class="em"></span>Kleines Wörterbuch</h2>
  <div class="card gloss">
    <dl>
      <dt>Besucher (Nutzer)</dt><dd>Verschiedene Menschen. Eine Person zählt pro Zeitraum nur einmal, egal wie oft sie kommt.</dd>
      <dt>Sitzung</dt><dd>Ein einzelner Besuch. Eine Person kann mehrere Sitzungen haben.</dd>
      <dt>Impression</dt><dd>Einmal in der Google-Suche angezeigt werden — noch ohne Klick.</dd>
      <dt>Reichweite („Erreicht")</dt><dd>Bei Facebook/Instagram: wie viele <b>verschiedene</b> Menschen die Anzeige gesehen haben.</dd>
      <dt>Häufigkeit</dt><dd>Wie oft ein einzelner Mensch dieselbe Anzeige im Schnitt gesehen hat. Ab etwa 3 wird es in einem kleinen Gebiet schnell zu viel.</dd>
      <dt>Seitenaufruf (Landingpage-Aufruf)</dt><dd>Jemand hat die Anzeige geklickt <b>und</b> die Seite ist wirklich geladen. Ehrlicher als ein reiner Klick, bei dem viele wieder abspringen.</dd>
      <dt>Klickrate (CTR)</dt><dd>Klicks geteilt durch Impressionen. Zeigt, wie attraktiv dein Suchtreffer ist.</dd>
      <dt>Ø Position</dt><dd>Durchschnittlicher Rang in den Google-Ergebnissen. 1 = ganz oben. Kleiner = besser.</dd>
    </dl>
  </div>

  </section>

  <footer>
    <p>Diese Seite wird einmal täglich automatisch mit frischen Zahlen neu erstellt. Analytics-Daten bis gestern, Google-Suche-Daten mit ~3 Tagen Verzögerung (so liefert Google sie). Nur-Lese-Zugriff über ein separates Dienstkonto — es werden keine Einstellungen verändert.</p>
    <p>Erstellt: ${dt(d.generatedAt)} Uhr.</p>
  </footer>
</div>

<nav class="tabs" aria-label="Bereiche">
  <div class="tabs-innen" role="tablist">
  <span class="gleiter still" aria-hidden="true"></span>
  <button class="tab" role="tab" data-pane="p-kampagnen" aria-selected="true">${ikon('ziel')}<span>Kampagnen</span></button>
  <button class="tab" role="tab" data-pane="p-website" aria-selected="false">${ikon('lupe')}<span>Website &amp; Suche</span></button>
  <button class="tab" role="tab" data-pane="p-budget" aria-selected="false">${ikon('geld')}<span>Budget</span></button>
</div>
</nav>
<script>window.STAX=${JSON.stringify({ budgetKlar: d.budget || null, print: d.budget && d.budget.print ? d.budget.print : (d.print || null) })};</script>
<script>window.STAX_PRINT=${JSON.stringify({ adresse: process.env.PRINT_URL || '', schluessel: process.env.PRINT_TOKEN || '' })};</script>
<script>${fs.readFileSync(path.join(__dirname, 'stax-print.js'), 'utf8')}</script>
<script>${appCode}</script>
<script>${optikCode}</script>
<script>${gleiterCode}</script>
<script>${tabellenCode}</script>
<script>
/* Umschalten zwischen Meier, Badwerk und beiden zusammen.
 * Es wird nichts nachgerechnet - alle drei Ansichten stehen fertig in der
 * Seite, hier wird nur die passende eingeblendet. Die Zahlen zaehlen dabei
 * jedes Mal neu hoch, damit der Wechsel sichtbar ist. */
(function () {
  var leiste = document.querySelector('.markenwahl');
  if (!leiste) return;                        // nur Meier vorhanden
  var bloecke = document.querySelectorAll('.markenblock');
  leiste.addEventListener('click', function (ev) {
    var knopf = ev.target.closest('.mbtn');
    if (!knopf || knopf.classList.contains('gewaehlt')) return;
    var wahl = knopf.dataset.marke;
    leiste.querySelectorAll('.mbtn').forEach(function (b) {
      b.classList.toggle('gewaehlt', b === knopf);
    });
    var sichtbar = null;
    bloecke.forEach(function (bl) {
      var an = bl.dataset.marke === wahl;
      bl.hidden = !an;
      if (an) sichtbar = bl;
    });
    if (sichtbar && window.staxOptik) window.staxOptik(sichtbar, true, false);
    try { localStorage.setItem('stax-marke', wahl); } catch (e) {}
  });
  // Die zuletzt gewaehlte Marke beim naechsten Besuch wieder zeigen.
  try {
    var gemerkt = localStorage.getItem('stax-marke');
    if (gemerkt && gemerkt !== 'meier') {
      var k = leiste.querySelector('.mbtn[data-marke="' + gemerkt + '"]');
      if (k) k.click();
    }
  } catch (e) {}
})();
</script>
<script>
(function(){
  var root=document.documentElement, btn=document.getElementById('themeBtn');
  function current(){ return root.getAttribute('data-theme')==='dark' ? 'dark' : 'light'; }
  function updateBtn(){ btn.textContent = current()==='dark' ? '☀ Hell' : '☾ Dunkel'; }
  updateBtn();
  btn.addEventListener('click', function(){
    var next = current()==='dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try{ localStorage.setItem('meier-theme', next); }catch(e){}
    updateBtn();
  });
})();
</script>
<script>
(function(){
  var tabs=[].slice.call(document.querySelectorAll('.tabs .tab'));
  var panes=[].slice.call(document.querySelectorAll('.pane'));
  if(!tabs.length) return;
  function zeige(id, merken){
    var treffer=false;
    panes.forEach(function(p){ var an=p.id===id; p.hidden=!an; if(an) treffer=true; });
    if(!treffer) return false;
    tabs.forEach(function(t){ t.setAttribute('aria-selected', t.dataset.pane===id ? 'true':'false'); });
    if(merken){ try{ localStorage.setItem('stax-tab', id); }catch(e){} 
      if(history.replaceState) history.replaceState(null,'','#'+id.replace(/^p-/,'')); }
    return true;
  }
  tabs.forEach(function(t){
    t.addEventListener('click', function(){ zeige(t.dataset.pane, true); window.scrollTo({top:0,behavior:'smooth'}); });
  });
  // Reihenfolge: Adresszeile schlaegt gemerkten Reiter schlaegt Standard.
  var ausLink = location.hash ? 'p-'+location.hash.slice(1) : null;
  var gemerkt = null; try{ gemerkt = localStorage.getItem('stax-tab'); }catch(e){}
  if(!(ausLink && zeige(ausLink,false)) && !(gemerkt && zeige(gemerkt,false))) zeige('p-kampagnen',false);
  // Ein geteilter Link wie .../#budget wechselt den Reiter auch, wenn die Seite
  // schon offen ist - ein Hash-Wechsel laedt die Seite nicht neu.
  window.addEventListener('hashchange', function(){
    if(location.hash) zeige('p'+'-'+location.hash.slice(1), false);
  });
})();
</script>
<script>if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');</script>
`;

/* ------------------------------------------------------------------
 * Die ganze App hinter eine PIN legen.
 *
 * Bisher war nur der Budgetblock verschluesselt - der Rest stand im
 * Klartext in der Seite. Ein Schloss davor waere ein Vorhang gewesen:
 * "Seitenquelltext anzeigen", und alle Zahlen stehen da. Darum wird jetzt
 * ALLES ab dem Kopf verschluesselt. Im HTML bleiben nur das Stilblatt, der
 * Kopf, die PIN-Maske und ein unlesbarer Block.
 *
 * Die Skripte stecken mit im verschluesselten Teil. innerHTML fuehrt
 * eingefuegte <script>-Elemente nicht aus, darum sammelt der Entsperrer sie
 * ein und ruft sie einzeln auf.
 *
 * Ohne BUDGET_PASS wird NICHTS geschrieben: lieber bricht der Lauf ab und
 * die alte Seite bleibt stehen, als dass versehentlich eine offene Fassung
 * veroeffentlicht wird.
 * ------------------------------------------------------------------ */
/* Jede Tabelle bekommt ihren eigenen Scrollrahmen. Das im Vorlagentext an
 * rund einem Dutzend Stellen von Hand zu schreiben waere fehleranfaellig -
 * eine vergessene Stelle faellt erst am Handy auf. Darum einmal zentral,
 * bevor die Seite geteilt wird. */
{
  const vorher = (html.match(/<table[\s>]/g) || []).length;
  html = html.replace(/<table(\s[^>]*)?>/g, '<div class="tscroll"><table$1>')
             .replace(/<\/table>/g, '</table></div>');
  const nachher = (html.match(/class="tscroll"/g) || []).length;
  /* stax-print.js baut seine Tabelle erst im Browser und bringt den Rahmen
   * selbst mit. Dieser eine Treffer steht als Text im eingebetteten Skript und
   * wird hier mitgezaehlt - erwartet ist darum genau EIN Rahmen mehr als
   * Tabellen. Ohne diese Zeile warnte der Lauf jeden Tag grundlos, und eine
   * Warnung, die immer kommt, liest irgendwann niemand mehr. */
  const ueberhangAusSkript = 1;
  const stimmt = nachher === vorher + ueberhangAusSkript;
  console.log('Tabellen im Scrollrahmen: ' + nachher + ' von ' + vorher +
    ' (+' + ueberhangAusSkript + ' aus stax-print.js)' +
    (stimmt ? '' : ' - ACHTUNG, Zahlen stimmen nicht ueberein'));
}

const SCHNITT = '<!--STAX-SCHNITT-->';
const schnittAt = html.indexOf(SCHNITT);
if (schnittAt < 0) {
  console.error('FEHLER: Schnittmarke fehlt - die Seite kann nicht geteilt werden.');
  process.exit(1);
}
const geruest = html.slice(0, schnittAt);
const inhalt  = html.slice(schnittAt + SCHNITT.length);

if (!budgetPass) {
  console.error('');
  console.error('ABBRUCH: BUDGET_PASS ist nicht gesetzt.');
  console.error('Ohne PIN laesst sich die Seite nicht verschluesseln, und eine');
  console.error('offene Fassung wird nicht veroeffentlicht. Die bisherige Seite');
  console.error('bleibt unveraendert stehen. Secret setzen und neu starten.');
  process.exit(1);
}

const appTresor = verschluessle({ inhalt }, budgetPass);

const maske = `
<main class="pin-seite" id="pinSeite">
  <form class="pin-karte" id="pinForm" autocomplete="on">
    <p class="pin-text">PIN eingeben</p>
    <input type="password" id="pinFeld" placeholder="PIN" inputmode="numeric" pattern="[0-9]*"
      autocomplete="current-password" name="stax-pin" aria-label="PIN für STAX" autofocus>
    <button type="submit" class="knopf">Öffnen</button>
    <label class="merken"><input type="checkbox" id="pinMerken" checked> bis zum Schließen des Browsers merken</label>
    <p class="pin-hinweis">Bietet das Gerät an, die PIN zu speichern: annehmen &ndash; dann reicht künftig Fingerabdruck oder Gesicht.</p>
    <p class="fehler" id="pinFehler" hidden>Die PIN stimmt nicht.</p>
  </form>
</main>
<div id="staxInhalt"></div>
<script>window.STAX_TRESOR=${JSON.stringify(appTresor)};</script>
<script>${fs.readFileSync(path.join(__dirname, 'stax-schloss.js'), 'utf8')}</script>
`;

const seite = geruest + maske;
fs.writeFileSync(path.join(__dirname, 'dashboard.html'), seite);
console.log('dashboard.html geschrieben (' + seite.length + ' Zeichen, Inhalt verschluesselt).');

/* Gegenprobe: Es darf nichts aus dem Inhalt im Klartext in der Seite stehen.
 * Gesucht wird nur ausserhalb des verschluesselten Blocks - in dessen
 * Base64 kommt jede kurze Ziffernfolge frueher oder spaeter zufaellig vor. */
const ohneTresor = seite.replace(JSON.stringify(appTresor), '');
const proben = [
  ['Kampagnenname', (d.ads && d.ads.campaigns && d.ads.campaigns[0] && d.ads.campaigns[0].name) || null],
  ['Klickzahl', d.ads && d.ads.total28 ? String(d.ads.total28.clicks) : null],
  ['Budgetsumme', d.budget && d.budget.fassungen && d.budget.fassungen[0]
      ? String(d.budget.fassungen[0].summe) : null],
];
let durchgerutscht = 0;
proben.forEach(([was, wert]) => {
  if (wert && String(wert).length > 2 && ohneTresor.includes(String(wert))) {
    console.error('  WARNUNG: ' + was + ' steht im Klartext in der Seite!');
    durchgerutscht++;
  }
});
console.log(durchgerutscht === 0
  ? '  Gegenprobe: keine Zahl aus dem Inhalt steht im Klartext.'
  : '  Gegenprobe FEHLGESCHLAGEN - bitte pruefen.');
