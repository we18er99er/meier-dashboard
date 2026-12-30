// Budget-Rechnung fuer das STAX-Dashboard.
// Vergleicht den festgelegten Jahresplan (budget-2027.json) mit dem, was Google Ads
// und Meta tatsaechlich ausgegeben haben, und rechnet Rest und Reichweite aus.
//
// Grundregeln:
//  - Ein Kampagnenname wird NUR innerhalb seines Kanals zugeordnet. Sonst wuerde
//    "Waermepumpe & Heizung | Suche" (Google) am Muster "heizung" des Meta-Postens
//    haengenbleiben.
//  - Was zu keinem Posten passt, verschwindet nicht, sondern landet in
//    "nichtZugeordnet" und wird auf der Seite ausgewiesen. Lieber ein sichtbarer
//    Rest als eine stillschweigend falsche Summe.

const fs = require('fs');
const path = require('path');

const MONATSNAMEN = ['Januar','Februar','März','April','Mai','Juni',
                     'Juli','August','September','Oktober','November','Dezember'];

// Der Werbeplan ist eine Geschaeftszahl und gehoert NICHT ins oeffentliche Repo.
// Darum derselbe Weg wie beim Dienstkonto-Schluessel: in der Cloud kommt er aus einem
// GitHub-Secret, lokal aus der Datei daneben (die .gitignore haelt sie heraus).
// Fehlt beides, liefert die Funktion null - der Budget-Reiter sagt dann, dass der Plan
// fehlt, statt mit erfundenen Zahlen zu rechnen.
function ladePlan() {
  if (process.env.BUDGET_PLAN) {
    try { return JSON.parse(process.env.BUDGET_PLAN); }
    catch (e) { throw new Error('BUDGET_PLAN ist kein gueltiges JSON: ' + e.message); }
  }
  const datei = path.join(__dirname, 'budget-2027.json');
  if (!fs.existsSync(datei)) return null;
  return JSON.parse(fs.readFileSync(datei, 'utf8'));
}

// Kampagnenname -> Posten-ID (oder null)
function ordneZu(name, kanal, posten) {
  const n = String(name || '').trim();
  const nl = n.toLowerCase();
  const imKanal = posten.filter((p) => p.kanal === kanal);

  for (const p of imKanal) {
    if ((p.kampagnen || []).some((k) => k.toLowerCase() === nl)) return p.id;
  }
  // Bei mehreren Treffern gewinnt das laengste Muster: "badwerk" schlaegt "bad".
  let best = null, bestLen = 0;
  for (const p of imKanal) {
    for (const m of (p.muster || [])) {
      const ml = m.toLowerCase();
      if (ml && nl.includes(ml) && ml.length > bestLen) { best = p.id; bestLen = ml.length; }
    }
  }
  return best;
}

// Anteil des laufenden Monats, der schon vorbei ist (0..1), gerechnet bis GESTERN,
// weil die Datenquellen den heutigen Tag noch nicht vollstaendig liefern.
function monatsAnteil(heute) {
  const tageImMonat = new Date(heute.getFullYear(), heute.getMonth() + 1, 0).getDate();
  const vorbei = Math.max(0, heute.getDate() - 1);
  return { anteil: Math.min(1, vorbei / tageImMonat), vorbei, tageImMonat };
}

function baueBudget(adsMonate, metaMonate, heute) {
  const plan = ladePlan();
  if (!plan) return { fehlt: true, note: 'Der Werbeplan fehlt. In der Cloud kommt er aus dem Secret BUDGET_PLAN, lokal aus budget-2027.json.' };
  const jahr = plan.jahr;
  const istJahr = heute.getFullYear();
  const monatIdx = istJahr === jahr ? heute.getMonth() : (istJahr > jahr ? 11 : -1);
  const { anteil, vorbei, tageImMonat } = monatsAnteil(heute);

  // --- Ist-Kosten je Posten und Monat einsammeln -----------------------------
  const ist = {};               // id -> { 'JJJJ-MM': betrag }
  const nichtZugeordnet = [];   // { name, kanal, kosten }
  const addIst = (id, monat, betrag) => {
    if (!ist[id]) ist[id] = {};
    ist[id][monat] = (ist[id][monat] || 0) + betrag;
  };
  const sammle = (zeilen, kanal) => {
    const offen = {};
    for (const z of (zeilen || [])) {
      if (!z.monat || !String(z.monat).startsWith(String(jahr))) continue;
      const id = ordneZu(z.name, kanal, plan.posten);
      if (id) addIst(id, z.monat, z.kosten || 0);
      else {
        const k = z.name + '\u0000' + kanal;
        offen[k] = (offen[k] || 0) + (z.kosten || 0);
      }
    }
    for (const k in offen) {
      if (offen[k] <= 0) continue;
      const [name, kan] = k.split('\u0000');
      nichtZugeordnet.push({ name, kanal: kan, kosten: Math.round(offen[k] * 100) / 100 });
    }
  };
  sammle(adsMonate, 'Google');
  sammle(metaMonate, 'Meta');

  // Von Hand gepflegte Ist-Werte (Print usw.)
  for (const id in (plan.ist_manuell || {})) {
    if (id.startsWith('_')) continue;
    for (const monat in (plan.ist_manuell[id] || {})) {
      addIst(id, monat, Number(plan.ist_manuell[id][monat]) || 0);
    }
  }

  // --- Posten durchrechnen ---------------------------------------------------
  const r2 = (n) => Math.round(n * 100) / 100;
  const posten = plan.posten.map((p) => {
    const monate = p.monate.map((planWert, i) => {
      const key = `${jahr}-${String(i + 1).padStart(2, '0')}`;
      return { monat: key, name: MONATSNAMEN[i], plan: planWert, ist: r2((ist[p.id] || {})[key] || 0) };
    });
    // Plan "bis heute": volle vergangene Monate + anteiliger laufender Monat.
    let planBisher = 0;
    for (let i = 0; i < 12; i++) {
      if (monatIdx < 0) break;
      if (i < monatIdx) planBisher += p.monate[i];
      else if (i === monatIdx) planBisher += p.monate[i] * anteil;
    }
    const istBisher = monate.reduce((s, m) => s + m.ist, 0);
    const istJahrSumme = istBisher;
    return {
      id: p.id, marke: p.marke, kanal: p.kanal, titel: p.titel,
      manuell: !!p.manuell, notiz: p.notiz || '',
      versteckt: !!p.versteckt_wenn_leer && p.jahr === 0 && istJahrSumme === 0,
      planJahr: p.jahr,
      planBisher: r2(planBisher),
      istBisher: r2(istBisher),
      rest: r2(p.jahr - istBisher),
      abweichung: r2(istBisher - planBisher),
      planMonat: monatIdx >= 0 ? p.monate[monatIdx] : 0,
      istMonat: monatIdx >= 0 ? (monate[monatIdx] ? monate[monatIdx].ist : 0) : 0,
      monate,
    };
  });

  const sum = (k, filter) => r2(posten.filter(filter || (() => true)).reduce((s, p) => s + p[k], 0));
  const offenSumme = r2(nichtZugeordnet.reduce((s, x) => s + x.kosten, 0));

  const istBisherGesamt = r2(sum('istBisher') + offenSumme);
  const planBisherGesamt = sum('planBisher');
  const restGesamt = r2(plan.gesamt_netto - istBisherGesamt);

  // --- Hochrechnung ----------------------------------------------------------
  // Tagesrate aus dem bisherigen Jahresverlauf. Unter 14 Tagen Datenlage ist das
  // reine Kaffeesatzleserei - dann wird bewusst nichts ausgewiesen.
  const jahresStart = new Date(Date.UTC(jahr, 0, 1));
  const tageVorbei = monatIdx < 0 ? 0
    : Math.max(0, Math.round((Date.UTC(heute.getFullYear(), heute.getMonth(), heute.getDate()) - jahresStart.getTime()) / 86400000));
  let hochrechnung = null;
  if (tageVorbei >= 14 && istBisherGesamt > 0) {
    const proTag = istBisherGesamt / tageVorbei;
    const tageBisLeer = restGesamt > 0 ? restGesamt / proTag : 0;
    const leerAm = new Date(Date.UTC(jahr, 0, 1) + (tageVorbei + tageBisLeer) * 86400000);
    const tageImJahr = ((jahr % 4 === 0 && jahr % 100 !== 0) || jahr % 400 === 0) ? 366 : 365;
    hochrechnung = {
      proTag: r2(proTag),
      jahresende: r2(proTag * tageImJahr),
      // Reicht das Geld ueber den 31.12. hinaus, ist ein "leer am"-Datum im Folgejahr
      // nur verwirrend - dann zaehlt nur die Aussage, dass es durchhaelt.
      reichtDurch: restGesamt > 0 && (tageVorbei + tageBisLeer) >= tageImJahr,
      reichtBis: (restGesamt > 0 && (tageVorbei + tageBisLeer) < tageImJahr)
        ? leerAm.toISOString().slice(0, 10) : null,
    };
  }

  return {
    jahr, gesamt: plan.gesamt_netto,
    monatIdx, monatName: monatIdx >= 0 ? MONATSNAMEN[monatIdx] : '',
    tageVorbei, tagImMonat: vorbei, tageImMonat, monatsAnteil: Math.round(anteil * 100),
    datenlageDuenn: tageVorbei < 14,
    posten: posten.filter((p) => !p.versteckt),
    summen: {
      planJahr: plan.gesamt_netto,
      planBisher: planBisherGesamt,
      istBisher: istBisherGesamt,
      rest: restGesamt,
      abweichung: r2(istBisherGesamt - planBisherGesamt),
      verbrauchtProzent: plan.gesamt_netto ? Math.round((istBisherGesamt / plan.gesamt_netto) * 100) : 0,
      planMonat: sum('planMonat'), istMonat: sum('istMonat'),
    },
    jeMarke: ['Meier', 'Badwerk'].map((marke) => ({
      marke,
      planJahr: sum('planJahr', (p) => p.marke === marke),
      planBisher: sum('planBisher', (p) => p.marke === marke),
      istBisher: sum('istBisher', (p) => p.marke === marke),
      rest: sum('rest', (p) => p.marke === marke),
    })),
    jeKanal: ['Google', 'Meta', 'Print', 'Sonstiges'].map((kanal) => ({
      kanal,
      planJahr: sum('planJahr', (p) => p.kanal === kanal),
      planBisher: sum('planBisher', (p) => p.kanal === kanal),
      istBisher: sum('istBisher', (p) => p.kanal === kanal),
      rest: sum('rest', (p) => p.kanal === kanal),
    })).filter((k) => k.planJahr > 0 || k.istBisher > 0),
    nichtZugeordnet: nichtZugeordnet.sort((a, b) => b.kosten - a.kosten),
    offenSumme,
    hochrechnung,
    monatsnamen: MONATSNAMEN,
  };
}

module.exports = { baueBudget, ordneZu, ladePlan, MONATSNAMEN };
