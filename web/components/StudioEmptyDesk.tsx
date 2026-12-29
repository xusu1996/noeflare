import React from 'react'
import { PanelLeft } from 'lucide-react'
import { fmtShortcut } from '../platform.js'
import { CreationGalleryCards } from './NewCreationModal.tsx'

export interface StudioEmptyDeskProps {
  sidebarOpen: boolean
  onOpenSidebar: () => void
  onCreateKind: (kind: string) => void
  onOpenWork?: (spaceId: string, workId: string, title?: string) => void
  onStartFromCorpus?: (corpusItem: any) => void
}

/**
 * Minimalist Creation Studio Landing View shown when `mode === 'work'` and no manuscript
 * is currently active. Directly reuses the canonical `CreationGalleryCards` woodblock art
 * gallery (identical to the `新创作` modal) inside the pure-white studio sheet.
 */
export function StudioEmptyDesk({
  sidebarOpen,
  onOpenSidebar,
  onCreateKind,
}: StudioEmptyDeskProps) {
  return (
    <div className="nf-studio-empty" role="region" aria-label="新创作画廊">
      {!sidebarOpen && (
        <div className="nf-studio-empty-top">
          <button
            type="button"
            className="nf-icon-btn"
            title={`展开案头栏 (${fmtShortcut('⌘\\')})`}
            aria-label="展开案头栏"
            onClick={onOpenSidebar}
          >
            <PanelLeft size={16} />
          </button>
        </div>
      )}

      <div className="nf-nc-stage is-inline" data-state="open">
        <header>
          <h2>新创作</h2>
        </header>
        <CreationGalleryCards onSelectArticle={() => onCreateKind('article')} />
      </div>
    </div>
  )
}
