#!/usr/bin/env node
/**
 * Kein Anlegen lässt sich zweimal auslösen (Plan Kino-Ausbau, AP D10).
 *
 * Auf Render dauert die erste Anfrage nach Leerlauf lange; wer in der Zeit
 * zweimal klickt, legt zweimal an - so entstanden die Doppeleinträge im
 * Testprotokoll SALZWIND. Dieses Skript sucht alle `useMutation`, deren
 * `mutationFn` etwas anlegt (`create…`, `add…`, `anlegen…`, `duplicate…`),
 * und verlangt, dass ihr `isPending` in der Datei vorkommt - am Knopf
 * (`disabled`) oder als Sperre in der Funktion.
 *
 * Aufruf: node scripts/anlegen-sperre.cjs - endet mit Fehler, wenn eine
 * Stelle fehlt. Gehört zu den Prüfläufen vor dem Deploy (CUTSHEET.md).
 */
const fs = require('fs')
const path = require('path')

const WURZEL = path.join(__dirname, '..', 'client', 'src')
const ORDNER = ['pages', 'components']

/** Gewollte Ausnahmen: `Datei:Mutation` mit Grund. */
const AUSNAHMEN = {
  // Jede Eingabetaste ist eine neue Zeile, und beim Einfügen gehen mehrere
  // Zeilen auf einmal raus - nacheinander über `anlegeKette`, nicht gesperrt
  'pages/ScreenplayEditor.tsx:createBlockMutation': 'Drehbuch-Editor: Zeilen laufen absichtlich nacheinander, jede Eingabe eine Zeile',
}

function dateien(ordner) {
  const liste = []
  for (const eintrag of fs.readdirSync(ordner, { withFileTypes: true })) {
    const voll = path.join(ordner, eintrag.name)
    if (eintrag.isDirectory()) liste.push(...dateien(voll))
    else if (eintrag.name.endsWith('.tsx')) liste.push(voll)
  }
  return liste
}

const ANLEGEN = /\.(create|add|anlegen|duplicate)[A-Za-z]*\(/
const offen = []
let gesamt = 0
for (const o of ORDNER) {
  for (const datei of dateien(path.join(WURZEL, o))) {
    const text = fs.readFileSync(datei, 'utf8')
    const rel = path.relative(WURZEL, datei).replace(/\\/g, '/')
    for (const m of text.matchAll(/const (\w+) = useMutation\(\{/g)) {
      // Die mutationFn steht in den ersten Zeilen der Mutation
      const stueck = text.slice(m.index, m.index + 600)
      const fn = /mutationFn:([\s\S]*?)(\n\s{2,}on[A-Z]\w*:|\n\s*\}\))/.exec(stueck)
      if (!fn || !ANLEGEN.test(fn[1])) continue
      gesamt++
      const name = m[1]
      if (new RegExp(`\\b${name}\\.isPending\\b`).test(text)) continue
      const schluessel = `${rel}:${name}`
      if (AUSNAHMEN[schluessel]) continue
      offen.push(schluessel)
    }
  }
}

console.log(`${gesamt} Anlegen-Mutationen, ${offen.length} ohne Sperre`)
for (const s of offen) console.log(`  ${s}`)
process.exit(offen.length > 0 ? 1 : 0)
