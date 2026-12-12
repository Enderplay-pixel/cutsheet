import { useState, useRef, useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useNeueZeile } from '@/lib/neueZeile'
import { meldeMassenLoeschung } from '@/lib/loeschen'
import { massT } from '@/lib/texte/Massenaktion'
import { Aktionsleiste, AuswahlKaestchen, AlleKaestchen, menge, type Massenaktion } from '@/components/Aktionsleiste'
import { useAuswahl } from '@/lib/auswahl'
import { useAutosave } from '@/lib/speicherstand'
import { useUnits } from '@/lib/units'
import { unitsT as U } from '@/lib/texte/Units'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { csvHerunterladen, betragCsv } from '@/lib/csv'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { useDownload } from '@/lib/useDownload'
import { formatCurrency, cn } from '@/lib/utils'
import { Plus, Trash2, Mail, Phone, Copy, Check, ChevronDown, ChevronUp, Users, Download } from 'lucide-react'
import { useProjectPerms } from '@/contexts/ProjectRoleContext'
import { useT } from '@/lib/useT'
import { crewT, uiT } from '@/lib/i18n'
import { kalkT as K } from '@/lib/texte/Kalkulation'
import { useSchreibrecht } from '@/lib/useSchreibrecht'

const DEPARTMENTS = [
  'Regie', 'Produktion', 'Aufnahmeleitung', 'Kamera', 'Licht', 'Ton',
  'Maske', 'Kostüm', 'Requisite', 'Ausstattung', 'Schnitt', 'VFX', 'Musik', 'Fahrer', 'Sonstiges'
]

type Tt = ReturnType<typeof useT>
/** Bekannte Abteilung übersetzt, eine eigene (etwa aus dem Firmen-Adressbuch) wie geschrieben. */
const abteilungName = (dept: string, tt: Tt) => (crewT.abteilungen[dept] ? tt(crewT.abteilungen[dept]) : dept)

function CrewRow({ member, onDelete, auswahl }: { member: any; onDelete: () => void; auswahl?: { an: boolean; umschalten: (bereich: boolean) => void } }) {
  const { darfSchreiben, siehtGagen } = useSchreibrecht()
  const [form, setForm] = useState(member)
  const [copied, setCopied] = useState(false)
  const queryClient = useQueryClient()
  const { projectId } = useParams()
  const pid = Number(projectId)
  const { canEdit } = useProjectPerms()
  const tt = useT()
  const von = (feld: string) => (form.name ? tt(crewT.feldVon).replace('{feld}', feld).replace('{name}', form.name) : feld)
  // Unit der Person (AP C2) - erst sichtbar, wenn das Projekt mehr als eine hat
  const { data: units } = useUnits(pid)
  const hauptId = units?.find((u) => u.is_main)?.id

  const mutation = useMutation({
    mutationFn: (data: any) => api.crew.update(member.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crew', pid] })
      queryClient.invalidateQueries({ queryKey: ['units', pid] })
      // Fahrer aus dem Stab stehen mit Name und Telefon am Fahrzeug (AP D6)
      queryClient.invalidateQueries({ queryKey: ['vehicles', pid] })
    },
  })
  const debouncedUpdate = useAutosave((data: any) => mutation.mutateAsync(data), 500).spaeter
  const update = (key: string, value: any) => {
    const next = { ...form, [key]: value }
    setForm(next)
    debouncedUpdate(next)
  }
  const copyEmail = () => {
    if (form.email) {
      navigator.clipboard.writeText(form.email)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div data-zeile={member.id} className="flex items-center gap-2 lg:gap-3 py-2.5 border-b border-border/30 last:border-0 group flex-wrap lg:flex-nowrap">
      {/* Mehrfachauswahl (AP D3) */}
      {auswahl && <AuswahlKaestchen an={auswahl.an} name={member.name || tt(uiT.name)} onUmschalten={auswahl.umschalten} />}
      {/* Avatar */}
      <div className="w-7 h-7 rounded-full bg-muted flex items-center justify-center text-xs font-semibold text-muted-foreground shrink-0">
        {member.name?.[0] || '?'}
      </div>

      {/* Name + Role */}
      <Input disabled={!darfSchreiben} value={form.name || ''} onChange={e => update('name', e.target.value)}
        aria-label={tt(uiT.name)} data-erstes-feld
        className="h-7 text-sm font-medium basis-[calc(100%-2.25rem)] lg:basis-auto lg:flex-1 min-w-0 bg-transparent border-transparent hover:border-border focus:border-border transition-colors" placeholder={tt(uiT.name)} />
      <Input disabled={!darfSchreiben} value={form.role || ''} onChange={e => update('role', e.target.value)}
        aria-label={von(tt(uiT.position))}
        className="h-7 text-xs text-muted-foreground w-full sm:w-32 lg:w-40 ml-9 sm:ml-0 bg-transparent border-transparent hover:border-border focus:border-border transition-colors" placeholder={tt(uiT.position)} />

      {/* Contact */}
      <div className="flex items-center gap-1 basis-full sm:basis-auto sm:flex-1 min-w-0 pl-9 sm:pl-0 lg:flex-none lg:shrink-0">
        <Mail className="w-3 h-3 text-muted-foreground/50" />
        <Input disabled={!darfSchreiben} value={form.email || ''} onChange={e => update('email', e.target.value)}
          aria-label={von(tt(uiT.email))}
          className="h-7 text-xs w-full lg:w-40 bg-transparent border-transparent hover:border-border focus:border-border transition-colors" type="email" placeholder="email@…" />
      </div>
      <div className="flex items-center gap-1 shrink-0 pl-9 sm:pl-0">
        <Phone className="w-3 h-3 text-muted-foreground/50" />
        <Input disabled={!darfSchreiben} value={form.phone || ''} onChange={e => update('phone', e.target.value)}
          aria-label={von(tt(uiT.phone))}
          className="h-7 text-xs w-24 lg:w-28 bg-transparent border-transparent hover:border-border focus:border-border transition-colors" placeholder="+49…" />
      </div>

      {(units?.length ?? 0) > 1 && (
        <select disabled={!darfSchreiben} value={form.all_units ? 'alle' : String(form.unit_id ?? hauptId ?? '')}
          onChange={e => {
            const w = e.target.value
            const next = w === 'alle' ? { ...form, all_units: true, unit_id: null } : { ...form, all_units: false, unit_id: Number(w) }
            setForm(next)
            debouncedUpdate(next)
          }}
          aria-label={tt(U.stabUnitVon).replace('{name}', form.name || tt(crewT.eintrag))}
          className="h-7 text-[11px] rounded-md bg-transparent border border-transparent hover:border-border focus:border-border text-muted-foreground shrink-0 ml-9 sm:ml-0">
          {(units ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          <option value="alle">{tt(U.alleUnits)}</option>
        </select>
      )}

      {/* Vor- und Abwicklungstage zählen in der Kalkulation mit (AP B1) */}
      <div className="flex items-center gap-1 shrink-0 pl-9 sm:pl-0">
        <Input disabled={!darfSchreiben} type="number" min={0} value={form.prep_days ?? 0} title={tt(K.vorLang)}
          onChange={e => update('prep_days', Math.max(0, Math.round(Number(e.target.value) || 0)))}
          aria-label={von(tt(K.vorLang))}
          className="h-7 text-xs w-12 bg-transparent border-transparent hover:border-border focus:border-border transition-colors text-right" />
        <span className="text-[10px] text-muted-foreground/60">{tt(K.vor)}</span>
        <Input disabled={!darfSchreiben} type="number" min={0} value={form.wrap_days ?? 0} title={tt(K.nachLang)}
          onChange={e => update('wrap_days', Math.max(0, Math.round(Number(e.target.value) || 0)))}
          aria-label={von(tt(K.nachLang))}
          className="h-7 text-xs w-12 bg-transparent border-transparent hover:border-border focus:border-border transition-colors text-right" />
        <span className="text-[10px] text-muted-foreground/60">{tt(K.nach)}</span>
      </div>

      {/* Fee - nur für die Produktion (lib/useSchreibrecht.ts); Tages- oder Wochengage (AP B1) */}
      {siehtGagen && (
      <div className="flex items-center gap-1 shrink-0">
        <select disabled={!darfSchreiben} value={form.contract_type === 'Wochengage' ? 'Wochengage' : 'Tagesgage'}
          onChange={e => update('contract_type', e.target.value)} aria-label={von(tt(K.vertragsart))}
          className="h-7 text-[11px] rounded-md bg-transparent border border-transparent hover:border-border focus:border-border text-muted-foreground">
          <option value="Tagesgage">{tt(K.tagesgage)}</option>
          <option value="Wochengage">{tt(K.wochengage)}</option>
        </select>
        {form.contract_type === 'Wochengage' ? (
          <Input disabled={!darfSchreiben} type="number" value={(form.fee_per_week || 0) / 100}
            onChange={e => update('fee_per_week', Math.round(Number(e.target.value) * 100))}
            aria-label={von(tt(K.wochengageEuro))}
            className="h-7 text-xs w-20 bg-transparent border-transparent hover:border-border focus:border-border transition-colors text-right" />
        ) : (
          <Input disabled={!darfSchreiben} type="number" value={(form.fee_per_day || 0) / 100}
            onChange={e => update('fee_per_day', Math.round(Number(e.target.value) * 100))}
            aria-label={von(tt(crewT.tagesgageEuro))}
            className="h-7 text-xs w-20 bg-transparent border-transparent hover:border-border focus:border-border transition-colors text-right" />
        )}
        <span className="text-xs text-muted-foreground/50">€</span>
      </div>
      )}

      {/* Actions */}
      <div className="flex items-center gap-1 shrink-0 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 focus-within:opacity-100 transition-opacity">
        <button onClick={copyEmail} className="w-6 h-6 flex items-center justify-center rounded hover:bg-muted text-muted-foreground hover:text-primary transition-colors" title={tt(crewT.copyEmail)}>
          {copied ? <Check className="w-3 h-3 text-green-500" /> : <Copy className="w-3 h-3" />}
        </button>
        {canEdit && (
          <button onClick={onDelete} aria-label={tt(crewT.entfernen).replace('{name}', form.name || tt(crewT.eintrag))}
            title={tt(crewT.entfernen).replace('{name}', form.name || tt(crewT.eintrag))} className="w-6 h-6 flex items-center justify-center rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors">
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  )
}

function DepartmentSection({ dept, members, onAdd, onDelete, onCopyEmails, auswahlFuer, legtAn }: {
  dept: string; members: any[]; onAdd: () => void; onDelete: (id: number) => void; onCopyEmails: () => void
  /** Anlegen läuft: nicht ein zweites Mal (AP D10) */
  legtAn?: boolean
  auswahlFuer?: (id: number) => { an: boolean; umschalten: (bereich: boolean) => void }
}) {
  const [open, setOpen] = useState(true)
  const deptTotal = members.reduce((s, m) => s + (m.fee_per_day || 0), 0)
  const { canEdit } = useProjectPerms()
  const { siehtGagen } = useSchreibrecht()
  const tt = useT()

  return (
    <div className="border border-border/60 rounded-xl overflow-hidden bg-card">
      {/* Kopfzeile: Aufklappen und E-Mails-Kopieren sind zwei getrennte Knöpfe -
          ein Knopf im Knopf ist ungültiges HTML und für Screenreader stumm */}
      <div className="flex items-center hover:bg-muted/30 transition-colors">
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex-1 min-w-0 flex items-center gap-3 pl-4 py-3 text-left"
        >
          <span className="text-sm font-semibold flex-1">{abteilungName(dept, tt)}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{members.length} {tt(crewT.persons)}</span>
          {deptTotal > 0 && (
            <span className="text-xs text-muted-foreground tabular-nums">{formatCurrency(deptTotal)}{tt(uiT.perDay)}</span>
          )}
        </button>
        <button
          onClick={onCopyEmails}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary mx-2 px-2 py-1 rounded-full hover:bg-primary/10 transition-colors"
          title={tt(crewT.copyEmails)}
          aria-label={tt(crewT.copyEmails)}
        >
          <Mail className="w-3 h-3" />
        </button>
        <button onClick={() => setOpen(!open)} className="pr-4 py-3" aria-label={tt(open ? crewT.einklappen : crewT.aufklappen)}>
          {open ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
        </button>
      </div>

      {open && (
        <div className="border-t border-border/40 px-4 py-1 bg-card">
          {/* Column headers */}
          <div className="hidden lg:flex items-center gap-3 py-1.5 text-[11px] text-muted-foreground/60 font-medium uppercase tracking-wide border-b border-border/30 mb-1">
            <div className="w-7" />
            <div className="flex-1">{tt(uiT.name)}</div>
            <div className="w-40">{tt(uiT.position)}</div>
            <div className="flex items-center gap-1 w-[188px]"><Mail className="w-3 h-3" />{tt(uiT.email)}</div>
            <div className="flex items-center gap-1 w-[118px]"><Phone className="w-3 h-3" />{tt(uiT.phone)}</div>
            {siehtGagen && <div className="w-24 text-right">{tt(uiT.feePerDay)}</div>}
            <div className="w-[52px]" />
          </div>

          {members.map(m => (
            <CrewRow key={m.id} member={m} onDelete={() => onDelete(m.id)} auswahl={auswahlFuer?.(Number(m.id))} />
          ))}

          {canEdit && (
            <button
              onClick={onAdd} disabled={legtAn}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors py-2 w-full disabled:opacity-50 disabled:cursor-wait"
            >
              <Plus className="w-3 h-3" /> {tt(crewT.addMember)}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function Component() {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const download = useDownload()
  const { siehtGagen } = useSchreibrecht()
  const { canEdit } = useProjectPerms()
  const { data: units } = useUnits(pid)
  const [newDept, setNewDept] = useState('Kamera')
  const [deptFilter, setDeptFilter] = useState<string>('all')

  const tt = useT()

  const { data: crew, isLoading } = useQuery({
    queryKey: ['crew', pid],
    queryFn: () => api.crew.list(pid),
  })

  // Nach dem Anlegen steht der Cursor im Namen der neuen Zeile (AP D10)
  const neueZeile = useNeueZeile()
  // Verweis aus den Stammdaten (AP ST3): ?person=<id> springt auf den Eintrag
  const [suche] = useSearchParams()
  const person = suche.get('person')
  useEffect(() => { if (person) neueZeile(Number(person)) }, [person, neueZeile])
  const createMutation = useMutation({
    mutationFn: (dept: string) => api.crew.create(pid, { name: tt(crewT.neuesMitglied), department: dept, role: '' }),
    onSuccess: (neu: any) => { queryClient.invalidateQueries({ queryKey: ['crew', pid] }); neueZeile(neu?.id) },
  })
  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.crew.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['crew', pid] })
      queryClient.invalidateQueries({ queryKey: ['vehicles', pid] })
    },
  })

  const grouped = (crew || []).reduce((acc: Record<string, any[]>, m: any) => {
    const dept = m.department || 'Sonstiges'
    if (!acc[dept]) acc[dept] = []
    acc[dept].push(m)
    return acc
  }, {} as Record<string, any[]>)

  const copyAllEmails = (dept: string) => {
    const emails = (grouped[dept] || []).map((m: any) => m.email).filter(Boolean).join(', ')
    if (emails) {
      navigator.clipboard.writeText(emails)
      toast({ title: `${abteilungName(dept, tt)}: ${tt(crewT.emailsCopied)}` })
    } else {
      toast({ title: tt(crewT.noEmails), variant: 'destructive' })
    }
  }

  const totalGage = (crew || []).reduce((sum: number, m: any) => sum + (m.fee_per_day || 0), 0)
  // Bekannte Abteilungen in fester Reihenfolge, danach jede andere. Vorher
  // fehlte, wer eine andere Abteilung hatte (etwa "Grip" aus dem Firmen-
  // Adressbuch): oben mitgezählt, unten unsichtbar, nicht zu bearbeiten.
  const activeDepts = [
    ...DEPARTMENTS.filter(d => grouped[d]?.length > 0),
    ...Object.keys(grouped).filter(d => !DEPARTMENTS.includes(d)).sort((a, b) => a.localeCompare(b)),
  ]

  // Massenaktionen (AP D3): gewählt wird aus den sichtbaren Abteilungen
  const sichtbareAbteilungen = deptFilter === 'all' ? activeDepts : activeDepts.filter(d => d === deptFilter)
  const auswahl = useAuswahl(sichtbareAbteilungen.flatMap(d => (grouped[d] || []).map((m: any) => Number(m.id))))
  const massen = useMutation({
    mutationFn: ({ aktion, wert }: { aktion: string; wert?: unknown }) => api.massen.stab(pid, auswahl.liste(), aktion, wert),
    meta: { stumm: true },
    onSuccess: (r: any, { aktion }) => {
      queryClient.invalidateQueries({ queryKey: ['crew', pid] })
      queryClient.invalidateQueries({ queryKey: ['units', pid] })
      // Fahrer aus dem Stab stehen mit Name und Telefon am Fahrzeug (AP D6)
      queryClient.invalidateQueries({ queryKey: ['vehicles', pid] })
      if (aktion === 'loeschen') meldeMassenLoeschung({ projektId: pid, papierkorb: r.papierkorb ?? [], tt, qc: queryClient, titel: tt(massT.geloescht).replace('{n}', menge(r.geloescht, [tt(massT.person), tt(massT.stab)])) })
      else toast({ title: tt(massT.geaendert).replace('{n}', menge(r.geaendert, [tt(massT.person), tt(massT.stab)])) })
      auswahl.keine()
    },
    onError: (e: any) => toast({ variant: 'destructive', title: tt(massT.fehler), description: e?.message }),
  })
  const stabAktionen: Massenaktion[] = [
    { schluessel: 'department', label: tt(massT.abteilung), eingabe: { art: 'text', max: 100, vorschlaege: [...new Set([...DEPARTMENTS, ...activeDepts])] } },
    ...((units?.length ?? 0) > 1 ? [{ schluessel: 'unit_id', label: tt(massT.unit), eingabe: { art: 'auswahl' as const, optionen: [
      { wert: 'haupt', label: tt(massT.hauptunit) },
      ...(units ?? []).filter((u) => !u.is_main).map((u) => ({ wert: String(u.id), label: u.name })),
    ] } }] : []),
  ]
  const mailsKopieren = async () => {
    const adressen = (crew || []).filter((m: any) => auswahl.ist(Number(m.id)) && m.email).map((m: any) => m.email)
    if (adressen.length === 0) { toast({ title: tt(massT.keineMails) }); return }
    await navigator.clipboard.writeText(adressen.join(', '))
    toast({ title: tt(massT.mailsKopiert).replace('{n}', String(adressen.length)) })
  }

  const neueAbteilungen = DEPARTMENTS.filter(d => !activeDepts.includes(d))

  const exportCsv = () => {
    csvHerunterladen('stabliste.csv', [uiT.name, crewT.abteilung, uiT.position, uiT.email, uiT.phone, ...(siehtGagen ? [uiT.feePerDay] : [])].map(tt),
      (crew || []).map((m: any) => [m.name, abteilungName(m.department || 'Sonstiges', tt), m.role, m.email, m.phone, ...(siehtGagen ? [betragCsv(m.fee_per_day || 0)] : [])]))
  }

  return (
    <div className="px-5 py-6 sm:p-7 max-w-6xl mx-auto animate-fade-up">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-7">
        <div>
          <h1 className="font-display text-[28px] sm:text-[34px]">{tt(crewT.title)}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {tt(crewT.subtitle).replace('{n}', String(crew?.length || 0))}
            {totalGage > 0 && ` · ${formatCurrency(totalGage)} ${tt(crewT.totalFee)}`}
          </p>
          {(units?.length ?? 0) > 1 && <p className="text-xs text-muted-foreground mt-1">{tt(U.stabHinweis)}</p>}
        </div>
        <div data-einfuehrung="aktionen" className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="w-3.5 h-3.5 mr-1.5" />CSV
          </Button>
          <Button variant="outline" size="sm" onClick={() => download(api.pdf.stabliste(pid), 'stabliste.pdf')}>
              <Download className="w-3.5 h-3.5 mr-1.5" />PDF
            </Button>
          {/* Ein Mitglied kommt über "+ Mitglied" in seiner Abteilung dazu; hier nur
              eine Abteilung, die es noch nicht gibt (AP D10) */}
          {canEdit && neueAbteilungen.length > 0 && (
            <>
              <Select value={neueAbteilungen.includes(newDept) ? newDept : neueAbteilungen[0]} onValueChange={setNewDept}>
                <SelectTrigger className="w-36 h-8 text-xs" aria-label={tt(crewT.neueAbteilung)}><SelectValue /></SelectTrigger>
                <SelectContent>{neueAbteilungen.map(d => <SelectItem key={d} value={d} className="text-xs">{abteilungName(d, tt)}</SelectItem>)}</SelectContent>
              </Select>
              <Button size="sm" onClick={() => createMutation.mutate(neueAbteilungen.includes(newDept) ? newDept : neueAbteilungen[0])} disabled={createMutation.isPending}>
                <Plus className="w-3.5 h-3.5 mr-1.5" />{tt(crewT.abteilungAnlegen)}
              </Button>
            </>
          )}
        </div>
      </div>

      {!isLoading && activeDepts.length > 1 && (
        <div data-einfuehrung="abteilungen" className="flex items-center gap-1.5 flex-wrap mb-4">
          <button
            onClick={() => setDeptFilter('all')}
            className={cn(
              'flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium border transition-colors',
              deptFilter === 'all'
                ? 'bg-primary/12 border-primary/30 text-primary'
                : 'border-border/60 text-muted-foreground hover:border-border hover:text-foreground'
            )}
          >
            {tt(uiT.all)} <span className="tabular-nums">{crew?.length || 0}</span>
          </button>
          {activeDepts.map(dept => (
            <button key={dept} onClick={() => setDeptFilter(dept)}
              className={cn(
                'flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium border transition-colors',
                deptFilter === dept
                  ? 'bg-primary/12 border-primary/30 text-primary'
                  : 'border-border/60 text-muted-foreground hover:border-border hover:text-foreground'
              )}
            >
              {abteilungName(dept, tt)} <span className="tabular-nums">{grouped[dept]?.length || 0}</span>
            </button>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3">{[1,2,3].map(i => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      ) : activeDepts.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <Users className="w-10 h-10 mx-auto mb-3 opacity-20" />
          <p className="text-sm">{tt(crewT.noMembers)}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {canEdit && (
            <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
              <AlleKaestchen an={auswahl.alleGewaehlt} onUmschalten={() => (auswahl.alleGewaehlt ? auswahl.keine() : auswahl.alle())} />
              {tt(massT.alle)}
            </label>
          )}
          {sichtbareAbteilungen.map(dept => (
            <DepartmentSection
              key={dept}
              dept={dept}
              members={grouped[dept]}
              onAdd={() => createMutation.mutate(dept)} legtAn={createMutation.isPending}
              onDelete={(id) => deleteMutation.mutate(id)}
              onCopyEmails={() => copyAllEmails(dept)}
              auswahlFuer={canEdit ? (id) => ({ an: auswahl.ist(id), umschalten: (bereich) => auswahl.umschalten(id, bereich) }) : undefined}
            />
          ))}
          <Aktionsleiste anzahl={auswahl.anzahl} was={[tt(massT.person), tt(massT.stab)]} aktionen={stabAktionen} laeuft={massen.isPending}
            onAnwenden={(aktion, roh) => massen.mutate({ aktion, wert: aktion === 'unit_id' ? (roh === 'haupt' ? null : Number(roh)) : roh })}
            onLoeschen={() => massen.mutate({ aktion: 'loeschen' })} onAufheben={auswahl.keine}
            extra={<Button size="sm" variant="outline" className="h-8" onClick={mailsKopieren}>{tt(massT.mailsKopieren)}</Button>} />
        </div>
      )}
    </div>
  )
}
