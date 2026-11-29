/**
 * Eine Änderung an Szene oder Drehplan gilt sofort überall (Fund 355).
 *
 * Anlass: Abnahme am 29.11.2026. Abfragen gelten 30 Sekunden als frisch, und
 * die Szenenübersicht erneuerte nach Figur und Breakdown nur die Szenenliste,
 * der Drehplan nur die Drehtage. Wer danach zur Dispo wechselte, sah den alten
 * Vorschlag der Abteilungen, im DOOD die alten Drehtage.
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { planErneuern } from '../../../client/src/lib/planErneuern'

const seite = (name: string) => fs.readFileSync(path.join(__dirname, '../../../client/src/pages', name), 'utf-8')

describe('planErneuern', () => {
  it('erneuert Drehplan, Szenen, DOOD, Drehtage, Konflikte und jede Dispo', () => {
    const weg: unknown[][] = []
    planErneuern({ invalidateQueries: ({ queryKey }: any) => { weg.push(queryKey) } } as any, 7)
    for (const k of ['shoot-days', 'scenes', 'screenplay', 'dood-report', 'drehtage', 'conflicts']) expect(weg).toContainEqual([k, 7])
    expect(weg).toContainEqual(['call-sheet'])
  })

  it('Szenenübersicht: jede Änderung an Szene, Figur und Breakdown', () => {
    const t = seite('Drehbuch.tsx')
    for (const m of ['addCharMutation', 'removeCharMutation', 'addInventoryMutation', 'removeInventoryMutation', 'deleteMutation']) {
      expect(t.slice(t.indexOf(`const ${m} = `), t.indexOf(`const ${m} = `) + 330), m).toMatch(/szenenErneuern\(queryClient, projectId\)/)
    }
    expect(t).toMatch(/function szenenErneuern[\s\S]{0,200}planErneuern\(/)
  })

  it('Drehplan und Board: jeder Zug, jedes Entfernen', () => {
    const t = seite('Drehplan.tsx')
    for (const m of ['removeSceneMutation', 'moveSceneMutation', 'reorderMutation', 'deleteDayMutation', 'restoreMutation']) {
      expect(t.slice(t.indexOf(`const ${m} = `), t.indexOf(`const ${m} = `) + 1200), m).toMatch(/planErneuern\(queryClient, pid\)/)
    }
    expect(seite('StaebchenplanNew.tsx')).toMatch(/const erneuern = \(\) => planErneuern\(queryClient, pid\)/)
  })
})
