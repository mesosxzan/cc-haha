import { ChevronRight } from 'lucide-react'
import { isRootedLocalPath } from '../../lib/handlePreviewLink'

export type WorkspaceBreadcrumbSegment = {
  key: string
  label: string
  /** Folder target for a clickable segment; `''` is the workspace root. */
  directoryPath?: string
  /** The item the current surface is showing. */
  current?: boolean
}

type FileBreadcrumbOptions = {
  relativePath: string
  /** Repository/workspace label shown before the relative segments. */
  projectLabel?: string | null
}

/**
 * Breadcrumb segments for an open file. Folder segments inside the workspace
 * carry the cumulative directory path they navigate to; outside-workspace
 * paths, the project root without a label, and the filename itself stay inert.
 */
export function buildFileBreadcrumbSegments({
  relativePath,
  projectLabel,
}: FileBreadcrumbOptions): WorkspaceBreadcrumbSegment[] {
  const normalized = relativePath.replaceAll('\\', '/')
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length === 0) return []

  const rooted = isRootedLocalPath(normalized)
  const result: WorkspaceBreadcrumbSegment[] = []
  if (!rooted && projectLabel) {
    result.push({ key: 'project', label: projectLabel, directoryPath: '' })
  }
  segments.forEach((label, index) => {
    const isLast = index === segments.length - 1
    result.push({
      key: `${index}:${label}`,
      label,
      ...(isLast
        ? { current: true }
        : rooted
          ? {}
          : { directoryPath: segments.slice(0, index + 1).join('/') }),
    })
  })
  return result
}

type DirectoryBreadcrumbOptions = {
  directoryPath: string
  rootLabel: string
}

/** Breadcrumb segments for the current directory listing; ancestors navigate. */
export function buildDirectoryBreadcrumbSegments({
  directoryPath,
  rootLabel,
}: DirectoryBreadcrumbOptions): WorkspaceBreadcrumbSegment[] {
  const segments = directoryPath.replaceAll('\\', '/').split('/').filter(Boolean)
  if (segments.length === 0) {
    return [{ key: 'root', label: rootLabel, current: true }]
  }
  const result: WorkspaceBreadcrumbSegment[] = [
    { key: 'root', label: rootLabel, directoryPath: '' },
  ]
  segments.forEach((label, index) => {
    const isLast = index === segments.length - 1
    result.push({
      key: `${index}:${label}`,
      label,
      ...(isLast ? { current: true } : { directoryPath: segments.slice(0, index + 1).join('/') }),
    })
  })
  return result
}

export function WorkspacePathBreadcrumb({
  segments,
  ariaLabel,
  emptyLabel = '/',
  onSelectDirectory,
}: {
  segments: WorkspaceBreadcrumbSegment[]
  ariaLabel: string
  emptyLabel?: string
  onSelectDirectory?: (directoryPath: string) => void
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-[12px] text-[var(--color-text-tertiary)]"
    >
      {segments.length === 0 ? (
        <span className="truncate px-1 py-0.5">{emptyLabel}</span>
      ) : (
        segments.map((segment, index) => (
          <span key={segment.key} className="flex min-w-0 items-center gap-0.5">
            {index > 0 ? (
              <ChevronRight
                size={12}
                strokeWidth={1.75}
                aria-hidden="true"
                className="shrink-0 text-[var(--color-text-tertiary)] opacity-70"
              />
            ) : null}
            {segment.directoryPath !== undefined && onSelectDirectory ? (
              <button
                type="button"
                title={segment.directoryPath || segment.label}
                onClick={() => onSelectDirectory(segment.directoryPath!)}
                className="min-w-0 truncate rounded-[var(--radius-xs)] px-1 py-0.5 text-left transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]"
              >
                {segment.label}
              </button>
            ) : (
              <span
                title={segment.label}
                aria-current={segment.current ? 'page' : undefined}
                className={`min-w-0 truncate px-1 py-0.5 ${segment.current ? 'font-medium text-[var(--color-text-primary)]' : ''}`}
              >
                {segment.label}
              </span>
            )}
          </span>
        ))
      )}
    </nav>
  )
}
