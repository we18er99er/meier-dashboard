/* Verteilt einen Jahresbetrag auf 12 Monate nach einem vorgegebenen Muster.
 *
 * Der Haken an der naiven Loesung: rundet man jeden Monat auf volle 10 Euro und
 * wirft den gesamten Rest auf den groessten Monat, entstehen Ausreisser - bei
 * einem Jahreswert von 500 Euro stand im Oktober ploetzlich 20 statt 60 Euro.
 * Darum wird der Rest hier in 10er-Schritten auf die Monate verteilt, bei denen
 * die Rundung ohnehin am weitesten danebenlag. Das haelt die Saison intakt.
 */
function verteile(muster, jahr) {
  const alt = muster.reduce((s, x) => s + x, 0);
  if (!alt || !jahr) return muster.map(() => 0);
  const roh = muster.map(m => m / alt * jahr);
  const ganz = roh.map(x => Math.round(x / 10) * 10);
  let rest = jahr - ganz.reduce((s, x) => s + x, 0);
  const schritt = rest > 0 ? 10 : -10;
  // Reihenfolge: wo die Rundung am meisten gekostet hat, wird zuerst korrigiert.
  const reihe = roh.map((x, i) => ({ i: i, ab: (x - ganz[i]) * schritt }))
                   .sort((a, b) => b.ab - a.ab).map(o => o.i);
  let k = 0;
  while (rest !== 0 && k < 600) {
    const i = reihe[k % 12];
    if (!(schritt < 0 && ganz[i] <= 0)) { ganz[i] += schritt; rest -= schritt; }
    k++;
  }
  return ganz;
}
module.exports = { verteile };
