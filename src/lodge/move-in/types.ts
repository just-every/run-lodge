import type { ImportMapping, SourceBundle } from '../../modules/import-kit/src/d1/index'

export interface Quarantined { file: string; line?: number; reason: string }

export interface Report {
  package: { name: string; files: number; bytes: number }
  areas: Record<string, number>
  quarantined: Quarantined[]
  omitted: { file: string; reason: string }[]
  orphanedAttachments: string[]
  missingAttachments: { candidate: string; name: string; file: string }[]
  notes: string[]
  csvCoverage?: {
    file: string
    rows: number
    unreadable: number
    originalRetained: boolean
    unmapped: { column: string; populated: number }[]
  }[]
}

export interface Built { source: SourceBundle; mapping: ImportMapping; report: Report }
