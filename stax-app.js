/* STAX-Dashboard - Teil, der im Browser laeuft.
   Aufgaben: Budget entsperren, Budget und Kampagnen mit Filtern zeichnen.
   Die Zahlen kommen aus window.STAX (vom Build eingebettet). */
(function () {
  'use strict';
  var D = window.STAX || {};
  var B = null;              // entschluesseltes Budgetpaket
  var filter = { monat: null, marken: { Meier: true, Badwerk: true } };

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

  function schlossFormular(hinweis) {
    return '<div class="card schloss">' +
      '<div class="schloss-ikon" aria-hidden="true">&#128274;</div>' +
      '<h3>Budget ist geschützt</h3>' +
      '<p class="muted">Die Zahlen liegen verschlüsselt auf dieser Seite. Ohne Passwort sind sie auch im Quelltext nicht lesbar.</p>' +
      '<form id="schlossForm" autocomplete="off">' +
      '<input type="password" id="budgetPass" placeholder="Passwort" autocomplete="current-password" aria-label="Passwort für das Budget">' +
      '<button type="submit" class="knopf">Anzeigen</button>' +
      '<label class="merken"><input type="checkbox" id="budgetMerken" checked> auf diesem Gerät merken</label>' +
      '</form>' +
      (hinweis ? '<p class="fehler">' + esc(hinweis) + '</p>' : '') +
      '</div>';
  }

  async function versuche(passwort, merken, ziel) {
    ziel.innerHTML = '<div class="card"><p class="muted" style="margin:0">Einen Moment …</p></div>';
    try {
      B = await entsperre(passwort, D.budgetTresor);
      if (merken) { try { sessionStorage.setItem('stax-pass', passwort); } catch (e) {} }
      zeichneBudget();
    } catch (e) {
      try { sessionStorage.removeItem('stax-pass'); } catch (e2) {}
      ziel.innerHTML = schlossFormular('Das Passwort stimmt nicht.');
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
      var zeig = vorbei || laeuft;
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
      '<div class="note">Grundlage ist der Monatsplan aus dem Werbeplan 2027. Google und Meta zählt das Dashboard automatisch; Print trägt niemand automatisch ein.</div>';

    bindeFilter();
  }

  function bindeFilter() {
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
  function start() {
    if (!D.budgetTresor) return;                 // kein Budget eingebettet
    var gemerkt = null;
    try { gemerkt = sessionStorage.getItem('stax-pass'); } catch (e) {}
    if (gemerkt) {
      entsperre(gemerkt, D.budgetTresor).then(function (b) { B = b; zeichneBudget(); })
        .catch(function () { try { sessionStorage.removeItem('stax-pass'); } catch (e) {} zeichneBudget(); });
    } else {
      zeichneBudget();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
