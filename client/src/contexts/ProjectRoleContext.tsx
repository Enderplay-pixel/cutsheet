import React, { createContext, useContext } from 'react'

export type ProjectRole = 'admin' | 'producer' | 'director' | 'dept_head' | 'read_only'

const RANK: Record<ProjectRole, number> = {
  admin: 5, producer: 4, director: 3, dept_head: 2, read_only: 1,
}

export interface ProjectPermissions {
  role: ProjectRole
  /** Darf irgendetwas schreiben (dept_head+) - wie der Server (`minRankForPath`) */
  canEdit: boolean
  /** Darf Budget und Finanzierung bearbeiten (producer+) */
  canEditBudget: boolean
  /** Darf Mitglieder und Einladungen verwalten (admin). Die Regeln des Projekts
   *  ändert seit AP ST2 die Produktion (`schreibbare_felder` aus GET /projects/:id) */
  canAdmin: boolean
  /** Mindestrang-Check */
  hasRole: (min: ProjectRole) => boolean
}

const DEFAULT: ProjectPermissions = {
  role: 'read_only',
  canEdit: false,
  canEditBudget: false,
  canAdmin: false,
  hasRole: () => false,
}

export const ProjectRoleContext = createContext<ProjectPermissions>(DEFAULT)

export function buildPermissions(role: ProjectRole): ProjectPermissions {
  const rank = RANK[role] ?? 0
  return {
    role,
    canEdit:       rank >= RANK.dept_head,
    canEditBudget: rank >= RANK.producer,
    canAdmin:      rank >= RANK.admin,
    hasRole: (min) => rank >= RANK[min],
  }
}

export function ProjectRoleProvider({ role, children }: { role: ProjectRole; children: React.ReactNode }) {
  return (
    <ProjectRoleContext.Provider value={buildPermissions(role)}>
      {children}
    </ProjectRoleContext.Provider>
  )
}

export function useProjectPerms() {
  return useContext(ProjectRoleContext)
}
