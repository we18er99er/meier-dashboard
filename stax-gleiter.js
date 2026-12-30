/* STAX - das gleitende Feld hinter dem jeweils aktiven Knopf.
 *
 * Eine Leiste, ein Feld: es faehrt an die Stelle des aktiven Knopfes, statt
 * dass drei Felder ein- und ausblenden. Gemessen wird mit offsetLeft und
 * offsetWidth gegen den Elternknoten - das ist genau der Bezugsrahmen, in
 * dem das Feld sitzt, und ueberlebt auch das Drehen des Geraets.
 *
 * Warum "still": Beim ersten Setzen darf es nicht fahren, sonst sieht man
 * es beim Oeffnen von links hereinrutschen. Die Klasse schaltet den
 * Uebergang kurz ab; ein erzwungenes Auslesen dazwischen sorgt dafuer, dass
 * der Browser den Sprung wirklich ohne Fahrt uebernimmt.
 */
(function () {
  'use strict';

  /* Luft rundum das Feld. In der unteren Leiste klebte es sonst am linken
   * Bildschirmrand; jetzt hat es ringsum denselben Abstand - auch nach
   * unten, wo beim iPhone noch der sichere Bereich dazukommt. Weil die Werte
   * aus dem Knopf selbst gerechnet werden, stimmt das dort von allein.
   * Im Markenumschalter reicht weniger: die Knoepfe stehen dort ohnehin
   * schon mit einer Luecke nebeneinander. */
  /* Seitlich bündig, nur oben und unten Luft.
   * Der Nutzer will den Knopf genau unter der linken Kante der Kacheln -
   * seitlich also keine zusätzliche Luft, die Leiste setzt das Polster
   * schon selbst. Oben und unten bleibt etwas Abstand, sonst füllt das Feld
   * die Leiste randlos aus und wirkt nicht mehr wie ein Knopf. */
  function luft(leiste) {
    var umschalter = leiste.classList.contains('markenwahl');
    return { x: umschalter ? 4 : 0, y: umschalter ? 4 : 5 };
  }

  function setze(leiste, aktiv, sofort) {
    if (!leiste || !aktiv) return;
    var feld = leiste.querySelector(':scope > .gleiter');
    if (!feld) return;
    var l = luft(leiste);
    if (sofort) feld.classList.add('still');
    feld.style.width  = Math.max(0, aktiv.offsetWidth  - 2 * l.x) + 'px';
    feld.style.height = Math.max(0, aktiv.offsetHeight - 2 * l.y) + 'px';
    feld.style.transform =
      'translate(' + (aktiv.offsetLeft + l.x) + 'px,' + (aktiv.offsetTop + l.y) + 'px)';
    if (sofort) {
      void feld.offsetWidth;          // Sprung uebernehmen, dann erst Fahrt erlauben
      feld.classList.remove('still');
    }
  }

  function aktiverIn(leiste) {
    return leiste.querySelector('[aria-selected="true"],[aria-pressed="true"],.gewaehlt,.aktiv');
  }

  function leisten() {
    return [].slice.call(document.querySelectorAll('.tabs-innen,.markenwahl'));
  }

  function alleSetzen(sofort) {
    leisten().forEach(function (l) { setze(l, aktiverIn(l), sofort); });
  }

  /* Ein Klick aendert aria-selected erst im Handler der Seite, der nach
   * unserem laufen kann. Darum nicht am Klick haengen, sondern zusehen,
   * was sich tatsaechlich aendert. */
  var beobachter = new MutationObserver(function () { alleSetzen(false); });
  leisten().forEach(function (l) {
    beobachter.observe(l, {
      attributes: true, subtree: true,
      attributeFilter: ['aria-selected', 'aria-pressed', 'class'],
    });
  });

  alleSetzen(true);
  /* Nach Drehen oder Groessenaenderung sitzt das Feld sonst daneben. Ohne
   * Fahrt, denn der Knopf ist ja nicht gewandert - nur die Leiste. */
  var warte;
  function spaeterSetzen() {
    clearTimeout(warte);
    warte = setTimeout(function () { alleSetzen(true); }, 90);
  }
  window.addEventListener('resize', spaeterSetzen);
  /* Ein ResizeObserver auf der Leiste selbst ist zuverlaessiger als das
   * resize-Ereignis des Fensters: er meldet auch, wenn nur die Leiste anders
   * breit wird - weil ein Scrollbalken erscheint, die Tastatur aufgeht oder
   * ein Reiter mit laengerem Text aktiv wird. */
  if (window.ResizeObserver) {
    var masse = new ResizeObserver(spaeterSetzen);
    leisten().forEach(function (l) { masse.observe(l); });
  }
  /* Schriften kommen spaeter an und aendern die Knopfbreite. */
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { alleSetzen(true); });
  }
})();
