/**
 * Kopf des Dashboards (Plan, Abschnitt "Kopf"): fest, nicht anordenbar.
 * Zeile 1 Titel, Phase und Stand; Zeile 2 die Zahlen des Projekts, jede ein
 * Link auf die Seite, aus der sie kommt. Am Telefon ohne Format und Minuten.
 *
 * Ersetzt die großen Zahlenkacheln, die Begrüßung und den Kurzinhalt
 * (Entscheidung E2). "Darsteller" zählt die ganze Besetzung und heißt deshalb
 * nicht mehr "Hauptbesetzung" (M5).
 */
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { api } from '@/lib/api'
import { useDownload } from '@/lib/useDownload'
import { Button } from '@/components/ui/button'
import { rueckfrage } from '@/components/ui/rueckfrage'
import { eighthsToString } from '@/lib/utils'
import { useT, aktuellesGebietsschema } from '@/lib/useT'
import { projectsT } from '@/lib/i18n'
import { onboardingFormatT } from '@/lib/texte/komponenten/OnboardingWizard'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import type { Phase } from '@/lib/dashboardSicht'
import { datumText } from './Kachel'

const PHASE_TEXT = {
  vorbereitung: dashboardT.phaseVorbereitung,
  dreh: dashboardT.phaseDreh,
  post: dashboardT.phasePost,
  abschluss: dashboardT.phaseAbschluss,
} as const

export type KopfDaten = {
  id: number
  titel: string
  format: string | null
  laufzeit: number | null
  status: string | null
  szenen: number
  achtel: number
  drehtage: { haupt: number; weitere: { unit_id: number | null; unit: string; anzahl: number }[] }
  darsteller: number
  stab: number
}

export function Kopf({ projekt, phase, stand, hinweis, darfSchreiben, tagesblatt }: {
  projekt: KopfDaten
  phase: Phase
  stand: string | null
  hinweis: { code: 'status_veraltet'; letzter_drehtag: string; status: string } | null
  darfSchreiben: boolean
  /** Der Tag der Kachel "Der Tag" (Haupteinheit zuerst); ohne Tag kein Knopf (AP DA8) */
  tagesblatt: { id: number; nr: number } | null
}) {
  const tt = useT()
  const download = useDownload()
  const queryClient = useQueryClient()
  const pid = projekt.id
  const zu = (pfad: string) => `/projects/${pid}/${pfad}`
  const n = (zahl: number, mehr: Record<string, string>, eins: Record<string, string>) =>
    zahl === 1 ? tt(eins as any) : fuellen(tt(mehr as any), { n: zahl.toLocaleString(aktuellesGebietsschema()) })

  const postSetzen = useMutation({
    mutationFn: () => api.projects.update(pid, { status: 'Postproduktion' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['project', pid] }),
  })

  const format = projekt.format ? (onboardingFormatT[projekt.format] ? tt(onboardingFormatT[projekt.format]) : projekt.format) : null
  // Jede Angabe ein Link; `breit` heißt: am Telefon weggelassen
  const angaben: { text: string; pfad: string; breit?: boolean }[] = [
    ...(format ? [{ text: format, pfad: 'stammdaten', breit: true }] : []),
    ...(projekt.laufzeit ? [{ text: fuellen(tt(dashboardT.minuten), { n: projekt.laufzeit }), pfad: 'stammdaten', breit: true }] : []),
    { text: n(projekt.szenen, dashboardT.szenen, dashboardT.szenenEins), pfad: 'drehbuch' },
    ...(projekt.achtel > 0 ? [{ text: projekt.achtel === 8 ? tt(dashboardT.seitenEins) : fuellen(tt(dashboardT.seiten), { n: eighthsToString(projekt.achtel) }), pfad: 'drehbuch' }] : []),
    {
      text: [n(projekt.drehtage.haupt, dashboardT.drehtage, dashboardT.drehtageEins),
        ...projekt.drehtage.weitere.map(w => `+ ${w.anzahl} (${w.unit})`)].join(' '),
      pfad: 'drehplan',
    },
    { text: n(projekt.darsteller, dashboardT.darsteller, dashboardT.darstellerEins), pfad: 'besetzung' },
    { text: fuellen(tt(dashboardT.imStab), { n: projekt.stab }), pfad: 'stabliste' },
  ]
  const standZeit = stand
    ? new Date(stand).toLocaleTimeString(aktuellesGebietsschema(), { hour: '2-digit', minute: '2-digit' })
    : null
  const status = (s: string) => (projectsT.status[s] ? tt(projectsT.status[s]) : s)
  // Am Telefon Polster statt Höhe: Es vergrößert die Tippfläche auf 44 Pixel,
  // ohne den Kopf höher zu machen (höchstens 128 Pixel, Plan "Kopf")
  const zeile = (liste: typeof angaben) => liste.map((a, i) => (
    <span key={i}>
      {i > 0 && <span aria-hidden className="mx-1.5">·</span>}
      <Link to={zu(a.pfad)} className="max-sm:py-3.5 hover:text-foreground hover:underline underline-offset-2">{a.text}</Link>
    </span>
  ))

  return (
    <header data-einfuehrung="titel" className="pt-1">
      <div className="flex items-center gap-3 min-w-0">
        <h1 className="font-display text-[28px] leading-tight truncate min-w-0" title={projekt.titel}>{projekt.titel}</h1>
        <span className="chip-primary shrink-0">{tt(PHASE_TEXT[phase])}</span>
        {(standZeit || tagesblatt) && (
          <div className="ml-auto shrink-0 flex items-center gap-3">
            {standZeit && (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {fuellen(tt(dashboardT.stand), { zeit: standZeit })}
              </span>
            )}
            {/* Das Dashboard auf Papier (Plan, N6): dasselbe PDF wie der Knopf im
                Drehplan. Am Telefon nur das Zeichen, der Name bleibt für Vorleser */}
            {tagesblatt && (
              <Button
                variant="outline" size="sm" className="h-11 w-11 px-0 sm:h-8 sm:w-auto sm:px-3"
                onClick={() => void download(api.morningBrief.pdf(tagesblatt.id), `tagesblatt-drehtag-${tagesblatt.nr}.pdf`)}
              >
                <FileText className="w-3.5 h-3.5" aria-hidden />
                <span className="max-sm:sr-only">{tt(dashboardT.tagesblatt)}</span>
              </Button>
            )}
          </div>
        )}
      </div>
      {/* Am Telefon eine eigene Zeile ohne Format und Minuten, sonst stünde ein Trenner vorn */}
      <p className="mt-1.5 text-[13px] text-muted-foreground hidden sm:block">{zeile(angaben)}</p>
      <p className="mt-1.5 text-[13px] text-muted-foreground sm:hidden">{zeile(angaben.filter(a => !a.breit))}</p>
      {hinweis?.code === 'status_veraltet' && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/60 bg-foreground/[0.02] px-4 py-2.5" role="note">
          <p className="text-[13px]">
            {fuellen(tt(dashboardT.statusVeraltet), { datum: datumText(hinweis.letzter_drehtag), status: status(hinweis.status) })}
          </p>
          {darfSchreiben && (
            <Button
              size="sm" className="h-11 sm:h-8"
              disabled={postSetzen.isPending}
              onClick={() => void rueckfrage({ titel: tt(dashboardT.statusFrage), ja: tt(dashboardT.statusSetzen) })
                .then(ok => { if (ok) postSetzen.mutate() })}
            >
              {tt(dashboardT.statusSetzen)}
            </Button>
          )}
        </div>
      )}
    </header>
  )
}
