/**
 * Regeln des Projekts (Plan "CutSheet Seitenaufbau - Stammdaten", AP ST8):
 * die bisherigen Produktionseinstellungen und die Arbeitszeit in einem
 * Abschnitt, jede Regel mit "Wirkt auf". Schreiben darf ab Produktion
 * (`settings` in `schreibbare_felder`, AP ST2).
 */
import { Settings2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TimeInput } from '@/components/ui/time-input'
import { Checkbox } from '@/components/ui/checkbox'
import { useT, useGebietsschema } from '@/lib/useT'
import { formatDate } from '@/lib/utils'
import type { ArbeitsplatzArt } from '@/lib/bereiche'
import { BUNDESLAENDER } from '@/lib/texte/Bundeslaender'
import { arbeitszeitT as AZ } from '@/lib/texte/Arbeitszeit'
import { stammdatenT } from '@/lib/texte/Stammdaten'
import { Abschnitt, Feld, WirktAuf, FELD, TIPP } from './Abschnitt'

const WAEHRUNGEN = ['EUR', 'USD', 'GBP', 'CHF']

export function RegelnAbschnitt({ art, einstellungen, setzen, darf, hinweise }: {
  art: ArbeitsplatzArt
  einstellungen: any
  setzen: (feld: string, wert: any) => void
  darf: boolean
  hinweise: string[]
}) {
  const tt = useT()
  const gebietsschema = useGebietsschema()
  // Wochentage nach ISO, Montag 1. Die Namen aus dem 16.11.2026, einem Montag.
  const wochentagName = (i: number) =>
    new Date(Date.UTC(2026, 10, 15 + i, 12)).toLocaleDateString(gebietsschema, { weekday: 'short', timeZone: 'UTC' })
  const arbeitstage = new Set(String(einstellungen.work_weekdays ?? '1,2,3,4,5').split(',').map(Number))
  const arbeitstagUmschalten = (i: number) => {
    const neu = new Set(arbeitstage)
    if (neu.has(i)) neu.delete(i)
    else neu.add(i)
    // Mindestens ein Arbeitstag bleibt - so verlangt es auch der Server
    if (neu.size === 0) return
    setzen('work_weekdays', [...neu].sort((a, b) => a - b).join(','))
  }

  // Arbeitszeit-Prüfung (Plan Kino-Ausbau, AP B3)
  let saetze: Record<string, number> = {}
  try { saetze = JSON.parse(einstellungen.surcharges || '{}') || {} } catch { saetze = {} }
  const satzSetzen = (satzArt: string, text: string) => {
    const neu = { ...saetze }
    const n = Number(text.replace(',', '.'))
    if (text.trim() === '' || !Number.isFinite(n)) delete neu[satzArt]
    else neu[satzArt] = n
    setzen('surcharges', JSON.stringify(neu))
  }
  const tarif = einstellungen.worktime_rule === 'tarif'
  const akzent = accentOf(einstellungen.header_color)

  return (
    <Abschnitt icon={Settings2} titel={tt(stammdatenT.abschnittRegeln)} anker="regeln" hinweise={hinweise}>
      <Feld label={tt(stammdatenT.labelDefaultCall)}>
        <TimeInput disabled={!darf} value={einstellungen.default_call_time} onChange={v => setzen('default_call_time', v)}
          label={tt(stammdatenT.labelDefaultCall)} className={`${FELD} w-full`} />
        <WirktAuf art={art} pfade={['tagesdispo', 'tagesbericht', 'staebchenplan', 'timesheets', 'konfliktradar']} />
      </Feld>
      <Feld label={tt(stammdatenT.wrap)}>
        <TimeInput disabled={!darf} value={einstellungen.default_wrap_time} onChange={v => setzen('default_wrap_time', v)}
          label={tt(stammdatenT.wrap)} className={`${FELD} w-full`} />
        {/* Jugendschutz steht in der Besetzung, die Fahrdispo in der Tagesdispo */}
        <WirktAuf art={art} pfade={['tagesdispo', 'tagesbericht', 'staebchenplan', 'besetzung', 'timesheets', 'konfliktradar']} pdfs />
      </Feld>
      <Feld label={tt(stammdatenT.turnaround)}>
        <Input disabled={!darf} type="number" min={8} max={24} value={einstellungen.turnaround_hours ?? 11}
          onChange={e => setzen('turnaround_hours', Number(e.target.value))}
          aria-label={tt(stammdatenT.turnaround)} className={FELD} placeholder="11" />
        <WirktAuf art={art} pfade={['timesheets', 'tagesdispo', 'konfliktradar']} />
      </Feld>
      <Feld label={tt(stammdatenT.waehrung)}>
        <Select value={einstellungen.currency || 'EUR'} onValueChange={v => setzen('currency', v)} disabled={!darf}>
          <SelectTrigger className={FELD} aria-label={tt(stammdatenT.waehrung)}><SelectValue /></SelectTrigger>
          <SelectContent>
            {WAEHRUNGEN.map(w => <SelectItem key={w} value={w}>{tt(stammdatenT.waehrungen[w])}</SelectItem>)}
          </SelectContent>
        </Select>
        <WirktAuf art={art} pfade={[]} pdfs />
      </Feld>
      <Feld label={tt(stammdatenT.bundesland)}>
        <Select value={einstellungen.state || 'keins'} onValueChange={v => setzen('state', v === 'keins' ? '' : v)} disabled={!darf}>
          <SelectTrigger className={FELD} aria-label={tt(stammdatenT.bundesland)}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="keins">{tt(stammdatenT.bundeslandKeins)}</SelectItem>
            {BUNDESLAENDER.map(([kuerzel, name]) => <SelectItem key={kuerzel} value={kuerzel}>{tt(name)}</SelectItem>)}
          </SelectContent>
        </Select>
        <WirktAuf art={art} pfade={['staebchenplan', 'drehplan', 'kalender', 'timesheets']} />
      </Feld>
      <Feld label={tt(stammdatenT.arbeitstage)}>
        <div className="flex flex-wrap gap-1" role="group" aria-label={tt(stammdatenT.arbeitstage)}>
          {[1, 2, 3, 4, 5, 6, 7].map(i => (
            <button
              key={i}
              type="button"
              disabled={!darf}
              aria-pressed={arbeitstage.has(i)}
              aria-label={tt(stammdatenT.arbeitstagName).replace('{tag}', wochentagName(i))}
              onClick={() => arbeitstagUmschalten(i)}
              className={`${FELD} min-w-[2.75rem] sm:min-w-[2.5rem] px-2 rounded-md border text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${arbeitstage.has(i) ? 'bg-primary text-primary-foreground border-primary' : 'bg-background border-border text-muted-foreground'}`}
            >
              {wochentagName(i)}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground mt-1">{tt(stammdatenT.arbeitstageHinweis)}</p>
        <WirktAuf art={art} pfade={['staebchenplan', 'drehplan', 'budget']} />
      </Feld>
      <Feld label={tt(stammdatenT.akzent)}>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={akzent}
            onChange={e => setzen('header_color', e.target.value)}
            aria-label={tt(stammdatenT.akzentWaehlen)}
            disabled={!darf}
            className={`${FELD} w-12 shrink-0 rounded cursor-pointer border border-border/60 bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-50`}
          />
          <Input disabled={!darf} value={akzent} onChange={e => setzen('header_color', e.target.value)}
            className={`${FELD} font-mono`} aria-label={tt(stammdatenT.akzentHex)} placeholder="#0071E3" />
        </div>
        {/* Die Farbe tragen auch das Tagesblatt (PDF) und die Umweltdaten */}
        <WirktAuf art={art} pfade={['umweltdaten']} pdfs />
      </Feld>

      {/* Arbeitszeit-Prüfung (Plan Kino-Ausbau, AP B3), seit AP ST8 Teil der Regeln */}
      <h3 className="sm:col-span-2 mt-2 pt-4 border-t border-border/60 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
        {tt(AZ.abschnitt)}
      </h3>
      <Feld label={tt(AZ.regel)}>
        <Select value={einstellungen.worktime_rule || 'gesetz'} onValueChange={v => setzen('worktime_rule', v)} disabled={!darf}>
          <SelectTrigger className={FELD} aria-label={tt(AZ.regel)}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="gesetz">{tt(AZ.gesetz)}</SelectItem>
            <SelectItem value="tarif">{tt(AZ.tarif)}</SelectItem>
          </SelectContent>
        </Select>
        <WirktAuf art={art} pfade={['timesheets', 'tagesdispo', 'konfliktradar']} />
      </Feld>
      <Feld label={tt(AZ.stundenJeGage)}>
        <Input disabled={!darf} type="number" min={1} max={24} value={einstellungen.hours_per_day_rate ?? 10}
          onChange={e => setzen('hours_per_day_rate', Number(e.target.value))}
          aria-label={tt(AZ.stundenJeGage)} className={FELD} />
        <p className="text-[11px] text-muted-foreground mt-1">{tt(AZ.stundenJeGageHilfe)}</p>
      </Feld>
      <Feld label={tt(AZ.saetze)} voll>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {(['elfte', 'ab_zwoelfte', 'nacht', 'sonntag', 'feiertag'] as const).map(satzArt => (
            <label key={satzArt} className="text-[11px] text-muted-foreground space-y-1">
              <span className="block">{tt(AZ[satzArt])}</span>
              <Input disabled={!darf} inputMode="decimal" placeholder="0"
                defaultValue={saetze[satzArt] ?? ''}
                onBlur={e => satzSetzen(satzArt, e.target.value)}
                aria-label={`${tt(AZ[satzArt])} %`} className={FELD} />
            </label>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground mt-1">{tarif ? tt(AZ.tarifHinweis) : tt(AZ.gesetzHinweis)}</p>
      </Feld>
      <Feld label={tt(AZ.nachtVon)}>
        <TimeInput disabled={!darf} value={einstellungen.night_from ?? 1380} onChange={v => setzen('night_from', v)} label={tt(AZ.nachtVon)} className={`${FELD} w-full`} />
      </Feld>
      <Feld label={tt(AZ.nachtBis)}>
        <TimeInput disabled={!darf} value={einstellungen.night_to ?? 360} onChange={v => setzen('night_to', v)} label={tt(AZ.nachtBis)} className={`${FELD} w-full`} />
      </Feld>
      {/* Fahrzeit als Arbeitszeit: Schalter der Projektregel, Vorgabe aus (AP E8) */}
      <Feld label={tt(AZ.fahrzeit)} voll>
        <label className="flex items-start gap-2 text-sm min-h-11 sm:min-h-0">
          <Checkbox disabled={!darf} checked={einstellungen.travel_counts === true}
            onCheckedChange={v => setzen('travel_counts', v === true)}
            aria-label={tt(AZ.fahrzeitZaehlt)} className="mt-0.5" />
          <span>
            {tt(AZ.fahrzeitZaehlt)}
            <span className="block text-[11px] text-muted-foreground">{tt(AZ.fahrzeitHilfe)}</span>
          </span>
        </label>
      </Feld>
      {/* Beim Tarif die Nachtzeit vorschlagen, nicht still umstellen (Plan) */}
      {tarif && darf && (einstellungen.night_from ?? 1380) !== 1320 && (
        <Feld label="" voll>
          <p className="text-[11px] text-muted-foreground">
            {tt(AZ.nachtVorschlag)}{' '}
            <button type="button" className={`${TIPP} text-primary hover:underline`} onClick={() => setzen('night_from', 1320)}>
              {tt(AZ.nachtUebernehmen)}
            </button>
          </p>
        </Feld>
      )}
      <p className="sm:col-span-2 text-[11px] text-muted-foreground">
        {tt(AZ.quelle).replace('{stand}', formatDate('2026-11-14')).replace('{verdi}', formatDate('2024-10-12'))}
      </p>
    </Abschnitt>
  )
}

// Frühere Voreinstellung (#f59e0b) gilt als „nicht gewählt“ - die PDFs
// verwenden dann das neue Standardblau, also zeigt die Einstellung es auch.
function accentOf(color: string | null | undefined): string {
  const c = String(color ?? '').trim()
  return !c || c.toLowerCase() === '#f59e0b' ? '#0071E3' : c
}
