/**
 * Kein Etikett behauptet mehr, als geschehen ist (Abnahme, Teil 4).
 *
 * Anlass: Abnahme am 29.11.2026. Ohne Mailserver stand an einer Abnahmerunde
 * "Beim Kunden", obwohl nichts hinausging; nur der Link gilt. Der Vertrag
 * sagt an derselben Stelle "Link aktiv, keine Mail".
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const seite = (name: string) => fs.readFileSync(path.join(__dirname, '../../../client/src/pages', name), 'utf-8')

describe('Etiketten ohne Mailserver', () => {
  it('Vertrag und Abnahmerunde sagen "Link aktiv, keine Mail"', () => {
    expect(seite('Vertraege.tsx')).toMatch(/=== 'versendet' && mailserver === false \? 'Link aktiv, keine Mail'/)
    expect(seite('Abnahme.tsx')).toMatch(/=== 'versendet' && mailserver === false \? 'Link aktiv, keine Mail'/)
  })

  it('die Abnahme zeigt den Status nur über diese Regel - in der Liste und im Dialog', () => {
    const t = seite('Abnahme.tsx')
    expect(t.match(/STATUS\[[a-z.]+\]\?\.label/g)).toHaveLength(1)
    expect(t.match(/\{etikett\(/g)).toHaveLength(2)
  })
})
