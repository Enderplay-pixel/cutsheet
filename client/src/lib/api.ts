import { beimVerlassen } from '@/lib/speicherstand'

const API_BASE = '/api'

// Bei Ueberlast antwortet der Server mit 503 und Retry-After. Lesende Anfragen
// und die Anmeldung sind gefahrlos wiederholbar - dort wird bis zu dreimal
// kurz gewartet, statt dem Nutzer sofort einen Fehler zu zeigen. Schreibende
// Anfragen werden nicht still wiederholt.
const WIEDERHOLBAR = (method: string, path: string) =>
  method === 'GET' || method === 'HEAD' || path === '/auth/login'

/** fetch mit Wiederholung bei 503 (nur fuer wiederholbare Anfragen). */
export async function fetchMitWiederholung(url: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase()
  const pfad = url.startsWith(API_BASE) ? url.slice(API_BASE.length) : url
  for (let versuch = 0; ; versuch++) {
    const res = await fetch(url, init)
    if (res.status !== 503 || versuch >= 3 || !WIEDERHOLBAR(method, pfad)) return res
    const sekunden = Number(res.headers.get('Retry-After')) || 1
    // Etwas Streuung, damit nicht alle Clients im selben Takt wiederkommen
    await new Promise(r => setTimeout(r, (sekunden * 1000) * (1 + versuch) * (0.75 + Math.random() * 0.5)))
  }
}

/** Fehlermeldung aus einer Antwort, auch wenn ein Proxy HTML statt JSON liefert. */
export async function antwortLesen(res: Response): Promise<{ data: any; error: string | null }> {
  const json = await res.json().catch(() => null)
  if (res.ok) return { data: json?.data, error: null }
  return {
    // Der Rumpf bleibt erhalten: Manche Fehler tragen Angaben, die der
    // Aufrufer braucht - etwa dass ein zweiter Faktor abgefragt wird.
    data: json?.data ?? null,
    error: json?.error || (res.status >= 500
      ? 'Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.'
      : 'Fehler beim Server-Request'),
  }
}

/**
 * Ein Fehler des Servers mit Status und den Angaben, die er mitschickt.
 *
 * Manche Antworten sind eine Rückfrage, kein Ende: Das Board des
 * Stäbchenplans bekommt auf "Tagesgrenze einfügen" 409 mit `verschiebbar`,
 * auf "Tagesgrenze entfernen" 409 mit `folgen` (AP A2). Vorher warf `req`
 * nur den Text und die Angaben gingen verloren.
 */
export class ApiFehler extends Error {
  status: number
  daten: any
  constructor(meldung: string, status: number, daten: any) {
    super(meldung)
    this.status = status
    this.daten = daten
  }
}

/** Was nach einem Löschen mit Papierkorb gemeldet wird (AP D2). */
export type PapierkorbMeldung = { id: number; projektId: number; titel: string; art: string }
let papierkorbMelder: ((m: PapierkorbMeldung) => void) | null = null
/** Setzt `PapierkorbMelder` in lib/loeschen.tsx - so hängt api.ts nicht an der Oberfläche. */
export function setzePapierkorbMelder(melder: typeof papierkorbMelder) { papierkorbMelder = melder }

/**
 * Kopf `X-Papierkorb-Id` einer Löschantwort lesen und melden. Auch für die
 * Seiten mit eigenem fetch (Moodboard, Stundenzettel, Kontinuität, ...).
 */
export function meldePapierkorb(res: Response) {
  const id = Number(res.headers.get('X-Papierkorb-Id'))
  const projektId = Number(res.headers.get('X-Papierkorb-Projekt'))
  if (!papierkorbMelder || !(id > 0) || !(projektId > 0)) return
  const lies = (k: string) => { try { return decodeURIComponent(res.headers.get(k) ?? '') } catch { return '' } }
  papierkorbMelder({ id, projektId, titel: lies('X-Papierkorb-Titel'), art: lies('X-Papierkorb-Art') })
}

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem('token')
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`

  // Erst die Optionen, dann die Kopfzeilen: andersherum ersetzten eigene
  // `headers` eines Aufrufs die zusammengeführten samt Anmeldung.
  const res = await fetchMitWiederholung(`${API_BASE}${path}`, {
    // Beim Schließen des Tabs nachgereichtes Speichern muss das Entladen
    // überleben (AP D1, lib/speicherstand.ts)
    ...(beimVerlassen() && options?.method && options.method !== 'GET' ? { keepalive: true } : {}),
    ...options,
    headers: { ...headers, ...options?.headers },
  })
  const { data, error } = await antwortLesen(res)
  if (error) throw new ApiFehler(error, res.status, data)
  if (options?.method === 'DELETE') meldePapierkorb(res)
  return data
}

/**
 * Wie `req`, gibt aber den ganzen Umschlag zurück - also auch `meta`.
 *
 * Seitenweise Listen brauchen neben den Zeilen die Gesamtzahl der Treffer.
 * `req` wirft die weg, weil fast alle Routen nur `data` liefern.
 */
async function reqMitMeta<T>(path: string, options?: RequestInit): Promise<{ data: T; meta: any }> {
  const token = localStorage.getItem('token')
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`

  // Erst die Optionen, dann die Kopfzeilen: andersherum ersetzten eigene
  // `headers` eines Aufrufs die zusammengeführten samt Anmeldung.
  const res = await fetchMitWiederholung(`${API_BASE}${path}`, {
    ...options,
    headers: { ...headers, ...options?.headers },
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(json?.error || (res.status >= 500
      ? 'Der Server ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.'
      : 'Fehler beim Server-Request'))
  }
  return { data: json?.data, meta: json?.meta ?? null }
}

// ─── Projects ────────────────────────────────────────────────────────────────
export const api = {
  projects: {
    list: (archived = false) => req<any[]>(`/projects${archived ? '?archived=1' : ''}`),
    get: (id: number) => req<any>(`/projects/${id}`),
    create: (data: any) => req<any>('/projects', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/projects/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    // Nur mit getipptem Titel (AP D2) - der Server prüft ihn
    delete: (id: number, titel: string) => req<any>(`/projects/${id}`, { method: 'DELETE', body: JSON.stringify({ titel }) }),
    duplicate: (id: number) => req<any>(`/projects/${id}/duplicate`, { method: 'POST' }),
    stats: (id: number) => req<any>(`/projects/${id}/stats`),
    updateSettings: (id: number, data: any) => req<any>(`/projects/${id}/settings`, { method: 'PUT', body: JSON.stringify(data) }),
    archive: (id: number, archived: boolean) => req<any>(`/projects/${id}/archive`, { method: 'PATCH', body: JSON.stringify({ archived }) }),
    firmaSetzen: (id: number, companyId: number | null) =>
      req<{ company_id: number | null }>(`/projects/${id}/company`, { method: 'PATCH', body: JSON.stringify({ company_id: companyId }) }),
    auftraggeberSetzen: (id: number, clientId: number | null) =>
      req<{ client_id: number | null }>(`/projects/${id}/client`, { method: 'PATCH', body: JSON.stringify({ client_id: clientId }) }),
    // Geld und Absicherung auf den Stammdaten, nur ab Produktion (AP ST7)
    absicherung: (id: number) => req<any>(`/projects/${id}/absicherung`),
  },

  // ─── Creator-Modus (YouTube / Content) ─────────────────────────────────────
  creator: {
    videos: (projectId: number) => req<any[]>(`/projects/${projectId}/creator/videos`),
    createVideo: (projectId: number, data: any) =>
      req<any>(`/projects/${projectId}/creator/videos`, { method: 'POST', body: JSON.stringify(data) }),
    video: (videoId: number) => req<any>(`/creator/videos/${videoId}`),
    updateVideo: (videoId: number, data: any) =>
      req<any>(`/creator/videos/${videoId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteVideo: (videoId: number) => req<any>(`/creator/videos/${videoId}`, { method: 'DELETE' }),
    createSection: (videoId: number, data: any) =>
      req<any>(`/creator/videos/${videoId}/sections`, { method: 'POST', body: JSON.stringify(data) }),
    updateSection: (sectionId: number, data: any) =>
      req<any>(`/creator/sections/${sectionId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteSection: (sectionId: number) => req<any>(`/creator/sections/${sectionId}`, { method: 'DELETE' }),
    reorderSections: (videoId: number, sections: Array<{ id: number; sort_order: number }>) =>
      req<any>(`/creator/videos/${videoId}/sections/reorder`, { method: 'PUT', body: JSON.stringify({ sections }) }),
    scriptPdfUrl: (videoId: number) => `/api/creator/videos/${videoId}/pdf`,

    // Ideen-Backlog
    ideas: (projectId: number) => req<any[]>(`/projects/${projectId}/creator/ideas`),
    createIdea: (projectId: number, data: any) =>
      req<any>(`/projects/${projectId}/creator/ideas`, { method: 'POST', body: JSON.stringify(data) }),
    updateIdea: (ideaId: number, data: any) =>
      req<any>(`/creator/ideas/${ideaId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteIdea: (ideaId: number) => req<any>(`/creator/ideas/${ideaId}`, { method: 'DELETE' }),
    convertIdea: (ideaId: number) => req<any>(`/creator/ideas/${ideaId}/convert`, { method: 'POST' }),

    // Material und Rechte
    createAsset: (videoId: number, data: any) =>
      req<any>(`/creator/videos/${videoId}/assets`, { method: 'POST', body: JSON.stringify(data) }),
    updateAsset: (assetId: number, data: any) =>
      req<any>(`/creator/assets/${assetId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteAsset: (assetId: number) => req<any>(`/creator/assets/${assetId}`, { method: 'DELETE' }),

    // Auskopplungen
    createClip: (videoId: number, data: any) =>
      req<any>(`/creator/videos/${videoId}/clips`, { method: 'POST', body: JSON.stringify(data) }),
    updateClip: (clipId: number, data: any) =>
      req<any>(`/creator/clips/${clipId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteClip: (clipId: number) => req<any>(`/creator/clips/${clipId}`, { method: 'DELETE' }),

    // Upload-Checkliste
    addChecklistItem: (videoId: number, label: string) =>
      req<any>(`/creator/videos/${videoId}/checklist`, { method: 'POST', body: JSON.stringify({ label }) }),
    updateChecklistItem: (itemId: number, data: any) =>
      req<any>(`/creator/checklist/${itemId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteChecklistItem: (itemId: number) => req<any>(`/creator/checklist/${itemId}`, { method: 'DELETE' }),

    // Kanal-Auswertung und Kalender
    overview: (projectId: number) => req<any>(`/projects/${projectId}/creator/overview`),

    // Bereiche auf Projektebene: Auswertungen über alle Videos hinweg
    redaktionsplan: (projectId: number) => req<any>(`/projects/${projectId}/creator/redaktionsplan`),
    serien: (projectId: number) => req<any>(`/projects/${projectId}/creator/serien`),
    sponsoren: (projectId: number) => req<any>(`/projects/${projectId}/creator/sponsoren`),
    seo: (projectId: number) => req<any>(`/projects/${projectId}/creator/seo`),
    titel: (projectId: number) => req<any>(`/projects/${projectId}/creator/titel`),
    rechte: (projectId: number) => req<any>(`/projects/${projectId}/creator/rechte`),
    clipsUebersicht: (projectId: number) => req<any>(`/projects/${projectId}/creator/clips`),
    checklisten: (projectId: number) => req<any>(`/projects/${projectId}/creator/checklisten`),
    performance: (projectId: number) => req<any>(`/projects/${projectId}/creator/performance`),

    // YouTube-Anbindung
    ytStatus: (projectId: number) => req<any>(`/projects/${projectId}/creator/youtube/status`),
    ytConnect: (projectId: number) => req<any>(`/projects/${projectId}/creator/youtube/connect`),
    ytVideos: (projectId: number) => req<any[]>(`/projects/${projectId}/creator/youtube/videos`),
    ytSync: (projectId: number) => req<any>(`/projects/${projectId}/creator/youtube/sync`, { method: 'POST' }),
    ytDisconnect: (projectId: number) => req<any>(`/projects/${projectId}/creator/youtube`, { method: 'DELETE' }),
    retention: (videoId: number) => req<any>(`/creator/videos/${videoId}/retention`),
    patterns: (projectId: number) => req<any>(`/projects/${projectId}/creator/patterns`),
  },

  // ─── Set-Plan ──────────────────────────────────────────────────────────────
  floorplans: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/floorplans`),
    create: (projectId: number, data: any) =>
      req<any>(`/projects/${projectId}/floorplans`, { method: 'POST', body: JSON.stringify(data) }),
    get: (planId: number) => req<any>(`/floorplans/${planId}`),
    update: (planId: number, data: any) =>
      req<any>(`/floorplans/${planId}`, { method: 'PUT', body: JSON.stringify(data) }),
    remove: (planId: number) => req<any>(`/floorplans/${planId}`, { method: 'DELETE' }),
    addItem: (planId: number, data: any) =>
      req<any>(`/floorplans/${planId}/items`, { method: 'POST', body: JSON.stringify(data) }),
    updateItem: (itemId: number, data: any) =>
      req<any>(`/floorplan-items/${itemId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteItem: (itemId: number) => req<any>(`/floorplan-items/${itemId}`, { method: 'DELETE' }),
    pdfUrl: (planId: number) => `/api/floorplans/${planId}/pdf`,
  },

  // ─── Scenes ────────────────────────────────────────────────────────────────
  scenes: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/scenes`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/scenes`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/scenes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/scenes/${id}`, { method: 'DELETE' }),
    addCharacter: (id: number, data: any) => req<any>(`/scenes/${id}/characters`, { method: 'POST', body: JSON.stringify(data) }),
    removeCharacter: (id: number, charId: number) => req<any>(`/scenes/${id}/characters/${charId}`, { method: 'DELETE' }),
    addInventory: (id: number, data: any) => req<any>(`/scenes/${id}/inventory`, { method: 'POST', body: JSON.stringify(data) }),
    removeInventory: (id: number, itemId: number) => req<any>(`/scenes/${id}/inventory/${itemId}`, { method: 'DELETE' }),
    import: (projectId: number, text: string) => req<{ szenen: any[]; uebersprungen: Array<{ zeile: number; text: string }> }>(`/projects/${projectId}/scenes/import`, { method: 'POST', body: JSON.stringify({ text }) }),
  },

  // ─── Characters & Cast ─────────────────────────────────────────────────────
  characters: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/characters`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/characters`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/characters/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/characters/${id}`, { method: 'DELETE' }),
  },

  cast: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/cast`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/cast`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/cast/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/cast/${id}`, { method: 'DELETE' }),
  },

  // ─── Crew ──────────────────────────────────────────────────────────────────
  crew: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/crew`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/crew`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/crew/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/crew/${id}`, { method: 'DELETE' }),
  },

  // ─── Locations ─────────────────────────────────────────────────────────────
  locations: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/locations`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/locations`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/locations/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/locations/${id}`, { method: 'DELETE' }),
    // Sets unter dem Motiv (AP C3)
    setAnlegen: (locationId: number, data: { name: string; notes?: string }) => req<any>(`/locations/${locationId}/sets`, { method: 'POST', body: JSON.stringify(data) }),
    setAendern: (setId: number, data: { name?: string; notes?: string }) => req<any>(`/location-sets/${setId}`, { method: 'PUT', body: JSON.stringify(data) }),
    setLoeschen: (setId: number) => req<any>(`/location-sets/${setId}`, { method: 'DELETE' }),
  },

  // ─── Drehgenehmigungen am Motiv (AP C3) ────────────────────────────────────
  genehmigungen: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/genehmigungen`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/genehmigungen`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/genehmigungen/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/genehmigungen/${id}`, { method: 'DELETE' }),
  },

  // ─── Drehplan ──────────────────────────────────────────────────────────────
  drehplan: {
    listDays: (projectId: number) => req<any[]>(`/projects/${projectId}/shoot-days`),
    createDay: (projectId: number, data: any) => req<any>(`/projects/${projectId}/shoot-days`, { method: 'POST', body: JSON.stringify(data) }),
    createDaysBatch: (projectId: number, dates: string[], unitId?: number) => req<any[]>(`/projects/${projectId}/shoot-days/batch`, { method: 'POST', body: JSON.stringify({ dates, ...(unitId ? { unit_id: unitId } : {}) }) }),
    updateDay: (id: number, data: any) => req<any>(`/shoot-days/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    // Mit Dispo, Tagesbericht oder Check-ins erst nach Rückfrage: 409 mit `folgen` (AP D2)
    deleteDay: (id: number, bestaetigt = false) => req<any>(`/shoot-days/${id}${bestaetigt ? '?bestaetigt=1' : ''}`, { method: 'DELETE' }),
    addScene: (dayId: number, data: any) => req<any>(`/shoot-days/${dayId}/scenes`, { method: 'POST', body: JSON.stringify(data) }),
    removeScene: (dayId: number, sceneId: number) => req<any>(`/shoot-days/${dayId}/scenes/${sceneId}`, { method: 'DELETE' }),
    reorderScenes: (dayId: number, order: any[]) => req<any>(`/shoot-days/${dayId}/scenes/reorder`, { method: 'PUT', body: JSON.stringify({ order }) }),
    listVersions: (projectId: number) => req<any[]>(`/projects/${projectId}/drehplan/versions`),
    snapshot: (projectId: number, name?: string) => req<any>(`/projects/${projectId}/drehplan/snapshot`, { method: 'POST', body: JSON.stringify({ name }) }),
    restore: (projectId: number, versionId: number) => req<any[]>(`/projects/${projectId}/drehplan/restore/${versionId}`, { method: 'POST' }),
    deleteVersion: (versionId: number) => req<any>(`/drehplan-versions/${versionId}`, { method: 'DELETE' }),
    // Board des Stäbchenplans (AP A2)
    verschieben: (projectId: number, data: { szenen: number[]; zielTag: number | null; vor: { art: 'szene' | 'banner'; id: number } | null; vonTag?: number }) =>
      req<any>(`/projects/${projectId}/drehplan/verschieben`, { method: 'POST', body: JSON.stringify(data) }),
    // Szene teilen, Anteil ändern, Tage tauschen, Tagesarten (AP E6)
    teilen: (projectId: number, data: { szene: number; vonTag: number; zielTag: number; achtel: number }) =>
      req<any>(`/projects/${projectId}/drehplan/teilen`, { method: 'POST', body: JSON.stringify(data) }),
    teilAendern: (projectId: number, data: { szene: number; tag: number; achtel: number | null }) =>
      req<any>(`/projects/${projectId}/drehplan/teil`, { method: 'PUT', body: JSON.stringify(data) }),
    tauschen: (projectId: number, a: number, b: number, bestaetigt = false) =>
      req<any>(`/projects/${projectId}/drehplan/tauschen${bestaetigt ? '?bestaetigt=1' : ''}`, { method: 'POST', body: JSON.stringify({ a, b }) }),
    tagesarten: (projectId: number) => req<any>(`/projects/${projectId}/drehplan/tagesarten`),
    tagesgrenzeEinfuegen: (projectId: number, nachSzene: number, folgetageVerschieben = false) =>
      req<any>(`/projects/${projectId}/drehplan/tagesgrenze`, { method: 'POST', body: JSON.stringify({ nachSzene, folgetageVerschieben }) }),
    tagesgrenzeEntfernen: (projectId: number, dayId: number, bestaetigt = false) =>
      req<any>(`/projects/${projectId}/drehplan/tagesgrenze/${dayId}${bestaetigt ? '?bestaetigt=1' : ''}`, { method: 'DELETE' }),
    einteilen: (projectId: number, data: { nach: 'achtel' | 'minuten'; hoechstens: number; start: string; nurZeigen: boolean; szenen?: number[]; unit_id?: number }) =>
      req<any>(`/projects/${projectId}/drehplan/einteilen`, { method: 'POST', body: JSON.stringify(data) }),
    arbeitstage: (projectId: number, von: string, bis: string, wochenenden: boolean) =>
      req<string[]>(`/projects/${projectId}/drehplan/arbeitstage?von=${von}&bis=${bis}${wochenenden ? '&wochenenden=1' : ''}`),
    bannerAnlegen: (dayId: number, data: { text: string; minutes: number }) =>
      req<any>(`/shoot-days/${dayId}/banner`, { method: 'POST', body: JSON.stringify(data) }),
    bannerAendern: (id: number, data: { text?: string; minutes?: number; shoot_day_id?: number; vor?: { art: 'szene' | 'banner'; id: number } | null }) =>
      req<any>(`/shoot-day-banners/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    bannerLoeschen: (id: number) => req<any>(`/shoot-day-banners/${id}`, { method: 'DELETE' }),
  },

  // ─── Call Sheets ───────────────────────────────────────────────────────────
  callSheets: {
    get: (dayId: number) => req<any>(`/shoot-days/${dayId}/call-sheet`),
    createOrUpdate: (dayId: number, data: any) => req<any>(`/shoot-days/${dayId}/call-sheet`, { method: 'POST', body: JSON.stringify(data) }),
    updateEntries: (id: number, entries: any[]) => req<any>(`/call-sheets/${id}/entries`, { method: 'PUT', body: JSON.stringify({ entries }) }),
    addEntry: (id: number, data: { person_type: string; person_id: number; call_time?: number }) => req<any>(`/call-sheets/${id}/entries/add`, { method: 'POST', body: JSON.stringify(data) }),
    deleteEntry: (sheetId: number, entryId: number) => req<any>(`/call-sheets/${sheetId}/entries/${entryId}`, { method: 'DELETE' }),
    shiftTimes: (id: number, minutes: number) => req<any>(`/call-sheets/${id}/shift-times`, { method: 'POST', body: JSON.stringify({ minutes }) }),
    /** Persönlicher Bestätigungslink einer Person, ohne Versand (AP C4). */
    link: (entryId: number) => req<{ token: string; pfad: string }>(`/call-sheet-entries/${entryId}/link`, { method: 'POST' }),
    // Fahrdispo, Vorschau beim Verschieben, Zeitplan, Übersicht (AP E7)
    fahrtNeu: (id: number, data: any) => req<any>(`/call-sheets/${id}/rides`, { method: 'POST', body: JSON.stringify(data) }),
    fahrtAendern: (rideId: number, data: any) => req<any>(`/call-sheet-rides/${rideId}`, { method: 'PUT', body: JSON.stringify(data) }),
    fahrtLoeschen: (rideId: number) => req<any>(`/call-sheet-rides/${rideId}`, { method: 'DELETE' }),
    fahrtenVorschlagen: (id: number) => req<any>(`/call-sheets/${id}/rides/vorschlag`, { method: 'POST' }),
    zeitenVorschau: (id: number, minuten: number) =>
      req<{ anzahl: number; general_call: { alt: number; neu: number } | null; minuten: number }>(`/call-sheets/${id}/zeiten-verschieben`, { method: 'POST', body: JSON.stringify({ minuten, nurZeigen: true }) }),
    zeitplanSetzen: (dayId: number, sceneId: number, beginn: number | null) =>
      req<any>(`/shoot-days/${dayId}/zeitplan`, { method: 'PUT', body: JSON.stringify({ scene_id: sceneId, beginn }) }),
    uebersicht: (projectId: number) => req<any[]>(`/projects/${projectId}/dispos`),
  },

  // ─── Daily Reports ─────────────────────────────────────────────────────────
  dailyReports: {
    get: (dayId: number) => req<any>(`/shoot-days/${dayId}/daily-report`),
    createOrUpdate: (dayId: number, data: any) => req<any>(`/shoot-days/${dayId}/daily-report`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/daily-reports/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  },

  // ─── Shots ─────────────────────────────────────────────────────────────────
  shots: {
    list: (projectId: number, params?: { sceneId?: number; shootDayId?: number }) => {
      const qs = new URLSearchParams()
      if (params?.sceneId) qs.set('sceneId', String(params.sceneId))
      if (params?.shootDayId) qs.set('shootDayId', String(params.shootDayId))
      return req<any[]>(`/projects/${projectId}/shots?${qs}`)
    },
    create: (sceneId: number, data: any) => req<any>(`/scenes/${sceneId}/shots`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/shots/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/shots/${id}`, { method: 'DELETE' }),
    toggleDone: (id: number) => req<any>(`/shots/${id}/done`, { method: 'PATCH' }),
  },

  // ─── Budget ────────────────────────────────────────────────────────────────
  budget: {
    listVersions: (projectId: number) => req<any[]>(`/projects/${projectId}/budget-versions`),
    createVersion: (projectId: number, data: any) => req<any>(`/projects/${projectId}/budget-versions`, { method: 'POST', body: JSON.stringify(data) }),
    listLines: (versionId: number) => req<any[]>(`/budget-versions/${versionId}/lines`),
    createLine: (versionId: number, data: any) => req<any>(`/budget-versions/${versionId}/lines`, { method: 'POST', body: JSON.stringify(data) }),
    updateLine: (id: number, data: any) => req<any>(`/budget-lines/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteLine: (id: number) => req<any>(`/budget-lines/${id}`, { method: 'DELETE' }),
    // Kosten aus Besetzung, Stab, Equipment und Versicherungen uebernehmen.
    // nurZeigen liefert nur die Vorschau und aendert nichts.
    kostenUebernehmen: (versionId: number, nurZeigen = false) =>
      req<any>(`/budget-versions/${versionId}/kosten-uebernehmen`,
        { method: 'POST', body: JSON.stringify({ nurZeigen }) }),
    // FFA-Schema (AP B1): Sätze des Rechenwerks, Umstellen, Auswertung, CSV
    updateVersion: (versionId: number, data: any) => req<any>(`/budget-versions/${versionId}`, { method: 'PUT', body: JSON.stringify(data) }),
    umstellen: (versionId: number, data: { schema: 'ffa' | 'frei'; zuordnung?: Record<string, number> }) =>
      req<any>(`/budget-versions/${versionId}/schema`, { method: 'POST', body: JSON.stringify(data) }),
    auswertung: (versionId: number) => req<any>(`/budget-versions/${versionId}/auswertung`),
    csv: (versionId: number) => `/api/budget-versions/${versionId}/export.csv`,
    // Endstand und Vergleich (AP E1)
    prognose: (lineId: number, data: { rest_cents?: number | null; abgeschlossen?: boolean }) =>
      req<any>(`/budget-lines/${lineId}/prognose`, { method: 'PUT', body: JSON.stringify(data) }),
    kopie: (versionId: number, name?: string) => req<any>(`/budget-versions/${versionId}/kopie`, { method: 'POST', body: JSON.stringify({ name }) }),
    vergleich: (projectId: number, a: number, b: number) => req<any>(`/projects/${projectId}/budget-versions/vergleich?a=${a}&b=${b}`),
    vergleichCsv: (projectId: number, a: number, b: number) => `/api/projects/${projectId}/budget-versions/vergleich?a=${a}&b=${b}&format=csv`,
    vergleichPdf: (projectId: number, a: number, b: number) => `/api/projects/${projectId}/pdf/kalkulation-vergleich?a=${a}&b=${b}`,
    /** Anteile einer Zeile an Regionen ersetzen (AP E3). */
    zeilenRegionen: (lineId: number, anteile: Array<{ region_id: number; share_bp: number }>) =>
      req<any>(`/budget-lines/${lineId}/regionen`, { method: 'PUT', body: JSON.stringify({ anteile }) }),
    /** Zeitraum mehrerer Zeilen auf eine Phase setzen (AP E2) - bisher nur die Drehzeit. */
    zeitraum: (versionId: number, ids: number[]) =>
      req<{ geaendert: number; von: string; bis: string }>(`/budget-versions/${versionId}/zeitraum`, { method: 'POST', body: JSON.stringify({ ids, phase: 'drehzeit' }) }),
  },

  financing: {
    listVersions: (projectId: number) => req<any[]>(`/projects/${projectId}/financing-versions`),
    createVersion: (projectId: number, data: any) => req<any>(`/projects/${projectId}/financing-versions`, { method: 'POST', body: JSON.stringify(data) }),
    listEntries: (versionId: number) => req<any[]>(`/financing-versions/${versionId}/entries`),
    createEntry: (versionId: number, data: any) => req<any>(`/financing-versions/${versionId}/entries`, { method: 'POST', body: JSON.stringify(data) }),
    updateEntry: (id: number, data: any) => req<any>(`/financing-entries/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteEntry: (id: number) => req<any>(`/financing-entries/${id}`, { method: 'DELETE' }),
    // Stand des Plans und Raten je Geldgeber (AP B2)
    stand: (versionId: number) => req<any>(`/financing-versions/${versionId}/stand`),
    createRate: (entryId: number, data: any) => req<any>(`/financing-entries/${entryId}/raten`, { method: 'POST', body: JSON.stringify(data) }),
    updateRate: (id: number, data: any) => req<any>(`/financing-raten/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteRate: (id: number) => req<any>(`/financing-raten/${id}`, { method: 'DELETE' }),
  },

  // ─── Equipment ─────────────────────────────────────────────────────────────
  equipment: {
    listLists: (projectId: number) => req<any[]>(`/projects/${projectId}/equipment-lists`),
    createList: (projectId: number, data: any) => req<any>(`/projects/${projectId}/equipment-lists`, { method: 'POST', body: JSON.stringify(data) }),
    listItems: (listId: number) => req<any[]>(`/equipment-lists/${listId}/items`),
    createItem: (listId: number, data: any) => req<any>(`/equipment-lists/${listId}/items`, { method: 'POST', body: JSON.stringify(data) }),
    updateItem: (id: number, data: any) => req<any>(`/equipment-items/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteItem: (id: number) => req<any>(`/equipment-items/${id}`, { method: 'DELETE' }),
  },

  // ─── Search ────────────────────────────────────────────────────────────────
  search: (projectId: number, q: string) => req<any[]>(`/projects/${projectId}/search?q=${encodeURIComponent(q)}`),

  // ─── Conflicts ─────────────────────────────────────────────────────────────
  conflicts: (projectId: number) => req<any[]>(`/projects/${projectId}/conflicts`),
  // Alle Kacheln des Film-Dashboards in einer Antwort (Dashboard-Plan, AP DA5 und DA7)
  dashboard: (projectId: number) => req<any>(`/projects/${projectId}/dashboard`),
  // Kachel Geld, nur für die Produktion (403 für alle anderen)
  dashboardGeld: (projectId: number) => req<any>(`/projects/${projectId}/dashboard/geld`),

  // ─── PDF Downloads ─────────────────────────────────────────────────────────
  pdf: {
    drehplan:       (projectId: number) => `/api/projects/${projectId}/pdf/drehplan`,
    tagesdispo:     (dayId: number)     => `/api/shoot-days/${dayId}/pdf/tagesdispo`,
    // Requisiten-, Kostüm-, Maskenliste nach Erzähltag (AP E5)
    breakdown:      (projectId: number, liste: 'requisite' | 'kostuem' | 'maske') => `/api/projects/${projectId}/pdf/breakdown/${liste}`,
    tagesbericht:   (dayId: number)     => `/api/shoot-days/${dayId}/pdf/tagesbericht`,
    stabliste:      (projectId: number) => `/api/projects/${projectId}/pdf/stabliste`,
    besetzung:      (projectId: number) => `/api/projects/${projectId}/pdf/besetzungsliste`,
    motivliste:     (projectId: number) => `/api/projects/${projectId}/pdf/motivliste`,
    kalkulation:    (projectId: number, versionId: number) => `/api/projects/${projectId}/pdf/kalkulation/${versionId}`,
    equipment:      (projectId: number) => `/api/projects/${projectId}/pdf/equipment`,
    // nach='drehtag' buendelt fuer den Set-Gebrauch, sonst nach Szene fuer die Auflösung
    shotlist:       (projectId: number, nach?: 'szene' | 'drehtag') =>
      `/api/projects/${projectId}/pdf/shotlist${nach === 'drehtag' ? '?nach=drehtag' : ''}`,
    screenplay:          (projectId: number) => `/api/projects/${projectId}/pdf/screenplay`,
    screenplayWithNotes: (projectId: number) => `/api/projects/${projectId}/pdf/screenplay?notes=1`,
  },

  // ─── Invites & Members ────────────────────────────────────────────────────
  invites: {
    list:   (projectId: number)                    => req<any[]>(`/projects/${projectId}/invites`),
    create: (projectId: number, data: { role: string; label?: string; email?: string }) =>
                                                      req<any>(`/projects/${projectId}/invites`, { method: 'POST', body: JSON.stringify(data) }),
    delete: (projectId: number, inviteId: number)  => req<any>(`/projects/${projectId}/invites/${inviteId}`, { method: 'DELETE' }),
    resend: (projectId: number, inviteId: number)  => req<any>(`/projects/${projectId}/invites/${inviteId}/resend`, { method: 'POST' }),
    getByToken: (token: string)                    => req<any>(`/invites/${token}`),
    accept: (token: string)                        => req<any>(`/invites/${token}/accept`, { method: 'POST' }),
  },
  members: {
    list:       (projectId: number)                         => req<any[]>(`/projects/${projectId}/members`),
    updateRole: (projectId: number, userId: number, role: string) =>
                                                               req<any>(`/projects/${projectId}/members/${userId}/role`, { method: 'PUT', body: JSON.stringify({ role }) }),
    remove:     (projectId: number, userId: number)         => req<any>(`/projects/${projectId}/members/${userId}`, { method: 'DELETE' }),
  },

  // ─── Calendar ──────────────────────────────────────────────────────────────
  calendar: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/events`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/events`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/events/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/events/${id}`, { method: 'DELETE' }),
    holidays: (projectId: number, year: number, state?: string) => {
      const qs = new URLSearchParams({ year: String(year) })
      if (state) qs.set('state', state)
      return req<any[]>(`/projects/${projectId}/holidays?${qs}`)
    },
  },

  // ─── Budget Alerts ─────────────────────────────────────────────────────────
  budgetAlerts: {
    get: (projectId: number) => req<any>(`/projects/${projectId}/budget-alerts`),
    update: (projectId: number, data: any) => req<any>(`/projects/${projectId}/budget-alerts`, { method: 'PUT', body: JSON.stringify(data) }),
  },

  // ─── Time Analysis ─────────────────────────────────────────────────────────
  timeAnalysis: (projectId: number) => req<any[]>(`/projects/${projectId}/time-analysis`),

  // ─── Auth ──────────────────────────────────────────────────────────────────
  auth: {
    login: (email: string, password: string, code?: string) => req<{ token: string; user: any }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password, code }) }),
    register: (email: string, password: string, name: string) => req<{ token: string; user: any }>('/auth/register', { method: 'POST', body: JSON.stringify({ email, password, name }) }),
    me: () => req<any>('/auth/me'),
    updateMe: (data: { name?: string }) => req<any>('/auth/me', { method: 'PUT', body: JSON.stringify(data) }),
    changePassword: (data: { current_password: string; new_password: string }) =>
      req<any>('/auth/me/password', { method: 'PUT', body: JSON.stringify(data) }),
    users: () => req<any[]>('/auth/users'),
    updateRole: (id: number, role: string) => req<any>(`/auth/users/${id}/role`, { method: 'PUT', body: JSON.stringify({ role }) }),
    deleteUser: (id: number) => req<void>(`/auth/users/${id}`, { method: 'DELETE' }),
  },

  // ─── Sticky Notes ──────────────────────────────────────────────────────────
  stickyNotes: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/sticky-notes`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/sticky-notes`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/sticky-notes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<void>(`/projects/${projectId}/sticky-notes/${id}`, { method: 'DELETE' }),
  },

  // ─── Vehicles ──────────────────────────────────────────────────────────────
  vehicles: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/vehicles`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/vehicles`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/vehicles/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<void>(`/projects/${projectId}/vehicles/${id}`, { method: 'DELETE' }),
  },

  // ─── Extras / Komparsen ────────────────────────────────────────────────────
  extras: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/extras`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/extras`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/extras/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<void>(`/projects/${projectId}/extras/${id}`, { method: 'DELETE' }),
    // Mit Kopfzahl je Tag für Gruppen (AP C1): [{ tag, anzahl }]
    setDrehtage: (projectId: number, id: number, drehtage: Array<number | { tag: number; anzahl: number }>) => req<any>(`/projects/${projectId}/extras/${id}/drehtage`, { method: 'PUT', body: JSON.stringify({ drehtage }) }),
    /** Schnell erfassen: je Name eine Person (AP C1) */
    mehrere: (projectId: number, data: { namen: string[]; tariff_group?: string; agency?: string; agency_id?: number | null }) => req<any[]>(`/projects/${projectId}/extras/mehrere`, { method: 'POST', body: JSON.stringify(data) }),
  },

  // ─── Camera Presets ────────────────────────────────────────────────────────
  cameraPresets: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/camera-presets`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/camera-presets`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/camera-presets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<void>(`/projects/${projectId}/camera-presets/${id}`, { method: 'DELETE' }),
  },

  // ─── Screenplay ────────────────────────────────────────────────────────────
  screenplay: {
    full: (projectId: number) => req<any[]>(`/projects/${projectId}/screenplay`),
    blocks: (sceneId: number) => req<any[]>(`/scenes/${sceneId}/blocks`),
    createBlock: (sceneId: number, data: any) => req<any>(`/scenes/${sceneId}/blocks`, { method: 'POST', body: JSON.stringify(data) }),
    updateBlock: (blockId: number, data: any) => req<any>(`/blocks/${blockId}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteBlock: (blockId: number) => req<void>(`/blocks/${blockId}`, { method: 'DELETE' }),
    reorder: (sceneId: number, blocks: any[]) => req<void>(`/scenes/${sceneId}/blocks/reorder`, { method: 'PUT', body: JSON.stringify({ blocks }) }),
    // modus: ohne Szenen im Projekt keiner; sonst 'fassung' (AP A3) oder 'anhaengen'
    importFdx: (projectId: number, xml: string, filename: string, optionen: { modus?: 'anhaengen' | 'fassung'; nurZeigen?: boolean; farbe?: string } = {}) =>
      req<any>(`/projects/${projectId}/fdx-import`, { method: 'POST', body: JSON.stringify({ xml, filename, ...optionen }) }),
    sperren: (projectId: number) => req<any>(`/projects/${projectId}/drehbuch/sperren`, { method: 'POST' }),
    entsperren: (projectId: number) => req<any>(`/projects/${projectId}/drehbuch/entsperren`, { method: 'POST' }),
    fassungen: (projectId: number) => req<any[]>(`/projects/${projectId}/drehbuch/fassungen`),
    vergleich: (projectId: number, revisionId: number, sceneId: number) =>
      req<any>(`/projects/${projectId}/drehbuch/fassungen/${revisionId}/szenen/${sceneId}`),
  },

  // ─── Backup ────────────────────────────────────────────────────────────────
  backup: {
    export: (projectId: number) => `/api/projects/${projectId}/backup`,
    import: (data: any) => req<any>('/projects/import', { method: 'POST', body: JSON.stringify(data) }),
  },

  // ─── Audit Log ─────────────────────────────────────────────────────────────
  audit: {
    /** `abfrage` enthält Filter, Seitengrenze und Sprung - siehe AuditLog.tsx. */
    list: (projectId: number, abfrage = '') =>
      reqMitMeta<any[]>(`/projects/${projectId}/audit${abfrage}`),
    werte: (projectId: number) => req<any>(`/projects/${projectId}/audit/werte`),
    csvUrl: (projectId: number, abfrage = '') =>
      `/api/projects/${projectId}/audit/export.csv${abfrage}`,
  },

  // ─── VFX ───────────────────────────────────────────────────────────────────
  vfx: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/vfx`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/vfx`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/vfx/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<any>(`/projects/${projectId}/vfx/${id}`, { method: 'DELETE' }),
  },

  // ─── Post Plan ─────────────────────────────────────────────────────────────
  postplan: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/post-phases`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/post-phases`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/post-phases/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<any>(`/projects/${projectId}/post-phases/${id}`, { method: 'DELETE' }),
  },

  // ─── Music Cues ────────────────────────────────────────────────────────────
  musicCues: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/music-cues`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/music-cues`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/music-cues/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<any>(`/projects/${projectId}/music-cues/${id}`, { method: 'DELETE' }),
  },

  // ─── Insurances ────────────────────────────────────────────────────────────
  insurances: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/insurances`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/insurances`, { method: 'POST', body: JSON.stringify(data) }),
    update: (projectId: number, id: number, data: any) => req<any>(`/projects/${projectId}/insurances/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (projectId: number, id: number) => req<any>(`/projects/${projectId}/insurances/${id}`, { method: 'DELETE' }),
  },

  // ─── Check-in (A1) ─────────────────────────────────────────────────────────
  checkin: {
    checkin: (entryId: number, checkedIn = true) =>
      req<any>(`/call-sheet-entries/${entryId}/checkin`, { method: 'POST', body: JSON.stringify({ checked_in: checkedIn }) }),
    status: (callSheetId: number) => req<any[]>(`/call-sheets/${callSheetId}/checkin-status`),
  },

  // ─── Timesheets (A2) ───────────────────────────────────────────────────────
  timesheets: {
    list: (dayId: number) => req<any[]>(`/shoot-days/${dayId}/timesheets`),
    create: (dayId: number, data: any) => req<any>(`/shoot-days/${dayId}/timesheets`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/timesheets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/timesheets/${id}`, { method: 'DELETE' }),
    exportCsv: (projectId: number) => `/api/projects/${projectId}/timesheets/export.csv`,
  },

  // ─── Catering (A4) ─────────────────────────────────────────────────────────
  catering: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/catering-preferences`),
    upsert: (projectId: number, data: any) => req<any>(`/projects/${projectId}/catering-preferences`, { method: 'POST', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/catering-preferences/${id}`, { method: 'DELETE' }),
    dayList: (dayId: number) => req<any>(`/shoot-days/${dayId}/catering-list`),
  },

  // ─── Continuity (A5) ───────────────────────────────────────────────────────
  continuity: {
    list: (projectId: number, params?: { scene_id?: number; cast_id?: number; category?: string }) => {
      const qs = new URLSearchParams()
      if (params?.scene_id) qs.set('scene_id', String(params.scene_id))
      if (params?.cast_id) qs.set('cast_id', String(params.cast_id))
      if (params?.category) qs.set('category', params.category)
      return req<any[]>(`/projects/${projectId}/continuity?${qs}`)
    },
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/continuity`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/continuity/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/continuity/${id}`, { method: 'DELETE' }),
  },

  // ─── DOOD Report (B1) ──────────────────────────────────────────────────────
  dood: {
    report: (projectId: number) => req<any>(`/projects/${projectId}/dood-report`),
  },

  // ─── Sun Calculator (B5) ───────────────────────────────────────────────────
  sun: {
    get: (locationId: number, date: string) => req<any>(`/locations/${locationId}/sun?date=${date}`),
  },

  // ─── Wettervorhersage eines Drehtags (AP DA10, vom Server geholt) ─────────
  wetter: {
    tag: (dayId: number) => req<any>(`/shoot-days/${dayId}/wetter`),
  },

  // ─── Location Release (B3) ─────────────────────────────────────────────────
  locationRelease: {
    get: (locationId: number) => req<any>(`/locations/${locationId}/release`),
    save: (locationId: number, data: any) => req<any>(`/locations/${locationId}/release`, { method: 'POST', body: JSON.stringify(data) }),
    sign: (locationId: number, data: any) => req<any>(`/locations/${locationId}/release/sign`, { method: 'PATCH', body: JSON.stringify(data) }),
    pdf: (locationId: number) => `/api/locations/${locationId}/release/pdf`,
  },

  // ─── AI Breakdown (B2) ─────────────────────────────────────────────────────
  aiBreakdown: {
    analyze: (sceneId: number) => req<any>(`/scenes/${sceneId}/ai-breakdown`, { method: 'POST' }),
  },

  // ─── AI Scheduling (B4) ────────────────────────────────────────────────────
  aiScheduling: {
    optimize: (projectId: number) => req<any>(`/projects/${projectId}/drehplan/ai-optimize`, { method: 'POST' }),
    verfuegbar: (projectId: number) => req<{ verfuegbar: boolean }>(`/projects/${projectId}/ki`),
  },

  // ─── Email (C1) ────────────────────────────────────────────────────────────
  emailSend: {
    send: (projectId: number, data: any) => req<any>(`/projects/${projectId}/email/send`, { method: 'POST', body: JSON.stringify(data) }),
    status: (projectId: number) => req<any>(`/projects/${projectId}/email/status`),
    test: (projectId: number) => req<any>(`/projects/${projectId}/email/test`, { method: 'POST' }),

    // Vorlagen
    templates: (projectId: number) => req<any[]>(`/projects/${projectId}/email/templates`),
    createTemplate: (projectId: number, data: any) =>
      req<any>(`/projects/${projectId}/email/templates`, { method: 'POST', body: JSON.stringify(data) }),
    updateTemplate: (projectId: number, id: number, data: any) =>
      req<any>(`/projects/${projectId}/email/templates/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteTemplate: (projectId: number, id: number) =>
      req<any>(`/projects/${projectId}/email/templates/${id}`, { method: 'DELETE' }),
    previewTemplate: (projectId: number, id: number, werte?: Record<string, string>) =>
      req<any>(`/projects/${projectId}/email/templates/${id}/preview`, { method: 'POST', body: JSON.stringify({ werte }) }),

    // Verteiler
    groups: (projectId: number) => req<any[]>(`/projects/${projectId}/email/groups`),
    createGroup: (projectId: number, data: any) =>
      req<any>(`/projects/${projectId}/email/groups`, { method: 'POST', body: JSON.stringify(data) }),
    deleteGroup: (projectId: number, id: number) =>
      req<any>(`/projects/${projectId}/email/groups/${id}`, { method: 'DELETE' }),
    groupRecipients: (projectId: number, id: number) =>
      req<any[]>(`/projects/${projectId}/email/groups/${id}/recipients`),

    // Postausgang
    outbox: (projectId: number, status?: string) =>
      req<{ mails: any[]; nach_status: any[] }>(`/projects/${projectId}/email/outbox${status ? `?status=${status}` : ''}`),
    retry: (projectId: number, id: number) =>
      req<any>(`/projects/${projectId}/email/outbox/${id}/retry`, { method: 'POST' }),
    withdraw: (projectId: number, id: number) =>
      req<any>(`/projects/${projectId}/email/outbox/${id}`, { method: 'DELETE' }),

    // Absender und Signatur
    identity: (projectId: number) => req<any>(`/projects/${projectId}/email/identity`),
    saveIdentity: (projectId: number, data: any) =>
      req<any>(`/projects/${projectId}/email/identity`, { method: 'PUT', body: JSON.stringify(data) }),
  },

  // ─── Push Notifications (C2) ───────────────────────────────────────────────
  push: {
    subscribe: (data: any) => req<any>('/push/subscribe', { method: 'POST', body: JSON.stringify(data) }),
    unsubscribe: (data: any) => req<any>('/push/unsubscribe', { method: 'POST', body: JSON.stringify(data) }),
    vapidKey: () => req<any>('/push/vapid-public-key'),
  },


  // ─── iCal (C4) ─────────────────────────────────────────────────────────────
  ical: {
    export: (projectId: number, from?: string, to?: string) => {
      const qs = new URLSearchParams()
      if (from) qs.set('from', from)
      if (to) qs.set('to', to)
      return `/api/projects/${projectId}/calendar/export.ics?${qs}`
    },
    // Abo mit eigener Adresse (AU4b): `pfad` gibt es nur in der Antwort auf das Anlegen
    abo: (projectId: number) => req<{ aktiv: boolean; angelegt_am: string | null }>(`/projects/${projectId}/kalender-abo`),
    aboAnlegen: (projectId: number) =>
      req<{ aktiv: true; angelegt_am: string; pfad: string }>(`/projects/${projectId}/kalender-abo`, { method: 'POST' }),
    aboBeenden: (projectId: number) => req<{ aktiv: false; angelegt_am: null }>(`/projects/${projectId}/kalender-abo`, { method: 'DELETE' }),
  },

  // ─── Camera Reports (D1) ───────────────────────────────────────────────────
  cameraReports: {
    list: (dayId: number) => req<any[]>(`/shoot-days/${dayId}/camera-reports`),
    create: (dayId: number, data: any) => req<any>(`/shoot-days/${dayId}/camera-reports`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/camera-reports/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/camera-reports/${id}`, { method: 'DELETE' }),
    addTake: (reportId: number, data: any) => req<any>(`/camera-reports/${reportId}/takes`, { method: 'POST', body: JSON.stringify(data) }),
    updateTake: (id: number, data: any) => req<any>(`/camera-takes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    deleteTake: (id: number) => req<any>(`/camera-takes/${id}`, { method: 'DELETE' }),
  },

  // ─── Payroll (D3) ──────────────────────────────────────────────────────────
  payroll: {
    export: (projectId: number, type?: string) => `/api/projects/${projectId}/payroll/export.csv${type ? `?type=${type}` : ''}`,
  },

  // ─── Förderantrag (D5) ─────────────────────────────────────────────────────
  foerderantrag: {
    data: (projectId: number) => req<any>(`/projects/${projectId}/foerderantrag/export`),
    pdf: (projectId: number) => `/api/projects/${projectId}/foerderantrag/export?format=pdf`,
  },

  // ─── Activity Feed (E1) ────────────────────────────────────────────────────
  activity: {
    list: (projectId: number, limit = 100) => req<any[]>(`/projects/${projectId}/activity?limit=${limit}`),
  },

  // ─── Scene Comments (E2) ───────────────────────────────────────────────────
  sceneComments: {
    list: (projectId: number, sceneId: number) => req<any[]>(`/projects/${projectId}/scenes/${sceneId}/comments`),
    create: (projectId: number, sceneId: number, content: string) => req<any>(`/projects/${projectId}/scenes/${sceneId}/comments`, { method: 'POST', body: JSON.stringify({ content }) }),
    resolve: (id: number) => req<any>(`/comments/${id}/resolve`, { method: 'PATCH' }),
    delete: (id: number) => req<any>(`/comments/${id}`, { method: 'DELETE' }),
    /** Offene Kommentare je Szene: { [szenenId]: Anzahl } */
    offen: (projectId: number) => req<Record<string, number>>(`/projects/${projectId}/scene-comments/open`),
  },

  // ─── Equipment Calendar (E3) ───────────────────────────────────────────────
  equipmentBookings: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/equipment-bookings`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/equipment-bookings`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/equipment-bookings/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/equipment-bookings/${id}`, { method: 'DELETE' }),
    conflicts: (projectId: number) => req<any[]>(`/projects/${projectId}/equipment-bookings/conflicts`),
  },

  // ─── Moodboard (E4) ────────────────────────────────────────────────────────
  moodboard: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/moodboard`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/moodboard`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/moodboard/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/moodboard/${id}`, { method: 'DELETE' }),
  },

  // ─── Blackout Dates / Sperrtage (E6) ──────────────────────────────────────
  blackoutDates: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/blackout-dates`),
    listForCast: (projectId: number, castId: number) => req<any[]>(`/projects/${projectId}/cast/${castId}/blackout-dates`),
    create: (projectId: number, castId: number, data: any) => req<any>(`/projects/${projectId}/cast/${castId}/blackout-dates`, { method: 'POST', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/blackout-dates/${id}`, { method: 'DELETE' }),
    conflicts: (projectId: number) => req<any[]>(`/projects/${projectId}/blackout-dates/conflicts`),
  },

  // ─── Scheduling Suggestions (E10) ─────────────────────────────────────────
  schedulingSuggestions: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/scheduling-suggestions`),
    generate: (projectId: number) => req<any[]>(`/projects/${projectId}/scheduling-suggestions/generate`, { method: 'POST' }),
    dismiss: (id: number) => req<any>(`/scheduling-suggestions/${id}/dismiss`, { method: 'PATCH' }),
  },

  // ─── Script Sides (A3) ─────────────────────────────────────────────────────
  scriptSides: {
    pdf: (dayId: number, castId?: number) => `/api/shoot-days/${dayId}/script-sides/pdf${castId ? `?cast_id=${castId}` : ''}`,
  },

  // ─── Morning Brief (E5) ────────────────────────────────────────────────────
  morningBrief: {
    data: (dayId: number) => req<any>(`/shoot-days/${dayId}/morning-brief`),
    pdf: (dayId: number) => `/api/shoot-days/${dayId}/morning-brief/pdf`,
  },

  // ─── Auth-Erweiterungen: Passwort-Reset + DSGVO ────────────────────────────
  authExtra: {
    // Zweiter Faktor
    zweiterFaktor: () => req<{ aktiv: boolean; eingerichtet: boolean; codes_uebrig: number }>('/auth/2fa'),
    zweiterFaktorEinrichten: () =>
      req<{ schluessel: string; url: string }>('/auth/2fa/setup', { method: 'POST' }),
    zweiterFaktorBestaetigen: (code: string) =>
      req<{ aktiv: boolean; wiederherstellungscodes: string[]; hinweis: string }>(
        '/auth/2fa/confirm', { method: 'POST', body: JSON.stringify({ code }) }),
    zweiterFaktorAus: (password: string) =>
      req<{ aktiv: boolean }>('/auth/2fa', { method: 'DELETE', body: JSON.stringify({ password }) }),

    // Angemeldete Geraete
    sitzungen: () => req<any[]>('/auth/sessions'),
    sitzungBeenden: (sid: string) => req<any>(`/auth/sessions/${sid}`, { method: 'DELETE' }),
    andereBeenden: () => req<{ beendet: number }>('/auth/sessions/revoke-others', { method: 'POST' }),
    anmeldeverlauf: () => req<any[]>('/auth/login-events'),

    forgotPassword: (email: string) =>
      req<{ ok: boolean; emailConfigured: boolean }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
    resetPassword: (token: string, password: string) =>
      req<{ success: boolean }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) }),
    deleteAccount: (password: string) =>
      req<{ success: boolean }>('/auth/me', { method: 'DELETE', body: JSON.stringify({ password }) }),
    exportUrl: () => '/api/auth/me/export',
  },

  // ─── Screenplay-Import/-Export ─────────────────────────────────────────────
  screenplayIO: {
    fdxImport: (projectId: number, xml: string, filename: string) =>
      req<{ scenes_created: number; blocks_created: number }>(
        `/projects/${projectId}/fdx-import`, { method: 'POST', body: JSON.stringify({ xml, filename }) }),
    fountainExportUrl: (projectId: number) => `/api/projects/${projectId}/screenplay/export.fountain`,
  },

  // ─── Die Firma ueber den Projekten ─────────────────────────────────────────
  firmen: {
    liste: () => req<any[]>('/companies'),
    anlegen: (name: string) => req<{ id: number }>('/companies', { method: 'POST', body: JSON.stringify({ name }) }),
    lesen: (id: number) => req<any>(`/companies/${id}`),
    speichern: (id: number, daten: any) =>
      req<any>(`/companies/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),

    mitglieder: (id: number) => req<any[]>(`/companies/${id}/members`),
    aufnehmen: (id: number, email: string, role: string) =>
      req<any>(`/companies/${id}/members`, { method: 'POST', body: JSON.stringify({ email, role }) }),
    entfernen: (id: number, memberId: number) =>
      req<any>(`/companies/${id}/members/${memberId}`, { method: 'DELETE' }),

    kontakte: (id: number, suche?: string) =>
      req<any[]>(`/companies/${id}/contacts${suche ? `?q=${encodeURIComponent(suche)}` : ''}`),
    kontaktAnlegen: (id: number, daten: any) =>
      req<any>(`/companies/${id}/contacts`, { method: 'POST', body: JSON.stringify(daten) }),
    kontaktSpeichern: (id: number, kontaktId: number, daten: any) =>
      req<any>(`/companies/${id}/contacts/${kontaktId}`, { method: 'PUT', body: JSON.stringify(daten) }),
    kontaktArchivieren: (id: number, kontaktId: number) =>
      req<any>(`/companies/${id}/contacts/${kontaktId}`, { method: 'DELETE' }),
    verfuegbarkeit: (id: number, kontaktId: number) =>
      req<any[]>(`/companies/${id}/contacts/${kontaktId}/availability`),
    insProjekt: (id: number, projectId: number, kontaktIds: number[]) =>
      req<{ stab: number; besetzung: number; uebersprungen: number }>(`/companies/${id}/contacts/import`, {
        method: 'POST', body: JSON.stringify({ project_id: projectId, contact_ids: kontaktIds }),
      }),
    ausProjekt: (id: number, projectId: number) =>
      req<{ uebernommen: number; verknuepft: number }>(`/companies/${id}/contacts/from-project`, {
        method: 'POST', body: JSON.stringify({ project_id: projectId }),
      }),

    vorlagen: (id: number) => req<any[]>(`/companies/${id}/templates`),
    vorlageAnlegen: (id: number, daten: any) =>
      req<any>(`/companies/${id}/templates`, { method: 'POST', body: JSON.stringify(daten) }),
    vorlageSpeichern: (id: number, vorlageId: number, daten: any) =>
      req<any>(`/companies/${id}/templates/${vorlageId}`, { method: 'PUT', body: JSON.stringify(daten) }),
    vorlageLoeschen: (id: number, vorlageId: number) =>
      req<any>(`/companies/${id}/templates/${vorlageId}`, { method: 'DELETE' }),
    standardvorlagen: (id: number) =>
      req<{ angelegt: number }>(`/companies/${id}/templates/standard`, { method: 'POST' }),

    saetze: (id: number) => req<any[]>(`/companies/${id}/rates`),
    satzAnlegen: (id: number, daten: any) =>
      req<any>(`/companies/${id}/rates`, { method: 'POST', body: JSON.stringify(daten) }),
    satzLoeschen: (id: number, rateId: number) =>
      req<any>(`/companies/${id}/rates/${rateId}`, { method: 'DELETE' }),
  },

  // ─── Betrieb ───────────────────────────────────────────────────────────────
  betrieb: {
    uebersicht: () => req<{
      warnungen: Array<{ stufe: string; text: string; rat: string }>
      alles_in_ordnung: boolean
      mailserver: boolean
      postausgang: Record<string, number>
      letzte_sicherung: string | null
      datenbank_ms: number
      laufzeit_sekunden: number
      speicher_mb: number
      node: string
    }>('/admin/betrieb'),
  },

  // ─── Listen hinein und hinaus ──────────────────────────────────────────────
  listen: {
    importieren: (projectId: number, art: string, csv: string, anwenden: boolean) =>
      req<{
        befunde: Array<{ zeile: number; name: string; was: string; grund?: string; werte?: any }>
        neu: number; ergaenzt: number; uebersprungen: number; angewendet: boolean
      }>(`/projects/${projectId}/import/${art}`, {
        method: 'POST',
        body: JSON.stringify({ csv, anwenden }),
      }),
    vorlageUrl: (art: string) => `/api/import/${art}/vorlage.csv`,
    exportUrl: (projectId: number, art: string) => `/api/projects/${projectId}/export/${art}.csv`,
  },

  // ─── Papierkorb ────────────────────────────────────────────────────────────
  papierkorb: {
    inhalt: (projectId: number) =>
      req<{ eintraege: any[]; aufbewahrung_tage: number }>(`/projects/${projectId}/papierkorb`),
    wiederherstellen: (projectId: number, id: number) =>
      req<{ wiederhergestellt: boolean; tabelle: string; titel: string }>(
        `/projects/${projectId}/papierkorb/${id}/wiederherstellen`, { method: 'POST' }),
    // Mehrere auf einmal, etwa nach einer Massenlöschung (AP D3)
    mehrereWiederherstellen: (projectId: number, ids: number[]) =>
      req<{ zurueck: number; nicht: number; gruende: string[] }>(
        `/projects/${projectId}/papierkorb/wiederherstellen`, { method: 'POST', body: JSON.stringify({ ids }) }),
  },

  // ─── Massenaktionen (AP D3) ───────────────────────────────────────────────
  // `{ ids, aktion, wert }` je Liste; Löschen gibt die Papierkorb-Kennungen zurück
  massen: {
    szenen: (projectId: number, ids: number[], aktion: string, wert?: unknown) =>
      req<any>(`/projects/${projectId}/scenes/massenaktion`, { method: 'POST', body: JSON.stringify({ ids, aktion, wert }) }),
    stab: (projectId: number, ids: number[], aktion: string, wert?: unknown) =>
      req<any>(`/projects/${projectId}/crew/massenaktion`, { method: 'POST', body: JSON.stringify({ ids, aktion, wert }) }),
    komparsen: (projectId: number, ids: number[], aktion: string, wert?: unknown) =>
      req<any>(`/projects/${projectId}/extras/massenaktion`, { method: 'POST', body: JSON.stringify({ ids, aktion, wert }) }),
    besetzung: (projectId: number, ids: number[], aktion: string, wert?: unknown) =>
      req<any>(`/projects/${projectId}/cast/massenaktion`, { method: 'POST', body: JSON.stringify({ ids, aktion, wert }) }),
  },

  // ─── Datenschutz ───────────────────────────────────────────────────────────
  datenschutz: {
    auskunft: (projectId: number, art: string, person: number) =>
      req<any>(`/projects/${projectId}/datenschutz/auskunft?art=${art}&person=${person}`),
    auskunftPdf: (projectId: number, art: string, person: number) =>
      `/api/projects/${projectId}/datenschutz/auskunft.pdf?art=${art}&person=${person}`,
    anonymisieren: (projectId: number, art: string, personId: number, grund: string) =>
      req<{ ersatzname: string; betroffen: Record<string, number>; hinweis: string }>(
        `/projects/${projectId}/datenschutz/anonymisieren`,
        { method: 'POST', body: JSON.stringify({ art, person_id: personId, grund }) }),
    zugriff: (projectId: number) =>
      req<{ mitglieder: any[]; gastzugaenge: number }>(`/projects/${projectId}/datenschutz/zugriff`),
    verzeichnis: (companyId: number) => req<any>(`/companies/${companyId}/datenschutz/verzeichnis`),
  },

  // ─── Rechnungen und Auftraggeber ───────────────────────────────────────────
  // ─── Projektabschluss ──────────────────────────────────────────────────────
  abschluss: {
    pruefung: (projektId: number) => req<any>(`/projects/${projektId}/abschluss`),
    /** `trotzdem` übergeht die blockierenden Punkte - ausdrücklich. */
    abschliessen: (projektId: number, trotzdem = false) =>
      req<any>(`/projects/${projektId}/abschluss`, {
        method: 'POST', body: JSON.stringify({ trotzdem }),
      }),
    zuruecknehmen: (projektId: number) =>
      req<any>(`/projects/${projektId}/abschluss/zuruecknehmen`, { method: 'POST', body: '{}' }),
  },

  // ─── Fassungen und Abnahme ─────────────────────────────────────────────────
  fassungen: {
    liste: (projektId: number) => req<any>(`/projects/${projektId}/fassungen`),
    anlegen: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/fassungen`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/fassungen/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    loeschen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/fassungen/${id}`, { method: 'DELETE' }),
  },

  abnahmen: {
    liste: (projektId: number) => req<any[]>(`/projects/${projektId}/abnahmen`),
    lesen: (projektId: number, id: number) => req<any>(`/projects/${projektId}/abnahmen/${id}`),
    anlegen: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/abnahmen`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/abnahmen/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    senden: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/abnahmen/${id}/senden`, { method: 'POST', body: '{}' }),
    zurueckziehen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/abnahmen/${id}/zurueckziehen`, { method: 'POST', body: '{}' }),
    anmerkung: (projektId: number, id: number, notizId: number, daten: any) =>
      req<any>(`/projects/${projektId}/abnahmen/${id}/anmerkungen/${notizId}`, {
        method: 'PUT', body: JSON.stringify(daten),
      }),
    protokollUrl: (projektId: number, id: number) =>
      `/api/projects/${projektId}/abnahmen/${id}/protokoll.pdf`,

    // Der öffentliche Teil - ohne Anmeldung, über den Link aus der Mail
    oeffentlich: (token: string) => req<any>(`/abnahme/${token}`),
    anmerken: (token: string, daten: any) =>
      req<any>(`/abnahme/${token}/anmerkung`, { method: 'POST', body: JSON.stringify(daten) }),
    entscheiden: (token: string, daten: any) =>
      req<any>(`/abnahme/${token}/entscheiden`, { method: 'POST', body: JSON.stringify(daten) }),
  },

  // ─── Dateiablage ───────────────────────────────────────────────────────────
  dateien: {
    liste: (projektId: number, filter: { art?: string; bezug?: string; bezug_id?: number } = {}) => {
      const p = new URLSearchParams()
      if (filter.art) p.set('art', filter.art)
      if (filter.bezug) p.set('bezug', filter.bezug)
      if (filter.bezug_id) p.set('bezug_id', String(filter.bezug_id))
      const q = p.toString()
      return req<any>(`/projects/${projektId}/dateien${q ? `?${q}` : ''}`)
    },
    /**
     * Hochladen geht über FormData, nicht über JSON - deshalb hier `fetch`
     * von Hand: `req` setzt Content-Type auf application/json, und damit
     * käme die Datei nie an.
     */
    hochladen: async (projektId: number, datei: File, angaben: Record<string, string> = {}) => {
      const form = new FormData()
      form.append('datei', datei)
      for (const [k, v] of Object.entries(angaben)) if (v) form.append(k, v)
      const token = localStorage.getItem('token')
      const res = await fetch(`/api/projects/${projektId}/dateien`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) throw new Error(json?.error || 'Hochladen fehlgeschlagen')
      return json?.data
    },
    speichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/dateien/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    loeschen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/dateien/${id}`, { method: 'DELETE' }),
    inhaltUrl: (projektId: number, id: number) => `/api/projects/${projektId}/dateien/${id}/inhalt`,
    fristen: (firmaId: number) => req<any>(`/companies/${firmaId}/dateien/fristen`),
  },

  // ─── Unterkunft und Reisekosten ────────────────────────────────────────────
  unterkuenfte: {
    liste: (projektId: number) => req<any[]>(`/projects/${projektId}/unterkuenfte`),
    anlegen: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/unterkuenfte`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/unterkuenfte/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    loeschen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/unterkuenfte/${id}`, { method: 'DELETE' }),
    zimmer: (projektId: number, id: number, zimmer: any[]) =>
      req<any>(`/projects/${projektId}/unterkuenfte/${id}/zimmer`, {
        method: 'PUT', body: JSON.stringify({ zimmer }),
      }),
  },

  reisen: {
    liste: (projektId: number) => req<any>(`/projects/${projektId}/reisen`),
    lesen: (projektId: number, id: number) => req<any>(`/projects/${projektId}/reisen/${id}`),
    zeitraum: (projektId: number, art: string, personId: string) =>
      req<{ von: string; bis: string } | null>(`/projects/${projektId}/reisen/zeitraum?person_type=${art}&person_id=${personId}`),
    anlegen: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/reisen`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/reisen/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    tag: (projektId: number, id: number, tagId: number, daten: any) =>
      req<any>(`/projects/${projektId}/reisen/${id}/tage/${tagId}`, {
        method: 'PUT', body: JSON.stringify(daten),
      }),
    loeschen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/reisen/${id}`, { method: 'DELETE' }),
    csvUrl: (projektId: number) => `/api/projects/${projektId}/reisen/export.csv`,
  },

  // ─── Agenturen und Besetzungsanfragen ──────────────────────────────────────
  agenturen: {
    liste: (firmaId: number) => req<any[]>(`/companies/${firmaId}/agenturen`),
    anlegen: (firmaId: number, daten: any) =>
      req<any>(`/companies/${firmaId}/agenturen`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (firmaId: number, id: number, daten: any) =>
      req<any>(`/companies/${firmaId}/agenturen/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
  },

  casting: {
    anfragen: (projektId: number) => req<any[]>(`/projects/${projektId}/casting-anfragen`),
    lesen: (projektId: number, id: number) => req<any>(`/projects/${projektId}/casting-anfragen/${id}`),
    anlegen: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/casting-anfragen`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/casting-anfragen/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    rollen: (projektId: number, id: number, rollen: any[]) =>
      req<any>(`/projects/${projektId}/casting-anfragen/${id}/rollen`, {
        method: 'PUT', body: JSON.stringify({ rollen }),
      }),
    senden: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/casting-anfragen/${id}/senden`, { method: 'POST', body: '{}' }),
    zurueckziehen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/casting-anfragen/${id}/zurueckziehen`, { method: 'POST', body: '{}' }),
    nachfassen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/casting-anfragen/${id}/nachfassen`, { method: 'POST', body: '{}' }),
    loeschen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/casting-anfragen/${id}`, { method: 'DELETE' }),
    uebernehmen: (projektId: number, vorschlagId: number) =>
      req<any>(`/projects/${projektId}/casting-vorschlaege/${vorschlagId}/uebernehmen`, {
        method: 'POST', body: '{}',
      }),

    // Der öffentliche Teil - ohne Anmeldung, über den Link aus der Mail
    oeffentlich: (token: string) => req<any>(`/casting/${token}`),
    antworten: (token: string, vorschlaege: any[]) =>
      req<any>(`/casting/${token}/antwort`, { method: 'POST', body: JSON.stringify({ vorschlaege }) }),
  },

  /** Alle offenen Punkte einer Firma an einem Ort. */
  anliegen: (firmaId: number) => req<any>(`/companies/${firmaId}/anliegen`),

  // ─── Auswertungen und Kuenstlersozialabgabe ────────────────────────────────
  auswertungen: {
    lesen: (firmaId: number, von: string, bis: string) =>
      req<any>(`/companies/${firmaId}/auswertungen?von=${von}&bis=${bis}`),
    csvUrl: (firmaId: number, von: string, bis: string) =>
      `/api/companies/${firmaId}/auswertungen/export.csv?von=${von}&bis=${bis}`,
  },

  ksk: {
    meldung: (firmaId: number, jahr: number) => req<any>(`/companies/${firmaId}/ksk?jahr=${jahr}`),
    /** `relevant` darf null sein - das heisst "noch nicht entschieden". */
    kennzeichnen: (firmaId: number, art: string, personId: number, relevant: boolean | null) =>
      req<any>(`/companies/${firmaId}/ksk/${art}/${personId}`, {
        method: 'PUT', body: JSON.stringify({ ksk_relevant: relevant }),
      }),
    einstellungen: (firmaId: number, daten: any) =>
      req<any>(`/companies/${firmaId}/ksk/einstellungen`, { method: 'PUT', body: JSON.stringify(daten) }),
    csvUrl: (firmaId: number, jahr: number) => `/api/companies/${firmaId}/ksk/export.csv?jahr=${jahr}`,
  },

  // ─── Vertraege und Einverstaendnisse ───────────────────────────────────────
  vertraege: {
    vorlagen: (projektId: number) => req<any>(`/projects/${projektId}/vertragsvorlagen`),
    vorlageAnlegen: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/vertragsvorlagen`, { method: 'POST', body: JSON.stringify(daten) }),
    vorlageSpeichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/vertragsvorlagen/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    vorlageLoeschen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/vertragsvorlagen/${id}`, { method: 'DELETE' }),

    uebersicht: (projektId: number) => req<any>(`/projects/${projektId}/vertraege`),
    lesen: (projektId: number, id: number) => req<any>(`/projects/${projektId}/vertraege/${id}`),
    /** Den Text mit den Daten der Person füllen - sagt auch, was fehlt. */
    vorschau: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/vertraege/vorschau`, { method: 'POST', body: JSON.stringify(daten) }),
    anlegen: (projektId: number, daten: any) =>
      req<any>(`/projects/${projektId}/vertraege`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (projektId: number, id: number, daten: any) =>
      req<any>(`/projects/${projektId}/vertraege/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    loeschen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/vertraege/${id}`, { method: 'DELETE' }),
    /** Mit `trotzdem` geht auch ein Vertrag mit Lücken hinaus - das Protokoll hält es fest. */
    senden: (projektId: number, id: number, trotzdem = false) =>
      req<any>(`/projects/${projektId}/vertraege/${id}/senden`, { method: 'POST', body: JSON.stringify({ trotzdem }) }),
    neuFuellen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/vertraege/${id}/neu-fuellen`, { method: 'POST', body: '{}' }),
    /** Der gefüllte Text ohne Auszeichnung, zum Kopieren. */
    text: (projektId: number, id: number) => req<any>(`/projects/${projektId}/vertraege/${id}/text`),
    zurueckziehen: (projektId: number, id: number) =>
      req<any>(`/projects/${projektId}/vertraege/${id}/zurueckziehen`, { method: 'POST', body: '{}' }),
    pdfUrl: (projektId: number, id: number) => `/api/projects/${projektId}/vertraege/${id}/pdf`,

    // Der öffentliche Teil - ohne Anmeldung, über den Link aus der Mail
    oeffentlich: (token: string) => req<any>(`/vertrag/${token}`),
    bestaetigen: (token: string, name: string) =>
      req<any>(`/vertrag/${token}/bestaetigen`, { method: 'POST', body: JSON.stringify({ name }) }),
    ablehnen: (token: string, name: string, grund: string) =>
      req<any>(`/vertrag/${token}/ablehnen`, { method: 'POST', body: JSON.stringify({ name, reason: grund }) }),
    oeffentlichPdfUrl: (token: string) => `/api/vertrag/${token}/pdf`,
  },

  jugendschutz: {
    pruefung: (projektId: number) => req<any>(`/projects/${projektId}/jugendschutz`),
    speichern: (projektId: number, art: string, personId: number, daten: any) =>
      req<any>(`/projects/${projektId}/jugendschutz/${art}/${personId}`, {
        method: 'PUT', body: JSON.stringify(daten),
      }),
  },

  // ─── Offene Posten, Mahnwesen und Zahlungen ────────────────────────────────
  mahnwesen: {
    opos: (firmaId: number) => req<any>(`/companies/${firmaId}/opos`),
    oposCsvUrl: (firmaId: number) => `/api/companies/${firmaId}/opos/export.csv`,

    /** Was gemahnt würde, wenn man jetzt mahnte. Löst nichts aus. */
    mahnlauf: (firmaId: number, stichtag?: string) =>
      req<any>(`/companies/${firmaId}/mahnlauf${stichtag ? `?stichtag=${stichtag}` : ''}`),
    mahnungPdfUrl: (firmaId: number, rechnungId: number) =>
      `/api/companies/${firmaId}/invoices/${rechnungId}/mahnung.pdf`,
    /** Mahnung festschreiben und die Mail einreihen. */
    mahnen: (firmaId: number, rechnungId: number, mail = true) =>
      req<any>(`/companies/${firmaId}/invoices/${rechnungId}/mahnung`, {
        method: 'POST', body: JSON.stringify({ mail }),
      }),
    mahnungen: (firmaId: number, rechnungId: number) =>
      req<any[]>(`/companies/${firmaId}/invoices/${rechnungId}/mahnungen`),

    zahlungen: (firmaId: number, rechnungId: number) =>
      req<any[]>(`/companies/${firmaId}/invoices/${rechnungId}/payments`),
    zahlungErfassen: (firmaId: number, rechnungId: number, daten: any) =>
      req<any>(`/companies/${firmaId}/invoices/${rechnungId}/payments`, {
        method: 'POST', body: JSON.stringify(daten),
      }),
    zahlungLoeschen: (firmaId: number, rechnungId: number, zahlungId: number) =>
      req<any>(`/companies/${firmaId}/invoices/${rechnungId}/payments/${zahlungId}`, { method: 'DELETE' }),
  },

  // ─── Übergabe an die Buchhaltung ───────────────────────────────────────────
  buchhaltung: {
    csvUrl: (firmaId: number, von: string, bis: string) =>
      `/api/companies/${firmaId}/buchhaltung/export.csv?von=${von}&bis=${bis}`,
    /** Prüfung vor dem DATEV-Export: was entsteht und was noch fehlt. */
    datevPruefung: (firmaId: number, von: string, bis: string) =>
      req<any>(`/companies/${firmaId}/buchhaltung/datev/pruefung?von=${von}&bis=${bis}`),
    datevUrl: (firmaId: number, von: string, bis: string) =>
      `/api/companies/${firmaId}/buchhaltung/datev?von=${von}&bis=${bis}`,
    einstellungen: (firmaId: number, daten: any) =>
      req<any>(`/companies/${firmaId}/buchhaltung/einstellungen`, {
        method: 'PUT', body: JSON.stringify(daten),
      }),
  },

  // ─── Angebote ──────────────────────────────────────────────────────────────
  angebote: {
    liste: (firmaId: number) => req<any[]>(`/companies/${firmaId}/quotes`),
    lesen: (firmaId: number, id: number) => req<any>(`/companies/${firmaId}/quotes/${id}`),
    anlegen: (firmaId: number, daten: any) =>
      req<{ id: number }>(`/companies/${firmaId}/quotes`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (firmaId: number, id: number, daten: any) =>
      req<any>(`/companies/${firmaId}/quotes/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    positionen: (firmaId: number, id: number, items: any[]) =>
      req<any>(`/companies/${firmaId}/quotes/${id}/items`, { method: 'PUT', body: JSON.stringify({ items }) }),
    festschreiben: (firmaId: number, id: number) =>
      req<{ number: string; status: string }>(`/companies/${firmaId}/quotes/${id}/issue`, { method: 'POST' }),
    kopieren: (firmaId: number, id: number) =>
      req<any>(`/companies/${firmaId}/quotes/${id}/kopie`, { method: 'POST' }),
    annehmen: (firmaId: number, id: number, daten: any = {}) =>
      req<any>(`/companies/${firmaId}/quotes/${id}/accept`, { method: 'POST', body: JSON.stringify(daten) }),
    ablehnen: (firmaId: number, id: number, grund = '') =>
      req<any>(`/companies/${firmaId}/quotes/${id}/decline`, {
        method: 'POST', body: JSON.stringify({ reason: grund }),
      }),
    loeschen: (firmaId: number, id: number) =>
      req<any>(`/companies/${firmaId}/quotes/${id}`, { method: 'DELETE' }),
    pdfUrl: (firmaId: number, id: number) => `/api/companies/${firmaId}/quotes/${id}/pdf`,
  },

  rechnungen: {
    kunden: (firmaId: number) => req<any[]>(`/companies/${firmaId}/clients`),
    kundeAnlegen: (firmaId: number, daten: any) =>
      req<{ id: number }>(`/companies/${firmaId}/clients`, { method: 'POST', body: JSON.stringify(daten) }),
    kundeSpeichern: (firmaId: number, kundeId: number, daten: any) =>
      req<any>(`/companies/${firmaId}/clients/${kundeId}`, { method: 'PUT', body: JSON.stringify(daten) }),
    kundeArchivieren: (firmaId: number, kundeId: number) =>
      req<any>(`/companies/${firmaId}/clients/${kundeId}`, { method: 'DELETE' }),

    liste: (firmaId: number, status?: string) =>
      req<{ rechnungen: any[]; offene_posten: any }>(`/companies/${firmaId}/invoices${status ? `?status=${status}` : ''}`),
    lesen: (firmaId: number, id: number) => req<any>(`/companies/${firmaId}/invoices/${id}`),
    anlegen: (firmaId: number, daten: any) =>
      req<{ id: number }>(`/companies/${firmaId}/invoices`, { method: 'POST', body: JSON.stringify(daten) }),
    speichern: (firmaId: number, id: number, daten: any) =>
      req<any>(`/companies/${firmaId}/invoices/${id}`, { method: 'PUT', body: JSON.stringify(daten) }),
    positionen: (firmaId: number, id: number, items: any[]) =>
      req<any>(`/companies/${firmaId}/invoices/${id}/items`, { method: 'PUT', body: JSON.stringify({ items }) }),
    festschreiben: (firmaId: number, id: number) =>
      req<{ number: string; status: string }>(`/companies/${firmaId}/invoices/${id}/issue`, { method: 'POST' }),
    zahlung: (firmaId: number, id: number, daten: any) =>
      req<any>(`/companies/${firmaId}/invoices/${id}/payment`, { method: 'POST', body: JSON.stringify(daten) }),
    stornieren: (firmaId: number, id: number) =>
      req<any>(`/companies/${firmaId}/invoices/${id}/cancel`, { method: 'POST' }),
    loeschen: (firmaId: number, id: number) =>
      req<any>(`/companies/${firmaId}/invoices/${id}`, { method: 'DELETE' }),
    pdfUrl: (firmaId: number, id: number) => `/api/companies/${firmaId}/invoices/${id}/pdf`,

    umsatzsteuer: (firmaId: number, von: string, bis: string) =>
      req<any>(`/companies/${firmaId}/invoices/report/vat?von=${von}&bis=${bis}`),
    exportUrl: (firmaId: number, von: string, bis: string) =>
      `/api/companies/${firmaId}/invoices/report/export.csv?von=${von}&bis=${bis}`,
  },

  // ─── Dispo-Versand ─────────────────────────────────────────────────────────
  callsheetSend: {
    send: (dayId: number, scheduledFor?: string) =>
      req<{
        sent: number; queued: number; failed: string[]; skipped_no_email: string[]
        nicht_zustellbar?: number
        smtp_configured: boolean; scheduled_for: string | null
      }>(
        `/shoot-days/${dayId}/call-sheet/send`,
        { method: 'POST', body: JSON.stringify(scheduledFor ? { scheduled_for: scheduledFor } : {}) }),
  },

  // ─── Aufgaben (Tasks mit Abnahmeschleife) ──────────────────────────────────
  tasks: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/tasks`),
    /** Wem eine Aufgabe gehören kann (AU1) und die eigene Person (AU5) */
    auswahl: (projectId: number) => req<any>(`/projects/${projectId}/tasks/auswahl`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/tasks`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/tasks/${id}`, { method: 'DELETE' }),
  },

  // ─── Kostenstand (Belege / Soll-Ist) ───────────────────────────────────────
  expenses: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/expenses`),
    create: (projectId: number, data: any) => req<any>(`/projects/${projectId}/expenses`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: any) => req<any>(`/expenses/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: number) => req<any>(`/expenses/${id}`, { method: 'DELETE' }),
    kostenstand: (projectId: number) => req<any>(`/projects/${projectId}/kostenstand`),
  },

  // ─── Units und parallele Drehtage (AP C2) ───────────────────────────────────
  units: {
    list: (projectId: number) => req<any[]>(`/projects/${projectId}/units`),
    create: (projectId: number, data: { name: string; short?: string; color?: string }) =>
      req<any>(`/projects/${projectId}/units`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: number, data: { name?: string; short?: string; color?: string; sort_order?: number }) =>
      req<any>(`/units/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    /** Mit Drehtagen erst nach Rückfrage: ohne `bestaetigt` kommt 409 mit der Zahl der Tage. */
    delete: (id: number, bestaetigt = false) => req<any>(`/units/${id}${bestaetigt ? '?bestaetigt=1' : ''}`, { method: 'DELETE' }),
  },

  // ─── Regionaleffekt (AP E3) ────────────────────────────────────────────────
  regionen: {
    list: (projectId: number) => req<any>(`/projects/${projectId}/regionen`),
    create: (projectId: number, name: string) => req<any>(`/projects/${projectId}/regionen`, { method: 'POST', body: JSON.stringify({ name }) }),
    rename: (id: number, name: string) => req<any>(`/regionen/${id}`, { method: 'PUT', body: JSON.stringify({ name }) }),
    delete: (id: number) => req<any>(`/regionen/${id}`, { method: 'DELETE' }),
  },

  // ─── Umweltdaten (AP E9) ───────────────────────────────────────────────────
  umweltdaten: {
    get: (projectId: number) => req<any>(`/projects/${projectId}/umweltdaten`),
    csv: (projectId: number) => `/api/projects/${projectId}/umweltdaten?format=csv`,
    pdf: (projectId: number) => `/api/projects/${projectId}/umweltdaten.pdf`,
  },

  // ─── Cashflowplan (AP E2) ──────────────────────────────────────────────────
  cashflow: {
    get: (projectId: number, raster: 'woche' | 'monat') => req<any>(`/projects/${projectId}/cashflow?raster=${raster}`),
    csv: (projectId: number, raster: 'woche' | 'monat') => `/api/projects/${projectId}/cashflow?raster=${raster}&format=csv`,
    pdf: (projectId: number, raster: 'woche' | 'monat') => `/api/projects/${projectId}/pdf/cashflow?raster=${raster}`,
  },

  // ─── Feedback ──────────────────────────────────────────────────────────────
  feedback: {
    submit: (data: { category: string; message: string; page_path: string }) =>
      req<{ id: number }>('/feedback', { method: 'POST', body: JSON.stringify(data) }),
    list: () => req<any[]>('/feedback'),
    resolve: (id: number, resolved: boolean) => req<any>(`/feedback/${id}`, { method: 'PUT', body: JSON.stringify({ resolved }) }),
  },

  // ─── Persönliche Einstellungen (je Konto, für alle Projekte gleich) ────────
  einstellungen: {
    alle: () => req<Record<string, unknown>>('/einstellungen'),
    setzen: (schluessel: string, wert: unknown) =>
      req<{ schluessel: string; wert: unknown }>(`/einstellungen/${encodeURIComponent(schluessel)}`, { method: 'PUT', body: JSON.stringify({ wert }) }),
  },

  // ─── Kontakt-Export ────────────────────────────────────────────────────────
  contactsExport: {
    vcfUrl: (projectId: number) => `/api/projects/${projectId}/kontakte/export.vcf`,
    csvUrl: (projectId: number) => `/api/projects/${projectId}/kontakte/export.csv`,
  },

  // ─── Public Dispo (Token-basiert, kein Auth-Header nötig) ──────────────────
  publicDispo: {
    get: (token: string) => req<any>(`/cse/t/${token}`),
    // Heißt nicht wie der Browser-Dialog: Die Person bestätigt ihre Dispo (AP D2)
    bestaetigen: (token: string) => req<any>(`/cse/t/${token}/confirm`, { method: 'POST' }),
    claim: (token: string, data: { password: string; name?: string }) =>
      req<{ token: string; user: any; project_id: number }>(`/cse/t/${token}/claim`, { method: 'POST', body: JSON.stringify(data) }),
    beitreten: (token: string) => req<{ project_id: number }>(`/cse/t/${token}/beitreten`, { method: 'POST' }),
  },
}
