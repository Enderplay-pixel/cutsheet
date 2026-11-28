import { useState, Fragment } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import { fahrT } from '@/lib/texte/Fahrdispo'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/contexts/AuthContext'
import { api } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { track } from '@/lib/analytics'
import {
  Clapperboard, MapPin, CheckCircle2, Clock, CloudSun, Sunrise, Sunset, UserPlus
} from 'lucide-react'
import { AppIcon } from '@/components/shared/BrandMark'
import { cn, formatDateLong } from '@/lib/utils'
import { useT } from '@/lib/useT'
import { publicDispoT as T } from '@/lib/texte/PublicDispo'

const fmtTime = (mins: number | null | undefined) =>
  mins == null ? '-' : `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`

export function Component() {
  const { token } = useParams<{ token: string }>()
  const tt = useT()
  const { user } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['public-dispo', token],
    queryFn: () => api.publicDispo.get(token!),
    enabled: !!token,
    retry: false,
  })

  const confirmMutation = useMutation({
    mutationFn: () => api.publicDispo.bestaetigen(token!),
    onSuccess: () => refetch(),
  })

  // Vorhandenes Konto: angemeldet direkt ins Projekt (Lesezugriff, Server
  // prüft die E-Mail-Adresse des Eintrags)
  const beitreten = useMutation({
    mutationFn: () => api.publicDispo.beitreten(token!),
    onSuccess: ({ project_id }) => {
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      navigate(`/projects/${project_id}`)
    },
  })

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-5">
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-24 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center px-5 text-center">
        <Clapperboard className="w-10 h-10 text-muted-foreground/30 mb-4" />
        <h1 className="font-display text-[28px] sm:text-[34px] mb-1">{tt(T.linkUngueltig)}</h1>
        <p className="text-sm text-muted-foreground max-w-xs">
          {tt(T.linkUngueltigText)}
        </p>
      </div>
    )
  }

  const { project, day, sheet, location, me, schedule, has_account } = data
  const confirmed = !!me.confirmed_at
  // formatDateLong liest "2026-12-02" als Ortszeit - new Date() las es als
  // UTC und zeigte westlich von Greenwich den Vortag
  const dateStr = day.date ? formatDateLong(day.date) : ''

  return (
    <div className="min-h-screen bg-background pb-16">
      {/* Header */}
      <header className="border-b border-border bg-card/60">
        <div className="max-w-md mx-auto px-5 h-14 flex items-center gap-2.5">
          <AppIcon className="w-7 h-7" />
          <div className="min-w-0">
            <p className="text-sm font-bold tracking-tight truncate leading-none">{project.title}</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">{tt(T.drehtag).replace('{n}', String(day.day_number))} · {dateStr}</p>
          </div>
        </div>
      </header>

      <main className="max-w-md mx-auto px-5 pt-6 space-y-4 animate-fade-up">
        {/* Persönliche Call Time - die eine Info, die zählt */}
        <div className="rounded-2xl border border-primary/25 bg-primary/5 p-6 text-center relative overflow-hidden">
          <div className="absolute inset-0 pointer-events-none"
            style={{ background: 'radial-gradient(ellipse at top, hsl(var(--signal)/0.06) 0%, transparent 60%)' }} />
          <p className="text-[11px] font-bold uppercase tracking-[0.09em] text-primary mb-2">
            {tt(T.deineCallTime)}{me.name ? ` - ${me.name}` : ''}
          </p>
          <div className="text-6xl font-black tabular-nums tracking-tight leading-none">
            {fmtTime(me.call_time)}
          </div>
          {me.role && <p className="text-sm text-muted-foreground mt-2">{me.role}</p>}
          {me.notes && (
            <p className="text-[13px] text-foreground/80 mt-3 px-3 py-2 rounded-lg bg-background/50 border border-border/50 inline-block">
              {me.notes}
            </p>
          )}

          <div className="mt-5">
            {confirmed ? (
              <div className="flex items-center justify-center gap-2 text-success font-semibold text-sm">
                <CheckCircle2 className="w-4 h-4" /> {tt(T.zusageBestaetigt)}
              </div>
            ) : (
              <Button
                className="w-full h-11 text-sm font-semibold"
                onClick={() => confirmMutation.mutate()}
                disabled={confirmMutation.isPending}
              >
                <CheckCircle2 className="w-4 h-4 mr-1.5" />
                {confirmMutation.isPending ? tt(T.wirdBestaetigt) : tt(T.zusageBestaetigen)}
              </Button>
            )}
          </div>
        </div>

        {/* Eigene Zeiten und Fahrt (AP E7) */}
        {(() => {
          const z = me.zeiten ?? {}
          const zeilen = ([['pickup_time', fahrT.abholung], ['makeup_time', fahrT.maske], ['wardrobe_time', fahrT.kostuem],
            ['blk_reh', fahrT.probe], ['on_set', fahrT.amSet], ['lose_at', fahrT.ende]] as const).filter(([k]) => z[k] != null)
          if (zeilen.length === 0 && !me.fahrt) return null
          return (
            <div className="rounded-xl border border-border/60 bg-card p-4 space-y-3 text-sm">
              {zeilen.length > 0 && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.09em] text-muted-foreground mb-1.5">{tt(fahrT.deineZeiten)}</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                    {zeilen.map(([k, name]) => (
                      <Fragment key={k}>
                        <dt className="text-muted-foreground">{tt(name)}</dt>
                        <dd className="font-mono font-semibold">{fmtTime(z[k])}{k === 'pickup_time' && z.pickup_location ? ` · ${z.pickup_location}` : ''}</dd>
                      </Fragment>
                    ))}
                  </dl>
                </div>
              )}
              {me.fahrt && (
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.09em] text-muted-foreground mb-1.5">{tt(fahrT.deineFahrt)}</p>
                  <p><span className="font-mono font-semibold">{me.fahrt.abfahrt || '--:--'}</span> {[me.fahrt.from_place, me.fahrt.to_place].filter(Boolean).join(' → ')}</p>
                  {(me.fahrt.fahrzeug || me.fahrt.fahrer) && (
                    <p className="text-muted-foreground">{[me.fahrt.fahrzeug, me.fahrt.fahrer].filter(Boolean).join(' · ')}</p>
                  )}
                </div>
              )}
            </div>
          )
        })()}

        {/* Ort + Rahmendaten */}
        <div className="rounded-xl border border-border/60 bg-card p-4 space-y-2.5 text-sm">
          {location && (
            <div className="flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-muted-foreground/60 mt-0.5 shrink-0" />
              <div>
                <p className="font-medium">{location.name}</p>
                <p className="text-muted-foreground text-[13px]">
                  {[location.address, location.zip, location.city].filter(Boolean).join(', ')}
                </p>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-muted-foreground/60 shrink-0" />
            <p className="text-muted-foreground text-[13px]">
              {tt(T.allgemeinerCall)} <span className="text-foreground font-medium tabular-nums">{fmtTime(sheet.general_call)}</span>
              {' · '}{tt(T.drehbeginn)} <span className="text-foreground font-medium tabular-nums">{fmtTime(sheet.shooting_call)}</span>
            </p>
          </div>
          {sheet.weather_forecast && (
            <div className="flex items-center gap-2.5">
              <CloudSun className="w-4 h-4 text-muted-foreground/60 shrink-0" />
              <p className="text-muted-foreground text-[13px]">{sheet.weather_forecast}</p>
            </div>
          )}
          {(sheet.sunrise || sheet.sunset) && (
            <div className="flex items-center gap-4 text-[13px] text-muted-foreground">
              {sheet.sunrise && <span className="flex items-center gap-1.5"><Sunrise className="w-4 h-4 text-muted-foreground/60" /> {sheet.sunrise}</span>}
              {sheet.sunset && <span className="flex items-center gap-1.5"><Sunset className="w-4 h-4 text-muted-foreground/60" /> {sheet.sunset}</span>}
            </div>
          )}
          {sheet.notes && <p className="text-[13px] text-muted-foreground pt-1 border-t border-border/40">{sheet.notes}</p>}
        </div>

        {/* Tagesplan */}
        {schedule?.length > 0 && (
          <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
            <p className="px-4 pt-3.5 pb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-muted-foreground/60">
              {tt(T.tagesplan)}
            </p>
            <div className="divide-y divide-border/40">
              {schedule.map((s: any, i: number) => (
                <div key={i} className={cn('flex items-center gap-3 px-4 py-2.5', s.is_me && 'bg-primary/6')}>
                  <span className="text-sm font-bold tabular-nums w-12 shrink-0">{fmtTime(s.call_time)}</span>
                  <div className="min-w-0 flex-1">
                    <p className={cn('text-sm truncate', s.is_me && 'font-semibold text-primary')}>
                      {s.name}{s.is_me ? tt(T.du) : ''}
                    </p>
                    {s.role && <p className="text-[11px] text-muted-foreground truncate">{s.role}</p>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Viral-Hook: One-Click-Account */}
        {!has_account && me.email && <ClaimCard token={token!} project={project} myName={me.name} email={me.email} />}
        {has_account && user && (
          <div className="text-center space-y-2">
            <Button variant="outline" className="w-full" onClick={() => beitreten.mutate()} disabled={beitreten.isPending}>
              {tt(T.projektOeffnen)}
            </Button>
            {beitreten.error && <p className="text-[13px] text-destructive">{(beitreten.error as Error).message}</p>}
          </div>
        )}
        {has_account && !user && (
          <p className="text-center text-[13px] text-muted-foreground">
            {tt(T.kontoVorhanden)} <Link to={`/login?weiter=${encodeURIComponent(`/dispo/${token}`)}`} className="text-primary hover:underline">{tt(T.hierAnmelden)}</Link>{tt(T.ganzesProjekt)}
          </p>
        )}

        <p className="text-center text-[11px] text-muted-foreground/40 pt-4 space-x-3">
          <span>{tt(T.erstelltMit)}</span>
          <Link to="/impressum" className="hover:text-muted-foreground">{tt(T.impressum)}</Link>
          <Link to="/datenschutz" className="hover:text-muted-foreground">{tt(T.datenschutz)}</Link>
        </p>
      </main>
    </div>
  )
}

function ClaimCard({ token, project, myName, email }: { token: string; project: any; myName: string; email: string }) {
  const [password, setPassword] = useState('')
  const [name, setName] = useState(myName || '')
  const [error, setError] = useState<string | null>(null)
  const tt = useT()

  const claimMutation = useMutation({
    mutationFn: () => api.publicDispo.claim(token, { password, name }),
    onSuccess: (data) => {
      track('callsheet_claim_account')
      localStorage.setItem('token', data.token)
      // Voller Reload, damit der AuthContext den neuen Token sauber lädt
      window.location.href = `/projects/${data.project_id}`
    },
    onError: (err: any) => setError(err.message || tt(T.fehlerAufgetreten)),
  })

  return (
    <div className="rounded-xl border border-border/60 bg-card p-5">
      <div className="flex items-center gap-2 mb-2">
        <UserPlus className="w-4 h-4 text-primary" />
        <p className="text-sm font-semibold">{tt(T.teilDerCrew).replace('{titel}', project.title)}</p>
      </div>
      <p className="text-[13px] text-muted-foreground leading-relaxed mb-4">
        {tt(T.kontoText)}
      </p>
      <form
        onSubmit={e => { e.preventDefault(); setError(null); claimMutation.mutate() }}
        className="space-y-3"
      >
        <Input aria-label={tt(T.deinName)} value={name} onChange={e => setName(e.target.value)} placeholder={tt(T.deinName)} autoComplete="name" />
        <Input aria-label="E-Mail" value={email} disabled readOnly className="opacity-60" />
        <Input aria-label={tt(T.passwortWaehlen)}
          type="password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          placeholder={tt(T.passwortWaehlen)}
          minLength={8}
          required
          autoComplete="new-password"
        />
        {error && (
          <div className="rounded-lg bg-destructive/8 border border-destructive/20 px-3 py-2 text-[13px] text-destructive font-medium">
            {error}
          </div>
        )}
        <Button type="submit" className="w-full h-10 text-sm font-semibold" disabled={claimMutation.isPending || password.length < 8}>
          {claimMutation.isPending ? tt(T.kontoWirdErstellt) : tt(T.kontoErstellen)}
        </Button>
      </form>
    </div>
  )
}
