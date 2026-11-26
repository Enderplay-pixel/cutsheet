import { useEffect, useState } from 'react'
import { Outlet, useNavigate, useParams, useLocation } from 'react-router-dom'
import { Sidebar } from '@/components/layout/Sidebar'
import { TopBar } from '@/components/layout/TopBar'
import { GlobalSearch } from '@/components/shared/GlobalSearch'
import { ShortcutsModal } from '@/components/shared/ShortcutsModal'
import { TutorialModal } from '@/components/shared/TutorialModal'
import { Einfuehrung } from '@/components/einfuehrung/Einfuehrung'
import { useAuth } from '@/contexts/AuthContext'
import { useProjectStore } from '@/store/useProjectStore'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ProtectedRoute } from '@/components/ProtectedRoute'
import { SkipLink } from '@/components/SkipLink'
import { ProjectRoleProvider } from '@/contexts/ProjectRoleContext'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { EyeOff } from 'lucide-react'
import { useT } from '@/lib/useT'
import { appT } from '@/lib/i18n'
import { VerlassenWaechter } from '@/components/layout/Speicherstand'
import { RueckfrageHost } from '@/components/ui/rueckfrage'
import { PapierkorbMelder } from '@/lib/loeschen'

function AppShell() {
  const { projectId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { darkMode } = useProjectStore()
  const [searchVisible, setSearchVisible] = useState(false)
  const { user, justRegistered, clearJustRegistered } = useAuth()
  const [tutorialOpen, setTutorialOpen] = useState(false)

  // Show tutorial exactly once per user, right after registration
  useEffect(() => {
    if (!user) return
    const key = `cutsheet-tutorial-seen-${user.id}`
    if (justRegistered && !localStorage.getItem(key)) {
      setTutorialOpen(true)
    }
  }, [justRegistered, user])

  const handleTutorialClose = () => {
    if (user) localStorage.setItem(`cutsheet-tutorial-seen-${user.id}`, '1')
    setTutorialOpen(false)
    clearJustRegistered()
  }

  // Fetch project to get my_role
  const { data: project, error: projektFehler } = useQuery({
    queryKey: ['project', Number(projectId)],
    queryFn: () => api.projects.get(Number(projectId)),
    enabled: !!projectId,
    // Kein Zugriff und nicht gefunden ändern sich nicht durch Warten
    retry: (n, e: any) => !/Zugriff|nicht gefunden|access|not found/i.test(String(e?.message)) && n < 2,
  })
  // Fremdes oder fehlendes Projekt: Vorher stand ein leeres Dashboard da, als
  // wäre das Projekt nur leer (Testbericht SALZWIND, /projects/999999)
  const keinZugriff = !!projectId && !project && !!projektFehler
  const myRole = (project as any)?.my_role ?? 'read_only'
  const tt = useT()

  // Apply dark mode class
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode)
    document.documentElement.classList.toggle('light', !darkMode)
  }, [darkMode])

  // Global keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // CMD+K or CTRL+K → search
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setSearchVisible(true)
      }
      // ESC handled by dialog
      if (e.key === 'Escape') setSearchVisible(false)

      // Project navigation shortcuts (only when project is open)
      if (projectId && !e.metaKey && !e.ctrlKey && !e.altKey) {
        // Nicht in Feldern, Auswahllisten, Menüs und Dialogen: Dort tippt man
        // Buchstaben, um zu springen - gemessen am 27.10.2026 wechselte "d" in
        // der offenen Rollenauswahl mitten aus der Bearbeitung auf den Drehplan.
        const target = e.target as HTMLElement
        if (target.isContentEditable || target.closest?.(
          'input, textarea, select, [role="listbox"], [role="option"], [role="combobox"], [role="menu"], [role="menuitem"], [role="dialog"], [role="alertdialog"]'
        )) return

        if (e.key === 'd') navigate(`/projects/${projectId}/drehplan`)
        if (e.key === 's') navigate(`/projects/${projectId}/drehbuch`)
        if (e.key === 'b') navigate(`/projects/${projectId}/besetzung`)
        if (e.key === 't') navigate(`/projects/${projectId}/tagesdispo`)
        if (e.key === 'c') navigate(`/projects/${projectId}/stabliste`)
        if (e.key === 'e') navigate(`/projects/${projectId}/equipment`)
        if (e.key === 'l') navigate(`/projects/${projectId}/shotlist`)
        if (e.key === 'm') navigate(`/projects/${projectId}/motive`)
        if (e.key === 'g') navigate(`/projects/${projectId}/budget`)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [projectId, navigate])

  return (
    <ProjectRoleProvider role={myRole}>
      <TooltipProvider delayDuration={300}>
        <SkipLink />
        {/* Rückfrage beim Verlassen einer Seite mit ungespeicherten Änderungen (AP D1) */}
        <VerlassenWaechter />
        {/* Ein Löschmodell (AP D2): Rückgängig nach dem Löschen, Rückfragen der App statt window.confirm */}
        <PapierkorbMelder />
        <RueckfrageHost />
        <div className="flex h-dvh overflow-hidden bg-background">
          <Sidebar />
          <div className="flex flex-col flex-1 min-w-0 overflow-hidden relative">
            <div className="ambient-glow absolute inset-x-0 top-0 h-[420px] pointer-events-none" aria-hidden />
            <TopBar onSearchOpen={() => setSearchVisible(true)} />
            {/* Lesezugriff-Hinweis erst, wenn die Rolle feststeht - vorher stand
                er beim Laden jedes Projekts kurz da, auch für die Leitung
                (gemessen am 31.10.2026 mit verzögerter Antwort) */}
            {projectId && project && myRole === 'read_only' && (
              <div className="flex items-center gap-2 px-4 py-1.5 bg-warning/[0.08] border-b border-warning/20 text-xs text-warning shrink-0">
                <EyeOff className="w-3.5 h-3.5 shrink-0" />
                <span>{tt(appT.readOnlyBanner)}</span>
              </div>
            )}
            <main id="main-content" className="flex-1 overflow-auto relative" role="main">
              <ErrorBoundary key={location.pathname}>
                {/* Seitenwechsel-Animation; h-full, damit Vollhöhen-Seiten wie
                    Drehplan und Moodboard ihre Höhe behalten */}
                <div className="page-enter h-full">
                  {keinZugriff ? (
                    <div className="px-5 py-10 sm:p-10 max-w-xl mx-auto">
                      <h1 className="font-display text-[26px]">{tt(appT.keinZugriffTitel)}</h1>
                      <p className="text-sm text-muted-foreground mt-2">{tt(appT.keinZugriffText)}</p>
                      <button
                        type="button"
                        onClick={() => navigate('/')}
                        className="mt-5 inline-flex items-center rounded-full border border-border px-4 h-9 text-[13px] font-medium hover:bg-muted/50"
                      >
                        {tt(appT.zuDenProjekten)}
                      </button>
                    </div>
                  ) : <Outlet />}
                </div>
              </ErrorBoundary>
            </main>
          </div>
        </div>
        <GlobalSearch open={searchVisible} onClose={() => setSearchVisible(false)} />
        <ShortcutsModal />
        <TutorialModal open={tutorialOpen} onClose={handleTutorialClose} />
        <Einfuehrung />
        {/* Der Toaster hängt in main.tsx - auch öffentliche Seiten brauchen ihn */}
      </TooltipProvider>
    </ProjectRoleProvider>
  )
}

export default function App() {
  return (
    <ProtectedRoute>
      <AppShell />
    </ProtectedRoute>
  )
}
