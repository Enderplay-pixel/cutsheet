import { useEffect } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { Skeleton } from '@/components/ui/skeleton'
import { isCreatorProject } from '@/lib/projectKind'
import { track } from '@/lib/analytics'
import { CreatorDashboard } from '@/components/dashboard/CreatorDashboard'
import { FilmDashboard } from '@/components/dashboard/FilmDashboard'

/**
 * Weiche der Hauptseite eines Projekts (Dashboard-Plan, AP DA7): Creator-
 * Projekte behalten ihr Dashboard unverändert, Filmprojekte bekommen das neue.
 * Vorher stand beides gemischt in einer Datei.
 */
export function Component() {
  const { projectId } = useParams()
  const { data: project } = useQuery({
    queryKey: ['project', Number(projectId)],
    queryFn: () => api.projects.get(Number(projectId)),
  })

  // Aktivierungs-Funnel: Öffnen des Demo-Projekts ist ein Schlüssel-Event
  useEffect(() => {
    if (project?.is_demo) track('demo_project_opened')
  }, [project?.is_demo])

  if (!project) return (
    <div className="page-container space-y-6">
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </div>
  )
  return isCreatorProject(project) ? <CreatorDashboard /> : <FilmDashboard projekt={project} />
}
