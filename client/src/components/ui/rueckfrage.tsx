/**
 * Rückfrage der App statt `window.confirm` (Plan Kino-Ausbau, AP D2).
 *
 * Gefragt wird nur noch, wo sich nichts zurückholen lässt oder wo Folgen an
 * anderen hängen (Link zurückziehen, festschreiben, stornieren, ein Drehtag
 * mit Dispo). Was im Papierkorb landet, wird ohne Frage gelöscht und bietet
 * danach "Rückgängig" (lib/loeschen.tsx).
 *
 * `await rueckfrage({ titel, folgen, ja })` gibt wahr oder falsch; der
 * Dialog selbst steht einmal im Rahmen der App (`RueckfrageHost`).
 */
import { create } from 'zustand'
import { useT } from '@/lib/useT'
import { loeschT } from '@/lib/texte/Loeschen'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'

export type Frage = {
  titel: string
  text?: string
  /** Was dabei mitgeht, als Liste */
  folgen?: string[]
  /** Beschriftung des Knopfs, der es tut - sonst "Fortfahren" */
  ja?: string
  /** Rot, wenn etwas verloren geht */
  gefaehrlich?: boolean
}

type Offen = Frage & { antworten: (ja: boolean) => void }

const useRueckfrage = create<{ offen: Offen | null }>(() => ({ offen: null }))

export function rueckfrage(frage: Frage): Promise<boolean> {
  return new Promise((antwort) => {
    // Eine zweite Frage ersetzt die erste - die gilt dann als abgelehnt
    useRueckfrage.getState().offen?.antworten(false)
    useRueckfrage.setState({
      offen: { ...frage, antworten: (ja) => { useRueckfrage.setState({ offen: null }); antwort(ja) } },
    })
  })
}

export function RueckfrageHost() {
  const tt = useT()
  const offen = useRueckfrage((s) => s.offen)
  if (!offen) return null
  return (
    <Dialog open onOpenChange={(auf) => { if (!auf) offen.antworten(false) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{offen.titel}</DialogTitle>
          {offen.text && <DialogDescription>{offen.text}</DialogDescription>}
        </DialogHeader>
        {offen.folgen && offen.folgen.length > 0 && (
          <div className="text-sm">
            <p className="text-muted-foreground mb-1">{tt(loeschT.folgenTitel)}</p>
            <ul className="list-disc pl-5 space-y-0.5">
              {offen.folgen.map((f) => <li key={f}>{f}</li>)}
            </ul>
          </div>
        )}
        <DialogFooter>
          {/* Geht etwas verloren, steht der Fokus auf "Abbrechen": Zweimal Eingabe
              hintereinander löste die Aktion sonst aus (AP D5) */}
          <Button variant="outline" onClick={() => offen.antworten(false)} autoFocus={!!offen.gefaehrlich}>{tt(loeschT.abbrechen)}</Button>
          <Button variant={offen.gefaehrlich ? 'destructive' : 'default'} onClick={() => offen.antworten(true)} autoFocus={!offen.gefaehrlich}>
            {offen.ja ?? tt(loeschT.weiter)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
