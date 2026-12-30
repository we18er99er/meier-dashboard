// Google Ads Script — schreibt taeglich Kampagnen-Kennzahlen in die Tabelle "Meier Ads Daten".
// Laeuft auf Googles Servern (Zeitplan taeglich), unabhaengig vom PC.
// Nur Lesen aus Ads + Schreiben in DIESE eine Tabelle.
//
// Blatt 1 "Tabellenblatt1": laufende Fenster 28 Tage / 7 Tage, ALLE Kampagnen mit Status.
// Blatt 2 "Monate":         Monatssummen seit 1. Januar, ALLE Kampagnen (auch pausierte
//                           und entfernte). Das ist die Grundlage fuer das Budget-Tracking.
//
// WICHTIG, nicht "aufraeumen": Blatt 2 darf NICHT auf campaign.status = 'ENABLED' filtern.
// Wird eine Kampagne im Mai pausiert, verschwaende der Filter rueckwirkend auch ihre
// Januar-Kosten aus der Jahressumme — das verbrauchte Budget saehe dann kleiner aus,
// als es war. Blatt 1 filtert bewusst weiter, dort geht es um das, was gerade laeuft.
function main() {
  var SHEET_ID = '1H9QwjIKgG89hQIoS05RTU70v-tFHoJ2sV1lUaaBdxiU';
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var tz = AdsApp.currentAccount().getTimeZone();
  var stand = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');

  schreibeFenster(ss, tz, stand);
  schreibeMonate(ss, tz, stand);
}

function d(tz, n){ var x=new Date(); x.setDate(x.getDate()-n); return Utilities.formatDate(x, tz, 'yyyy-MM-dd'); }
function round2(n){ return Math.round(n*100)/100; }

// ---------- Blatt 1: laufende Fenster ----------
function schreibeFenster(ss, tz, stand) {
  var sheet = ss.getSheets()[0];
  var a28 = fetchRange(d(tz,28), d(tz,1), false);
  var a7  = fetchRange(d(tz,7),  d(tz,1), false);
  var zustand = holeStatus();

  sheet.clear();
  sheet.getRange('A1').setValue('Stand');
  sheet.getRange('B1').setValue(stand);
  sheet.getRange(3, 1, 1, 9).setValues([['Kampagne','Klicks_28','Impr_28','Kosten_28','Conv_28','Klicks_7','Kosten_7','Conv_7','Status']]);

  // Alle Namen sammeln: aus den Zahlen UND aus der Kampagnenliste. Eine Kampagne, die
  // noch nie ausgeliefert hat (frisch angelegt, geplant), taucht in den Zahlen gar nicht
  // auf - sie soll aber trotzdem in der Liste stehen, sonst fehlt sie im Dashboard.
  var names = {};
  for (var k in a28) names[k] = 1;
  for (var k2 in a7) names[k2] = 1;
  for (var k3 in zustand) names[k3] = 1;

  var rows = [];
  for (var name in names) {
    var x = a28[name] || {clicks:0, impr:0, cost:0, conv:0};
    var y = a7[name]  || {clicks:0, impr:0, cost:0, conv:0};
    rows.push([name, x.clicks, x.impr, round2(x.cost), x.conv, y.clicks, round2(y.cost), y.conv,
               zustand[name] || 'unbekannt']);
  }
  // Aktive zuerst, dann nach Kosten - damit oben steht, was gerade laeuft.
  rows.sort(function (a, b) {
    var ra = a[8] === 'Aktiv' ? 0 : 1, rb = b[8] === 'Aktiv' ? 0 : 1;
    return ra !== rb ? ra - rb : b[3] - a[3];
  });
  if (rows.length) sheet.getRange(4, 1, rows.length, 9).setValues(rows);
  Logger.log('Blatt 1: ' + rows.length + ' Kampagnen (alle Status).');
}

// Status jeder Kampagne im Konto - auch solcher ohne Zahlen im Zeitfenster.
function holeStatus() {
  var out = {};
  var deutsch = {ENABLED:'Aktiv', PAUSED:'Pausiert', REMOVED:'Entfernt'};
  var it = AdsApp.campaigns().get();
  while (it.hasNext()) {
    var c = it.next();
    out[c.getName()] = c.isEnabled() ? 'Aktiv' : (c.isPaused() ? 'Pausiert' : 'Beendet');
  }
  // Video- und Performance-Max-Kampagnen haengen an eigenen Sammlungen.
  try {
    var v = AdsApp.videoCampaigns().get();
    while (v.hasNext()) { var vc = v.next(); out[vc.getName()] = vc.isEnabled() ? 'Aktiv' : 'Pausiert'; }
  } catch (e) {}
  try {
    var p = AdsApp.performanceMaxCampaigns().get();
    while (p.hasNext()) { var pc = p.next(); out[pc.getName()] = pc.isEnabled() ? 'Aktiv' : 'Pausiert'; }
  } catch (e2) {}
  return out;
}

// ---------- Blatt 2: Monatssummen seit Jahresbeginn ----------
function schreibeMonate(ss, tz, stand) {
  var sheet = ss.getSheetByName('Monate');
  if (!sheet) sheet = ss.insertSheet('Monate');

  var jahr = Utilities.formatDate(new Date(), tz, 'yyyy');
  var von  = jahr + '-01-01';
  var bis  = d(tz, 1); // bis gestern; der heutige Tag ist in Ads noch nicht abgeschlossen

  // Falls der Lauf am 1. Januar stattfindet, liegt "gestern" im Vorjahr -> nichts zu holen.
  var rows = [];
  if (bis >= von) {
    var monate = fetchByMonth(von, bis);
    for (var key in monate) {
      var p = key.split('\u0000'); // Kampagne \0 Monat
      var m = monate[key];
      rows.push([p[0], p[1], m.clicks, m.impr, round2(m.cost), round2(m.conv)]);
    }
    rows.sort(function(a,b){ return a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : (a[1] < b[1] ? -1 : 1); });
  }

  sheet.clear();
  sheet.getRange('A1').setValue('Stand');
  sheet.getRange('B1').setValue(stand);
  sheet.getRange('C1').setValue('Zeitraum');
  sheet.getRange('D1').setValue(von + ' bis ' + bis);
  sheet.getRange(3, 1, 1, 6).setValues([['Kampagne','Monat','Klicks','Impressionen','Kosten','Conversions']]);
  if (rows.length) sheet.getRange(4, 1, rows.length, 6).setValues(rows);
  Logger.log('Blatt 2 (Monate): ' + rows.length + ' Zeilen, ' + von + ' bis ' + bis);
}

function fetchByMonth(from, to) {
  var out = {};
  // Bewusst OHNE campaign.status-Filter, siehe Kommentar oben.
  var q = "SELECT campaign.name, segments.date, metrics.clicks, metrics.impressions, " +
          "metrics.cost_micros, metrics.conversions " +
          "FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "'";
  var it = AdsApp.report(q).rows();
  while (it.hasNext()) {
    var r = it.next();
    var key = r['campaign.name'] + '\u0000' + String(r['segments.date']).substring(0, 7);
    if (!out[key]) out[key] = {clicks:0, impr:0, cost:0, conv:0};
    out[key].clicks += parseInt(r['metrics.clicks'], 10) || 0;
    out[key].impr   += parseInt(r['metrics.impressions'], 10) || 0;
    out[key].cost   += (parseInt(r['metrics.cost_micros'], 10) || 0) / 1000000;
    out[key].conv   += parseFloat(r['metrics.conversions']) || 0;
  }
  return out;
}

function fetchRange(from, to, nurAktive) {
  var out = {};
  var q = "SELECT campaign.name, metrics.clicks, metrics.impressions, metrics.cost_micros, metrics.conversions " +
          "FROM campaign WHERE segments.date BETWEEN '" + from + "' AND '" + to + "'" +
          (nurAktive ? " AND campaign.status = 'ENABLED'" : "");
  var it = AdsApp.report(q).rows();
  while (it.hasNext()) {
    var r = it.next();
    var name = r['campaign.name'];
    if (!out[name]) out[name] = {clicks:0, impr:0, cost:0, conv:0};
    out[name].clicks += parseInt(r['metrics.clicks'], 10) || 0;
    out[name].impr   += parseInt(r['metrics.impressions'], 10) || 0;
    out[name].cost   += (parseInt(r['metrics.cost_micros'], 10) || 0) / 1000000;
    out[name].conv   += parseFloat(r['metrics.conversions']) || 0;
  }
  return out;
}
