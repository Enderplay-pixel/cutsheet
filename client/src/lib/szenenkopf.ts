/**
 * Der Szenenkopf, wie er im Drehbuch steht (Plan Kino-Ausbau, AP D4):
 * "13A · INT./EXT. · LKW · NACHT". `title` hält den Schauplatz aus der
 * Überschrift; den Kopf baut der Server ebenso (lib/szenenUeberschrift.ts,
 * dort mit Bindestrich vor der Tageszeit).
 */
export function szenenkopf(s: { scene_number?: string | null; int_ext?: string | null; title?: string | null; day_night?: string | null }, mitNummer = true): string {
  const ortRoh = String(s.int_ext ?? '').trim().toUpperCase() || 'INT'
  const ort = ortRoh.endsWith('.') ? ortRoh : `${ortRoh}.`
  return [
    mitNummer ? String(s.scene_number ?? '').trim() : '',
    ort,
    String(s.title ?? '').trim().toUpperCase(),
    String(s.day_night ?? '').trim().toUpperCase(),
  ].filter(Boolean).join(' · ')
}
