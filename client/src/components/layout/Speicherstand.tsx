/**
 * Das Zeichen in der Kopfleiste und die Rückfrage beim Verlassen
 * (Plan Kino-Ausbau, AP D1). Der Stand selbst lebt in `lib/speicherstand.ts`.
 */
import { useBlocker } from 'react-router-dom'
import { Check, Loader2, AlertTriangle } from 'lucide-react'
import { useSpeicherstand } from '@/lib/speicherstand'
import { useT } from '@/lib/useT'
import { speicherT } from '@/lib/texte/Speicherstand'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'

/** "Speichert…", "Gespeichert" oder "Nicht gespeichert - Grund"; vor dem ersten Speichern nichts. */
export function Speicheranzeige() {
  const tt = useT()
  const { offen, unterwegs, fehler, gespeichertUm } = useSpeicherstand()
  let text = ''
  let art: 'laeuft' | 'fehler' | 'gut' | null = null
  if (offen > 0 || unterwegs > 0) { text = tt(speicherT.speichert); art = 'laeuft' }
  else if (fehler) {
    const grund = fehler.netz ? tt(speicherT.keinServer) : (fehler.text || tt(speicherT.unbekannt))
    text = tt(speicherT.nichtGespeichert).replace('{grund}', grund)
    art = 'fehler'
  } else if (gespeichertUm) { text = tt(speicherT.gespeichert); art = 'gut' }
  return (
    <span role="status" aria-live="polite" data-einfuehrung="speicherstand" title={text || undefined}
      className={
        'flex items-center gap-1 max-w-[16rem] text-[12px] whitespace-nowrap ' +
        (art === 'fehler' ? 'text-destructive' : 'text-muted-foreground')
      }>
      {art === 'laeuft' && <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />}
      {art === 'fehler' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {art === 'gut' && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {/* Schmal nur das Zeichen - der Text steht im Titel und wird vorgelesen */}
      {art && <span className={art === 'fehler' ? 'truncate' : 'hidden sm:inline truncate'}>{text}</span>}
      {art && art !== 'fehler' && <span className="sr-only sm:hidden">{text}</span>}
    </span>
  )
}

/**
 * Navigation in der App: Ist auf einer Seite mit Speichern-Knopf etwas
 * ungespeichert, fragt sie nach. Einmal im Rahmen der App eingebaut, denn
 * der Router kennt nur einen Blocker zugleich.
 */
export function VerlassenWaechter() {
  const tt = useT()
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    useSpeicherstand.getState().ungesichert > 0 && currentLocation.pathname !== nextLocation.pathname)
  if (blocker.state !== 'blocked') return null
  return (
    <Dialog open onOpenChange={(auf) => { if (!auf) blocker.reset?.() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tt(speicherT.verwerfenTitel)}</DialogTitle>
          <DialogDescription>{tt(speicherT.verwerfenText)}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => blocker.reset?.()}>{tt(speicherT.bleiben)}</Button>
          <Button variant="destructive" onClick={() => blocker.proceed?.()}>{tt(speicherT.verwerfen)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
