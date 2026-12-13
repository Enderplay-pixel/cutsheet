/**
 * Bausteine der Stammdaten-Seite (Plan "CutSheet Seitenaufbau - Stammdaten",
 * AP ST8): ein Abschnitt mit Überschrift und Anker, ein Feld, die
 * Sprungleiste und die Zeile "Wirkt auf".
 *
 * Am Telefon einspaltig mit Tippflächen von 44 Pixeln. Gemessen am
 * 05.12.2026 bei 375 × 812: zwei Spalten zu je 131,5 Pixeln, der Status
 * abgeschnitten ("Vorproduktio"), alle 49 Tippflächen 36 hoch (S10).
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { stammdatenT } from '@/lib/texte/Stammdaten'
import { bereichFuer, type ArbeitsplatzArt, type Bereich } from '@/lib/bereiche'

/** Höhe eines Eingabefelds: am Telefon 44 Pixel, sonst 36 wie bisher */
export const FELD = 'h-11 sm:h-9'
/** Ein Link oder Textknopf als Tippfläche: am Telefon 44 Pixel hoch */
export const TIPP = 'inline-flex items-center min-h-11 sm:min-h-0'

const abschnittId = (anker: string) => `stammdaten-${anker}`
const titelId = (anker: string) => `stammdaten-${anker}-titel`

/** Ein Abschnitt der Seite. Der Anker dient der Einführung und der Sprungleiste. */
export function Abschnitt({ icon: Icon, titel, anker, hinweise = [], children }: {
  icon: React.ComponentType<{ className?: string }>
  titel: string
  anker: string
  /** Einmal je Abschnitt, wer die gesperrten Felder ändern darf (AP ST2) */
  hinweise?: string[]
  children: ReactNode
}) {
  return (
    <section id={abschnittId(anker)} data-einfuehrung={anker} aria-labelledby={titelId(anker)}
      // Unter 1280 Pixeln klebt die Sprungleiste oben: Der Sprung endet unter ihr
      className="scroll-mt-20 xl:scroll-mt-6 bg-card border border-border/60 rounded-xl p-5 sm:p-6">
      <div className="flex items-center gap-2 mb-5">
        <Icon className="w-4 h-4 text-muted-foreground" />
        <h2 id={titelId(anker)} tabIndex={-1} className="text-sm font-semibold focus:outline-none">{titel}</h2>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {hinweise.map(h => <p key={h} className="sm:col-span-2 -mt-2 text-xs text-muted-foreground">{h}</p>)}
        {children}
      </div>
    </section>
  )
}

/** Ein Feld mit Beschriftung; `voll` nimmt ab 640 Pixeln beide Spalten. */
export function Feld({ label, children, voll }: { label: string; children: ReactNode; voll?: boolean }) {
  return (
    <div className={voll ? 'sm:col-span-2 min-w-0' : 'min-w-0'}>
      {label && <Label className="text-xs text-muted-foreground">{label}</Label>}
      <div className="mt-1">{children}</div>
    </div>
  )
}

/** Der Kasten, der scrollt: in der App `main`, sonst das Dokument */
function scrollKasten(von: HTMLElement): HTMLElement {
  for (let el = von.parentElement; el; el = el.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return el
  }
  return document.scrollingElement as HTMLElement
}

/**
 * Sprungleiste: ab 1280 Pixeln links neben dem Formular und klebend, darunter
 * waagerecht oben und klebend. Ein Sprung setzt den Fokus auf die Überschrift,
 * damit es mit der Tastatur dort weitergeht.
 *
 * Hervorgehoben ist der Abschnitt, in dem man steht (AP ST9, Nachtrag aus
 * ST8): der letzte, dessen Oberkante den Rand des Sprungs erreicht hat; ganz
 * unten der letzte. Nach einem Sprung bleibt der gewählte hervorgehoben,
 * bis weiter gescrollt wird - unten erreicht ein kurzer Abschnitt den Rand
 * sonst nie.
 */
export function Sprungleiste({ abschnitte }: { abschnitte: { anker: string; titel: string }[] }) {
  const tt = useT()
  const navRef = useRef<HTMLElement>(null)
  const listeRef = useRef<HTMLUListElement>(null)
  const sprung = useRef<{ anker: string; top: number } | null>(null)
  const [aktiv, setAktiv] = useState<string | null>(null)
  const anker = abschnitte.map(a => a.anker).join(' ')

  useEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const kasten = scrollKasten(nav)
    const ziel: HTMLElement | Window = kasten === document.scrollingElement ? window : kasten
    const pruefen = () => {
      if (sprung.current && Math.abs(kasten.scrollTop - sprung.current.top) < 2) return setAktiv(sprung.current.anker)
      sprung.current = null
      const liste = anker.split(' ')
      if (kasten.scrollHeight > kasten.clientHeight + 2 && kasten.scrollTop + kasten.clientHeight >= kasten.scrollHeight - 2) {
        return setAktiv(liste[liste.length - 1])
      }
      const oben = kasten === document.scrollingElement ? 0 : kasten.getBoundingClientRect().top
      let gefunden = liste[0]
      for (const a of liste) {
        const el = document.getElementById(abschnittId(a))
        if (!el) continue
        // Der Rand des Sprungs (scroll-mt) und ein paar Pixel Spiel
        const rand = parseFloat(getComputedStyle(el).scrollMarginTop) || 0
        if (el.getBoundingClientRect().top - oben <= rand + 8) gefunden = a
      }
      setAktiv(gefunden)
    }
    pruefen()
    ziel.addEventListener('scroll', pruefen, { passive: true })
    window.addEventListener('resize', pruefen)
    return () => {
      ziel.removeEventListener('scroll', pruefen)
      window.removeEventListener('resize', pruefen)
    }
  }, [anker])

  // Waagerecht (unter 1280 Pixeln) den hervorgehobenen Eintrag ins Bild holen
  useEffect(() => {
    const liste = listeRef.current
    const link = liste?.querySelector<HTMLElement>('[aria-current]')
    if (!liste || !link || liste.scrollWidth <= liste.clientWidth) return
    if (link.offsetLeft < liste.scrollLeft || link.offsetLeft + link.offsetWidth > liste.scrollLeft + liste.clientWidth) {
      liste.scrollLeft = link.offsetLeft - (liste.clientWidth - link.offsetWidth) / 2
    }
  }, [aktiv])

  const springen = (e: MouseEvent, a: string) => {
    e.preventDefault()
    document.getElementById(abschnittId(a))?.scrollIntoView({ block: 'start' })
    document.getElementById(titelId(a))?.focus({ preventScroll: true })
    if (navRef.current) sprung.current = { anker: a, top: scrollKasten(navRef.current).scrollTop }
    setAktiv(a)
  }
  return (
    <nav ref={navRef} aria-label={tt(stammdatenT.abschnitte)}
      className="sticky top-0 z-20 -mx-5 px-5 sm:-mx-7 sm:px-7 mb-4 bg-background/95 backdrop-blur border-b border-border/60
        xl:top-6 xl:mx-0 xl:px-0 xl:mb-0 xl:self-start xl:bg-transparent xl:backdrop-blur-none xl:border-0">
      <ul ref={listeRef} className="flex gap-1 overflow-x-auto py-1 xl:flex-col xl:overflow-visible xl:py-0">
        {abschnitte.map(a => (
          <li key={a.anker} className="shrink-0">
            <a href={`#${abschnittId(a.anker)}`} onClick={e => springen(e, a.anker)}
              aria-current={aktiv === a.anker ? 'location' : undefined}
              className={cn(
                'flex items-center min-h-11 xl:min-h-8 px-3 xl:px-2 rounded-md text-sm whitespace-nowrap xl:whitespace-normal hover:text-foreground hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                aktiv === a.anker ? 'text-foreground font-medium bg-muted' : 'text-muted-foreground',
              )}>
              {a.titel}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/**
 * "Wirkt auf: …" unter einer Regel. Die Seiten kommen aus dem Katalog der
 * Bereiche; was das Projekt nicht hat (Creator), fällt weg. Gelesen am
 * 12.12.2026 per grep, welche Seiten und Routen die Einstellung lesen.
 */
export function WirktAuf({ art, pfade, pdfs }: { art: ArbeitsplatzArt; pfade: string[]; pdfs?: boolean }) {
  const tt = useT()
  const namen = pfade.map(p => bereichFuer(art, p)).filter((b): b is Bereich => !!b).map(b => tt(b.text))
  if (pdfs) namen.push(tt(stammdatenT.pdfs))
  if (!namen.length) return null
  return <p className="text-[11px] text-muted-foreground mt-1">{tt(stammdatenT.wirktAuf).replace('{bereiche}', namen.join(', '))}</p>
}
