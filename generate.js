// Generates dashboard.html (standalone, theme-aware) from data.json.
const fs = require('fs');
const path = require('path');
const d = require('./data.json');
const { ordneZu, ladePlan } = require('./budget');
const { verschluessle, pruefe } = require('./tresor');

const nf = (n) => new Intl.NumberFormat('de-DE').format(Math.round(n || 0));
const pf1 = (n) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n || 0);
const eur = (n) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n || 0);
const dt = (isoStr) => new Date(isoStr).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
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

const ga = d.ga4, sc = d.searchConsole;

// --- Budget verschluesseln -------------------------------------------------
// Ohne BUDGET_PASS wird NICHTS eingebettet. Das ist Absicht: lieber ein Reiter,
// der sagt "noch nicht eingerichtet", als Geschaeftszahlen auf einer oeffentlichen
// Seite. Der Build bricht ab, wenn die Gegenprobe fehlschlaegt.
const budgetPass = process.env.BUDGET_PASS || '';
let budgetTresor = null;
if (d.budget && budgetPass) {
  budgetTresor = verschluessle(d.budget, budgetPass);
  if (!pruefe(budgetTresor, budgetPass, d.budget)) {
    throw new Error('Budget-Verschluesselung fehlgeschlagen - Gegenprobe stimmt nicht. Build abgebrochen.');
  }
  console.log('Budget verschluesselt eingebettet (' + budgetTresor.daten.length + ' Zeichen).');
} else if (d.budget) {
  console.log('HINWEIS: BUDGET_PASS fehlt - Budgetzahlen werden NICHT eingebettet.');
}
const appCode = fs.readFileSync(path.join(__dirname, 'stax-app.js'), 'utf8');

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

function channelRows() {
  return ga.channels.map((c) => {
    const w = Math.round((c.value / channelsTotal) * 100);
    return `<tr><td>${channelLabel[c.key] || c.key}</td>
      <td class="num">${nf(c.value)}</td>
      <td class="barcell"><span class="bar" style="width:${w}%"></span><span class="barpct">${w} %</span></td></tr>`;
  }).join('');
}

function leadRows() {
  return leadOrder.map((ev) => {
    const c = (ga.leads28.byEvent[ev] || 0);
    const c7 = (ga.leads7.byEvent[ev] || 0);
    const zeroNote = (c === 0 && (ev === 'telefon_click' || ev === 'mail_click'))
      ? ' <span class="hint">— zählt erst nach Cookie-Zustimmung</span>' : '';
    return `<tr><td>${leadLabel[ev] || ev}${zeroNote}</td><td class="num">${nf(c7)}</td><td class="num">${nf(c)}</td></tr>`;
  }).join('');
}

function queryRows() {
  return sc.topQueries.slice(0, 8).map((q) =>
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
  const camps = a.campaigns.slice().sort((x, y) => y.cost28 - x.cost28);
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
    <div class="card kpi"><div class="label">Klicks · letzte 28 Tage</div><div class="big">${nf(t28.clicks)}</div><div class="row2"><span class="muted" style="font-size:.8rem">${nf(t7.clicks)} in den letzten 7 Tagen</span></div><div class="expl">Klicks auf deine Anzeigen.</div></div>
    <div class="card kpi"><div class="label">Kosten · letzte 28 Tage</div><div class="big">${eur(t28.cost)}</div><div class="row2"><span class="muted" style="font-size:.8rem">${eur(t7.cost)} in den letzten 7 Tagen</span></div><div class="expl">Ausgaben für Anzeigen.</div></div>
    <div class="card kpi"><div class="label">Ø Kosten pro Klick</div><div class="big">${eur(cpc)}</div><div class="expl">Was dich ein Klick im Schnitt kostet.</div></div>
    <div class="card kpi"><div class="label">Anfragen über Ads</div><div class="big">${nf(t28.conv)}</div><div class="expl">${cpl ? ('Ø ' + eur(cpl) + ' pro Anfrage.') : 'In diesem Zeitraum keine gemessen.'}</div></div>
  </div>
  <h2 style="margin-top:22px"><span class="em"></span>Kampagnen im Detail <span class="muted" style="font-weight:400;font-size:.85rem">(letzte 28 Tage)</span></h2>
  <div class="card scroll">
    <table><thead><tr><th>Kampagne</th><th class="num">Klicks</th><th class="num">Kosten</th><th class="num">Ø/Klick</th><th class="num">Anfragen</th><th class="num">Ø/Anfrage</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>
  <div class="note">Hier stehen <b>alle</b> Kampagnen des Kontos — pausierte und beendete grau und mit Vermerk, damit nichts unbemerkt stillsteht. Das <b>Conversion-Tracking läuft seit 08.09.2026</b> — Anfragen werden seitdem gemessen, die Zahl ist aber noch klein und taugt für sich genommen nicht als Urteil über eine Kampagne. Stand der Ads-Zahlen: ${a.stand}.</div>`;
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
    <div class="card kpi"><div class="label">Erreichte Menschen · 30 Tage</div><div class="big">${nf(t30.reach)}</div>${heute(nf(th.reach))}<div class="row2"><span class="muted" style="font-size:.8rem">${nf(t7.reach)} in den letzten 7 Tagen</span></div><div class="expl">Verschiedene Personen, die die Anzeige gesehen haben.</div></div>
    <div class="card kpi"><div class="label">Seitenaufrufe · 30 Tage</div><div class="big">${nf(t30.pageViews)}</div>${heute(nf(th.pageViews))}<div class="row2"><span class="muted" style="font-size:.8rem">${nf(t7.pageViews)} in den letzten 7 Tagen</span></div><div class="expl">So oft wurde die verlinkte Seite wirklich geöffnet.</div></div>
    <div class="card kpi"><div class="label">Kosten · 30 Tage</div><div class="big">${eur(t30.spend)}</div>${heute(eur(th.spend))}<div class="row2"><span class="muted" style="font-size:.8rem">${eur(t7.spend)} in den letzten 7 Tagen</span></div><div class="expl">Ausgaben bei Facebook und Instagram.</div></div>
    <div class="card kpi"><div class="label">Ø Kosten pro Seitenaufruf</div><div class="big">${cpv ? eur(cpv) : '—'}</div><div class="expl">Was ein geöffneter Seitenaufruf im Schnitt kostet.</div></div>
  </div>
  <h2 style="margin-top:22px"><span class="em"></span>Anzeigengruppen im Detail <span class="muted" style="font-weight:400;font-size:.85rem">(letzte 30 Tage)</span></h2>
  <div class="card scroll">
    <table><thead><tr><th>Anzeigengruppe</th><th class="num">Erreicht</th><th class="num">Eingeblendet</th><th class="num">Häufigkeit</th><th class="num">Seitenaufrufe</th><th class="num">Kosten</th><th class="num">Ø/Aufruf</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>
  <div class="note"><b>Kurz erklärt:</b> „Erreicht" sind verschiedene Menschen, „Eingeblendet" zählt jede Einblendung — dieselbe Person mehrfach. „Häufigkeit" ist beides geteilt: wie oft ein Mensch die Anzeige im Schnitt gesehen hat.${freqHint}<br><b>Warum „30 Tage" den heutigen Tag nicht enthält:</b> Meta rechnet Zeiträume bis gestern ab. Eine Kampagne, die heute startet, taucht in der 30-Tage-Spalte erst morgen auf — deshalb steht der heutige Stand zusätzlich darunter.<br><b>Seitenaufrufe bei 0?</b> Dann verfolgt die laufende Kampagne ein anderes Ziel — etwa Bewerbungen oder Nachrichten statt Klicks auf eine Webseite. Reichweite und Kosten stimmen trotzdem.<br><b>Warum Meta und Google Analytics hier abweichen:</b> Meta zählt jeden Klick selbst, Analytics erst nach Zustimmung zum Cookie-Banner. Die Analytics-Zahl liegt darum systematisch niedriger. Beides ist richtig, es wird nur Unterschiedliches gezählt.</div>`;
}

const html = `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="icon" type="image/svg+xml" href="stax-icon.svg">
<link rel="manifest" href="stax-manifest.webmanifest">
<meta name="apple-mobile-web-app-title" content="STAX">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#2f2f2f">
<link rel="apple-touch-icon" href="stax-icon-vollflaechig.svg">
<script>(function(){try{var t=localStorage.getItem('meier-theme')||'light';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();</script>
<title>Meier Marketing-Cockpit</title>
<style>
  :root{
    --bg:#eef2f5; --card:#ffffff; --ink:#152230; --muted:#5b6b7a; --line:#dce4ea;
    --primary:#0e7490; --primary-soft:#e0f2f7; --heat:#ea580c;
    --green:#15803d; --amber:#b45309; --red:#b91c1c; --gut-soft:#dcfce7;
    --green-bg:#dcfce7; --amber-bg:#fef3c7; --red-bg:#fee2e2;
    --shadow:0 1px 2px rgba(16,32,48,.06),0 4px 16px rgba(16,32,48,.05);
  }
  @media (prefers-color-scheme:dark){:root:not([data-theme=light]){
    --bg:#0e1620; --card:#182430; --ink:#e6edf3; --muted:#93a4b3; --line:#2a3a49;
    --primary:#38bdf8; --primary-soft:#0c2733; --heat:#fb923c;
    --green:#4ade80; --amber:#fbbf24; --red:#f87171; --gut-soft:#14321f;
    --green-bg:#0f2e1c; --amber-bg:#332410; --red-bg:#361618;
    --shadow:0 1px 2px rgba(0,0,0,.3),0 6px 20px rgba(0,0,0,.35);
  }}
  :root[data-theme=dark]{
    --bg:#0e1620; --card:#182430; --ink:#e6edf3; --muted:#93a4b3; --line:#2a3a49;
    --primary:#38bdf8; --primary-soft:#0c2733; --heat:#fb923c;
    --green:#4ade80; --amber:#fbbf24; --red:#f87171;
    --green-bg:#0f2e1c; --amber-bg:#332410; --red-bg:#361618;
    --shadow:0 1px 2px rgba(0,0,0,.3),0 6px 20px rgba(0,0,0,.35);
  }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);
    font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5;
    font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1000px;margin:0 auto;padding:28px 20px 64px}
  header.top{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:6px}
  h1{font-size:1.6rem;margin:0;letter-spacing:-.025em;font-weight:700}
  .themebtn{background:var(--card);border:1px solid var(--line);color:var(--ink);border-radius:20px;padding:6px 13px;font-size:.82rem;cursor:pointer;font-family:inherit;white-space:nowrap}
  .themebtn:hover{border-color:var(--primary)}
  .sub{color:var(--muted);font-size:.9rem;margin:0 0 4px}
  .sub b{color:var(--ink)}
  h2{font-size:1.06rem;margin:34px 0 12px;display:flex;align-items:center;gap:9px}
  h2 .em{width:5px;height:20px;border-radius:3px;background:var(--primary);display:inline-block}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 17px;box-shadow:var(--shadow);overflow-x:auto}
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
  table{width:100%;border-collapse:collapse;font-size:.9rem;min-width:420px}
  th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line)}
  th{font-size:.74rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
  td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
  tr:last-child td{border-bottom:none}
  .barcell{width:34%}
  .bar{display:inline-block;height:9px;border-radius:5px;background:var(--primary);vertical-align:middle;min-width:2px}
  .barpct{font-size:.78rem;color:var(--muted);margin-left:8px}
  .hint{font-size:.8rem;color:var(--amber)}
  .note{background:var(--primary-soft);border:1px solid var(--line);border-radius:12px;padding:13px 15px;font-size:.88rem;margin-top:14px}
  .note b{color:var(--primary)}
  .periods{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
  .per{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:13px 15px;box-shadow:var(--shadow)}
  .per .t{font-size:.8rem;color:var(--muted)} .per .v{font-size:1.5rem;font-weight:700} .per .row2{margin-top:5px}
  .pending{opacity:.75;font-style:italic}
  .gloss dt{font-weight:600;margin-top:10px} .gloss dd{margin:2px 0 0;color:var(--muted);font-size:.9rem}
  footer{margin-top:40px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:.82rem}
  .legend{display:flex;gap:16px;flex-wrap:wrap;font-size:.8rem;color:var(--muted);margin-top:8px}
  .legend span{display:flex;align-items:center;gap:6px}
  @media (max-width:600px){
    .wrap{padding:18px 13px 48px}
    h1{font-size:1.32rem}
    .sub{font-size:.84rem}
    h2{font-size:1rem;margin:28px 0 10px}
    .kpi .big{font-size:1.75rem}
    .per .v{font-size:1.35rem}
    .card{padding:14px 14px;border-radius:12px}
    th,td{padding:8px 8px}
    .barcell{width:26%}
    .legend{gap:10px 14px}
  }

  /* ---- Reiter ---- */
  /* Reiter als Segmentschalter - eine zusammenhaengende Leiste statt loser Knoepfe */
  .tabs{display:inline-flex;gap:3px;margin:20px 0 20px;flex-wrap:wrap;
    background:var(--card);border:1px solid var(--line);border-radius:12px;
    padding:4px;box-shadow:var(--shadow)}
  .tabs .tab{appearance:none;background:none;border:0;
    padding:9px 18px;font:inherit;font-weight:600;font-size:.93rem;
    color:var(--muted);cursor:pointer;border-radius:9px;transition:background .13s,color .13s}
  .tabs .tab:hover{color:var(--ink);background:var(--primary-soft)}
  .tabs .tab[aria-selected=true]{color:#fff;background:var(--primary)}
  .tabs .tab:focus-visible{outline:2px solid var(--primary);outline-offset:2px}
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
  .lage{margin:14px 0 0;font-size:.92rem;padding-left:12px;border-left:3px solid var(--line)}
  .lage.green{border-left-color:var(--green)}
  .lage.amber{border-left-color:var(--amber)}
  .lage.red{border-left-color:var(--red)}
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
    .tabs .tab{padding:9px 11px;font-size:.88rem}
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
</style>

<div class="wrap">
  <header class="top">
    <h1>Marketing-Überblick — Meier Sanitär</h1>
    <button id="themeBtn" class="themebtn" type="button" aria-label="Hell oder Dunkel umschalten">☾ Dunkel</button>
  </header>
  <p class="sub">Automatisch aktualisiert · Stand: <b>${dt(d.generatedAt)}</b> Uhr &nbsp;·&nbsp; Quellen: Google Analytics + Google Search Console</p>

  <div class="legend">
    <span>${light('green')} gut / im Plus</span>
    <span>${light('amber')} beobachten</span>
    <span>${light('red')} rückläufig</span>
    <span>▲ mehr als Vorperiode &nbsp; ▼ weniger</span>
  </div>

  <nav class="tabs" role="tablist" aria-label="Bereiche">
    <button class="tab" role="tab" data-pane="p-budget" aria-selected="false">Budget</button>
    <button class="tab" role="tab" data-pane="p-kampagnen" aria-selected="false">Kampagnen</button>
    <button class="tab" role="tab" data-pane="p-website" aria-selected="true">Website &amp; Suche</button>
  </nav>

  <section class="pane" id="p-budget" role="tabpanel" hidden>
    <div id="budgetInhalt">${budgetTresor ? '' : '<div class="card pending"><p style="margin:0">📌 <b>Noch nicht eingerichtet.</b> Für das Budget fehlt das Passwort (GitHub-Secret <code>BUDGET_PASS</code>). Solange es fehlt, werden hier bewusst keine Zahlen veröffentlicht.</p></div>'}</div>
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
  <h2><span class="em"></span>Auf einen Blick</h2>
  <div class="grid">
    <div class="card kpi">
      <div class="label">${light(kpiLightVisitors)} Besucher · letzte 7 Tage</div>
      <div class="big">${nf(vis7)}</div>
      <div class="row2">${trendBadge(vis7, vis7p)} <span class="muted" style="font-size:.8rem">ggü. Vorwoche (${nf(vis7p)})</span></div>
      <div class="expl">Verschiedene Menschen, die deine Website besucht haben.</div>
    </div>
    <div class="card kpi">
      <div class="label">${light('green')} Besucher · gestern</div>
      <div class="big">${nf(visYest)}</div>
      <div class="row2">${trendBadge(visYest, ga.dayBefore.totalUsers)} <span class="muted" style="font-size:.8rem">ggü. Vortag (${nf(ga.dayBefore.totalUsers)})</span></div>
      <div class="expl">Tagesaktuelle Besucherzahl von gestern.</div>
    </div>
    <div class="card kpi">
      <div class="label">${light(kpiLightLeads)} Anfragen · letzte 28 Tage</div>
      <div class="big">${nf(leads28)}</div>
      <div class="row2"><span class="muted" style="font-size:.8rem">${nf(ga.leads7.total)} in den letzten 7 Tagen</span></div>
      <div class="expl">Angebote, Terminbuchungen & Kontakt-Klicks zusammen.</div>
    </div>
    <div class="card kpi">
      <div class="label">${light(kpiLightClicks)} Google-Suche · Klicks (28 T.)</div>
      <div class="big">${nf(scClicks)}</div>
      <div class="row2">${trendBadge(scClicks, scClicksP)} <span class="muted" style="font-size:.8rem">ggü. Vorperiode (${nf(scClicksP)})</span></div>
      <div class="expl">Klicks aus der unbezahlten Google-Suche auf deine Seite.</div>
    </div>
  </div>

  <h2><span class="em"></span>Website-Besucher</h2>
  <div class="periods">
    <div class="per"><div class="t">Gestern</div><div class="v">${nf(visYest)}</div><div class="row2">${trendBadge(visYest, ga.dayBefore.totalUsers)}</div></div>
    <div class="per"><div class="t">Letzte 7 Tage</div><div class="v">${nf(vis7)}</div><div class="row2">${trendBadge(vis7, vis7p)}</div></div>
    <div class="per"><div class="t">Letzte 28 Tage</div><div class="v">${nf(ga.month.current.totalUsers)}</div><div class="row2">${trendBadge(ga.month.current.totalUsers, ga.month.previous.totalUsers)}</div></div>
  </div>
  <p class="sub" style="margin-top:10px">Der Pfeil vergleicht immer mit dem gleich langen Zeitraum davor. Ein Minus im Sommer ist oft saisonal (Urlaubszeit).</p>

  <h2><span class="em"></span>Woher kommen die Besucher? <span class="muted" style="font-weight:400;font-size:.85rem">(letzte 28 Tage, nach Sitzungen)</span></h2>
  <div class="card">
    <table><thead><tr><th>Kanal</th><th class="num">Sitzungen</th><th>Anteil</th></tr></thead>
    <tbody>${channelRows()}</tbody></table>
  </div>
  <div class="note"><b>Kurz erklärt:</b> „Direkt" = Leute, die deinen Namen kennen (Stammkunden, Lesezeichen). „Google-Suche (unbezahlt)" = kostenlose Treffer. „Google Ads (bezahlt)" = deine Anzeigen. Ein gesunder Mix aus allen dreien ist das Ziel.</div>

  <h2><span class="em"></span>Anfragen &amp; Kontakt-Aktionen <span class="muted" style="font-weight:400;font-size:.85rem">(7 / 28 Tage)</span></h2>
  <div class="card">
    <table><thead><tr><th>Aktion</th><th class="num">7 Tage</th><th class="num">28 Tage</th></tr></thead>
    <tbody>${leadRows()}</tbody></table>
  </div>
  <div class="note">Das sind die messbaren „Türklinken-Bewegungen" auf der Website. <b>Anmeldung Thementage</b> zählt jede abgeschickte Anmeldung — welchen Vortrag jemand dabei wählt, wird getrennt erfasst und hier bewusst <i>nicht</i> mitgezählt, sonst würde dieselbe Anmeldung doppelt erscheinen.<br><b>Wichtig für Vergleiche:</b> Auf der Anmeldeseite (forms.meier-shk.info) lädt die Messung <b>seit 15.09.2026 erst nach Zustimmung</b> zum Cookie-Banner. Zahlen von dieser Seite davor und danach sind deshalb nicht direkt vergleichbar — ein Rückgang ist hier kein Einbruch, sondern das Schließen einer Lücke. Klicks auf Telefon/E-Mail hängen aus demselben Grund an der Zustimmung.</div>

  <h2><span class="em"></span>Google-Suche (Sichtbarkeit) <span class="muted" style="font-weight:400;font-size:.85rem">(${dateOnly(d.dateInfo.scRange28[0])}–${dateOnly(d.dateInfo.scRange28[1])})</span></h2>
  <div class="grid">
    <div class="card kpi"><div class="label">Impressionen</div><div class="big">${nf(sc.last28.impressions)}</div><div class="row2">${trendBadge(sc.last28.impressions, sc.prev28.impressions)}</div><div class="expl">So oft wurdest du in Google angezeigt.</div></div>
    <div class="card kpi"><div class="label">Klicks</div><div class="big">${nf(sc.last28.clicks)}</div><div class="row2">${trendBadge(sc.last28.clicks, sc.prev28.clicks)}</div><div class="expl">So oft wurde auf dich geklickt.</div></div>
    <div class="card kpi"><div class="label">Klickrate (CTR)</div><div class="big">${pf1(sc.last28.ctr * 100)} %</div><div class="row2">${trendBadge(sc.last28.ctr, sc.prev28.ctr)}</div><div class="expl">Von 100 Anzeigen bei Google, wie viele klicken.</div></div>
    <div class="card kpi"><div class="label">Ø Position</div><div class="big">${pf1(sc.last28.position)}</div><div class="row2">${trendBadge(sc.last28.position, sc.prev28.position, false)}</div><div class="expl">Deine Platzierung (1 = ganz oben). Kleiner ist besser.</div></div>
  </div>

  <h2 style="margin-top:22px"><span class="em"></span>Top-Suchbegriffe</h2>
  <div class="card">
    <table><thead><tr><th>Suchbegriff bei Google</th><th class="num">Klicks</th><th class="num">Anzeigen</th><th class="num">Ø Pos.</th></tr></thead>
    <tbody>${queryRows()}</tbody></table>
  </div>
  <div class="note"><b>Wichtig zu verstehen:</b> Die meisten Klicks kommen über deinen <b>Namen</b> („Stefan Meier", „Meier Eichstetten"). Das ist top für Bekanntheit, heißt aber: Bei allgemeinen Suchen wie „Bad sanieren" oder „Wärmepumpe" wirst du noch selten gefunden. Genau da setzen die neuen Google-Ads-Kampagnen an — und langfristig die Suchmaschinen-Optimierung.</div>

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
<script>window.STAX=${JSON.stringify({ budgetTresor })};</script>
<script>${appCode}</script>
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
  if(!(ausLink && zeige(ausLink,false)) && !(gemerkt && zeige(gemerkt,false))) zeige('p-website',false);
  // Ein geteilter Link wie .../#budget wechselt den Reiter auch, wenn die Seite
  // schon offen ist - ein Hash-Wechsel laedt die Seite nicht neu.
  window.addEventListener('hashchange', function(){
    if(location.hash) zeige('p'+'-'+location.hash.slice(1), false);
  });
})();
</script>
<script>if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');</script>
`;

fs.writeFileSync(path.join(__dirname, 'dashboard.html'), html);
console.log('dashboard.html geschrieben (' + html.length + ' Zeichen).');
