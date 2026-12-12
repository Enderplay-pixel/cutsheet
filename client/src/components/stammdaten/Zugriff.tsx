import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Link2, Plus, QrCode, Send, Trash2, Users } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/components/ui/use-toast'
import { rueckfrage } from '@/components/ui/rueckfrage'
import { useAuth } from '@/contexts/AuthContext'
import { useProjectPerms } from '@/contexts/ProjectRoleContext'
import { useT } from '@/lib/useT'
import { navT } from '@/lib/i18n'
import { stammdatenT } from '@/lib/texte/Stammdaten'

const ROLLEN = ['read_only', 'dept_head', 'director', 'producer', 'admin'] as const
/** Kleine Zeichenknöpfe: am Telefon 44 Pixel (AP ST8) */
const ZEICHEN = 'shrink-0 h-11 w-11 flex items-center justify-center rounded hover:bg-muted transition-colors'
/** Felder der Einladung: am Telefon 44 Pixel hoch */
const KLEIN = 'h-11 sm:h-8'

/**
 * Zugriff: Einladungen und Mitglieder (seit AP ST8 eigene Datei, vorher in
 * pages/Stammdaten.tsx). Einladungen sehen und anlegen, Mitglieder entfernen
 * darf der Server nur Projekt-Admins (`ROUTE_OVERRIDES`, `isProjectOwner`).
 * Gemessen am 01.11.2026 mit einem Produktionskonto: Der Abschnitt stand offen,
 * zeigte "Keine aktiven Einladungen", obwohl es eine gab (Antwort 403), und
 * "Link erstellen" war anklickbar. Die Mitgliederliste dürfen alle lesen.
 */
export function ZugriffAbschnitt({ pid }: { pid: number }) {
  const { canAdmin } = useProjectPerms()
  const tt = useT()
  const qc = useQueryClient()
  const { toast } = useToast()
  const { user } = useAuth()
  const [newRole, setNewRole] = useState('read_only')
  const [newLabel, setNewLabel] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [copied, setCopied] = useState<number | null>(null)
  const [qrOpen, setQrOpen] = useState<string | null>(null)

  const { data: invites = [], isLoading: invLoading } = useQuery({
    queryKey: ['invites', pid],
    queryFn: () => api.invites.list(pid),
    enabled: canAdmin,
    retry: false,
  })
  const { data: members = [] } = useQuery({
    queryKey: ['members', pid],
    queryFn: () => api.members.list(pid),
    retry: false,
  })

  const createMutation = useMutation({
    mutationFn: () => api.invites.create(pid, { role: newRole, label: newLabel, email: newEmail }),
    onSuccess: (inv: any) => {
      qc.invalidateQueries({ queryKey: ['invites', pid] })
      setNewLabel('')
      setNewEmail('')
      if (newEmail) {
        toast(inv?.email_sent
          ? { title: tt(stammdatenT.versendet).replace('{email}', newEmail) }
          : { title: tt(stammdatenT.linkErstellt), description: tt(stammdatenT.keinMailserver) })
      }
    },
    onError: (e: any) => toast({ variant: 'destructive', title: e.message }),
  })
  /**
   * Einladung noch einmal schicken. Die Route gab es, einen Knopf nicht -
   * nachgezählt am 26.09.2026. Eine Einladung landet oft im Spam, und der
   * einzige Ausweg war bisher: löschen, neu anlegen, neuen Link schicken.
   */
  const erneutSenden = useMutation({
    mutationFn: (id: number) => api.invites.resend(pid, id),
    onSuccess: (_d, id) => {
      const inv = (invites as any[]).find((i: any) => i.id === id)
      qc.invalidateQueries({ queryKey: ['invites', pid] })
      toast({ title: inv?.email ? tt(stammdatenT.erneutAn).replace('{email}', inv.email) : tt(stammdatenT.erneut) })
    },
    onError: (e: any) => toast({ variant: 'destructive', title: tt(stammdatenT.nichtGesendet), description: e.message }),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.invites.delete(pid, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['invites', pid] }),
  })
  const removeMemberMutation = useMutation({
    mutationFn: (userId: number) => api.members.remove(pid, userId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['members', pid] }),
  })
  // Entfernen ging bisher mit einem Klick auf ein blasses Mülleimer-Symbol,
  // ohne Rückfrage - wer danach wieder rein soll, braucht eine neue Einladung.
  const mitgliedEntfernen = async (m: any) => {
    if (!(await rueckfrage({ titel: tt(stammdatenT.entfernenFrage).replace('{name}', m.name || m.email), gefaehrlich: true }))) return
    removeMemberMutation.mutate(m.user_id)
  }

  const inviteUrl = (token: string) => `${window.location.origin}/invite/${token}`

  const copyLink = (id: number, token: string) => {
    navigator.clipboard.writeText(inviteUrl(token))
    setCopied(id)
    setTimeout(() => setCopied(null), 2000)
  }

  const roleLabel = (r: string) => (navT.roles as Record<string, any>)[r] ? tt((navT.roles as Record<string, any>)[r]) : r

  return (
    <section id="stammdaten-team" data-einfuehrung="team" aria-labelledby="stammdaten-team-titel"
      className="scroll-mt-20 xl:scroll-mt-6 bg-card border border-border/60 rounded-xl overflow-hidden">
      <div className="flex items-center gap-2 px-5 py-4 sm:px-6 border-b border-border/60">
        <Users className="w-4 h-4 text-muted-foreground" />
        <h2 id="stammdaten-team-titel" tabIndex={-1} className="text-sm font-semibold focus:outline-none">{tt(stammdatenT.abschnittZugriff)}</h2>
      </div>
      {canAdmin && (
        <>
          {/* Create new invite */}
          <div className="p-5 border-b border-border/60">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
              <Link2 className="w-3.5 h-3.5" /> {tt(stammdatenT.einladen)}
            </h3>
            <p className="text-xs text-muted-foreground mb-3">{tt(stammdatenT.einladenText)}</p>
            <div className="flex gap-2 flex-wrap">
              <Select value={newRole} onValueChange={setNewRole}>
                <SelectTrigger className={`${KLEIN} w-full sm:w-44 text-xs`} aria-label={tt(stammdatenT.inviteRole)}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ROLLEN.map(r => <SelectItem key={r} value={r} className="text-xs">{roleLabel(r)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input
                className={`${KLEIN} text-xs flex-1 min-w-32`}
                aria-label={tt(stammdatenT.beschriftung)}
                placeholder={tt(stammdatenT.phBeschriftung)}
                value={newLabel}
                onChange={e => setNewLabel(e.target.value)}
              />
              <Input
                type="email"
                className={`${KLEIN} text-xs flex-1 min-w-40`}
                aria-label={tt(stammdatenT.emailFeld)}
                placeholder={tt(stammdatenT.phEmail)}
                value={newEmail}
                onChange={e => setNewEmail(e.target.value)}
              />
              <Button size="sm" className={`${KLEIN} text-xs`} onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
                <Plus className="w-3.5 h-3.5 mr-1" /> {tt(stammdatenT.createInvite)}
              </Button>
            </div>
          </div>

          {/* Existing invite links */}
          {invLoading ? (
            <div className="p-5 text-xs text-muted-foreground">{tt(stammdatenT.laedt)}</div>
          ) : (invites as any[]).length === 0 ? (
            <div className="p-5 text-xs text-muted-foreground text-center py-8">{tt(stammdatenT.noInvites)}</div>
          ) : (
            <div className="divide-y divide-border/40">
              {(invites as any[]).map((inv: any) => (
                <div key={inv.id} className="relative flex items-center gap-1 sm:gap-3 px-5 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-0.5">
                      <span className="text-xs font-medium">{roleLabel(inv.role)}</span>
                      {inv.label && <span className="text-xs text-muted-foreground italic">- {inv.label}</span>}
                      {inv.email && (
                        <span className={cn('text-[10px] font-semibold px-1.5 py-0.5 rounded-full',
                          inv.email_sent_at ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground')}>
                          {inv.email_sent_at ? `✓ ${inv.email}` : inv.email}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground font-mono truncate">{inviteUrl(inv.token)}</p>
                  </div>
                  <button onClick={() => copyLink(inv.id, inv.token)} className={`${ZEICHEN} sm:w-7 sm:h-7 text-muted-foreground hover:text-foreground`} title={tt(stammdatenT.copyLink)}>
                    {copied === inv.id ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  <button onClick={() => setQrOpen(qrOpen === inv.token ? null : inv.token)} className={`${ZEICHEN} sm:w-7 sm:h-7 text-muted-foreground hover:text-foreground`} title={tt(stammdatenT.showQr)}>
                    <QrCode className="w-3.5 h-3.5" />
                  </button>
                  {qrOpen === inv.token && (
                    <div className="absolute right-0 top-full mt-1 z-10 bg-background border border-border rounded-xl p-3 shadow-lg">
                      <QRCodeSVG value={inviteUrl(inv.token)} size={140} />
                      <p className="text-[10px] text-muted-foreground text-center mt-2">{roleLabel(inv.role)}</p>
                    </div>
                  )}
                  {inv.email && (
                    <button onClick={() => erneutSenden.mutate(inv.id)} disabled={erneutSenden.isPending}
                      className={`${ZEICHEN} sm:w-7 sm:h-7 text-muted-foreground hover:text-foreground disabled:opacity-40`} title={tt(stammdatenT.erneutSenden)}>
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button onClick={() => deleteMutation.mutate(inv.id)} className={`${ZEICHEN} sm:w-7 sm:h-7 text-muted-foreground hover:text-destructive`} title={tt(stammdatenT.deleteInvite)}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {/* Members */}
      {(members as any[]).length > 0 && (
        <div>
          <div className="flex items-center gap-2 px-5 py-3 border-b border-border/40">
            <Users className="w-3.5 h-3.5 text-muted-foreground" />
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{tt(stammdatenT.mitglieder)}</span>
          </div>
          <div className="divide-y divide-border/40">
            {(members as any[]).map((m: any) => (
              <div key={m.user_id ?? m.id} className="flex items-center gap-3 px-5 py-2.5">
                <div className="flex-1 min-w-0">
                  <span className="text-sm font-medium">{m.name || m.email}</span>
                  <span className="text-xs text-muted-foreground ml-2 break-all">{m.email}</span>
                </div>
                <span className="text-xs text-muted-foreground shrink-0">{roleLabel(m.role)}</span>
                {canAdmin && m.user_id !== user?.id && (
                  <button
                    onClick={() => mitgliedEntfernen(m)}
                    className={`${ZEICHEN} sm:w-6 sm:h-6 text-muted-foreground/40 hover:text-destructive`}
                    title={tt(stammdatenT.removeMember)}
                    aria-label={`${tt(stammdatenT.removeMember)}: ${m.name || m.email}`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
