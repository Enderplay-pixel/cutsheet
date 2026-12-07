/**
 * Kachel 6 "Postproduktion" (Plan "CutSheet Seitenaufbau - Dashboard"): Was
 * ist als Nächstes fällig, und wie lang ist der Film? Laufende, überfällige
 * und die nächste Phase des Postplans, die neueste Schnittfassung gegen die
 * Filmlänge, offene Abnahmen, der Stand der VFX und im Abschluss die
 * blockierenden Punkte. Keine Beträge.
 */
import { Link } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { zeitText } from '@/lib/vorstopp'
import { useT } from '@/lib/useT'
import type { Lang } from '@/lib/i18n'
import { dashboardT, fuellen } from '@/lib/texte/Dashboard'
import { Kachel, Zeilen, datumText, gescheitert, tageBis, type Zeile } from './Kachel'

type Phase = { id: number; name: string; von: string | null; bis: string | null; status: string; zustaendig: string | null }
type Post = {
  phasen: Phase[]
  schnitt: { id: number; name: string | null; stufe: string | null; version: string | number | null; sekunden: number | null; ziel_sekunden: number | null; ansehen: string | null } | null
  abnahmen: { id: number; name: string | null; frist: string | null }[]
  vfx: { je_status: Record<string, number>; ueberfaellig: number } | null
  abschluss: { schluessel: string; anzahl: number; pfad: string }[] | null
}
export type PostDaten = Post | { fehler: true }

/** Die blockierenden Punkte der Abschlussseite (routes/abschluss.ts) */
const ABSCHLUSS: Record<string, Record<Lang, string>> = {
  rechnungen: dashboardT.abschlussRechnungen,
  raten: dashboardT.abschlussRaten,
  vertraege: dashboardT.abschlussVertraege,
  abnahmen: dashboardT.abschlussAbnahmen,
  bewilligungen: dashboardT.abschlussBewilligungen,
}

const STUFE: Record<string, Record<Lang, string>> = {
  rohschnitt: dashboardT.stufeRohschnitt,
  feinschnitt: dashboardT.stufeFeinschnitt,
  picture_lock: dashboardT.stufePictureLock,
  farbe_ton: dashboardT.stufeFarbeTon,
  final: dashboardT.stufeFinal,
}

export function KachelPost({ post, heute, pid, darfSchreiben, fehler, onNochmal }: {
  post: PostDaten
  heute: string
  pid: number
  darfSchreiben: boolean
  fehler: boolean
  onNochmal: () => void
}) {
  const tt = useT()
  const kaputt = fehler || gescheitert(post)
  if (kaputt) return <Kachel id="post" titel={tt(dashboardT.post)} fehler onNochmal={onNochmal} />
  const p = post as Post

  // Laufend: begonnen oder in Arbeit. Überfällig: Ende vorbei, nicht
  // abgeschlossen. Dazu die nächste, die noch nicht begonnen hat.
  const offen = p.phasen.filter(x => x.status !== 'Abgeschlossen')
  const ueberfaellig = (x: Phase) => !!x.bis && x.bis < heute
  const laufend = (x: Phase) => x.status === 'In Arbeit' || (!!x.von && x.von <= heute)
  const jetzt = offen.filter(x => ueberfaellig(x) || laufend(x))
  const naechste = offen.find(x => !jetzt.includes(x))

  const zeilen: Zeile[] = [...jetzt, ...(naechste ? [naechste] : [])].map(x => {
    const tage = x.bis ? -tageBis(heute, x.bis) : 0
    const zusatz = [
      ueberfaellig(x)
        ? (tage === 1 ? tt(dashboardT.ueberfaelligSeitEins) : fuellen(tt(dashboardT.ueberfaelligSeit), { n: tage }))
        : x.bis ? fuellen(tt(dashboardT.bisDatum), { datum: datumText(x.bis) }) : null,
      x.zustaendig,
    ].filter(Boolean).join(' · ')
    return {
      key: `phase-${x.id}`, zu: 'postplan',
      text: <>{x.name}{zusatz && <span className={ueberfaellig(x) ? 'text-danger' : 'text-muted-foreground'}> · {zusatz}</span>}</>,
    }
  })

  // Die neueste Fassung, ihre Länge gegen das Ziel
  const s = p.schnitt
  if (s) {
    const name = [
      s.name || (s.stufe && STUFE[s.stufe] ? tt(STUFE[s.stufe]) : s.stufe),
      s.version != null && s.version !== '' ? `v${String(s.version).replace(/^v/i, '')}` : null,
    ].filter(Boolean).join(' ')
    const minuten = s.sekunden && s.ziel_sekunden ? Math.round((s.sekunden - s.ziel_sekunden) / 60) : 0
    const ziel = !s.sekunden || !s.ziel_sekunden || minuten === 0 ? null
      : minuten < 0 ? (minuten === -1 ? tt(dashboardT.unterZielEins) : fuellen(tt(dashboardT.unterZiel), { n: -minuten }))
        : (minuten === 1 ? tt(dashboardT.uebermZielEins) : fuellen(tt(dashboardT.uebermZiel), { n: minuten }))
    // "Ansehen" öffnet einen neuen Reiter, nur mit http(s) wie in der Abnahme
    const link = s.ansehen && /^https?:\/\//i.test(s.ansehen.trim()) ? s.ansehen.trim() : null
    zeilen.push({
      key: 'schnitt',
      text: [name, s.sekunden ? zeitText(s.sekunden) : null, ziel].filter(Boolean).join(', '),
      wert: link ? (
        <a href={link} target="_blank" rel="noopener noreferrer"
          className="inline-flex items-center gap-1 min-h-11 sm:min-h-0 underline underline-offset-2 hover:text-foreground">
          <ExternalLink className="w-3.5 h-3.5" aria-hidden />
          {tt(dashboardT.ansehen)}
        </a>
      ) : undefined,
    })
  }
  for (const r of p.abnahmen) {
    const text = r.name
      ? (r.frist ? fuellen(tt(dashboardT.wartetAuf), { name: r.name, datum: datumText(r.frist) }) : fuellen(tt(dashboardT.wartetAufOhneFrist), { name: r.name }))
      : (r.frist ? fuellen(tt(dashboardT.abnahmeOffen), { datum: datumText(r.frist) }) : tt(dashboardT.abnahmeOffenOhneFrist))
    zeilen.push({ key: `abnahme-${r.id}`, zu: 'abnahme', text })
  }
  if (p.vfx) {
    const n = (status: string) => p.vfx!.je_status[status] ?? 0
    // "Abgelehnt" ist nicht fertig (wie der Code `vfx` in offenePunkte): zählt als offen
    const text = fuellen(tt(dashboardT.vfxZeile), { a: n('Finalisiert'), b: n('Review'), c: n('In Arbeit'), d: n('Offen') + n('Abgelehnt') })
    zeilen.push({
      key: 'vfx', zu: 'vfx',
      text: <>{text}{p.vfx.ueberfaellig > 0 && <span className="text-danger">, {fuellen(tt(dashboardT.vfxUeberfaellig), { n: p.vfx.ueberfaellig })}</span>}</>,
    })
  }
  for (const a of p.abschluss ?? []) {
    if (ABSCHLUSS[a.schluessel]) zeilen.push({ key: `abschluss-${a.schluessel}`, zu: a.pfad, text: fuellen(tt(ABSCHLUSS[a.schluessel]), { n: a.anzahl }) })
  }

  return (
    <Kachel id="post" titel={tt(dashboardT.post)}>
      {p.phasen.length === 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-[14px] text-muted-foreground">{tt(dashboardT.keinPostplan)}</p>
          {darfSchreiben && (
            <Button variant="outline" size="sm" className="h-11 sm:h-8" asChild>
              <Link to={`/projects/${pid}/postplan`}>{tt(dashboardT.postplanAnlegen)}</Link>
            </Button>
          )}
        </div>
      )}
      {/* Am Telefon höchstens drei Phasen (Plan, Kachel 6 "Mobil") */}
      <Zeilen zeilen={zeilen} pid={pid} telefon={zeilen.filter((z, i) => !z.key.startsWith('phase-') || zeilen.slice(0, i).filter(y => y.key.startsWith('phase-')).length < 3).map(z => z.key)} />
    </Kachel>
  )
}
