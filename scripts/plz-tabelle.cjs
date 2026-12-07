#!/usr/bin/env node
/**
 * Mittelpunkte der Postleitzahlen in Deutschland, Österreich und der Schweiz
 * (Plan "CutSheet Seitenaufbau - Dashboard", AP DA10).
 *
 * Von 719 Motiven hatten am 30.11.2026 lokal 42 Koordinaten, aber 534 eine
 * fünfstellige Postleitzahl. Mit dem Mittelpunkt der Postleitzahl bekommen
 * Wetter und Sonne einen Ort, ohne dass ein Name an einen fremden Dienst geht.
 *
 * Quelle: GeoNames, https://download.geonames.org/export/zip/ (Dateien DE.zip,
 * AT.zip, CH.zip), CC BY 4.0 mit Nennung von GeoNames. Je Zeile ein Ort mit
 * Postleitzahl und geschätztem Punkt; eine Postleitzahl hat oft mehrere Orte,
 * ihr Mittelpunkt ist hier der Schnitt ihrer Punkte, auf vier Stellen
 * gerundet (rund 10 Meter, genauer sind die Daten nicht).
 *
 * Aufruf, einmal: die drei Archive entpacken und
 *   node scripts/plz-tabelle.cjs <Ordner mit DE.txt, AT.txt, CH.txt>
 * Schreibt server/src/data/plz.json. Die Rohdateien gehören nicht ins Repo.
 */
const fs = require('fs')
const path = require('path')

const LAENDER = ['DE', 'AT', 'CH']
const ZIEL = path.join(__dirname, '..', 'server', 'src', 'data', 'plz.json')

const ordner = process.argv[2]
if (!ordner) {
  console.error('Aufruf: node scripts/plz-tabelle.cjs <Ordner mit DE.txt, AT.txt, CH.txt>')
  process.exit(1)
}

const runden = (x) => Math.round(x * 10000) / 10000
const tabelle = {
  quelle: 'GeoNames (www.geonames.org), CC BY 4.0, Mittelpunkt je Postleitzahl, erzeugt mit scripts/plz-tabelle.cjs',
}

for (const land of LAENDER) {
  const summen = new Map()
  const zeilen = fs.readFileSync(path.join(ordner, `${land}.txt`), 'utf8').split('\n')
  for (const zeile of zeilen) {
    const f = zeile.split('\t')
    if (f.length < 11 || f[0] !== land) continue
    const plz = f[1].trim()
    const lat = Number(f[9])
    const lng = Number(f[10])
    // Nur Ziffern: Deutschland fünf, Österreich und Schweiz vier
    if (!/^\d{4,5}$/.test(plz) || !Number.isFinite(lat) || !Number.isFinite(lng) || f[9] === '' || f[10] === '') continue
    const s = summen.get(plz) ?? { lat: 0, lng: 0, n: 0 }
    s.lat += lat; s.lng += lng; s.n += 1
    summen.set(plz, s)
  }
  if (!summen.size) {
    console.error(`${land}: keine Postleitzahl gelesen - richtige Datei?`)
    process.exit(1)
  }
  tabelle[land] = [...summen.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([plz, s]) => [plz, runden(s.lat / s.n), runden(s.lng / s.n)])
  console.log(`${land}: ${summen.size} Postleitzahlen aus ${zeilen.length} Zeilen`)
}

fs.mkdirSync(path.dirname(ZIEL), { recursive: true })
// Eine Postleitzahl je Zeile: Änderungen bleiben im Diff lesbar
const text = '{\n' + [
  `"quelle": ${JSON.stringify(tabelle.quelle)}`,
  ...LAENDER.map((land) => `${JSON.stringify(land)}: [\n${tabelle[land].map((z) => JSON.stringify(z)).join(',\n')}\n]`),
].join(',\n') + '\n}\n'
fs.writeFileSync(ZIEL, text)
console.log(`geschrieben: ${path.relative(process.cwd(), ZIEL)} (${Math.round(text.length / 1024)} KB)`)
