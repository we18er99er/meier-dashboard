/* STAX – Bewegung und Feinschliff.
 *
 * Zweck: Zahlen zaehlen beim Erscheinen hoch, Karten blenden gestaffelt ein,
 * Balken wachsen aus dem Nichts. Das ist reine Optik – faellt alles hier aus,
 * steht trotzdem jede Zahl richtig auf der Seite: der Endwert wird immer als
 * UNVERAENDERTER Originaltext zurueckgeschrieben, nie als neu formatierte Zahl.
 *
 * Wer das hier anfasst, muss zwei Dinge wissen:
 *  1. Der Budget-Reiter wird erst im Browser gebaut (stax-app.js), teils lange
 *     nach dem Laden. Darum ist alles ueber window.staxOptik erreichbar und
 *     laeuft auf Zuruf nochmal - und merkt sich, was es schon angefasst hat.
 *  2. Wer weniger Bewegung eingestellt hat, bekommt gar keine. Nicht verhandelbar.
 */
(function () {
  'use strict';

  var ruhig = false;
  try {
    ruhig = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) {}

  var DAUER = 850;

  /* --- Zahlen aus deutschem Text lesen ------------------------------------
   * "1.345 €" -> 1345 | "10,63 %" -> 10.63 | "—" -> null
   * Zurueck kommt auch, wie die Zahl aussah, damit die Zwischenschritte
   * waehrend des Zaehlens nicht ploetzlich anders formatiert sind.        */
  function lies(text) {
    var m = /-?\d{1,3}(?:\.\d{3})+(?:,\d+)?|-?\d+(?:,\d+)?/.exec(text || '');
    if (!m) return null;
    var roh = m[0];
    var wert = parseFloat(roh.replace(/\./g, '').replace(',', '.'));
    if (!isFinite(wert)) return null;
    var komma = roh.indexOf(',');
    return {
      wert: wert,
      stellen: komma < 0 ? 0 : roh.length - komma - 1,
      stueck: roh,
      start: m.index
    };
  }

  function male(zahl, stellen) {
    try {
      return zahl.toLocaleString('de-DE', {
        minimumFractionDigits: stellen,
        maximumFractionDigits: stellen
      });
    } catch (e) {
      return zahl.toFixed(stellen);
    }
  }

  /* Weich auslaufen - schnell los, sanft ankommen. */
  function kurve(t) { return 1 - Math.pow(1 - t, 3); }

  /* --- Eine einzelne Zahl hochzaehlen ------------------------------------ */
  function zaehle(el) {
    if (el.dataset.staxGezaehlt) return;
    var ziel = el.textContent;
    var z = lies(ziel);
    el.dataset.staxGezaehlt = '1';
    if (!z || ruhig || z.wert === 0) return;      // nichts zu zeigen

    var vorn = ziel.slice(0, z.start);
    var hinten = ziel.slice(z.start + z.stueck.length);
    var begonnen = null;

    el.style.willChange = 'contents';

    function schritt(jetzt) {
      if (begonnen === null) begonnen = jetzt;
      var p = Math.min(1, (jetzt - begonnen) / DAUER);
      if (p < 1) {
        el.textContent = vorn + male(z.wert * kurve(p), z.stellen) + hinten;
        requestAnimationFrame(schritt);
      } else {
        el.textContent = ziel;                     // immer das Original zurueck
        el.style.willChange = '';
      }
    }
    el.textContent = vorn + male(0, z.stellen) + hinten;
    requestAnimationFrame(schritt);
  }

  /* --- Balken aus dem Nichts wachsen lassen ------------------------------- */
  function wachse(el) {
    if (el.dataset.staxGewachsen) return;
    el.dataset.staxGewachsen = '1';
    var breite = el.style.width;
    if (!breite || ruhig) return;
    el.style.width = '0';
    el.style.transition = 'width .9s cubic-bezier(.22,.8,.3,1)';
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { el.style.width = breite; });
    });
  }

  /* --- Wer gerade sichtbar wird, wird angefasst ---------------------------
   * Ohne Beobachter (alte Browser) laeuft alles sofort - auch gut.        */
  var beobachter = null;
  if (!ruhig && 'IntersectionObserver' in window) {
    beobachter = new IntersectionObserver(function (eintraege) {
      eintraege.forEach(function (e) {
        if (!e.isIntersecting) return;
        beobachter.unobserve(e.target);
        if (e.target.classList.contains('big')) zaehle(e.target);
        else wachse(e.target);
      });
    }, { rootMargin: '0px 0px -40px 0px', threshold: .1 });
  }

  function anmelden(el, sofort) {
    if (sofort || !beobachter) {
      if (el.classList.contains('big')) zaehle(el); else wachse(el);
    } else {
      beobachter.observe(el);
    }
  }

  /* --- Karten gestaffelt einblenden --------------------------------------- */
  function blende(wurzel) {
    if (ruhig) return;
    var karten = wurzel.querySelectorAll('.card:not([data-stax-rein]),.per:not([data-stax-rein])');
    for (var i = 0; i < karten.length; i++) {
      var k = karten[i];
      k.dataset.staxRein = '1';
      k.style.animationDelay = Math.min(i * 45, 420) + 'ms';
      k.classList.add('rein');
    }
  }

  /* --- Der eine Einstieg, auch fuer spaeter gebaute Teile ----------------- */
  /* ohneZahlen: beim Umschalten eines Filters sollen die Karten zwar sauber
   * erscheinen, die Zahlen aber sofort dastehen - 850 ms Hochzaehlen nach
   * jedem Klick waere Zappeln, kein Schmuck. */
  function los(wurzel, sofort, ohneZahlen) {
    wurzel = wurzel || document;
    try {
      blende(wurzel);
      var zahlen = wurzel.querySelectorAll('.big:not([data-stax-gezaehlt])');
      for (var i = 0; i < zahlen.length; i++) {
        if (ohneZahlen) zahlen[i].dataset.staxGezaehlt = '1';
        else anmelden(zahlen[i], sofort);
      }
      var balken = wurzel.querySelectorAll(
        '.jahrbar-fill:not([data-stax-gewachsen]),.bbar-ist:not([data-stax-gewachsen]),.bar:not([data-stax-gewachsen])'
      );
      for (var j = 0; j < balken.length; j++) anmelden(balken[j], sofort);
    } catch (e) {
      /* Optik darf niemals die Seite kosten. */
    }
  }

  window.staxOptik = los;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { los(); });
  } else {
    los();
  }

  /* Reiterwechsel: der neu sichtbare Bereich zaehlt noch einmal hoch,
   * aber nur die Zahlen, die vorher nie zu sehen waren.                   */
  document.addEventListener('click', function (ev) {
    var tab = ev.target.closest && ev.target.closest('.tabs .tab');
    if (!tab) return;
    setTimeout(function () {
      var pane = document.getElementById(tab.dataset.pane);
      if (pane) los(pane, true);
    }, 30);
  });
})();
