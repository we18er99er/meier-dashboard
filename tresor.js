// Verschluesselt die Budgetzahlen fuer die oeffentliche Seite.
//
// Warum ueberhaupt: Das Dashboard liegt auf GitHub Pages. Dort gibt es keinen
// Server, der ein Passwort pruefen koennte - alles, was gebaut wird, ist abrufbar.
// Ein "Passwortfeld", das nur etwas ein- oder ausblendet, waere Theater: die Zahlen
// staenden trotzdem im Quelltext.
//
// Deshalb der echte Weg: Die Budgetdaten werden hier beim Bauen mit AES-256-GCM
// verschluesselt. Auf der Seite liegt nur ein unlesbarer Block. Der Schluessel wird
// aus dem Passwort abgeleitet (PBKDF2, 250.000 Runden) und steht nirgends - erst die
// Eingabe im Browser macht die Zahlen lesbar. Ohne Passwort ist der Block wertlos.
//
// Das Passwort kommt aus der Umgebungsvariablen BUDGET_PASS (GitHub-Secret).
// Fehlt sie, werden KEINE Budgetzahlen eingebettet - lieber ein leerer Reiter
// als ungewollt veroeffentlichte Geschaeftszahlen.

const crypto = require('crypto');

const RUNDEN = 250000;

function verschluessle(obj, passwort) {
  if (!passwort) return null;
  const klartext = Buffer.from(JSON.stringify(obj), 'utf8');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(passwort, salt, RUNDEN, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const daten = Buffer.concat([c.update(klartext), c.final()]);
  const tag = c.getAuthTag();
  return {
    v: 1,
    runden: RUNDEN,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    // Authentifizierungs-Tag hinten anhaengen, so erwartet es die Web-Crypto-API
    daten: Buffer.concat([daten, tag]).toString('base64'),
  };
}

// Gegenprobe beim Bauen: entschluesseln und vergleichen. Lieber der Build bricht,
// als dass ein unlesbarer Block online geht.
function pruefe(paket, passwort, original) {
  const salt = Buffer.from(paket.salt, 'base64');
  const iv = Buffer.from(paket.iv, 'base64');
  const alles = Buffer.from(paket.daten, 'base64');
  const daten = alles.subarray(0, alles.length - 16);
  const tag = alles.subarray(alles.length - 16);
  const key = crypto.pbkdf2Sync(passwort, salt, paket.runden, 32, 'sha256');
  const dc = crypto.createDecipheriv('aes-256-gcm', key, iv);
  dc.setAuthTag(tag);
  const klar = Buffer.concat([dc.update(daten), dc.final()]).toString('utf8');
  return klar === JSON.stringify(original);
}

module.exports = { verschluessle, pruefe, RUNDEN };
