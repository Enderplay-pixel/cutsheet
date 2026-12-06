import React from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider, MutationCache } from '@tanstack/react-query'
import { toast } from '@/components/ui/use-toast'
import { Toaster } from '@/components/ui/toaster'
import { RouterProvider, createBrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './contexts/AuthContext'
import { initAnalytics } from './lib/analytics'
import { belohnungInstallieren, gespeichert } from './lib/belohnung'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './index.css'
import { starteBeschriftungen } from './lib/beschriftungen'
import { spracheSendenInstallieren } from './lib/spracheSenden'
import { t, appT } from './lib/i18n'
import { useProjectStore } from './store/useProjectStore'

spracheSendenInstallieren()
initAnalytics()
belohnungInstallieren()

// Hell/Dunkel schon vor dem ersten Rendern setzen - sonst zeigen Login
// und öffentliche Seiten (außerhalb der AppShell) immer den Dunkelmodus.
try {
  const saved = JSON.parse(localStorage.getItem('cutsheet-ui') || '{}')?.state?.darkMode
  const dark = typeof saved === 'boolean' ? saved : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true)
  document.documentElement.classList.toggle('dark', dark)
  document.documentElement.classList.toggle('light', !dark)
} catch { /* Speicher gesperrt: Standard aus index.html bleibt */ }

// After a new deployment the browser may have a cached index.html pointing to
// old chunk hashes that no longer exist. Wrap every lazy import so that if
// loading fails (404 on the chunk) the page reloads once to get fresh URLs.
// The returned promise never resolves so React Router never sees the error.
const lazyPage = (factory: () => Promise<any>) => () =>
  factory().catch(() => { window.location.reload(); return new Promise<never>(() => {}) })

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30000, retry: 1 },
  },
  // Auffangnetz für alle Schreibvorgänge.
  //
  // Am 23.09.2026 nachgezählt: 67 von 161 useMutation-Aufrufen hatten kein
  // onError. Schlug ein Speichern fehl, verschwand die Änderung wortlos -
  // der Nutzer glaubte, es sei gespeichert. Hier fällt nichts mehr durch.
  //
  // Wer ein eigenes onError mitbringt, wird übersprungen, sonst stünden
  // zwei Meldungen uebereinander.
  mutationCache: new MutationCache({
    // Jeder gelungene Schreibvorgang bekommt eine kurze Quittung.
    // meta: { stumm: true } schaltet sie für einzelne Mutationen ab.
    onSuccess: (_daten, _variablen, _kontext, mutation) => {
      if (!mutation.meta?.stumm) gespeichert()
      // Jede Eingabe gilt sofort auch auf dem Dashboard (Dashboard-Plan, AP
      // DA7): eine Stelle statt eines Schlüssels in jeder Seite
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
    onError: (fehler, _variablen, _kontext, mutation) => {
      if (mutation.options.onError) return
      const text = fehler instanceof Error ? fehler.message : String(fehler)
      const lang = useProjectStore.getState().language
      toast({
        variant: 'destructive',
        title: t(appT.notSaved, lang),
        description: text || t(appT.notSavedText, lang),
      })
    },
  }),
})

const router = createBrowserRouter([
  {
    path: '/login',
    lazy: lazyPage(() => import('./pages/Login')),
  },
  {
    path: '/forgot-password',
    lazy: lazyPage(() => import('./pages/ForgotPassword')),
  },
  {
    path: '/reset-password/:token',
    lazy: lazyPage(() => import('./pages/ResetPassword')),
  },
  {
    path: '/impressum',
    lazy: lazyPage(() => import('./pages/Impressum')),
  },
  {
    path: '/datenschutz',
    lazy: lazyPage(() => import('./pages/Datenschutz')),
  },
  {
    path: '/dispo/:token',
    lazy: lazyPage(() => import('./pages/PublicDispo')),
  },
  {
    path: '/invite/:token',
    lazy: lazyPage(() => import('./pages/Invite')),
  },
  {
    // Ohne App-Rahmen: Wer hier landet, hat kein Konto und braucht keine
    // Navigation - nur den Text und zwei Knöpfe.
    path: '/vertrag/:token',
    lazy: lazyPage(() => import('./pages/VertragBestaetigen')),
  },
  {
    // Ebenfalls ohne Rahmen: Eine Agentur legt sich kein Konto an, um auf
    // eine Anfrage zu antworten.
    path: '/casting/:token',
    lazy: lazyPage(() => import('./pages/CastingAntwort')),
  },
  {
    // Der Auftraggeber sieht die Fassung, schreibt Anmerkungen und nimmt ab -
    // auch ohne Konto.
    path: '/abnahme/:token',
    lazy: lazyPage(() => import('./pages/AbnahmeAnsicht')),
  },
  {
    path: '/set',
    lazy: lazyPage(() => import('./pages/SetApp')),
  },
  {
    path: '/admin',
    element: <App />,
    children: [{ index: true, lazy: lazyPage(() => import('./pages/AdminPanel')) }],
  },
  {
    path: '/admin/benutzer',
    element: <App />,
    children: [{ index: true, lazy: lazyPage(() => import('./pages/AdminPanel')) }],
  },
  {
    path: '/admin/stats',
    element: <App />,
    children: [{ index: true, lazy: lazyPage(() => import('./pages/AdminStats')) }],
  },
  {
    path: '/',
    element: <App />,
    children: [
      { index: true, lazy: lazyPage(() => import('./pages/ProjectList')) },
      { path: 'settings', lazy: lazyPage(() => import('./pages/Settings')) },
      { path: 'firma', lazy: lazyPage(() => import('./pages/Firma')) },
      { path: 'firma/:companyId', lazy: lazyPage(() => import('./pages/Firma')) },
      { path: 'firma/:companyId/rechnungen', lazy: lazyPage(() => import('./pages/Rechnungen')) },
      { path: 'firma/:companyId/rechnungen/:invoiceId', lazy: lazyPage(() => import('./pages/Rechnungen')) },
      { path: 'firma/:companyId/offene-posten', lazy: lazyPage(() => import('./pages/OffenePosten')) },
      { path: 'firma/:companyId/buchhaltung', lazy: lazyPage(() => import('./pages/Buchhaltung')) },
      { path: 'firma/:companyId/angebote', lazy: lazyPage(() => import('./pages/Angebote')) },
      { path: 'firma/:companyId/angebote/:quoteId', lazy: lazyPage(() => import('./pages/Angebote')) },
      { path: 'firma/:companyId/auswertungen', lazy: lazyPage(() => import('./pages/Auswertungen')) },
      {
        path: 'projects/:projectId',
        children: [
          { index: true, lazy: lazyPage(() => import('./pages/Dashboard')) },
          { path: 'stammdaten', lazy: lazyPage(() => import('./pages/Stammdaten')) },
          { path: 'vertraege', lazy: lazyPage(() => import('./pages/Vertraege')) },
          { path: 'agenturen', lazy: lazyPage(() => import('./pages/Agenturen')) },
          { path: 'reise', lazy: lazyPage(() => import('./pages/Reise')) },
          { path: 'ablage', lazy: lazyPage(() => import('./pages/Dateien')) },
          { path: 'abnahme', lazy: lazyPage(() => import('./pages/Abnahme')) },
          { path: 'abschluss', lazy: lazyPage(() => import('./pages/Abschluss')) },
          { path: 'drehbuch', lazy: lazyPage(() => import('./pages/Drehbuch')) },
          { path: 'besetzung', lazy: lazyPage(() => import('./pages/Besetzung')) },
          { path: 'stabliste', lazy: lazyPage(() => import('./pages/Stabliste')) },
          { path: 'motive', lazy: lazyPage(() => import('./pages/Motive')) },
          { path: 'equipment', lazy: lazyPage(() => import('./pages/Equipment')) },
          { path: 'drehplan', lazy: lazyPage(() => import('./pages/Drehplan')) },
          { path: 'staebchenplan', lazy: lazyPage(() => import('./pages/StaebchenplanNew')) },
          { path: 'shotlist', lazy: lazyPage(() => import('./pages/Shotlist')) },
          { path: 'setplan', lazy: lazyPage(() => import('./pages/Setplan')) },
          { path: 'tagesdispo', lazy: lazyPage(() => import('./pages/Tagesdispo')) },
          { path: 'tagesdispo/:dayId', lazy: lazyPage(() => import('./pages/Tagesdispo')) },
          // Übersicht aller Dispos (AP E7)
          { path: 'dispos', lazy: lazyPage(() => import('./pages/DisposUebersicht')) },
          { path: 'tagesbericht', lazy: lazyPage(() => import('./pages/Tagesbericht')) },
          { path: 'budget', lazy: lazyPage(() => import('./pages/Budget')) },
          { path: 'email', lazy: lazyPage(() => import('./pages/EmailCenter')) },
          { path: 'datenschutz', lazy: lazyPage(() => import('./pages/DatenschutzWerkzeuge')) },
          { path: 'papierkorb', lazy: lazyPage(() => import('./pages/Papierkorb')) },
          { path: 'listen', lazy: lazyPage(() => import('./pages/Listen')) },
          { path: 'kalender', lazy: lazyPage(() => import('./pages/Terminkalender')) },
          { path: 'konfliktradar', lazy: lazyPage(() => import('./pages/Konfliktradar')) },
          { path: 'pinboard', lazy: lazyPage(() => import('./pages/Pinboard')) },
          { path: 'fahrzeuge', lazy: lazyPage(() => import('./pages/Fahrzeuge')) },
          { path: 'komparsen', lazy: lazyPage(() => import('./pages/Komparsen')) },
          { path: 'audit', lazy: lazyPage(() => import('./pages/AuditLog')) },
          { path: 'zeitanalyse', lazy: lazyPage(() => import('./pages/ZeitAnalyse')) },
          { path: 'suche', lazy: lazyPage(() => import('./pages/Suche')) },
          { path: 'screenplay-editor', lazy: lazyPage(() => import('./pages/ScreenplayEditor')) },
          { path: 'creator', lazy: lazyPage(() => import('./pages/CreatorVideos')) },
          { path: 'creator/ideen', lazy: lazyPage(() => import('./pages/CreatorIdeen')) },
          { path: 'creator/kanal', lazy: lazyPage(() => import('./pages/CreatorKanal')) },
          // Bereiche auf Projektebene. Müssen VOR 'creator/:videoId' stehen,
          // sonst frisst der Platzhalter sie als Video-ID.
          { path: 'creator/redaktionsplan', lazy: lazyPage(() => import('./pages/CreatorRedaktionsplan')) },
          { path: 'creator/serien', lazy: lazyPage(() => import('./pages/CreatorSerien')) },
          { path: 'creator/sponsoren', lazy: lazyPage(() => import('./pages/CreatorSponsoren')) },
          { path: 'creator/seo', lazy: lazyPage(() => import('./pages/CreatorSeo')) },
          { path: 'creator/titel', lazy: lazyPage(() => import('./pages/CreatorTitel')) },
          { path: 'creator/rechte', lazy: lazyPage(() => import('./pages/CreatorRechte')) },
          { path: 'creator/clips', lazy: lazyPage(() => import('./pages/CreatorClips')) },
          { path: 'creator/checklisten', lazy: lazyPage(() => import('./pages/CreatorChecklisten')) },
          { path: 'creator/performance', lazy: lazyPage(() => import('./pages/CreatorPerformance')) },
          { path: 'creator/:videoId', lazy: lazyPage(() => import('./pages/CreatorVideo')) },
          { path: 'kontakte', lazy: lazyPage(() => import('./pages/Kontaktliste')) },
          { path: 'vfx', lazy: lazyPage(() => import('./pages/VFX')) },
          { path: 'postplan', lazy: lazyPage(() => import('./pages/Postplan')) },
          { path: 'musikliste', lazy: lazyPage(() => import('./pages/Musikliste')) },
          { path: 'versicherungen', lazy: lazyPage(() => import('./pages/Versicherungen')) },
          { path: 'umweltdaten', lazy: lazyPage(() => import('./pages/Umweltdaten')) },
          { path: 'dood', lazy: lazyPage(() => import('./pages/DOOD')) },
          { path: 'checkin', lazy: lazyPage(() => import('./pages/CheckinBoard')) },
          { path: 'catering', lazy: lazyPage(() => import('./pages/CateringListe')) },
          { path: 'timesheets', lazy: lazyPage(() => import('./pages/Timesheets')) },
          { path: 'continuity', lazy: lazyPage(() => import('./pages/Continuity')) },
          { path: 'moodboard', lazy: lazyPage(() => import('./pages/Moodboard')) },
          { path: 'sperrtage', lazy: lazyPage(() => import('./pages/SperrtageKalender')) },
          { path: 'equipment-kalender', lazy: lazyPage(() => import('./pages/EquipmentKalender')) },
          { path: 'kommentare', lazy: lazyPage(() => import('./pages/SzenenKommentare')) },
          { path: 'aktivitaet', lazy: lazyPage(() => import('./pages/ActivityFeed')) },
          { path: 'kameraberichte', lazy: lazyPage(() => import('./pages/Kameraberichte')) },
          { path: 'aufgaben', lazy: lazyPage(() => import('./pages/Aufgaben')) },
          { path: 'kostenstand', lazy: lazyPage(() => import('./pages/Kostenstand')) },
          { path: 'cashflow', lazy: lazyPage(() => import('./pages/Cashflow')) },
        ],
      },
    ],
  },
  {
    path: '*',
    lazy: lazyPage(() => import('./pages/NichtGefunden')),
  },
])


// Beschriftungen mit ihren Feldern verknüpfen - siehe lib/beschriftungen.ts
starteBeschriftungen()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
        {/* Außerhalb des App-Rahmens, damit auch Vertrag, Casting-Antwort,
            Abnahme, öffentliche Dispo und Set-App ihre Meldungen zeigen -
            gemessen am 31.10.2026: dort erschien keine. */}
        <Toaster />
      </AuthProvider>
    </QueryClientProvider>
  </React.StrictMode>
)
