// Full data fetch for the Meier marketing dashboard.
// Writes data.json with all metrics used by the dashboard.
const fs = require('fs');
const path = require('path');
const { getAccessToken, ga4RunReport, scQuery, iso, daysAgo, GA4_PROPERTY, GA4_PROPERTY_BADWERK, SC_SITE_BADWERK } = require('./lib');
const { baueAlleFassungen, ladePlan } = require('./budget');

const LEAD_EVENTS = [
  'telefon_click', 'mail_click', 'termin_bad_ausstellung',
  'termin_heizung_infoabend', 'bad_angebot_absenden',
  'thementag_anmeldung',
];
// Bewusst NICHT in LEAD_EVENTS: 'thementag_vortrag'. Das ist nur die Wahl des Vortrags
// innerhalb einer bereits gezaehlten Anmeldung - es mitzuzaehlen wuerde doppelt zaehlen.


/* In GA4 als Schluesselereignis markiert - JE PROPERTY, denn die Markierung
 * gilt immer nur in der Property, in der sie gesetzt wurde.
 *
 * Wozu die Liste: GA4 zaehlt ein Schluesselereignis erst ab dem Tag der
 * Markierung, rueckwirkend nichts. Ohne diese Liste stuende im Dashboard
 * tagelang "ist noch kein Schluesselereignis", obwohl die Markierung laengst
 * sitzt - daran ist der Nutzer bei termin_badwerk haengen geblieben.
 *
 * Von Hand gepflegt, weil der saubere Weg (GA4-Admin-API) eigene Rechte
 * braeuchte. Ein Name zu viel faellt auf, sobald das Ereignis feuert und
 * trotzdem nicht zaehlt. Stand 30.12.2026. */
const MARKIERT_JE_PROPERTY = {
  // Meier (333068678)
  meier: new Set([
    'bad_angebot_absenden', 'bewerbung_absenden', 'calendly_click', 'mail_click',
    'purchase', 'telefon_click', 'termin_bad_ausstellung', 'termin_badwerk',
    'termin_heizung_infoabend', 'thementag_anmeldung',
    // am 30.12.2026 ergaenzt, Formular-Anfragen der Danke-Seiten:
    'anfrage_bad', 'anfrage_dusche', 'anfrage_heizung', 'anfrage_klima',
    'anfrage_rueckruf', 'anfrage_waermepumpe',
  ]),
  /* Badwerk (519485320). Am 31.12.2026 in der Oberflaeche nachgesehen: der Stern
   * bei termin_badwerk ist gefuellt, Stream "Badwerk Webseite". Hier stand bis
   * dahin faelschlich eine leere Liste - die Markierung vom 30.12. war nie
   * nachgetragen worden. close_convert_lead und qualify_lead trage ich NICHT
   * ein: die sind von GA4 vorangelegt, haben keine Streamdaten und feuern nie. */
  badwerk: new Set(['termin_badwerk']),
};
function num(v) { return v == null ? 0 : Number(v); }

// GA4 report with two date ranges -> returns totals for [current, previous]
async function ga4Totals(token, metrics, curFrom, curTo, prevFrom, prevTo, property) {
  const r = await ga4RunReport(token, {
    dateRanges: [
      { startDate: iso(curFrom), endDate: iso(curTo) },
      { startDate: iso(prevFrom), endDate: iso(prevTo) },
    ],
    metrics: metrics.map((name) => ({ name })),
  }, property);
  const out = { current: {}, previous: {} };
  // rows carry a dateRange dimension implicitly via metricValues per range? No:
  // with multiple dateRanges and no dimensions, GA4 returns one row per range.
  (r.rows || []).forEach((row) => {
    const rangeName = row.dimensionValues ? row.dimensionValues[0].value : null;
    const bucket = rangeName === 'date_range_1' ? out.previous : out.current;
    metrics.forEach((m, i) => { bucket[m] = num(row.metricValues[i].value); });
  });
  // Fallback: if only one row returned
  if (Object.keys(out.current).length === 0 && r.rows && r.rows[0]) {
    metrics.forEach((m, i) => { out.current[m] = num(r.rows[0].metricValues[i].value); });
  }
  return out;
}

async function ga4Single(token, metrics, from, to, property) {
  const r = await ga4RunReport(token, {
    dateRanges: [{ startDate: iso(from), endDate: iso(to) }],
    metrics: metrics.map((name) => ({ name })),
  }, property);
  const out = {};
  if (r.rows && r.rows[0]) metrics.forEach((m, i) => { out[m] = num(r.rows[0].metricValues[i].value); });
  else metrics.forEach((m) => { out[m] = 0; });
  return out;
}

async function ga4Breakdown(token, dimension, metric, from, to, limit, property) {
  const r = await ga4RunReport(token, {
    dateRanges: [{ startDate: iso(from), endDate: iso(to) }],
    dimensions: [{ name: dimension }],
    metrics: [{ name: metric }],
    orderBys: [{ metric: { metricName: metric }, desc: true }],
    limit: limit || 10,
  }, property);
  return (r.rows || []).map((row) => ({
    key: row.dimensionValues[0].value,
    value: num(row.metricValues[0].value),
  }));
}

async function ga4Leads(token, from, to, property) {
  const r = await ga4RunReport(token, {
    dateRanges: [{ startDate: iso(from), endDate: iso(to) }],
    dimensions: [{ name: 'eventName' }],
    metrics: [{ name: 'eventCount' }],
    dimensionFilter: {
      filter: { fieldName: 'eventName', inListFilter: { values: LEAD_EVENTS } },
    },
  }, property);
  const map = {};
  let total = 0;
  (r.rows || []).forEach((row) => {
    const name = row.dimensionValues[0].value;
    const c = num(row.metricValues[0].value);
    map[name] = c; total += c;
  });
  return { total, byEvent: map };
}

// ALLE Ereignisse einer Property, nicht nur die bekannte Lead-Liste.
// Die Metrik 'keyEvents' verraet nebenbei, welche davon in GA4 als
// Schluesselereignis markiert sind - genau die kann Google Ads importieren.
// Faellt die Metrik aus (aeltere API-Antwort), bleiben wenigstens die Zahlen.
async function ga4AlleEreignisse(token, from, to, property) {
  /* Welche Markierungsliste gilt? Die Badwerk-Property kennen wir beim Namen,
   * alles andere ist Meier. */
  const markiert = String(property) === String(GA4_PROPERTY_BADWERK)
    ? MARKIERT_JE_PROPERTY.badwerk
    : MARKIERT_JE_PROPERTY.meier;
  const body = {
    dateRanges: [{ startDate: iso(from), endDate: iso(to) }],
    dimensions: [{ name: 'eventName' }],
    metrics: [{ name: 'eventCount' }, { name: 'keyEvents' }],
    limit: 200,
  };
  let r;
  try {
    r = await ga4RunReport(token, body, property);
  } catch (e) {
    body.metrics = [{ name: 'eventCount' }];
    r = await ga4RunReport(token, body, property);
  }
  const hatKey = (r.metricHeaders || []).length > 1;
  return (r.rows || []).map((row) => {
    const name = row.dimensionValues[0].value;
    const gezaehlt = hatKey ? num(row.metricValues[1].value) > 0 : null;
    return {
      name,
      anzahl: num(row.metricValues[0].value),
      schluessel: hatKey ? num(row.metricValues[1].value) : 0,
      /* Zwei Dinge, die leicht zu verwechseln sind: GA4 ZAEHLT ein
       * Schluesselereignis erst ab dem Tag, an dem man es markiert -
       * rueckwirkend passiert nichts. Wer heute markiert, sieht also noch
       * tagelang eine Null, obwohl die Markierung sitzt.
       * Frueher schlossen wir allein aus dieser Null "ist kein
       * Schluesselereignis" und warnten weiter. Genau darueber ist der
       * Nutzer bei termin_badwerk gestolpert.
       * Darum gilt jetzt: gezaehlt ODER in der gepflegten Liste unten. */
      istSchluesselereignis: gezaehlt === null ? null : (gezaehlt || markiert.has(name)),
    };
  }).sort((a, b) => b.anzahl - a.anzahl);
}

// Badwerk liegt in einer EIGENEN GA4-Property. Ist das Dienstkonto dort noch nicht
// als Betrachter eingetragen, antwortet Google mit 403 - dann sagt die Seite das,
// statt stillschweigend eine leere Marke zu zeigen.
/* Suchzahlen fuer Badwerk aus der eigenen Search-Console-Property.
 * Bewusst in einem EIGENEN try: Fehlt dem Dienstkonto dort der Zugriff, soll nur
 * dieser Teil leer bleiben - die GA4-Zahlen von Badwerk kommen trotzdem durch.
 * Zeitraum wie bei Meier: bis vor drei Tagen, denn die Search Console hinkt nach. */
async function fetchBadwerkSuche(token) {
  const S = SC_SITE_BADWERK;
  const totals = async (from, to) => {
    const r = await scQuery(token, { startDate: iso(from), endDate: iso(to), dimensions: [], rowLimit: 1 }, S);
    const x = (r.rows && r.rows[0]) || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    return { clicks: x.clicks, impressions: x.impressions, ctr: x.ctr, position: x.position };
  };
  try {
    const [last28, prev28, queries, pages] = await Promise.all([
      totals(daysAgo(30), daysAgo(3)),
      totals(daysAgo(58), daysAgo(31)),
      scQuery(token, { startDate: iso(daysAgo(30)), endDate: iso(daysAgo(3)), dimensions: ['query'], rowLimit: 10 }, S),
      scQuery(token, { startDate: iso(daysAgo(30)), endDate: iso(daysAgo(3)), dimensions: ['page'], rowLimit: 6 }, S),
    ]);
    return {
      status: 'live',
      last28, prev28,
      topQueries: (queries.rows || []).map((r) => ({
        query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position,
      })),
      topPages: (pages.rows || []).map((r) => ({
        page: r.keys[0], clicks: r.clicks, impressions: r.impressions,
      })),
    };
  } catch (e) {
    return { status: 'pending', note: 'Badwerk-Suchzahlen fehlen noch: ' + e.message };
  }
}

async function fetchBadwerk(token) {
  const M = ['totalUsers', 'sessions', 'screenPageViews'];
  try {
    // Dieselben Kennzahlen wie fuer Meier, damit der Reiter "Website & Suche"
    // beide Marken nebeneinander - und auf Wunsch addiert - zeigen kann.
    const [ereignisse, yesterday, dayBefore, w, m, channels, topPages, leads7, leads28] =
      await Promise.all([
        ga4AlleEreignisse(token, daysAgo(28), daysAgo(1), GA4_PROPERTY_BADWERK),
        ga4Single(token, M, daysAgo(1), daysAgo(1), GA4_PROPERTY_BADWERK),
        ga4Single(token, M, daysAgo(2), daysAgo(2), GA4_PROPERTY_BADWERK),
        ga4Totals(token, M, daysAgo(7), daysAgo(1), daysAgo(14), daysAgo(8), GA4_PROPERTY_BADWERK),
        ga4Totals(token, M, daysAgo(28), daysAgo(1), daysAgo(56), daysAgo(29), GA4_PROPERTY_BADWERK),
        ga4Breakdown(token, 'sessionDefaultChannelGroup', 'sessions', daysAgo(28), daysAgo(1), 8, GA4_PROPERTY_BADWERK),
        ga4Breakdown(token, 'pagePath', 'screenPageViews', daysAgo(28), daysAgo(1), 6, GA4_PROPERTY_BADWERK),
        ga4Leads(token, daysAgo(7), daysAgo(1), GA4_PROPERTY_BADWERK),
        ga4Leads(token, daysAgo(28), daysAgo(1), GA4_PROPERTY_BADWERK),
      ]);
    const searchConsole = await fetchBadwerkSuche(token);
    return {
      status: 'live',
      property: GA4_PROPERTY_BADWERK,
      searchConsole,
      nutzer28: m.current.totalUsers,
      sitzungen28: m.current.sessions,
      ereignisse,
      ga4: { yesterday, dayBefore, week: w, month: m, channels, topPages, leads7, leads28 },
    };
  } catch (e) {
    return { status: 'pending', ereignisse: [],
      note: 'Die Badwerk-Zahlen fehlen noch: ' + e.message };
  }
}

// Liest die Google-Tabelle "Meier Ads Daten", die das Google-Ads-Skript taeglich befuellt.
const ADS_SHEET_ID = '1H9QwjIKgG89hQIoS05RTU70v-tFHoJ2sV1lUaaBdxiU';
async function fetchAds(token) {
  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${ADS_SHEET_ID}/values/A1:I60?valueRenderOption=UNFORMATTED_VALUE`,
      { headers: { Authorization: 'Bearer ' + token } }
    );
    const j = await res.json();
    if (j.error || !j.values) return { status: 'pending', note: 'Ads-Daten noch nicht verfügbar (Tabelle leer).' };
    const vals = j.values;
    const rawStand = vals[0] && vals[0][1];
    // Google Sheets liefert Datum/Zeit als Serien-Zahl (Tage seit 1899-12-30) -> in lesbares Datum wandeln.
    let stand = '';
    if (typeof rawStand === 'number') {
      const ms = Math.round((rawStand - 25569) * 86400000);
      const dd = new Date(ms), p = (n) => String(n).padStart(2, '0');
      stand = `${dd.getUTCFullYear()}-${p(dd.getUTCMonth() + 1)}-${p(dd.getUTCDate())} ${p(dd.getUTCHours())}:${p(dd.getUTCMinutes())}`;
    } else if (rawStand) {
      stand = String(rawStand);
    }
    const camps = [];
    for (let i = 3; i < vals.length; i++) {
      const r = vals[i];
      if (!r || !r[0]) continue;
      camps.push({
        name: String(r[0]),
        clicks28: num(r[1]), impr28: num(r[2]), cost28: num(r[3]), conv28: num(r[4]),
        clicks7: num(r[5]), cost7: num(r[6]), conv7: num(r[7]),
        // Spalte I kam spaeter dazu. Aelteren Zeilen fehlt sie - dann lieber nichts
        // behaupten als faelschlich "Aktiv" anzeigen.
        kampagnenstatus: r[8] ? String(r[8]) : '',
      });
    }
    const sum = (k) => camps.reduce((s, c) => s + (c[k] || 0), 0);
    return {
      status: 'live',
      stand,
      campaigns: camps,
      total28: { clicks: sum('clicks28'), impr: sum('impr28'), cost: sum('cost28'), conv: sum('conv28') },
      total7: { clicks: sum('clicks7'), cost: sum('cost7'), conv: sum('conv7') },
    };
  } catch (e) {
    return { status: 'pending', note: 'Ads-Daten konnten nicht gelesen werden: ' + e.message };
  }
}

// Monatssummen je Kampagne seit Jahresbeginn (Blatt "Monate" derselben Tabelle).
// Grundlage des Budget-Tabs. Fehlt das Blatt, liefert die API 400 -> leere Liste,
// und das Dashboard sagt sauber, dass das Ads-Skript noch nachgezogen werden muss.
async function fetchAdsMonate(token) {
  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${ADS_SHEET_ID}/values/Monate!A1:F400?valueRenderOption=UNFORMATTED_VALUE`,
      { headers: { Authorization: 'Bearer ' + token } }
    );
    const j = await res.json();
    if (j.error || !j.values) {
      return { status: 'pending', zeilen: [], note: 'Das Ads-Skript schreibt das Blatt "Monate" noch nicht.' };
    }
    const vals = j.values;
    const zeilen = [];
    for (let i = 3; i < vals.length; i++) {
      const r = vals[i];
      if (!r || !r[0] || !r[1]) continue;
      zeilen.push({
        name: String(r[0]), monat: String(r[1]),
        klicks: num(r[2]), impr: num(r[3]), kosten: num(r[4]), conv: num(r[5]),
      });
    }
    return { status: zeilen.length ? 'live' : 'pending', zeilen,
             note: zeilen.length ? '' : 'Blatt "Monate" ist noch leer.' };
  } catch (e) {
    return { status: 'pending', zeilen: [], note: 'Monatsdaten nicht lesbar: ' + e.message };
  }
}


// Print- und Medienrechnungen (Blatt "Print" derselben Tabelle).
// -----------------------------------------------------------------------------
// Warum ueber die Tabelle und nicht als Eingabemaske im Dashboard: Das Dashboard
// ist eine einzelne HTML-Datei auf GitHub Pages - sie kann nichts speichern.
// Google Sheets kann der Nutzer dagegen vom Handy wie vom Rechner tippen, es
// merkt sich wer was geaendert hat, und der Weg ueber dieses Blatt steht schon
// fuer die Ads-Zahlen. Eine Zeile je Rechnung:
//
//   A Datum (01.03.2027 oder 2027-03-01)  B Medium  C Betrag netto  D Notiz
//
// Zeile 1 ist die Ueberschrift. Alles ab Zeile 2 wird gelesen. Der Betrag darf
// "1.234,50" heissen - die deutsche Schreibweise wird umgerechnet.
async function fetchPrint(token) {
  const leer = { status: 'pending', zeilen: [], monate: {}, summe: 0, uebersprungen: [],
                 note: 'Das Blatt "Print" gibt es noch nicht. Lege es in derselben '
                     + 'Tabelle an: Datum | Medium | Betrag netto | Notiz.' };
  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${ADS_SHEET_ID}/values/Print!A1:D400`,
      { headers: { Authorization: 'Bearer ' + token } }
    );
    const j = await res.json();
    if (j.error || !j.values) return leer;

    const zeilen = [], monate = {}, uebersprungen = [];
    for (let i = 1; i < j.values.length; i++) {
      const r = j.values[i];
      if (!r || !r[0] || r[2] === undefined || r[2] === '') continue;
      // Eine Zeile, die hier durchfaellt, waere ein stilles Loch im Budget.
      // Darum wird sie gemeldet, statt einfach zu verschwinden.
      const monat = alsMonat(String(r[0]));
      if (!monat) { uebersprungen.push('Zeile ' + (i + 1) + ': Datum "' + String(r[0]).slice(0, 20) + '" nicht lesbar'); continue; }
      const betrag = alsBetrag(r[2]);
      if (!betrag) { uebersprungen.push('Zeile ' + (i + 1) + ': Betrag "' + String(r[2]).slice(0, 20) + '" nicht lesbar'); continue; }
      zeilen.push({ datum: String(r[0]).trim(), monat,
                    medium: String(r[1] || '').trim() || 'Ohne Angabe',
                    betrag, notiz: String(r[3] || '').trim() });
      monate[monat] = Math.round(((monate[monat] || 0) + betrag) * 100) / 100;
    }
    zeilen.sort((a, b) => (a.monat < b.monat ? -1 : a.monat > b.monat ? 1 : 0));
    const summe = Math.round(zeilen.reduce((s, z) => s + z.betrag, 0) * 100) / 100;
    return { status: zeilen.length ? 'live' : 'pending', zeilen, monate, summe, uebersprungen,
             note: zeilen.length ? '' : 'Das Blatt "Print" ist noch leer.' };
  } catch (e) {
    return Object.assign({}, leer, { note: 'Print-Blatt nicht lesbar: ' + e.message });
  }
}

// "01.03.2027", "1.3.2027", "2027-03-01" und das Serien-Datum aus Sheets
// werden alle zu "2027-03". Was sich nicht deuten laesst, faellt raus - lieber
// eine Zeile uebersehen als einen Betrag im falschen Monat.
function alsMonat(roh) {
  const t = String(roh).trim();
  let m = t.match(/^(\d{4})-(\d{1,2})/);
  if (m) return m[1] + '-' + String(m[2]).padStart(2, '0');
  m = t.match(/^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})/);
  if (m) return m[3] + '-' + String(m[2]).padStart(2, '0');
  if (/^\d+$/.test(t)) {                       // Sheets-Serienzahl ab 30.12.1899
    const d = new Date(Date.UTC(1899, 11, 30) + Number(t) * 86400000);
    if (!isNaN(d)) return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
  }
  return null;
}

// "1.234,50 EUR" -> 1234.5 ; "1234.50" -> 1234.5 ; "1.200" -> 1200
//
// Der Punkt ist die Falle: In "1234.50" trennt er die Cent, in "1.200" die
// Tausender. Ohne diese Unterscheidung wurde aus einer Rechnung ueber 1.200 EUR
// ein Betrag von 1,20 EUR - gefunden beim Test am 30.12.2026. Die Regel:
// Steht ein Komma im Text, ist es deutsch geschrieben und jeder Punkt trennt
// Tausender. Ohne Komma zaehlen die Ziffern NACH dem letzten Punkt - genau
// drei heisst Tausenderpunkt, eine oder zwei heissen Cent.
function alsBetrag(roh) {
  if (typeof roh === 'number') return Math.round(roh * 100) / 100;
  let t = String(roh).replace(/[^\d.,-]/g, '');
  if (t.indexOf(',') > -1) {
    t = t.replace(/\./g, '').replace(',', '.');
  } else if (/\.\d{3}(\.|$)/.test(t)) {
    t = t.replace(/\./g, '');
  }
  const n = parseFloat(t);
  return isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

// --- Meta (Facebook/Instagram) Werbeanzeigen ---------------------------------
// Liest die Kennzahlen ueber die Meta Marketing API. Das Zugriffstoken kommt
// AUSSCHLIESSLICH aus der Umgebung (GitHub-Secret META_TOKEN) und steht nirgends
// im Repository - das Repo ist oeffentlich.
// Ohne Token liefert die Funktion sauber einen "pending"-Zustand, das Dashboard
// baut dann ganz normal weiter und zeigt den Abschnitt als "wird ergaenzt".
const META_ACT = 'act_713236902548592';
const META_VER = 'v26.0';

function metaAction(actions, type) {
  if (!Array.isArray(actions)) return 0;
  const hit = actions.find((a) => a.action_type === type);
  return hit ? num(hit.value) : 0;
}

async function metaGet(edge, params, token) {
  const qs = new URLSearchParams(Object.assign({ access_token: token }, params));
  const res = await fetch(`https://graph.facebook.com/${META_VER}/${edge}?${qs}`);
  const j = await res.json();
  // Fehlermeldungen von Meta koennen das Token spiegeln - nur die Message durchreichen.
  if (j.error) throw new Error(String(j.error.message || j.error.type || 'unbekannter Fehler'));
  return j;
}

async function metaInsights(token, preset) {
  const j = await metaGet(`${META_ACT}/insights`, {
    level: 'adset',
    fields: 'campaign_name,adset_name,impressions,reach,frequency,spend,clicks,actions',
    date_preset: preset,
    limit: '100',
  }, token);
  return (j.data || []).map((r) => ({
    campaign: r.campaign_name || '',
    adset: r.adset_name || '',
    impressions: num(r.impressions),
    reach: num(r.reach),
    frequency: num(r.frequency),
    spend: num(r.spend),
    clicks: num(r.clicks),
    linkClicks: metaAction(r.actions, 'link_click'),
    pageViews: metaAction(r.actions, 'landing_page_view'),
  }));
}

// Meta-Ausgaben je Kampagne und Monat seit Jahresbeginn.
// time_increment: 'monthly' liefert eine Zeile je Kampagne UND Monat.
async function fetchMetaMonate(token, jahr) {
  const heute = new Date();
  const until = new Date(heute.getTime() - 86400000).toISOString().slice(0, 10);
  const since = `${jahr}-01-01`;
  if (until < since) return { status: 'live', zeilen: [] };
  try {
    const j = await metaGet(`${META_ACT}/insights`, {
      level: 'campaign',
      fields: 'campaign_name,spend',
      time_range: JSON.stringify({ since, until }),
      time_increment: 'monthly',
      limit: '500',
    }, token);
    const zeilen = (j.data || []).map((r) => ({
      name: r.campaign_name || '',
      monat: String(r.date_start || '').slice(0, 7),
      kosten: num(r.spend),
    })).filter((z) => z.name && z.monat);
    return { status: 'live', zeilen };
  } catch (e) {
    return { status: 'pending', zeilen: [], note: 'Meta-Monatswerte nicht abrufbar: ' + e.message };
  }
}

async function fetchMeta() {
  const token = process.env.META_TOKEN;
  if (!token) {
    // Klartext fuer die oeffentliche Seite; der technische Hinweis bleibt im Build-Log.
    console.log('Hinweis: META_TOKEN nicht gesetzt - Meta-Abschnitt bleibt im Wartezustand.');
    return { status: 'pending', note: 'Der Zugang zu Meta wird gerade eingerichtet. Sobald er steht, erscheinen die Zahlen hier automatisch.' };
  }
  try {
    // 'last_30d' und 'last_7d' enden bei Meta GESTERN. Eine Kampagne, die heute
    // startet, waere damit erst morgen sichtbar - bei kurzen Kampagnen ein blinder
    // Fleck. Deshalb 'today' zusaetzlich abfragen.
    const [rows30, rows7, rowsToday] = await Promise.all([
      metaInsights(token, 'last_30d'),
      metaInsights(token, 'last_7d'),
      metaInsights(token, 'today').catch(() => []),
    ]);
    let campaigns = [];
    try {
      const c = await metaGet(`${META_ACT}/campaigns`, {
        fields: 'name,effective_status,start_time,stop_time',
        limit: '50',
      }, token);
      campaigns = (c.data || []).map((x) => ({
        name: x.name, status: x.effective_status || '',
        start: x.start_time || '', stop: x.stop_time || '',
      }));
    } catch (e) { /* Status ist nice-to-have, Zahlen zaehlen */ }

    const key = (r) => r.campaign + '||' + r.adset;
    const by7 = {}; rows7.forEach((r) => { by7[key(r)] = r; });
    const byToday = {}; rowsToday.forEach((r) => { byToday[key(r)] = r; });

    // Eine Anzeigengruppe, die NUR heute lief, steht nicht in rows30 - sonst fiele
    // sie ganz aus der Tabelle. Deshalb die Namen aus beiden Listen vereinen.
    const seen = new Set();
    const alle = [];
    rows30.concat(rowsToday).forEach((r) => {
      if (seen.has(key(r))) return;
      seen.add(key(r));
      const base = rows30.find((x) => key(x) === key(r))
        || { campaign: r.campaign, adset: r.adset, impressions: 0, reach: 0, frequency: 0, spend: 0, clicks: 0, linkClicks: 0, pageViews: 0 };
      const s = by7[key(r)] || {};
      const h = byToday[key(r)] || {};
      alle.push(Object.assign({}, base, {
        spend7: s.spend || 0, impressions7: s.impressions || 0, pageViews7: s.pageViews || 0,
        spendToday: h.spend || 0, impressionsToday: h.impressions || 0, pageViewsToday: h.pageViews || 0,
        reachToday: h.reach || 0,
      }));
    });
    const adsets = alle.sort((a, b) => (b.spend + b.spendToday) - (a.spend + a.spendToday));

    const sum = (arr, k) => arr.reduce((s, x) => s + (x[k] || 0), 0);
    const active = campaigns.filter((c) => c.status === 'ACTIVE' || c.status === 'IN_PROCESS');

    return {
      status: 'live',
      adsets,
      campaigns,
      activeCount: active.length,
      total30: {
        impressions: sum(rows30, 'impressions'), reach: sum(rows30, 'reach'),
        spend: sum(rows30, 'spend'), clicks: sum(rows30, 'clicks'),
        linkClicks: sum(rows30, 'linkClicks'), pageViews: sum(rows30, 'pageViews'),
      },
      total7: {
        impressions: sum(rows7, 'impressions'), reach: sum(rows7, 'reach'),
        spend: sum(rows7, 'spend'), clicks: sum(rows7, 'clicks'),
        linkClicks: sum(rows7, 'linkClicks'), pageViews: sum(rows7, 'pageViews'),
      },
      totalToday: {
        impressions: sum(rowsToday, 'impressions'), reach: sum(rowsToday, 'reach'),
        spend: sum(rowsToday, 'spend'), clicks: sum(rowsToday, 'clicks'),
        linkClicks: sum(rowsToday, 'linkClicks'), pageViews: sum(rowsToday, 'pageViews'),
      },
    };
  } catch (e) {
    console.log('Meta-Abruf fehlgeschlagen:', e.message);
    return { status: 'pending', note: 'Die Meta-Zahlen konnten gerade nicht abgerufen werden. Beim naechsten Lauf wird es erneut versucht.' };
  }
}

(async () => {
  const token = await getAccessToken([
    'https://www.googleapis.com/auth/analytics.readonly',
    'https://www.googleapis.com/auth/webmasters.readonly',
    'https://www.googleapis.com/auth/spreadsheets.readonly',
  ]);

  const gaMetrics = ['totalUsers', 'sessions', 'screenPageViews'];

  const [yesterday, dayBefore, w, m] = await Promise.all([
    ga4Single(token, gaMetrics, daysAgo(1), daysAgo(1)),
    ga4Single(token, gaMetrics, daysAgo(2), daysAgo(2)),
    ga4Totals(token, gaMetrics, daysAgo(7), daysAgo(1), daysAgo(14), daysAgo(8)),
    ga4Totals(token, gaMetrics, daysAgo(28), daysAgo(1), daysAgo(56), daysAgo(29)),
  ]);

  const [channels, topPages, leads7, leads28] = await Promise.all([
    ga4Breakdown(token, 'sessionDefaultChannelGroup', 'sessions', daysAgo(28), daysAgo(1), 8),
    ga4Breakdown(token, 'pagePath', 'screenPageViews', daysAgo(28), daysAgo(1), 6),
    ga4Leads(token, daysAgo(7), daysAgo(1)),
    ga4Leads(token, daysAgo(28), daysAgo(1)),
  ]);

  // Search Console
  const scTotals = async (from, to) => {
    const r = await scQuery(token, { startDate: iso(from), endDate: iso(to), dimensions: [], rowLimit: 1 });
    const s = (r.rows && r.rows[0]) || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    return { clicks: s.clicks, impressions: s.impressions, ctr: s.ctr, position: s.position };
  };
  const [sc28, scPrev28, scQueries, scPages] = await Promise.all([
    scTotals(daysAgo(30), daysAgo(3)),
    scTotals(daysAgo(58), daysAgo(31)),
    scQuery(token, { startDate: iso(daysAgo(30)), endDate: iso(daysAgo(3)), dimensions: ['query'], rowLimit: 10 }),
    scQuery(token, { startDate: iso(daysAgo(30)), endDate: iso(daysAgo(3)), dimensions: ['page'], rowLimit: 6 }),
  ]);

  const ads = await fetchAds(token);
  const meta = await fetchMeta();

  // Alle Ereignisse beider Marken - Grundlage fuer die Ergebnis-Uebersicht
  const ereignisse28 = await ga4AlleEreignisse(token, daysAgo(28), daysAgo(1));
  const ereignisse7 = await ga4AlleEreignisse(token, daysAgo(7), daysAgo(1));
  const badwerk = await fetchBadwerk(token);

  // --- Budget 2027: Plan gegen Ist -----------------------------------------
  const planIst = ladePlan();
  const planJahr = planIst ? planIst.jahr : new Date().getFullYear();
  const adsMonate = await fetchAdsMonate(token);
  const metaMonate = process.env.META_TOKEN
    ? await fetchMetaMonate(process.env.META_TOKEN, planJahr)
    : { status: 'pending', zeilen: [], note: 'Meta-Zugang fehlt.' };
  const print = await fetchPrint(token);
  // Beide Planfassungen gegen dieselben Ist-Kosten rechnen.
  const budget = baueAlleFassungen(adsMonate.zeilen, metaMonate.zeilen, new Date(), print.monate);
  const quellen = {
    ads: adsMonate.status, adsNote: adsMonate.note || '',
    meta: metaMonate.status, metaNote: metaMonate.note || '',
    print: print.status, printNote: print.note || '',
  };
  budget.print = print;
  budget.quellen = quellen;
  if (budget.fassungen) budget.fassungen.forEach((f) => {
    f.daten.quellen = quellen;
    f.daten.print = print;
  });

  const data = {
    generatedAt: new Date().toISOString(),
    dateInfo: {
      ga4Range28: [iso(daysAgo(28)), iso(daysAgo(1))],
      scRange28: [iso(daysAgo(30)), iso(daysAgo(3))],
    },
    ga4: {
      yesterday, dayBefore,
      week: w, month: m,
      channels, topPages,
      leads7, leads28,
    },
    searchConsole: {
      last28: sc28, prev28: scPrev28,
      topQueries: (scQueries.rows || []).map((r) => ({
        query: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position,
      })),
      topPages: (scPages.rows || []).map((r) => ({
        page: r.keys[0], clicks: r.clicks, impressions: r.impressions,
      })),
    },
    ereignisse: { last28: ereignisse28, last7: ereignisse7 },
    badwerk,
    ads,
    meta,
    budget,
  };

  fs.writeFileSync(path.join(__dirname, 'data.json'), JSON.stringify(data, null, 2));
  console.log('data.json geschrieben.');
  console.log('Besucher gestern:', yesterday.totalUsers, '| 7T:', w.current.totalUsers, '| 28T:', m.current.totalUsers);
  console.log('Anfragen 28T:', leads28.total, JSON.stringify(leads28.byEvent));
  console.log('SC Klicks 28T:', sc28.clicks, '| Impressionen:', sc28.impressions);
  console.log('Kanäle:', channels.map((c) => c.key + '=' + c.value).join(', '));
  console.log('Meta:', meta.status, meta.status === 'live'
    ? ('Anzeigengruppen=' + meta.adsets.length + ' Ausgaben30=' + meta.total30.spend.toFixed(2) + ' Seitenaufrufe30=' + meta.total30.pageViews + ' | heute: ' + meta.totalToday.spend.toFixed(2) + ' EUR / ' + meta.totalToday.pageViews + ' Seitenaufrufe')
    : (meta.note || ''));
  console.log('Ereignisse 28T:', ereignisse28.length, 'Arten, davon Schluesselereignisse:',
    ereignisse28.filter((e) => e.istSchluesselereignis).map((e) => e.name).join(', ') || 'keine');
  console.log('Badwerk:', badwerk.status, badwerk.status === 'live'
    ? ('Nutzer28=' + badwerk.nutzer28 + ' Ereignisarten=' + badwerk.ereignisse.length)
    : (badwerk.note || ''));
  if (budget.fehlt) {
    console.log('Budget:', budget.note);
  } else {
    budget.fassungen.forEach((f) => {
      const d = f.daten;
      console.log('Budget ' + f.name + ' (' + f.summe.toLocaleString('de-DE') + ' EUR)'
        + (f.id === budget.aktiv ? ' [AKTIV]' : '') + ':',
        'Plan bis heute', d.summen.planBisher.toFixed(2),
        '| Ist', d.summen.istBisher.toFixed(2), '| Rest', d.summen.rest.toFixed(2)
        + (d.nichtZugeordnet.length ? ' | nicht zugeordnet: ' + d.offenSumme.toFixed(2) + ' EUR' : ''));
    });
    console.log('Budget-Quellen: Ads=' + budget.quellen.ads + ' Meta=' + budget.quellen.meta
      + ' Print=' + budget.quellen.print
      + (print.zeilen.length ? ' (' + print.zeilen.length + ' Rechnungen, ' + print.summe.toFixed(2) + ' EUR)' : ''));
    if (print.uebersprungen && print.uebersprungen.length) {
      console.log('  Print UEBERSPRUNGEN: ' + print.uebersprungen.join(' | '));
    }
  }
  console.log('Ads:', ads.status, ads.status === 'live' ? ('Kampagnen=' + ads.campaigns.length + ' Klicks28=' + ads.total28.clicks + ' Kosten28=' + ads.total28.cost.toFixed(2)) : (ads.note || ''));
})().catch((e) => { console.error('FEHLER:', e.message); process.exit(1); });
