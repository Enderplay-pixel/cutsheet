import { useState, useRef } from 'react'
import { useParams } from 'react-router-dom'
import { useAutosave } from '@/lib/speicherstand'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNeueZeile } from '@/lib/neueZeile'
import { api } from '@/lib/api'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { useDownload } from '@/lib/useDownload'
import { formatCurrency } from '@/lib/utils'
import { Plus, Trash2, Package, Check, Download } from 'lucide-react'
import { useProjectPerms } from '@/contexts/ProjectRoleContext'
import { useT } from '@/lib/useT'
import { equipT, uiT } from '@/lib/i18n'
import { kalkT as K } from '@/lib/texte/Kalkulation'

const DEPARTMENTS = ['Kamera', 'Licht', 'Grip', 'Ton', 'Requisite', 'Kostüm', 'Maske', 'Fahrzeuge', 'Sonstiges']

/**
 * Tagessatz × Tage × Menge - wie Server (`routes/equipment.ts`), PDF und
 * Kalkulation. Vorher ohne Menge: Zwei Leuchten zu 50 € für drei Tage standen
 * hier mit 150 €, im PDF und im Budget mit 300 € (gemessen am 31.10.2026).
 */
const gesamtVon = (f: any) =>
  (Number(f.rental_per_day_cents) || 0) * (f.rate_unit === 'pauschal' ? 1 : (Number(f.total_days) || 1)) * (Number(f.quantity) || 1)

function EquipmentItemRow({ item, shootDayCount, onDelete }: { item: any; shootDayCount: number; onDelete: () => void }) {
  const [form, setForm] = useState(item)
  const queryClient = useQueryClient()
  const { canEdit } = useProjectPerms()
  const tt = useT()

  const mutation = useMutation({
    mutationFn: (data: any) => api.equipment.updateItem(item.id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['equipment-items', item.equipment_list_id] }),
  })

  const debouncedUpdate = useAutosave((data: any) => mutation.mutateAsync(data), 500).spaeter
  // Die Summe rechnet der Server. Ein geleertes Zahlenfeld ist ein Zwischenstand
  // beim Tippen - vorher sprang es sofort auf 1, aus "3" tippen wurde "13".
  const update = (key: string, value: any) => {
    const next = { ...form, [key]: value }
    setForm(next)
    debouncedUpdate({ ...next, quantity: Number(next.quantity) || 1, total_days: Number(next.total_days) || 1 })
  }
  const zahl = (wert: string) => (wert === '' ? '' : Number(wert))
  const name = form.item || tt(equipT.position)

  return (
    <tr data-zeile={item.id} className="border-b border-border/20 hover:bg-muted/10 group">
      <td className="py-2 pl-3">
        <Checkbox checked={!!form.checked} onCheckedChange={v => update('checked', v ? 1 : 0)} disabled={!canEdit}
          aria-label={tt(equipT.ariaGepackt).replace('{item}', name)} />
      </td>
      <td className="py-2 px-2">
        <Input value={form.item || ''} onChange={e => update('item', e.target.value)} disabled={!canEdit}
          aria-label={tt(equipT.ariaBezeichnung)} data-erstes-feld
          className={`h-7 text-sm border-0 bg-transparent focus-visible:ring-1 ${form.checked ? 'line-through text-muted-foreground' : ''}`} />
      </td>
      <td className="py-2 px-2 w-16">
        <Input type="number" value={form.quantity ?? ''} onChange={e => update('quantity', zahl(e.target.value))} disabled={!canEdit}
          aria-label={tt(equipT.ariaMenge).replace('{item}', name)}
          className="h-7 text-xs text-center" min="1" />
      </td>
      <td className="py-2 px-2 w-36">
        <Input value={form.supplier || ''} onChange={e => update('supplier', e.target.value)} disabled={!canEdit}
          aria-label={tt(equipT.ariaVerleiher).replace('{item}', name)}
          className="h-7 text-xs" placeholder={tt(equipT.verleiher)} />
      </td>
      <td className="py-2 px-2 w-28">
        <div className="relative">
          <Input type="number" value={(form.rental_per_day_cents || 0) / 100}
            onChange={e => update('rental_per_day_cents', Math.round(Number(e.target.value) * 100))} disabled={!canEdit}
            aria-label={(form.rate_unit === 'woche' ? tt(K.preisWocheFuer) : form.rate_unit === 'pauschal' ? tt(K.preisPauschalFuer) : tt(equipT.ariaTagessatz)).replace('{item}', name)}
            className="h-7 text-xs text-right pr-5" />
          <span className="absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{form.rate_unit === 'tag' || !form.rate_unit ? tt(equipT.proTag) : '€'}</span>
        </div>
        {/* Verleih je Tag, Woche oder pauschal (AP B1) - kein Umrechnungsfaktor, den hat jeder Verleih anders */}
        <select value={form.rate_unit || 'tag'} onChange={e => update('rate_unit', e.target.value)} disabled={!canEdit}
          aria-label={tt(K.einheitPreis).replace('{item}', name)}
          className="mt-1 h-6 w-full rounded border border-transparent hover:border-border bg-transparent text-[11px] text-muted-foreground">
          <option value="tag">{tt(K.jeTag)}</option>
          <option value="woche">{tt(K.jeWoche)}</option>
          <option value="pauschal">{tt(K.pauschal)}</option>
        </select>
      </td>
      <td className="py-2 px-2 w-16">
        {form.rate_unit === 'pauschal' ? <span className="block text-center text-xs text-muted-foreground">-</span> : (
          <Input type="number" value={form.total_days ?? shootDayCount}
            onChange={e => update('total_days', zahl(e.target.value))} disabled={!canEdit}
            aria-label={(form.rate_unit === 'woche' ? tt(K.wochenVon) : tt(equipT.ariaTage)).replace('{item}', name)}
            className="h-7 text-xs text-center" min="1" />
        )}
      </td>
      <td className="py-2 px-2 w-24 text-right font-mono text-sm font-medium">
        {formatCurrency(gesamtVon(form))}
      </td>
      <td className="py-2 pr-3 w-8">
        {canEdit && (
          <button onClick={onDelete} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 focus-within:opacity-100 text-muted-foreground hover:text-destructive"
            title={tt(uiT.delete)} aria-label={`${tt(uiT.delete)}: ${name}`}>
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </td>
    </tr>
  )
}

function EquipmentListCard({ list, shootDayCount }: { list: any; shootDayCount: number }) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { canEdit } = useProjectPerms()
  const tt = useT()

  const { data: items, isLoading } = useQuery({
    queryKey: ['equipment-items', list.id],
    queryFn: () => api.equipment.listItems(list.id),
  })

  // Nach dem Anlegen steht der Cursor in der neuen Zeile (AP D10)
  const neueZeile = useNeueZeile()
  const createItem = useMutation({
    mutationFn: () => api.equipment.createItem(list.id, {
      item: tt(equipT.neuePosition), quantity: 1, supplier: '', rental_per_day_cents: 0, total_days: shootDayCount || 1
    }),
    onSuccess: (neu: any) => { queryClient.invalidateQueries({ queryKey: ['equipment-items', list.id] }); neueZeile(neu?.id) },
  })

  const deleteItem = useMutation({
    mutationFn: (id: number) => api.equipment.deleteItem(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['equipment-items', list.id] }),
  })

  const totalCost = (items || []).reduce((sum: number, item: any) => sum + gesamtVon(item), 0)

  const checkedCount = (items || []).filter((item: any) => item.checked).length
  const totalCount = (items || []).length
  const checkPct = totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 0

  return (
    <AccordionItem value={String(list.id)} data-einfuehrung="liste" className="border rounded-lg overflow-hidden">
      <AccordionTrigger className="px-4 py-3 hover:no-underline hover:bg-muted/20">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0 w-full mr-2 md:mr-4">
          <Package className="w-4 h-4 text-muted-foreground" />
          <span className="font-semibold text-sm">{list.name}</span>
          <Badge variant="secondary" className="text-xs">{equipT.abteilung[list.department] ? tt(equipT.abteilung[list.department]) : list.department}</Badge>
          <div className="hidden sm:block flex-1" />
          {items && items.length > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="h-1.5 w-16 bg-muted rounded-full overflow-hidden">
                <div className="h-full bg-green-500 rounded-full transition-all" style={{ width: `${checkPct}%` }} />
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">{checkedCount}/{totalCount}</span>
            </div>
          )}
          <span className="text-sm font-mono">{formatCurrency(totalCost)}</span>
          {items && <Badge variant="outline" className="text-xs">{tt(equipT.positionen).replace('{n}', String(items.length))}</Badge>}
        </div>
      </AccordionTrigger>
      <AccordionContent className="px-4 pb-4">
        {isLoading ? <Skeleton className="h-32" /> : (
          <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[560px]">
              <thead>
                <tr className="text-xs text-muted-foreground border-b border-border">
                  <th className="py-1.5 pl-3 w-8" />
                  <th className="text-left py-1.5 px-2">{tt(equipT.labelItem)}</th>
                  <th className="text-center py-1.5 px-2 w-16">{tt(equipT.labelQty)}</th>
                  <th className="text-left py-1.5 px-2 w-36">{tt(equipT.verleiher)}</th>
                  <th className="text-right py-1.5 px-2 w-28">{tt(K.preis)}</th>
                  <th className="text-center py-1.5 px-2 w-16">{tt(K.anzahl)}</th>
                  <th className="text-right py-1.5 px-2 w-24">{tt(equipT.gesamt)}</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {(items || []).map((item: any) => (
                  <EquipmentItemRow key={item.id} item={item} shootDayCount={shootDayCount} onDelete={() => deleteItem.mutate(item.id)} />
                ))}
                {(!items || items.length === 0) && (
                  <tr><td colSpan={8} className="py-4 text-center text-muted-foreground text-sm">{tt(equipT.keinePositionen)}</td></tr>
                )}
              </tbody>
              {(items && items.length > 0) && (
                <tfoot className="border-t border-border bg-muted/20">
                  <tr>
                    <td colSpan={6} className="py-1.5 pl-3 text-xs font-semibold">{tt(equipT.summe)}</td>
                    <td className="py-1.5 pr-4 text-right font-mono text-sm font-bold">{formatCurrency(totalCost)}</td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        {canEdit && (
          <Button variant="ghost" size="sm" className="text-xs mt-2 w-full" onClick={() => createItem.mutate()} disabled={createItem.isPending}>
            <Plus className="w-3 h-3 mr-1" />{tt(equipT.addItem)}
          </Button>
        )}
      </AccordionContent>
    </AccordionItem>
  )
}

export function Component() {
  const { projectId } = useParams()
  const pid = Number(projectId)
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const download = useDownload()
  const { canEdit } = useProjectPerms()
  const tt = useT()
  const [newListName, setNewListName] = useState('')
  const [newListDept, setNewListDept] = useState('Kamera')

  const { data: lists, isLoading } = useQuery({
    queryKey: ['equipment-lists', pid],
    queryFn: () => api.equipment.listLists(pid),
  })

  const { data: shootDays } = useQuery({
    queryKey: ['shoot-days', pid],
    queryFn: () => api.drehplan.listDays(pid),
  })

  // Zwei verschiedene Dinge, vorher eine Zahl: die Ueberschrift nennt die
  // tatsaechlichen Drehtage, die Vorgabe je Position braucht mindestens 1.
  // Gemessen am 27.09.2026 an einem frischen Projekt: der Drehplan zeigte
  // "0 Drehtage", das Equipment daneben "1 Drehtage geplant".
  const drehtage = shootDays?.length ?? 0
  const shootDayCount = Math.max(1, drehtage)

  const createList = useMutation({
    mutationFn: () => api.equipment.createList(pid, { name: newListName || tt(equipT.neueListe), department: newListDept }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['equipment-lists', pid] }); setNewListName('') },
  })

  return (
    <div className="px-5 py-6 sm:p-6 max-w-5xl mx-auto space-y-4">
      <PageHeader
        title={tt(equipT.title)}
        subtitle={tt(drehtage === 1 ? equipT.untertitelEins : equipT.untertitel)
          .replace('{listen}', String(lists?.length || 0)).replace('{tage}', String(drehtage))}
        actions={
          <div className="flex gap-2 flex-wrap">
            <Button variant="outline" size="sm" onClick={() => download(api.pdf.equipment(pid), 'equipment.pdf')}>
                <Download className="w-4 h-4 mr-1" />PDF
              </Button>
            {canEdit && (
              <>
                <Input value={newListName} onChange={e => setNewListName(e.target.value)}
                  aria-label={tt(equipT.ariaListenname)}
                  placeholder={tt(equipT.newList)} className="h-8 w-40 text-sm" />
                <Select value={newListDept} onValueChange={setNewListDept}>
                  <SelectTrigger className="w-32 h-8 text-sm" aria-label={tt(equipT.ariaAbteilung)}><SelectValue /></SelectTrigger>
                  <SelectContent>{DEPARTMENTS.map(d => <SelectItem key={d} value={d}>{tt(equipT.abteilung[d])}</SelectItem>)}</SelectContent>
                </Select>
                <Button size="sm" onClick={() => createList.mutate()} disabled={createList.isPending}>
                  <Plus className="w-4 h-4 mr-1" />{tt(equipT.createList)}
                </Button>
              </>
            )}
          </div>
        }
      />

      {isLoading ? (
        <div className="space-y-3">{[1,2].map(i => <Skeleton key={i} className="h-32" />)}</div>
      ) : (
        <Accordion type="multiple" defaultValue={(lists || []).map((l: any) => String(l.id))} className="space-y-2">
          {(lists || []).map((list: any) => (
            <EquipmentListCard key={list.id} list={list} shootDayCount={shootDayCount} />
          ))}
          {(!lists || lists.length === 0) && (
            <div className="text-center py-16 text-muted-foreground">
              <Package className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>{tt(equipT.noLists)}</p>
            </div>
          )}
        </Accordion>
      )}
    </div>
  )
}
