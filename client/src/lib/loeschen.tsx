/**
 * Ein Löschmodell (Plan Kino-Ausbau, AP D2): Was im Projekt gelöscht wird,
 * liegt 30 Tage im Papierkorb. Danach fragt die App nicht vorher, sondern
 * bietet hinterher 15 Sekunden lang "Rückgängig" an.
 *
 * Der Server legt die Kennung des Papierkorb-Eintrags in die Antwort
 * (`X-Papierkorb-Id`, middleware/papierkorbWaechter.ts). `req` in
 * `lib/api.ts` reicht sie an `PapierkorbMelder` weiter - so bekommt jede
 * Löschung der App die Meldung, ohne dass eine Seite daran denken muss.
 */
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, setzePapierkorbMelder } from '@/lib/api'
import { useT } from '@/lib/useT'
import { loeschT } from '@/lib/texte/Loeschen'
import { massT } from '@/lib/texte/Massenaktion'
import { formatDate } from '@/lib/utils'
import { toast } from '@/components/ui/use-toast'
import { ToastAction } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'

/** Einmal im Rahmen der App: zeigt nach jedem Löschen die Meldung mit "Rückgängig". */
export function PapierkorbMelder() {
  const tt = useT()
  const qc = useQueryClient()
  useEffect(() => {
    setzePapierkorbMelder(({ id, projektId, titel: gemeldet, art: gemeldeteArt }) => {
      let titel = gemeldet
      let art = gemeldeteArt
      const name = (t: string) => (t.length > 60 ? `${t.slice(0, 59)}…` : t)
      // Ein Datum als Titel (Sperrtag, Drehtag) liest sich als "Sperrtag 10.12.2027"
      const datum = /^\d{4}-\d{2}-\d{2}/.test(titel.trim()) ? `${art} ${formatDate(titel.trim().slice(0, 10))}` : ''
      if (datum) { art = datum; titel = '' }
      const titelText = titel.trim() ? tt(loeschT.geloescht).replace('{titel}', name(titel.trim())) : tt(loeschT.artGeloescht).replace('{art}', art)
      const meldung = toast({
        title: titelText,
        description: tt(loeschT.imPapierkorb),
        duration: 15_000,
        action: (
          <ToastAction altText={tt(loeschT.rueckgaengig)} onClick={async () => {
            meldung.dismiss()
            try {
              await api.papierkorb.wiederherstellen(projektId, id)
              // Was zurückkam, kann überall stehen: alles neu laden
              await qc.invalidateQueries()
              toast({ title: titel.trim() ? tt(loeschT.zurueck).replace('{titel}', name(titel.trim())) : tt(loeschT.artZurueck).replace('{art}', art) })
            } catch (e: any) {
              toast({ variant: 'destructive', title: tt(loeschT.nichtZurueck), description: e?.message })
            }
          }}>
            {tt(loeschT.rueckgaengig)}
          </ToastAction>
        ),
      } as any)
    })
    return () => setzePapierkorbMelder(null)
  }, [tt, qc])
  return null
}

/**
 * Nach einer Massenlöschung (AP D3): eine Meldung für alle, ein
 * "Rückgängig" holt alle zurück.
 */
export function meldeMassenLoeschung({ projektId, papierkorb, titel, tt, qc }: {
  projektId: number; papierkorb: number[]; titel: string; tt: ReturnType<typeof useT>; qc: ReturnType<typeof useQueryClient>
}) {
  const meldung = toast({
    title: titel,
    description: tt(loeschT.imPapierkorb),
    duration: 15_000,
    action: papierkorb.length > 0 ? (
      <ToastAction altText={tt(loeschT.rueckgaengig)} onClick={async () => {
        meldung.dismiss()
        try {
          const r = await api.papierkorb.mehrereWiederherstellen(projektId, papierkorb)
          await qc.invalidateQueries()
          toast({ title: tt(massT.zurueck).replace('{n}', String(r.zurueck)), description: r.gruende.join(' ') || undefined })
        } catch (e: any) {
          toast({ variant: 'destructive', title: tt(loeschT.nichtZurueck), description: e?.message })
        }
      }}>
        {tt(loeschT.rueckgaengig)}
      </ToastAction>
    ) : undefined,
  } as any)
}

/** Folgen eines Drehtags (Antwort 409 des Servers) als lesbare Liste. */
export function folgenDesTags(folgen: string[], tt: ReturnType<typeof useT>): string[] {
  const text: Record<string, string> = {
    dispo: tt(loeschT.folgeDispo), tagesbericht: tt(loeschT.folgeTagesbericht), checkins: tt(loeschT.folgeCheckins),
  }
  return folgen.map((f) => text[f] ?? f)
}

/**
 * Projekt löschen nur mit getipptem Titel (AP D2) - der Server prüft
 * dasselbe: ohne Groß- und Kleinschreibung, ohne Leerraum am Rand.
 */
export function ProjektLoeschenDialog({ titel, laeuft, loeschen, schliessen }: {
  titel: string; laeuft?: boolean; loeschen: (titel: string) => void; schliessen: () => void
}) {
  const tt = useT()
  const [eingabe, setEingabe] = useState('')
  const passt = eingabe.trim().toLocaleLowerCase('de') === titel.trim().toLocaleLowerCase('de')
  return (
    <Dialog open onOpenChange={(auf) => { if (!auf) schliessen() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tt(loeschT.projektTitel).replace('{titel}', titel)}</DialogTitle>
          <DialogDescription>{tt(loeschT.projektText)}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => { e.preventDefault(); if (passt) loeschen(eingabe) }}>
          <Input value={eingabe} onChange={(e) => setEingabe(e.target.value)} aria-label={tt(loeschT.projektFeld)}
            placeholder={titel} autoFocus autoComplete="off" />
          <DialogFooter className="mt-4">
            <Button type="button" variant="outline" onClick={schliessen}>{tt(loeschT.abbrechen)}</Button>
            <Button type="submit" variant="destructive" disabled={!passt || laeuft}>{tt(loeschT.projektLoeschen)}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
