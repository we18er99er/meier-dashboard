/* STAX - Schloss vor der ganzen App.
 *
 * Die Seite enthaelt nur das Stilblatt, den Kopf, dieses Formular und einen
 * verschluesselten Block. Erst die richtige PIN macht daraus die App.
 *
 * Warum das kein Vorhang ist: Es wird nichts ein- oder ausgeblendet. Der
 * Inhalt EXISTIERT nicht im Browser, bis entschluesselt wurde - im Quelltext
 * steht nur unlesbarer Text. Ohne PIN ist er wertlos.
 *
 * Was die PIN leistet und was nicht: Sie haelt zufaellige Mitleser ab. Wer
 * den Block gezielt angreift, kann eine kurze PIN in ueberschaubarer Zeit
 * durchprobieren - die 250.000 Ableitungsrunden bremsen jeden Versuch, aber
 * bei wenigen Zehntausend Moeglichkeiten bleibt das machbar. Der Nutzer
 * kennt diese Grenze und hat sie fuer Werbezahlen akzeptiert.
 */
(function () {
  'use strict';

  var FORM   = document.getElementById('pinForm');
  var FELD   = document.getElementById('pinFeld');
  var FEHLER = document.getElementById('pinFehler');
  var SEITE  = document.getElementById('pinSeite');
  var ZIEL   = document.getElementById('staxInhalt');
  var MERKEN = document.getElementById('pinMerken');
  var PAKET  = window.STAX_TRESOR;

  if (!FORM || !PAKET) return;

  function b64(t) {
    var roh = atob(t), a = new Uint8Array(roh.length);
    for (var i = 0; i < roh.length; i++) a[i] = roh.charCodeAt(i);
    return a;
  }

  var GEOEFFNET_MIT = null;
  window.STAX_PIN = function () { return GEOEFFNET_MIT; };

  async function entsperre(pin) {
    var enc = new TextEncoder();
    var basis = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
    var key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: b64(PAKET.salt), iterations: PAKET.runden, hash: 'SHA-256' },
      basis, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    var klar = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(PAKET.iv) }, key, b64(PAKET.daten));
    return JSON.parse(new TextDecoder().decode(klar));
  }

  /* Eingefuegtes HTML fuehrt seine <script>-Elemente nicht aus. Also sammeln
   * wir sie ein, setzen den Rest und rufen den Code danach einzeln auf - in
   * der Reihenfolge, in der er in der Seite stand. */
  function einsetzen(roh) {
    var topf = document.createElement('div');
    topf.innerHTML = roh;
    var code = [];
    Array.prototype.slice.call(topf.querySelectorAll('script')).forEach(function (s) {
      if (s.src) return;              // externe Skripte gibt es hier nicht
      code.push(s.textContent);
      s.parentNode.removeChild(s);
    });
    ZIEL.innerHTML = topf.innerHTML;
    code.forEach(function (c) {
      try { (new Function(c))(); }
      catch (e) { console.error('Skript im Inhalt fehlgeschlagen:', e); }
    });
  }

  function oeffne(daten, pin, merken) {
    if (merken) { try { sessionStorage.setItem('stax-pin', pin); } catch (e) {} }
    /* Das Eintragen von Print-Rechnungen braucht dieselbe PIN noch einmal:
     * die Annahmestelle prueft sie, bevor sie in die Tabelle schreibt. Sie
     * bleibt im Arbeitsspeicher dieser Seite und wird nur an die eine
     * eingebaute Adresse geschickt, nie irgendwo abgelegt. */
    GEOEFFNET_MIT = pin;
    SEITE.hidden = true;
    document.body.classList.add('offen');
    einsetzen(daten.inhalt);
  }

  async function versuche(pin, merken, still) {
    if (!pin) return;
    var knopf = FORM.querySelector('button');
    if (knopf) { knopf.disabled = true; knopf.textContent = 'Einen Moment …'; }
    try {
      var daten = await entsperre(pin);
      oeffne(daten, pin, merken);
    } catch (e) {
      try { sessionStorage.removeItem('stax-pin'); } catch (e2) {}
      if (!still) {
        FEHLER.hidden = false;
        FELD.value = '';
        FELD.focus();
      }
      if (knopf) { knopf.disabled = false; knopf.textContent = 'Öffnen'; }
    }
  }

  FORM.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (FEHLER) FEHLER.hidden = true;
    versuche(FELD.value, MERKEN && MERKEN.checked, false);
  });

  /* Gemerkte PIN still versuchen.
   *
   * Die Schluesselableitung dauert einen Moment (250.000 Runden, das ist
   * Absicht). Waehrenddessen das ganze Formular stehen zu lassen, laedt zum
   * Tippen ein, obwohl gleich von selbst aufgeht - darum zeigen wir solange
   * nur eine schlichte Zeile. Scheitert die gemerkte PIN, kommt das Formular
   * zurueck, ohne rote Meldung: der Nutzer hat ja nichts falsch gemacht. */
  var gemerkt = null;
  try { gemerkt = sessionStorage.getItem('stax-pin'); } catch (e) {}
  if (gemerkt) {
    var halt = FORM.innerHTML;
    FORM.innerHTML = '<p class="pin-text" style="margin:0">Einen Moment \u2026</p>';
    versuche(gemerkt, true, true).then(function () {
      if (!SEITE.hidden) {            // nicht aufgegangen: Formular zurueck
        FORM.innerHTML = halt;
        neuBinden();
      }
    });
  }

  /* Nach dem Zurueckholen des Formulars zeigen die alten Verweise ins Leere. */
  function neuBinden() {
    FELD   = document.getElementById('pinFeld');
    FEHLER = document.getElementById('pinFehler');
    MERKEN = document.getElementById('pinMerken');
    if (FELD) FELD.focus();
  }
})();
