/**
 * Leiste für Massenaktionen (Plan Kino-Ausbau, AP D3): erscheint, sobald
 * etwas gewählt ist, nennt die Zahl und bietet Aktionen. Eine Aktion
 * wählen, ihren Wert, "Anwenden" - oder Löschen, das danach Rückgängig
 * anbietet (AP D2).
 */
import { useState, type ReactNode } from 'react'
import { Trash2, X } from 'lucide-react'
import { useT } from '@/lib/useT'
import { massT } from '@/lib/texte/Massenaktion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export type Massenaktion = {
  schluessel: string
  label: string
  /** Auswahl aus festen Werten, freier Text oder eine Zahl */
  eingabe: { art: 'auswahl'; optionen: Array<{ wert: string; label: string }> } | { art: 'text'; max?: number; vorschlaege?: string[] } | { art: 'zahl' }
}

export function Aktionsleiste({ anzahl, was, aktionen, laeuft, onAnwenden, loeschenLabel, onLoeschen, extra, onAufheben }: {
  anzahl: number
  /** ["Szene", "Szenen"] - Einzahl und Mehrzahl hinter der Zahl */
  was: [string, string]
  aktionen: Massenaktion[]
  laeuft?: boolean
  onAnwenden: (schluessel: string, wert: string) => void
  loeschenLabel?: string
  onLoeschen?: () => void
  extra?: ReactNode
  onAufheben: () => void
}) {
  const tt = useT()
  const [schluessel, setSchluessel] = useState('')
  const [wert, setWert] = useState('')
  if (anzahl === 0) return null
  const aktion = aktionen.find((a) => a.schluessel === schluessel)
  const bereit = !!aktion && (aktion.eingabe.art !== 'zahl' || wert.trim() !== '') && (aktion.eingabe.art !== 'auswahl' || wert !== '')

  return (
    <div role="region" aria-label={tt(massT.aktion)} data-einfuehrung="aktionsleiste" data-aktionsleiste
      className="sticky bottom-3 z-20 mx-auto mt-4 flex max-w-4xl flex-wrap items-center gap-2 rounded-xl border border-border bg-card/95 px-4 py-2.5 shadow-lg backdrop-blur">
      <span className="text-sm font-semibold tabular-nums" role="status">{tt(massT.gewaehlt).replace('{menge}', menge(anzahl, was))}</span>
      <select value={schluessel} aria-label={tt(massT.aktion)} disabled={laeuft}
        onChange={(e) => { setSchluessel(e.target.value); setWert('') }}
        className="h-8 rounded-md border border-input bg-background px-2 text-sm">
        <option value="">{tt(massT.waehleAktion)}</option>
        {aktionen.map((a) => <option key={a.schluessel} value={a.schluessel}>{a.label}</option>)}
      </select>
      {aktion?.eingabe.art === 'auswahl' && (
        <select value={wert} aria-label={tt(massT.wert)} onChange={(e) => setWert(e.target.value)}
          className="h-8 rounded-md border border-input bg-background px-2 text-sm">
          <option value="">-</option>
          {aktion.eingabe.optionen.map((o) => <option key={o.wert} value={o.wert}>{o.label}</option>)}
        </select>
      )}
      {aktion?.eingabe.art === 'text' && (
        <>
          <Input value={wert} aria-label={tt(massT.wert)} maxLength={aktion.eingabe.max} onChange={(e) => setWert(e.target.value)}
            list={aktion.eingabe.vorschlaege ? 'massenaktion-vorschlaege' : undefined} className="h-8 w-44 text-sm" />
          {aktion.eingabe.vorschlaege && (
            <datalist id="massenaktion-vorschlaege">{aktion.eingabe.vorschlaege.map((v) => <option key={v} value={v} />)}</datalist>
          )}
        </>
      )}
      {aktion?.eingabe.art === 'zahl' && (
        <Input type="number" min={0} step="0.01" value={wert} aria-label={tt(massT.wert)} onChange={(e) => setWert(e.target.value)} className="h-8 w-28 text-sm" />
      )}
      {aktion && (
        <Button size="sm" className="h-8" disabled={!bereit || laeuft} onClick={() => onAnwenden(schluessel, wert)}>{tt(massT.anwenden)}</Button>
      )}
      {extra}
      <span className="ml-auto flex items-center gap-1">
        {onLoeschen && (
          <Button size="sm" variant="outline" className="h-8 text-destructive" disabled={laeuft} onClick={onLoeschen}>
            <Trash2 className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />{loeschenLabel ?? tt(massT.loeschen)}
          </Button>
        )}
        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={onAufheben} aria-label={tt(massT.aufheben)} title={tt(massT.aufheben)}>
          <X className="w-4 h-4" />
        </Button>
      </span>
    </div>
  )
}

/** "1 Szene", "12 Szenen" */
export function menge(n: number, [eins, viele]: [string, string]) {
  return `${n} ${n === 1 ? eins : viele}`
}

/** Kästchen je Zeile: Umschalt-Klick wählt den Bereich bis zur letzten Wahl. */
export function AuswahlKaestchen({ an, name, onUmschalten }: { an: boolean; name: string; onUmschalten: (bereich: boolean) => void }) {
  const tt = useT()
  return (
    <input type="checkbox" checked={an} aria-label={tt(massT.waehlen).replace('{name}', name)}
      onClick={(e) => { e.stopPropagation(); onUmschalten(e.shiftKey) }} onChange={() => {}} onKeyDown={(e) => e.stopPropagation()}
      className="h-4 w-4 shrink-0 cursor-pointer accent-primary" />
  )
}

/** "Alle" im Kopf der Liste - die gerade sichtbaren. */
export function AlleKaestchen({ an, onUmschalten }: { an: boolean; onUmschalten: () => void }) {
  const tt = useT()
  return (
    <input type="checkbox" checked={an} aria-label={tt(massT.alle)} title={tt(massT.alle)} onChange={onUmschalten} data-einfuehrung="auswahl"
      className="h-4 w-4 shrink-0 cursor-pointer accent-primary" />
  )
}
