/* STAX - Print- und Medienrechnungen eintragen
 * ============================================
 * Laeuft im Budget-Reiter, hinter der PIN.
 *
 * Geschuetzt ist das Eintragen durch einen langen Zufallsschluessel. Der
 * Nutzer merkt davon nichts und muss sich nichts zusaetzlich merken: der
 * Schluessel liegt im verschluesselten Teil dieser Seite und kommt nur mit
 * heraus, wenn die PIN beim Oeffnen gestimmt hat. Die Annahmestelle prueft
 * ihn noch einmal, bevor sie schreibt: dass die Seite offen ist, reicht
 * ihr nicht. Nicht die PIN selbst, weil die vierstellig ist - der
 * Schluessel laesst sich nicht durchprobieren.
 *
 * Eingetragene Zeilen erscheinen sofort - das Dashboard baut erst am
 * naechsten Morgen neu. Bis dahin liegen sie zusaetzlich hier im Browser
 * und werden mitgezaehlt. Sobald der neue Bau sie enthaelt, verschwindet
 * die oertliche Kopie von selbst.
 */
(function () {
  'use strict';

  var FRISCH_SCHLUESSEL = 'stax-print-frisch';
  var adresse = (window.STAX_PRINT && window.STAX_PRINT.adresse) || '';

  /* ---------- oertlicher Speicher ---------- */

  /* Der Schluessel kommt mit dem entschluesselten Inhalt der Seite: er
   * steht in STAX_PRINT, und STAX_PRINT entsteht erst, wenn die PIN beim
   * Oeffnen gestimmt hat. */
  function schluessel() {
    return (window.STAX_PRINT && window.STAX_PRINT.schluessel) || '';
  }
  function frischHolen() {
    try { return JSON.parse(localStorage.getItem(FRISCH_SCHLUESSEL) || '[]'); }
    catch (e) { return []; }
  }
  function frischMerken(liste) {
    try { localStorage.setItem(FRISCH_SCHLUESSEL, JSON.stringify(liste)); } catch (e) {}
  }

  /* ---------- Zahlen und Datum ---------- */

  function alsZahl(text) {
    var t = String(text || '').trim().replace(/\s|€|EUR/gi, '');
    if (!t) return NaN;
    // "1.234,50" deutsch, "1234.50" englisch, "1234,50" gemischt
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    var z = Number(t);
    return isFinite(z) ? z : NaN;
  }
  function euro(z) {
    return (Number(z) || 0).toLocaleString('de-DE',
      { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  }
  function alsIso(deutsch) {
    var m = String(deutsch || '').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (!m) return String(deutsch || '').slice(0, 10);
    return m[3] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
  }
  function alsDeutsch(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? m[3] + '.' + m[2] + '.' + m[1] : String(iso || '');
  }
  function monatVon(deutsch) {
    var m = String(deutsch || '').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    return m ? m[3] + '-' + String(m[2]).padStart(2, '0') : '';
  }

  /* ---------- Gespraech mit der Annahmestelle ---------- */

  function schicke(wunsch) {
    if (!adresse) {
      return Promise.resolve({ ok: false, grund: 'keine-adresse',
        text: 'Die Annahmestelle ist noch nicht eingerichtet.' });
    }
    wunsch.schluessel = schluessel();
    /* text/plain vermeidet die Vorabfrage des Browsers - Apps Script
     * beantwortet sie nicht, und der Eintrag wuerde ohne Grund scheitern. */
    return fetch(adresse, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(wunsch),
      redirect: 'follow',
    })
      .then(function (a) { return a.json(); })
      .catch(function (e) {
        /* "Failed to fetch" sagt niemandem etwas. Was zaehlt: die Eingabe
         * ist nicht verloren, und es liegt nicht am Nutzer. */
        return { ok: false, grund: 'netz',
          text: 'Keine Verbindung zur Annahmestelle. Die Eingabe steht noch — '
              + 'bitte gleich noch einmal auf Eintragen tippen.' };
      });
  }

  /* ---------- Zeilen zusammenfuehren ---------- */

  /* Eine oertliche Zeile gilt als uebernommen, sobald der gebaute Stand
   * dieselbe Kennung kennt. Ohne Kennung (alte Zeilen aus der Tabelle)
   * wird ueber Datum, Medium und Betrag verglichen. */
  function zusammen(gebaut) {
    var frisch = frischHolen();
    if (!frisch.length) return { zeilen: gebaut.slice(), eigene: [] };

    var bekannt = {};
    gebaut.forEach(function (z) {
      var s = (z.kennung || '') || [z.datum, z.medium, z.betrag].join('|');
      bekannt[s] = (bekannt[s] || 0) + 1;
    });

    var uebrig = frisch.filter(function (z) {
      var s = (z.kennung || '') || [z.datum, z.medium, z.betrag].join('|');
      if (bekannt[s]) { bekannt[s]--; return false; }
      return true;
    });
    if (uebrig.length !== frisch.length) frischMerken(uebrig);

    return { zeilen: gebaut.concat(uebrig), eigene: uebrig };
  }

  /* ---------- Oberflaeche ---------- */

  var ZIEL, D, zeichneNeu;

  function knopfReihe(z) {
    return '<button type="button" class="pbtn" data-tun="aendern" data-kennung="' +
           entschaerft(z.kennung) + '">Ändern</button>' +
           '<button type="button" class="pbtn pbtn-weg" data-tun="loeschen" data-kennung="' +
           entschaerft(z.kennung) + '">Löschen</button>';
  }

  function entschaerft(t) {
    return String(t == null ? '' : t)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function zeichne() {
    if (!ZIEL) return;
    var roh = (D && D.print && D.print.zeilen) || [];
    var zus = zusammen(roh);
    var zeilen = zus.zeilen.slice().sort(function (a, b) {
      var x = monatVon(a.datum) + a.datum, y = monatVon(b.datum) + b.datum;
      return x < y ? 1 : x > y ? -1 : 0;
    });
    var summe = zeilen.reduce(function (s, z) { return s + (Number(z.betrag) || 0); }, 0);
    var darfSchreiben = !!adresse;

    var h = '';
    h += '<div class="card print-karte">';
    h += '<h3 class="print-titel">Print- und Medienrechnungen</h3>';

    if (!adresse) {
      h += '<div class="note">Die Annahmestelle ist noch nicht eingerichtet. ' +
           'Bis dahin lassen sich Rechnungen wie bisher direkt im Tabellenblatt ' +
           '„Print" eintragen.</div>';
    } else {
      h += '<form class="print-form" id="printForm" autocomplete="off">' +
           '<div class="print-felder">' +
           '<label>Datum<input type="date" id="pDatum" required></label>' +
           '<label>Medium<input type="text" id="pMedium" list="pMedien" required ' +
           'placeholder="z. B. Badische Zeitung" maxlength="80"></label>' +
           '<label>Betrag netto<input type="text" id="pBetrag" required ' +
           'inputmode="decimal" placeholder="z. B. 349,00"></label>' +
           '<label class="breit">Notiz<input type="text" id="pNotiz" ' +
           'placeholder="freiwillig, z. B. Anzeige KW 42" maxlength="300"></label>' +
           '</div>' +
           '<datalist id="pMedien">' + medienVorschlaege(roh) + '</datalist>' +
           '<div class="print-zeile-knoepfe">' +
           '<button type="submit" class="knopf" id="pSenden">Eintragen</button>' +
           '<button type="button" class="pbtn" id="pAbbruch" hidden>Abbrechen</button>' +
           '<span class="print-meldung" id="pMeldung" role="status"></span>' +
           '</div>' +
           '<input type="hidden" id="pKennung">' +
           '</form>';
    }

    if (zeilen.length) {
      h += '<div class="tscroll"><table><thead><tr>' +
           '<th>Datum</th><th>Medium</th><th class="r">Betrag</th><th>Notiz</th>' +
           (darfSchreiben ? '<th></th>' : '') +
           '</tr></thead><tbody>';
      zeilen.forEach(function (z) {
        var neu = zus.eigene.indexOf(z) >= 0;
        h += '<tr' + (neu ? ' class="frisch"' : '') + '>' +
             '<td>' + entschaerft(z.datum) + '</td>' +
             '<td>' + entschaerft(z.medium) +
               (neu ? ' <span class="merkmal">noch nicht im Bau</span>' : '') + '</td>' +
             '<td class="r">' + euro(z.betrag) + '</td>' +
             '<td>' + entschaerft(z.notiz || '—') + '</td>' +
             (darfSchreiben
               ? '<td class="r nowrap">' + (z.kennung ? knopfReihe(z) :
                   '<span class="print-klein">nur in der Tabelle</span>') + '</td>'
               : '') +
             '</tr>';
      });
      h += '</tbody><tfoot><tr><td><b>Summe</b></td><td></td>' +
           '<td class="r"><b>' + euro(summe) + '</b></td><td></td>' +
           (darfSchreiben ? '<td></td>' : '') + '</tr></tfoot></table></div>';
    } else {
      h += '<div class="note">Noch keine Rechnung eingetragen.</div>';
    }

    h += '</div>';

    ZIEL.innerHTML = h;
    binde();
  }
  zeichneNeu = zeichne;

  function medienVorschlaege(zeilen) {
    var gesehen = {}, raus = '';
    zeilen.forEach(function (z) {
      var m = String(z.medium || '').trim();
      if (m && m !== 'Ohne Angabe' && !gesehen[m]) {
        gesehen[m] = 1;
        raus += '<option value="' + entschaerft(m) + '">';
      }
    });
    return raus;
  }

  function melde(text, art) {
    var m = document.getElementById('pMeldung');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'print-meldung' + (art ? ' ' + art : '');
  }

  function binde() {
    var form = document.getElementById('printForm');
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        abschicken();
      });
      var ab = document.getElementById('pAbbruch');
      if (ab) ab.addEventListener('click', function () { formLeeren(); });
    }

    [].slice.call(document.querySelectorAll('.pbtn[data-tun]')).forEach(function (b) {
      b.addEventListener('click', function () {
        var tun = b.getAttribute('data-tun');
        var kennung = b.getAttribute('data-kennung');
        if (tun === 'aendern') zumAendern(kennung);
        else wegMachen(kennung, b);
      });
    });

  }

  function alleZeilen() {
    return zusammen((D && D.print && D.print.zeilen) || []).zeilen;
  }

  function zumAendern(kennung) {
    var z = alleZeilen().filter(function (x) { return x.kennung === kennung; })[0];
    if (!z) return;
    document.getElementById('pDatum').value = alsIso(z.datum);
    document.getElementById('pMedium').value = z.medium || '';
    document.getElementById('pBetrag').value =
      (Number(z.betrag) || 0).toLocaleString('de-DE', { minimumFractionDigits: 2 });
    document.getElementById('pNotiz').value = z.notiz || '';
    document.getElementById('pKennung').value = kennung;
    document.getElementById('pSenden').textContent = 'Änderung speichern';
    document.getElementById('pAbbruch').hidden = false;
    melde('Eintrag vom ' + z.datum + ' wird geändert.', '');
    document.getElementById('pDatum').focus();
  }

  function formLeeren() {
    ['pDatum', 'pMedium', 'pBetrag', 'pNotiz', 'pKennung'].forEach(function (id) {
      var f = document.getElementById(id);
      if (f) f.value = '';
    });
    var s = document.getElementById('pSenden');
    if (s) s.textContent = 'Eintragen';
    var a = document.getElementById('pAbbruch');
    if (a) a.hidden = true;
    melde('', '');
  }

  function abschicken() {
    var datum = document.getElementById('pDatum').value;
    var medium = document.getElementById('pMedium').value.trim();
    var betragText = document.getElementById('pBetrag').value;
    var notiz = document.getElementById('pNotiz').value.trim();
    var kennung = document.getElementById('pKennung').value;
    var knopf = document.getElementById('pSenden');

    var betrag = alsZahl(betragText);
    if (!datum) { melde('Bitte ein Datum wählen.', 'schlecht'); return; }
    if (!medium) { melde('Bitte das Medium angeben.', 'schlecht'); return; }
    if (!isFinite(betrag) || betrag <= 0) {
      melde('Der Betrag ist nicht lesbar. Beispiel: 349,00', 'schlecht'); return;
    }

    knopf.disabled = true;
    melde('Wird gespeichert …', '');

    schicke({ tun: kennung ? 'aendern' : 'anlegen', kennung: kennung,
              datum: datum, medium: medium, betrag: betrag, notiz: notiz })
      .then(function (a) {
        knopf.disabled = false;
        if (!a || !a.ok) {
          /* Die Eingabe bleibt stehen - sonst muesste der Nutzer alles
           * noch einmal tippen, nur weil das Netz gestockt hat. */
          if (a && a.grund === 'schluessel') {
            /* Die Seite ist offen, die Annahmestelle sagt trotzdem nein.
             * Das heisst: im Google-Skript steht ein anderer Schluessel als
             * der, mit dem diese Seite gebaut wurde. Nicht die Schuld des
             * Nutzers und mit Tippen nicht zu beheben - also sagen, wo es
             * klemmt, statt ihn raten zu lassen. */
            melde('Die Annahmestelle weist das Dashboard ab: im Google-Skript '
                + 'steht ein anderer Schluessel. Das muss einmal eingerichtet '
                + 'werden, bevor das Eintragen geht.', 'schlecht');
            return;
          }
          melde((a && a.text) || 'Das Speichern hat nicht geklappt. Die Eingabe steht noch.',
                'schlecht');
          return;
        }
        var liste = frischHolen();
        if (kennung) liste = liste.filter(function (z) { return z.kennung !== kennung; });
        if (a.zeile) liste.push(a.zeile);
        frischMerken(liste);
        formLeeren();
        budgetNeu();
        zeichne();
        melde(kennung ? 'Änderung gespeichert.' : 'Eingetragen.', 'gut');
      });
  }

  function wegMachen(kennung, knopf) {
    if (knopf.getAttribute('data-sicher') !== 'ja') {
      knopf.setAttribute('data-sicher', 'ja');
      knopf.textContent = 'Wirklich?';
      setTimeout(function () {
        if (!knopf.parentNode) return;
        knopf.removeAttribute('data-sicher');
        knopf.textContent = 'Löschen';
      }, 4000);
      return;
    }
    knopf.disabled = true;
    knopf.textContent = 'Lösche …';
    schicke({ tun: 'loeschen', kennung: kennung }).then(function (a) {
      if (!a || !a.ok) {
        knopf.disabled = false;
        knopf.textContent = 'Löschen';
        knopf.removeAttribute('data-sicher');
        melde((a && a.text) || 'Löschen hat nicht geklappt.', 'schlecht');
        return;
      }
      frischMerken(frischHolen().filter(function (z) { return z.kennung !== kennung; }));
      /* Die gebaute Liste kennt die Zeile noch bis zum naechsten Bau.
       * Darum hier gleich mit herausnehmen. */
      if (D && D.print && D.print.zeilen) {
        D.print.zeilen = D.print.zeilen.filter(function (z) { return z.kennung !== kennung; });
      }
      budgetNeu();
      zeichne();
      melde('Eintrag gelöscht.', 'gut');
    });
  }

  /* Die Budgetzahlen stehen im anderen Skript - das rechnet neu,
   * sobald sich hier etwas geaendert hat. */
  function budgetNeu() {
    if (typeof window.STAX_BUDGET_NEU === 'function') {
      try { window.STAX_BUDGET_NEU(); } catch (e) {}
    }
  }

  /* ---------- Start ---------- */

  function start() {
    ZIEL = document.getElementById('printBereich');
    D = window.STAX || {};
    if (!ZIEL) return;
    zeichne();
  }

  /* Die Summe, die der Budget-Reiter zeigt, soll die frischen Zeilen
   * mitzaehlen. Dazu stellt dieses Skript sie bereit. */
  window.STAX_PRINT_FRISCH = function () {
    var liste = frischHolen();
    var monate = {};
    liste.forEach(function (z) {
      var m = monatVon(z.datum);
      if (m) monate[m] = Math.round(((monate[m] || 0) + (Number(z.betrag) || 0)) * 100) / 100;
    });
    return { zeilen: liste, monate: monate,
             summe: liste.reduce(function (s, z) { return s + (Number(z.betrag) || 0); }, 0) };
  };
  window.STAX_PRINT_NEU = function () { if (zeichneNeu) zeichneNeu(); };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
