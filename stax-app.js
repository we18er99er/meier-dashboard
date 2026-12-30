/* STAX-Dashboard - Teil, der im Browser laeuft.
   Aufgaben: Budget entsperren, Budget und Kampagnen mit Filtern zeichnen.
   Die Zahlen kommen aus window.STAX (vom Build eingebettet). */
(function () {
  'use strict';
  var D = window.STAX || {};
  var PAKET = null;          // entschluesseltes Paket: beide Planfassungen
  var B = null;              // die Fassung, die gerade angezeigt wird
  var gewaehlt = null;       // 'A' oder 'B' - was man gerade ansieht
  var filter = { monat: null, marken: { Meier: true, Badwerk: true } };

  /* Welche Fassung GILT, steht im Paket (aktiv). Welche man gerade ANSIEHT,
   * steht in gewaehlt. Das sind zwei Dinge: man kann die andere durchrechnen,
   * ohne dass sie damit zur geltenden wird. */
  function fassung(id) {
    if (!PAKET || !PAKET.fassungen) return null;
    for (var i = 0; i < PAKET.fassungen.length; i++) {
      if (PAKET.fassungen[i].id === id) return PAKET.fassungen[i];
    }
    return PAKET.fassungen[0] || null;
  }

  function zeigeFassung(id) {
    var f = fassung(id);
    if (!f) return;
    gewaehlt = f.id;
    B = f.daten;
  }

  // ---------- Formate ----------
  var nfEur0 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  var nfEur2 = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
  var nfZahl = new Intl.NumberFormat('de-DE');
  var nf1 = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function e0(n) { return nfEur0.format(n || 0); }
  function e2(n) { return nfEur2.format(n || 0); }
  function z(n) { return nfZahl.format(Math.round(n || 0)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function datumDE(s) {
    var d = new Date(s + 'T12:00:00');
    return d.toLocaleDateString('de-DE', { day: '2-digit', month: 'long', year: 'numeric' });
  }
  function el(id) { return document.getElementById(id); }

  // ---------- Entsperren ----------
  function b64(s) {
    var bin = atob(s), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }
  async function entsperre(passwort, paket) {
    var enc = new TextEncoder();
    var basis = await crypto.subtle.importKey('raw', enc.encode(passwort), 'PBKDF2', false, ['deriveKey']);
    var key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64(paket.salt), iterations: paket.runden, hash: 'SHA-256' },
      basis, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    var klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(paket.iv) }, key, b64(paket.daten));
    return JSON.parse(new TextDecoder().decode(klar));
  }

  /* PIN-Formular.
   *
   * Warum ein ECHTES <form> mit autocomplete="current-password": nur so bietet
   * der Passwortmanager des Geraets an, die PIN zu speichern - und beim
   * naechsten Mal entsperrt Face ID oder der Fingerabdruck das Feld. Das ist
   * auf einer Seite ohne Server der einzige Weg zu "biometrisch": die Seite
   * selbst prueft nichts, sie entschluesselt nur. Ein eigener Biometrie-Dialog
   * waere Theater - er wuerde etwas abfragen, das den Schluessel nicht kennt.
   *
   * inputmode/pattern bringen auf dem Handy die Zahlentastatur, type=password
   * verdeckt die Eingabe und haelt den Passwortmanager im Spiel. */
  function schlossFormular(hinweis) {
    return '<div class="card schloss">' +
      '<div class="schloss-ikon" aria-hidden="true">&#128274;</div>' +
      '<h3>Budget ist geschützt</h3>' +
      '<p class="muted">Die Zahlen liegen verschlüsselt auf dieser Seite. Ohne PIN sind sie auch im Quelltext nicht lesbar.</p>' +
      '<form id="schlossForm" autocomplete="on">' +
      '<input type="password" id="budgetPass" placeholder="PIN" inputmode="numeric" ' +
        'pattern="[0-9]*" maxlength="12" autocomplete="current-password" ' +
        'name="stax-budget-pin" aria-label="PIN für das Budget">' +
      '<button type="submit" class="knopf">Anzeigen</button>' +
      '<label class="merken"><input type="checkbox" id="budgetMerken" checked> bis zum Schließen des Browsers merken</label>' +
      '</form>' +
      '<p class="muted klein">Wenn das Gerät anbietet, die PIN zu speichern: annehmen. Dann genügt beim nächsten Mal Fingerabdruck oder Gesicht.</p>' +
      (hinweis ? '<p class="fehler">' + esc(hinweis) + '</p>' : '') +
      '</div>';
  }

  /* Entschluesseltes Paket in den Zustand uebernehmen.
   * Es gibt zwei Wege hierher: das Formular und das im Browser gemerkte
   * Passwort. Frueher packte nur der erste Weg das Paket richtig aus, der
   * zweite schrieb das Rohobjekt direkt nach B - dann stand der Budget-Reiter
   * leer da, sobald man sich einmal angemeldet hatte. Darum machen beide Wege
   * es jetzt an genau dieser Stelle. */
  var ROH = null;      // der gebaute Stand, unberuehrt

  function uebernimm(roh) {
    ROH = roh;
    // Aeltere Staende enthielten nur EINE Fassung - die wird hier eingepackt,
    // damit der Rest des Codes nur noch einen Fall kennt.
    var arbeit = JSON.parse(JSON.stringify(roh));
    frischeDazu(arbeit);
    PAKET = arbeit && arbeit.fassungen ? arbeit
      : { aktiv: 'A', fassungen: [{ id: 'A', name: 'Werbeplan', summe: arbeit.gesamt, daten: arbeit }] };
    zeigeFassung(PAKET.aktiv);
  }

  /* Rechnungen, die seit dem letzten naechtlichen Bau eingetragen wurden,
   * stehen noch nicht in den gebauten Zahlen. Damit die Summe im Budget
   * stimmt, kommen sie hier dazu - auf dem Posten mit dem Kanal "Print".
   * Gerechnet wird auf einer Kopie, nie auf ROH: sonst wuerde jeder neue
   * Zeichendurchgang dieselben Betraege noch einmal addieren. */
  function frischeDazu(paket) {
    if (typeof window.STAX_PRINT_FRISCH !== 'function') return;
    var frisch;
    try { frisch = window.STAX_PRINT_FRISCH(); } catch (e) { return; }
    if (!frisch || !frisch.monate || !Object.keys(frisch.monate).length) return;

    (paket.fassungen || []).forEach(function (f) {
      var d = f.daten;
      if (!d || !d.posten) return;
      var ziel = d.posten.filter(function (p) { return String(p.kanal) === 'Print'; })[0];
      if (!ziel) return;                       // kein Print-Posten: nichts zu tun

      var dazu = 0;
      Object.keys(frisch.monate).forEach(function (m) {
        var teile = m.split('-');
        if (teile.length !== 2) return;
        var idx = Number(teile[1]) - 1;        // "2027-03" -> 2
        if (!(idx >= 0 && idx < 12)) return;
        var betrag = Number(frisch.monate[m]) || 0;
        if (ziel.monate && ziel.monate[idx]) {
          ziel.monate[idx].ist = r2((ziel.monate[idx].ist || 0) + betrag);
        }
        dazu += betrag;
      });
      if (!dazu) return;
      ziel.istBisher = r2((ziel.istBisher || 0) + dazu);
      ziel.rest = r2((ziel.planJahr || 0) - ziel.istBisher);
      if (typeof ziel.abweichung === 'number') {
        ziel.abweichung = r2(ziel.istBisher - (ziel.planBisher || 0));
      }
      if (f.summe !== undefined && d.gesamtIst !== undefined) {
        d.gesamtIst = r2((d.gesamtIst || 0) + dazu);
      }
    });
  }

  function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

  /* Das Print-Formular ruft das auf, wenn sich etwas geaendert hat. */
  window.STAX_BUDGET_NEU = function () {
    if (!ROH) return;
    uebernimm(ROH);
    zeichneBudget();
  };

  async function versuche(passwort, merken, ziel) {
    ziel.innerHTML = '<div class="card"><p class="muted" style="margin:0">Einen Moment …</p></div>';
    try {
      var roh = await entsperre(passwort, D.budgetTresor);
      uebernimm(roh);
      if (merken) { try { sessionStorage.setItem('stax-pass', passwort); } catch (e) {} }
      zeichneBudget();
    } catch (e) {
      try { sessionStorage.removeItem('stax-pass'); } catch (e2) {}
      ziel.innerHTML = schlossFormular('Die PIN stimmt nicht.');
      bindeSchloss(ziel);
      var f = el('budgetPass'); if (f) f.focus();
    }
  }

  function bindeSchloss(ziel) {
    var form = el('schlossForm');
    if (!form) return;
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var pw = el('budgetPass').value;
      if (!pw) return;
      versuche(pw, el('budgetMerken').checked, ziel);
    });
  }

  // ---------- Budget: Filter anwenden ----------
  function gefiltert() {
    var posten = B.posten.filter(function (p) { return filter.marken[p.marke]; });
    var monat = filter.monat;                     // null = ganzes Jahr
    var r2 = function (n) { return Math.round(n * 100) / 100; };

    var zeilen = posten.map(function (p) {
      if (monat === null) {
        return { p: p, plan: p.planJahr, ist: p.istBisher, planBisher: p.planBisher };
      }
      var m = p.monate[monat];
      var anteil = (monat === B.monatIdx) ? (B.monatsAnteil / 100) : (monat < B.monatIdx ? 1 : 0);
      return { p: p, plan: m.plan, ist: m.ist, planBisher: r2(m.plan * anteil) };
    });

    var sum = function (k) { return r2(zeilen.reduce(function (s, x) { return s + x[k]; }, 0)); };
    // Nicht zugeordnete Kosten zaehlen nur mit, wenn beide Marken gewaehlt sind -
    // sie lassen sich keiner Marke zuordnen, sonst waere die Summe irrefuehrend.
    var alleMarken = filter.marken.Meier && filter.marken.Badwerk;
    var offen = alleMarken ? (monat === null ? B.offenSumme : 0) : 0;

    return {
      zeilen: zeilen,
      plan: sum('plan'),
      planBisher: sum('planBisher'),
      ist: r2(sum('ist') + offen),
      rest: r2(sum('plan') - sum('ist') - offen),
      offen: offen,
      alleMarken: alleMarken,
    };
  }

  // ---------- Budget zeichnen ----------
  function balken(ist, plan, max, klasse) {
    var bp = max > 0 ? (plan / max) * 100 : 0;
    var bi = max > 0 ? (ist / max) * 100 : 0;
    return '<div class="bbar" title="Plan ' + e0(plan) + ' · ausgegeben ' + e2(ist) + '">' +
      '<div class="bbar-plan" style="width:' + bp.toFixed(1) + '%"></div>' +
      '<div class="bbar-ist ' + klasse + '" style="width:' + bi.toFixed(1) + '%"></div></div>';
  }
  function ampel(ist, plan) {
    if (plan <= 0) return ist > 0 ? 'amber' : 'green';
    var q = ist / plan;
    return q > 1.15 ? 'red' : (q > 1.02 ? 'amber' : 'green');
  }

  /* Die Umschaltleiste ueber dem Budget. Zeigt beide Fassungen mit ihrer
   * Jahressumme; die geltende traegt den Vermerk "aktiv". */
  function variantenLeiste() {
    if (!PAKET || !PAKET.fassungen || PAKET.fassungen.length < 2) return '';
    var knoepfe = PAKET.fassungen.map(function (f) {
      var ist = f.id === gewaehlt;
      return '<button type="button" class="vbtn' + (ist ? ' gewaehlt' : '') + '" data-var="' +
        esc(f.id) + '"' + (ist ? ' aria-current="true"' : '') + '>' +
        '<span class="vname">' + esc(f.name) + '</span>' +
        '<span class="vsumme">' + e0(f.summe) + '</span>' +
        (f.id === PAKET.aktiv ? '<span class="chip gut">aktiv</span>' : '') +
        '</button>';
    }).join('');
    var andersHinweis = gewaehlt === PAKET.aktiv ? ''
      : '<p class="vhinweis">Du siehst gerade die Fassung, die <b>nicht</b> gilt. ' +
        'Gerechnet wird im Betrieb gegen ' + esc(fassung(PAKET.aktiv).name) + '.</p>';
    return '<div class="variantenwahl" role="group" aria-label="Planfassung">' +
      knoepfe + '</div>' + andersHinweis;
  }

  function filterLeiste() {
    var opt = ['<option value="">Ganzes Jahr ' + B.jahr + '</option>'];
    for (var i = 0; i < 12; i++) {
      var aktiv = (filter.monat === i) ? ' selected' : '';
      var kommt = (B.monatIdx >= 0 && i > B.monatIdx) ? ' (noch offen)' : '';
      opt.push('<option value="' + i + '"' + aktiv + '>' + B.monatsnamen[i] + kommt + '</option>');
    }
    return '<div class="filterleiste">' +
      '<label class="fl-feld"><span>Zeitraum</span>' +
      '<select id="fMonat">' + opt.join('') + '</select></label>' +
      '<div class="fl-feld"><span>Marke</span><div class="haken">' +
      '<label><input type="checkbox" id="fMeier"' + (filter.marken.Meier ? ' checked' : '') + '> Meier</label>' +
      '<label><input type="checkbox" id="fBadwerk"' + (filter.marken.Badwerk ? ' checked' : '') + '> Badwerk</label>' +
      '</div></div>' +
      '<button type="button" class="knopf still" id="fReset">zurücksetzen</button>' +
      '</div>';
  }

  function monatsTabelle(g) {
    var planM = [], istM = [], i;
    for (i = 0; i < 12; i++) { planM.push(0); istM.push(0); }
    g.zeilen.forEach(function (x) {
      x.p.monate.forEach(function (m, idx) { planM[idx] += m.plan; istM[idx] += m.ist; });
    });
    var max = Math.max.apply(null, planM.concat(istM).concat([1]));
    var rows = planM.map(function (plan, idx) {
      var ist = istM[idx];
      var laeuft = idx === B.monatIdx;
      var vorbei = B.monatIdx >= 0 && idx < B.monatIdx;
      /* Kuenftige Monate stehen normalerweise auf "-": dort kann noch nichts
       * ausgegeben worden sein. Eine Print-Rechnung kann aber im Voraus
       * eingetragen werden - eine Anzeige fuer Maerz, bezahlt im Januar.
       * Steht dort Geld, wird es gezeigt, sonst fehlte es in der Monatszeile,
       * waehrend die Summe oben es schon mitzaehlt. */
      var zeig = vorbei || laeuft || ist > 0;
      var kl = !zeig ? 'kommt' : ampel(ist, laeuft ? plan * (B.monatsAnteil / 100) : plan);
      var gewaehlt = (filter.monat === idx) ? ' gewaehlt' : '';
      return '<tr class="' + (laeuft ? 'jetzt' : '') + gewaehlt + '" data-monat="' + idx + '">' +
        '<td class="mname">' + B.monatsnamen[idx] + (laeuft ? ' <span class="chip">läuft</span>' : '') + '</td>' +
        '<td class="bcell">' + balken(ist, plan, max, kl) + '</td>' +
        '<td class="num muted">' + e0(plan) + '</td>' +
        '<td class="num"><b>' + (zeig ? e2(ist) : '–') + '</b></td></tr>';
    }).join('');
    return '<table class="budget-monate"><thead><tr><th>Monat</th><th>Plan und Verbrauch</th>' +
      '<th class="num">geplant</th><th class="num">ausgegeben</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function postenTabellen(g) {
    var kanaele = [];
    g.zeilen.forEach(function (x) { if (kanaele.indexOf(x.p.kanal) < 0) kanaele.push(x.p.kanal); });
    return kanaele.map(function (kanal) {
      var drin = g.zeilen.filter(function (x) { return x.p.kanal === kanal; });
      var max = Math.max.apply(null, drin.map(function (x) { return Math.max(x.plan, x.ist); }).concat([1]));
      var rows = drin.map(function (x) {
        return '<tr><td><b>' + esc(x.p.titel) + '</b><br><span class="muted tiny">' + esc(x.p.marke) +
          (x.p.manuell ? ' · von Hand gepflegt' : '') + '</span></td>' +
          '<td class="bcell">' + balken(x.ist, x.plan, max, ampel(x.ist, x.planBisher)) + '</td>' +
          '<td class="num muted">' + e0(x.plan) + '</td>' +
          '<td class="num">' + e2(x.ist) + '</td>' +
          '<td class="num"><b>' + e0(x.plan - x.ist) + '</b></td></tr>';
      }).join('');
      var kSum = drin.reduce(function (s, x) { return s + x.plan; }, 0);
      var kIst = drin.reduce(function (s, x) { return s + x.ist; }, 0);
      return '<div class="card" style="margin-bottom:12px"><div class="kanalkopf">' + esc(kanal) +
        '<span class="kanalsumme">' + e2(kIst) + ' von ' + e0(kSum) + '</span></div>' +
        '<table class="budget-posten"><thead><tr><th>Posten</th><th>Plan und Verbrauch</th>' +
        '<th class="num">Plan</th><th class="num">ausgegeben</th><th class="num">Rest</th></tr></thead>' +
        '<tbody>' + rows + '</tbody></table></div>';
    }).join('');
  }

  function lageSatz(g) {
    if (B.monatIdx < 0) {
      return { text: 'Das Werbejahr ' + B.jahr + ' hat noch nicht begonnen. Eingeplant sind <b>' + e0(g.plan) + '</b> netto.', kl: 'green' };
    }
    var ab = Math.round((g.ist - g.planBisher) * 100) / 100;
    var zeit = filter.monat === null ? 'bis heute' : ('im ' + B.monatsnamen[filter.monat]);
    if (B.datenlageDuenn) {
      return { text: 'Das Jahr läuft erst ' + B.tageVorbei + ' Tage. Die Zahlen stimmen, für eine Hochrechnung ist es noch zu früh.', kl: 'green' };
    }
    if (g.planBisher > 0 && ab > g.planBisher * 0.15) {
      return { text: 'Es wird <b>schneller ausgegeben als geplant</b>: ' + zeit + ' waren ' + e0(g.planBisher) + ' vorgesehen, tatsächlich sind es ' + e2(g.ist) + ' — also ' + e0(Math.abs(ab)) + ' mehr.', kl: 'red' };
    }
    if (g.planBisher > 0 && ab < -g.planBisher * 0.15) {
      return { text: 'Es bleibt Geld liegen: ' + zeit + ' waren ' + e0(g.planBisher) + ' eingeplant, ausgegeben sind ' + e2(g.ist) + ' — also <b>' + e0(Math.abs(ab)) + ' weniger</b>.', kl: 'amber' };
    }
    return { text: 'Die Ausgaben liegen <b>im Plan</b>: vorgesehen waren ' + zeit + ' ' + e0(g.planBisher) + ', ausgegeben sind ' + e2(g.ist) + '.', kl: 'green' };
  }

  var schonGezeichnet = false;

  function zeichneBudget() {
    var ziel = el('budgetInhalt');
    if (!ziel) return;
    if (!B) {
      ziel.innerHTML = schlossFormular('');
      bindeSchloss(ziel);
      return;
    }
    var g = gefiltert();
    var prozent = g.plan > 0 ? Math.max(0, Math.min(100, Math.round((g.ist / g.plan) * 100))) : 0;
    var lage = lageSatz(g);
    var titelZeit = filter.monat === null ? ('Werbebudget ' + B.jahr) : (B.monatsnamen[filter.monat] + ' ' + B.jahr);
    var markenHinweis = g.alleMarken ? 'netto, für Meier und Badwerk zusammen'
      : ('nur ' + Object.keys(filter.marken).filter(function (m) { return filter.marken[m]; }).join(' und '));

    // Hochrechnung nur fuer die volle Jahressicht - fuer einen einzelnen Monat ergibt sie keinen Sinn.
    var reichweite = '';
    if (filter.monat === null && g.alleMarken && B.hochrechnung) {
      var h = B.hochrechnung;
      if (h.reichtBis) {
        reichweite = '<div class="note warn"><b>Achtung:</b> Bei ' + e2(h.proTag) + ' am Tag wäre das Jahresbudget am <b>' +
          datumDE(h.reichtBis) + '</b> aufgebraucht — vor dem Jahresende. Hochgerechnet wären das ' + e0(h.jahresende) + ' statt ' + e0(B.gesamt) + '.';
      } else if (h.reichtDurch) {
        reichweite = '<div class="note"><b>Das Geld reicht durch.</b> Beim Tempo von ' + e2(h.proTag) +
          ' am Tag landen wir zum Jahresende bei rund <b>' + e0(h.jahresende) + '</b> — ' + e0(B.gesamt - h.jahresende) + ' unter dem Budget.';
      }
      if (reichweite) reichweite += ' <span class="muted">Die Hochrechnung schreibt das bisherige Tempo fort; geplante Schwerpunkte wie die Herbstkampagne sind nicht berücksichtigt.</span></div>';
    }

    var hinweise = [];
    if (B.quellen && B.quellen.ads !== 'live') {
      hinweise.push('Die <b>Google-Monatswerte</b> fehlen noch: ' + esc(B.quellen.adsNote || '') + ' Bis das Ads-Skript das Blatt „Monate" schreibt, steht Google hier auf 0.');
    }
    if (B.quellen && B.quellen.meta !== 'live') {
      hinweise.push('Die <b>Meta-Monatswerte</b> fehlen noch: ' + esc(B.quellen.metaNote || ''));
    }
    if (g.offen > 0) {
      hinweise.push('<b>' + e2(g.offen) + '</b> gehören zu keinem Posten des Plans und sind oben mitgezählt: ' +
        B.nichtZugeordnet.map(function (x) { return esc(x.name) + ' (' + esc(x.kanal) + ', ' + e2(x.kosten) + ')'; }).join(', ') + '.');
    }
    var hinweisBlock = hinweise.length ? '<div class="note warn"><b>Was noch fehlt:</b><ul>' +
      hinweise.map(function (h) { return '<li>' + h + '</li>'; }).join('') + '</ul></div>' : '';

    var kpis = '';
    if (B.monatIdx >= 0) {
      var ab = Math.round((g.ist - g.planBisher) * 100) / 100;
      kpis = '<div class="grid3">' +
        '<div class="card kpi"><div class="label">geplant</div><div class="big">' + e0(g.plan) + '</div>' +
        '<div class="expl">' + (filter.monat === null ? 'für das ganze Jahr' : 'für den Monat') + '</div></div>' +
        '<div class="card kpi"><div class="label">ausgegeben</div><div class="big">' + e2(g.ist) + '</div>' +
        '<div class="expl">bis gestern</div></div>' +
        '<div class="card kpi"><div class="label">gegenüber Plan</div><div class="big ' + (ab > 0 ? 'warnink' : 'goodink') + '">' +
        (ab > 0 ? '+' : '') + e0(ab) + '</div><div class="expl">' + (ab > 0 ? 'mehr als vorgesehen' : 'weniger als vorgesehen') + '</div></div></div>';
    }

    ziel.innerHTML =
      variantenLeiste() +
      filterLeiste() +
      '<div class="card budget-head"><div class="bh-top">' +
      '<div><div class="label">' + titelZeit + '</div><div class="big">' + e0(g.plan) + '</div>' +
      '<div class="expl">' + markenHinweis + '</div></div>' +
      '<div class="bh-rest"><div class="label">noch verfügbar</div>' +
      '<div class="big ' + (prozent > 90 ? 'warnink' : '') + '">' + e0(g.rest) + '</div>' +
      '<div class="expl">' + prozent + ' % ausgegeben' + (B.monatIdx < 0 ? '' : ' · Tag ' + B.tageVorbei + ' im Jahr') + '</div></div></div>' +
      '<div class="jahrbar"><div class="jahrbar-fill" style="width:' + prozent + '%"></div></div>' +
      '<p class="lage ' + lage.kl + '">' + lage.text + '</p></div>' +
      reichweite + hinweisBlock + kpis +
      '<h2 style="margin-top:22px"><span class="em"></span>Der Jahresverlauf</h2>' +
      '<div class="card">' + monatsTabelle(g) +
      '<div class="note">Heller Balken: Plan. Farbiger: tatsächlich ausgegeben. Ein Klick auf eine Zeile filtert auf den Monat.</div></div>' +
      '<h2 style="margin-top:22px"><span class="em"></span>Wohin das Geld geht</h2>' + postenTabellen(g) +
      '<div class="note">Grundlage ist der Monatsplan aus dem Werbeplan 2027. Google und Meta zählt das Dashboard automatisch, Print kommt aus dem Tabellenblatt darunter.</div>' +
      printTabelle();

    bindeFilter();
    // Der Budget-Reiter entsteht erst hier im Browser, lange nach dem Laden -
    // die Optik muss also eigens angestossen werden. Beim ERSTEN Mal zaehlen
    // die Zahlen hoch, bei jedem Filterklick danach stehen sie sofort da.
    if (window.staxOptik) window.staxOptik(ziel, true, schonGezeichnet);
    schonGezeichnet = true;
  }

  /* Print- und Medienrechnungen, so wie sie im Tabellenblatt "Print" stehen.
   * Hier wird nichts gerechnet, was nicht auch im Posten "Zeitung & Print"
   * steckt - die Tabelle zeigt nur, WORAUS die Summe dort besteht. Wer eine
   * Rechnung vermisst, sieht hier sofort, ob sie im Blatt fehlt. */
  function printTabelle() {
    var pr = B.print;
    if (!pr) return '';
    var kopf = '<h2 style="margin-top:22px"><span class="em"></span>Print- und Medienrechnungen</h2>';

    if (!pr.zeilen || !pr.zeilen.length) {
      return kopf + '<div class="card"><p class="muted" style="margin:0 0 8px">' +
        esc(pr.note || 'Noch keine Rechnung erfasst.') + '</p>' +
        '<p class="muted" style="margin:0;font-size:.84rem">So wird erfasst: in der Google-Tabelle, ' +
        'die auch die Ads-Zahlen liefert, ein Blatt <b>Print</b> anlegen. Zeile 1 die Überschriften, ' +
        'ab Zeile 2 je eine Rechnung:<br><b>A</b> Datum · <b>B</b> Medium · <b>C</b> Betrag netto · ' +
        '<b>D</b> Notiz. Am nächsten Morgen steht sie hier.</p></div>';
    }

    // Auf den gewaehlten Monat eingrenzen, wenn einer gefiltert ist.
    var zeilen = pr.zeilen, nurMonat = '';
    if (filter.monat !== null) {
      var schl = B.jahr + '-' + String(filter.monat + 1).padStart(2, '0');
      zeilen = pr.zeilen.filter(function (z) { return z.monat === schl; });
      nurMonat = ' · nur ' + B.monatsnamen[filter.monat];
    }
    var summe = zeilen.reduce(function (a, z) { return a + z.betrag; }, 0);

    if (!zeilen.length) {
      return kopf + '<div class="card"><p class="muted" style="margin:0">Für ' +
        B.monatsnamen[filter.monat] + ' ist noch keine Rechnung erfasst. ' +
        'Im ganzen Jahr sind es ' + pr.zeilen.length + ' über ' + e0(pr.summe) + '.</p></div>';
    }

    // Zeilen, die das Blatt enthielt, aber niemand deuten konnte. Die gehoeren
    // sichtbar nach oben - sonst fehlt Geld im Budget und keiner merkt es.
    var warnung = '';
    if (pr.uebersprungen && pr.uebersprungen.length) {
      warnung = '<div class="note warn"><b>' + pr.uebersprungen.length +
        (pr.uebersprungen.length === 1 ? ' Zeile wurde übersprungen' : ' Zeilen wurden übersprungen') +
        '</b>, weil Datum oder Betrag nicht lesbar waren:<br>' +
        pr.uebersprungen.map(esc).join('<br>') + '</div>';
    }

    var zs = zeilen.map(function (z) {
      return '<tr><td>' + esc(z.datum) + '</td><td><b>' + esc(z.medium) + '</b>' +
        (z.notiz ? '<br><span class="muted" style="font-size:.8rem">' + esc(z.notiz) + '</span>' : '') +
        '</td><td class="num">' + e2(z.betrag) + '</td></tr>';
    }).join('');

    return kopf + '<div class="card">' + warnung + '<table class="tbl"><thead><tr>' +
      '<th>Datum</th><th>Medium</th><th class="num">Betrag netto</th></tr></thead>' +
      '<tbody>' + zs + '</tbody>' +
      '<tfoot><tr><td colspan="2"><b>Summe</b>' +
      '<span class="muted" style="font-size:.8rem"> · ' + zeilen.length +
      (zeilen.length === 1 ? ' Rechnung' : ' Rechnungen') + nurMonat + '</span></td>' +
      '<td class="num"><b>' + e2(summe) + '</b></td></tr></tfoot></table>' +
      '<div class="note">Diese Beträge stecken im Posten „Zeitung &amp; Print" weiter oben. ' +
      'Erfasst wird im Blatt <b>Print</b> der Google-Tabelle; das Dashboard liest es jede Nacht.</div></div>';
  }

  function bindeFilter() {
    var wahl = document.querySelectorAll('.variantenwahl .vbtn');
    for (var w = 0; w < wahl.length; w++) {
      wahl[w].addEventListener('click', function () {
        if (this.dataset.var === gewaehlt) return;
        zeigeFassung(this.dataset.var);
        zeichneBudget();
      });
    }
    var m = el('fMonat');
    if (m) m.addEventListener('change', function () {
      filter.monat = this.value === '' ? null : parseInt(this.value, 10);
      zeichneBudget();
    });
    ['Meier', 'Badwerk'].forEach(function (marke) {
      var c = el('f' + marke);
      if (c) c.addEventListener('change', function () {
        if (!this.checked && !Object.keys(filter.marken).some(function (k) { return k !== marke && filter.marken[k]; })) {
          this.checked = true; return;   // mindestens eine Marke muss bleiben
        }
        filter.marken[marke] = this.checked;
        zeichneBudget();
      });
    });
    var r = el('fReset');
    if (r) r.addEventListener('click', function () {
      filter = { monat: null, marken: { Meier: true, Badwerk: true } };
      zeichneBudget();
    });
    [].slice.call(document.querySelectorAll('.budget-monate tbody tr')).forEach(function (tr) {
      tr.addEventListener('click', function () {
        var idx = parseInt(tr.dataset.monat, 10);
        filter.monat = (filter.monat === idx) ? null : idx;
        zeichneBudget();
      });
    });
  }

  // ---------- Start ----------
  /* Seit die PIN die ganze App sperrt, laeuft dieser Code ueberhaupt erst,
   * wenn schon entsperrt ist. Ein zweites Schloss vor dem Budget waere eine
   * Zumutung ohne Gewinn - das Budget liegt darum im Klartext im bereits
   * entschluesselten Paket und wird hier direkt uebernommen.
   * Der Tresor-Weg bleibt fuer aeltere Staende stehen, in denen nur das
   * Budget verschluesselt war. */
  function start() {
    if (D.budgetKlar) {              // neuer Weg: ganze App war hinter der PIN
      uebernimm(D.budgetKlar);
      zeichneBudget();
      return;
    }
    if (!D.budgetTresor) return;                 // kein Budget eingebettet
    var gemerkt = null;
    try { gemerkt = sessionStorage.getItem('stax-pass'); } catch (e) {}
    if (gemerkt) {
      entsperre(gemerkt, D.budgetTresor).then(function (b) { uebernimm(b); zeichneBudget(); })
        .catch(function () { try { sessionStorage.removeItem('stax-pass'); } catch (e) {} zeichneBudget(); });
    } else {
      zeichneBudget();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
