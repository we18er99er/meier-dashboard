/* STAX - Kleinigkeiten an den Tabellen.
 *
 * Die feste erste Spalte trägt eine feine Kante nach rechts. Sie soll sagen:
 * "dahinter geht es weiter". Am PC passt die Tabelle meist ganz in die Karte,
 * dort steht die Kante dann ohne Grund herum und sieht aus wie ein
 * vergessener Strich. Also zeigen wir sie nur, wenn es wirklich etwas zu
 * schieben gibt - und nehmen sie weg, sobald man am rechten Ende angekommen
 * ist.
 */
(function () {
  'use strict';

  function pruefe(rahmen) {
    var mehrDa = rahmen.scrollWidth > rahmen.clientWidth + 1;
    var amEnde = rahmen.scrollLeft + rahmen.clientWidth >= rahmen.scrollWidth - 1;
    rahmen.classList.toggle('schiebbar', mehrDa && !amEnde);
  }

  function alle() {
    return [].slice.call(document.querySelectorAll('.tscroll'));
  }

  alle().forEach(function (r) {
    pruefe(r);
    r.addEventListener('scroll', function () { pruefe(r); }, { passive: true });
  });

  /* Nach Drehen, Schriftwechsel oder dem Aufklappen eines Bereichs stimmen
   * die Breiten neu. ResizeObserver meldet genau das - und zwar auch, wenn
   * sich nur die Karte ändert, nicht das Fenster. */
  if (window.ResizeObserver) {
    var beobachter = new ResizeObserver(function (eintraege) {
      eintraege.forEach(function (e) { pruefe(e.target); });
    });
    alle().forEach(function (r) { beobachter.observe(r); });
  } else {
    window.addEventListener('resize', function () { alle().forEach(pruefe); });
  }
})();
