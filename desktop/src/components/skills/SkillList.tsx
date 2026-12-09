import { useEffect, useMemo, useState } from 'react'
import {
  Box,
  ChevronRight,
  Download,
  FileStack,
  Folder,
  Layers,
  Package,
  Puzzle,
  SearchX,
  Share2,
  User,
  type LucideIcon,
} from 'lucide-react'
import { useSkillStore } from '../../stores/skillStore'
import { useSessionStore } from '../../stores/sessionStore'
import { useUIStore } from '../../stores/uiStore'
import { skillsApi } from '../../api/skills'
import { downloadBlobFile } from '../../lib/downloadBlob'
import { isPublicAccessRuntime } from '../../lib/publicAccessRuntime'
import { useTranslation } from '../../i18n'
import { cx } from '@/lib/cx'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Checkbox } from '@/components/ui/Checkbox'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorState } from '@/components/ui/ErrorState'
import { IconButton } from '@/components/ui/IconButton'
import { LoadingState } from '@/components/ui/LoadingState'
import { SearchField } from '@/components/ui/SearchField'
import type { SkillMeta, SkillSource } from '../../types/skill'

const SOURCE_ORDER: SkillSource[] = ['user', 'project', 'plugin', 'mcp', 'bundled']

const SOURCE_ICONS: Record<SkillSource, LucideIcon> = {
  user: User,
  project: Folder,
  plugin: Puzzle,
  mcp: Share2,
  bundled: Package,
}

function estimateTokens(contentLength: number) {
  return Math.ceil(contentLength / 4)
}

/** Only user/project skills live in directories the export API can package. */
export function isExportableSkill(skill: SkillMeta): boolean {
  return (skill.source === 'user' || skill.source === 'project') && skill.hasDirectory
}

function skillSelectionKey(skill: Pick<SkillMeta, 'source' | 'name'>): string {
  return `${skill.source}:${skill.name}`
}

/**
 * The installed-skill browser.
 *
 * It renders under a page head that already names it (the settings pane or the
 * extensions frame), so it opens on the search box rather than a title of its
 * own. Sources are grouped cards of rows with hairlines between them; the
 * source icons share one neutral tile — the four tinted chips they had were
 * status colors standing in for categories that have no state.
 */
export function SkillList({ compact = false, externalQuery }: { compact?: boolean; externalQuery?: string }) {
  const { skills, isLoading, error, fetchSkills, fetchSkillDetail } =
    useSkillStore()
  const sessions = useSessionStore((s) => s.sessions)
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const t = useTranslation()
  const activeSession = sessions.find((session) => session.id === activeSessionId)
  const currentWorkDir = activeSession?.workDir || undefined
  const [searchQuery, setSearchQuery] = useState('')
  const usingExternalQuery = externalQuery !== undefined
  const effectiveQuery = usingExternalQuery ? externalQuery : searchQuery
  const normalizedSearchQuery = effectiveQuery.trim().toLocaleLowerCase()
  // Bulk export is transient view state: selection mode never survives
  // navigation (rows toggle instead of opening the detail), so it stays local.
  const [selectionMode, setSelectionMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkExporting, setBulkExporting] = useState(false)
  const [exportingKey, setExportingKey] = useState<string | null>(null)
  const canExport = !isPublicAccessRuntime()

  useEffect(() => {
    fetchSkills(currentWorkDir)
  }, [fetchSkills, currentWorkDir])

  const exportableSkills = useMemo(() => skills.filter(isExportableSkill), [skills])

  // A refresh (or workDir switch) can remove skills that were ticked; drop
  // those keys so the count and the export payload never reference ghosts.
  useEffect(() => {
    setSelected((prev) => {
      const alive = new Set(exportableSkills.map(skillSelectionKey))
      const next = new Set([...prev].filter((key) => alive.has(key)))
      return next.size === prev.size ? prev : next
    })
  }, [exportableSkills])

  const filteredSkills = useMemo(() => {
    if (!normalizedSearchQuery) return skills

    return skills.filter((skill) => {
      const fields = [
        skill.name,
        skill.displayName,
        skill.description,
        skill.source,
        t(`settings.skills.source.${skill.source}`),
        skill.version,
        skill.pluginName,
      ]

      return fields.some((field) =>
        field?.toLocaleLowerCase().includes(normalizedSearchQuery),
      )
    })
  }, [skills, normalizedSearchQuery, t])

  const grouped = useMemo(() => {
    const result: Partial<Record<SkillSource, SkillMeta[]>> = {}
    for (const skill of filteredSkills) {
      const src = skill.source as SkillSource
      ;(result[src] ??= []).push(skill)
    }
    return result
  }, [filteredSkills])

  const totalTokens = useMemo(
    () => filteredSkills.reduce((sum, skill) => sum + estimateTokens(skill.contentLength), 0),
    [filteredSkills],
  )

  const visibleGroupCount = useMemo(
    () => SOURCE_ORDER.filter((source) => (grouped[source] ?? []).length > 0).length,
    [grouped],
  )

  const toggleSelected = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const runRowExport = async (skill: SkillMeta) => {
    const key = skillSelectionKey(skill)
    setExportingKey(key)
    try {
      const { blob, filename } = await skillsApi.exportSkill(
        skill.name,
        skill.source as 'user' | 'project',
        currentWorkDir,
      )
      downloadBlobFile(blob, filename)
      useUIStore.getState().addToast({
        type: 'success',
        message: t('settings.skills.export.success', { name: skill.displayName || skill.name }),
      })
    } catch (err) {
      useUIStore.getState().addToast({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setExportingKey(null)
    }
  }

  const runBulkExport = async () => {
    const items = exportableSkills
      .filter((skill) => selected.has(skillSelectionKey(skill)))
      .map((skill) => ({ name: skill.name, source: skill.source as 'user' | 'project' }))
    if (items.length === 0) return
    setBulkExporting(true)
    try {
      const { blob, filename } = await skillsApi.exportSkills(items, currentWorkDir)
      downloadBlobFile(blob, filename)
      useUIStore.getState().addToast({
        type: 'success',
        message: t('settings.skills.bulkExport.success', { count: String(items.length) }),
      })
      setSelectionMode(false)
      setSelected(new Set())
    } catch (err) {
      // Keep the selection so the user can retry without ticking again.
      useUIStore.getState().addToast({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBulkExporting(false)
    }
  }

  if (isLoading) {
    return <LoadingState label={t('common.loading')} labelHidden />
  }

  if (error) {
    // Was a bare red line of text with no role, so a screen reader only found
    // the failure by walking into it.
    return <ErrorState title={error} />
  }

  if (skills.length === 0) {
    return (
      <EmptyState
        icon={<Box size={20} strokeWidth={1.75} aria-hidden="true" />}
        title={t('settings.skills.empty')}
        description={t('settings.skills.emptyHint')}
      />
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {!usingExternalQuery && (
            <div className="min-w-0 flex-1">
              <SearchField
                label={t('settings.skills.searchLabel')}
                placeholder={t('settings.skills.searchPlaceholder')}
                value={searchQuery}
                onChange={setSearchQuery}
                onClear={() => setSearchQuery('')}
                clearLabel={t('settings.skills.clearSearch')}
              />
            </div>
          )}
          {canExport && exportableSkills.length > 0 && !selectionMode && (
            <Button
              variant="tonal-outline"
              size="base"
              data-testid="skill-bulk-export-open"
              icon={<Download size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => setSelectionMode(true)}
            >
              {t('settings.skills.bulkExport.action')}
            </Button>
          )}
        </div>
        {selectionMode && (
          <div className="flex flex-wrap items-center gap-3">
            <Checkbox
              size="sm"
              label={t('settings.skills.bulkExport.selectAll')}
              checked={selected.size === exportableSkills.length && exportableSkills.length > 0}
              indeterminate={selected.size > 0 && selected.size < exportableSkills.length}
              onChange={() =>
                setSelected(
                  selected.size === exportableSkills.length
                    ? new Set()
                    : new Set(exportableSkills.map(skillSelectionKey)),
                )
              }
            />
            <span className="text-xs tabular-nums text-[var(--color-text-secondary)]">
              {t('settings.skills.bulkExport.selectedCount', { count: String(selected.size) })}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="tonal-outline"
                size="sm"
                onClick={() => {
                  setSelectionMode(false)
                  setSelected(new Set())
                }}
              >
                {t('settings.skills.bulkExport.cancel')}
              </Button>
              <Button
                variant="primary"
                size="sm"
                data-testid="skill-bulk-export-run"
                disabled={selected.size === 0}
                loading={bulkExporting}
                icon={<Download size={14} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => void runBulkExport()}
              >
                {t('settings.skills.bulkExport.exportCount', { count: String(selected.size) })}
              </Button>
            </div>
          </div>
        )}
        {!usingExternalQuery && normalizedSearchQuery && (
          <p className="text-xs text-[var(--color-text-tertiary)]">
            {t('settings.skills.searchResultCount', {
              count: String(filteredSkills.length),
              total: String(skills.length),
            })}
          </p>
        )}
      </div>

      {!compact && (
        // Column count follows the track width, not the viewport: three fixed
        // columns clipped the CJK labels in a narrow settings pane.
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
          <SummaryCard
            label={t('settings.skills.summary.totalSkills')}
            value={String(filteredSkills.length)}
            icon={Box}
          />
          <SummaryCard
            label={t('settings.skills.summary.sources')}
            value={String(visibleGroupCount)}
            icon={Layers}
          />
          <SummaryCard
            label={t('settings.skills.summary.tokens')}
            value={t('settings.skills.tokenEstimateShort', { count: String(totalTokens) })}
            icon={FileStack}
          />
        </div>
      )}

      {filteredSkills.length === 0 && (
        <EmptyState
          icon={<SearchX size={20} strokeWidth={1.75} aria-hidden="true" />}
          title={t('settings.skills.noSearchResults')}
          description={t('settings.skills.noSearchResultsHint')}
          action={usingExternalQuery ? undefined : { label: t('settings.skills.clearSearch'), onClick: () => setSearchQuery('') }}
        />
      )}

      {/* Two columns only where the list owns a wide page; the settings pane
          is one fixed column whatever the window width. */}
      <div className={cx('grid gap-5', compact && visibleGroupCount >= 2 && 'xl:grid-cols-2 xl:items-start')}>
        {SOURCE_ORDER.map((source) => {
          const group = grouped[source]
          if (!group?.length) return null

          const sourceLabel = t(`settings.skills.source.${source}`)
          const SourceIcon = SOURCE_ICONS[source]
          const sourceTokenCount = group.reduce(
            (sum, skill) => sum + estimateTokens(skill.contentLength),
            0,
          )

          return (
            <section key={source} className="min-w-0">
              <div
                className="mb-2 flex items-center gap-2 px-0.5"
                title={t('settings.skills.groupHint', { source: sourceLabel, count: String(group.length) })}
              >
                <SourceIcon className="flex-shrink-0 text-[var(--color-text-tertiary)]" size={14} strokeWidth={1.75} aria-hidden="true" />
                <h4 className="text-[13px] font-semibold text-[var(--color-text-secondary)]">
                  {sourceLabel}
                </h4>
                <span className="font-mono text-[11px] tabular-nums text-[var(--color-text-tertiary)]">
                  {group.length}
                </span>
                <span className="ml-auto whitespace-nowrap font-mono text-[11px] tabular-nums text-[var(--color-text-tertiary)]">
                  {t('settings.skills.tokenEstimateShort', { count: String(sourceTokenCount) })}
                </span>
              </div>

              <Card
                radius="lg"
                surface="none"
                padding="none"
                className="v6c-glass-card divide-y divide-[var(--color-border)] overflow-hidden"
              >
                {group.map((skill) => {
                  const key = skillSelectionKey(skill)
                  const exportable = canExport && isExportableSkill(skill)
                  // The row stays a single button; the checkbox and export
                  // action are siblings so no interactive element nests.
                  return (
                  <div key={`${skill.source}-${skill.name}`} className="group flex items-start">
                    {selectionMode && exportable && (
                      <Checkbox
                        size="sm"
                        labelHidden
                        label={t('settings.skills.bulkExport.checkboxLabel', { name: skill.displayName || skill.name })}
                        checked={selected.has(key)}
                        onChange={() => toggleSelected(key)}
                        containerClassName="pl-4 pt-4"
                      />
                    )}
                  <button
                    onClick={() => {
                      if (selectionMode) {
                        if (exportable) toggleSelected(key)
                        return
                      }
                      if (skill.hasDirectory) {
                        fetchSkillDetail(skill.source, skill.name, currentWorkDir, 'skills')
                      }
                    }}
                    disabled={!skill.hasDirectory || (selectionMode && !exportable)}
                    className={cx(
                      'flex min-w-0 flex-1 items-start gap-3 py-3 pr-2 text-left transition-colors duration-150 hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-border-focus)] disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent',
                      selectionMode && exportable ? 'pl-2' : 'pl-4',
                    )}
                  >
                    <span className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-surface-container)] text-[var(--color-text-tertiary)]">
                      <Box size={14} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-all text-[13px] font-medium text-[var(--color-text-primary)]">
                          {skill.displayName || skill.name}
                        </span>
                        {skill.version && <Badge pill={false} mono>v{skill.version}</Badge>}
                        {skill.userInvocable && (
                          <Badge variant="outline" pill={false}>{t('settings.skills.slashCommand')}</Badge>
                        )}
                        {/* Only flagged for `.agents`: `.claude` is the norm and
                            badging it would be noise on every existing skill. */}
                        {skill.rootFlavor === 'agents' && (
                          // The badge covers both scopes, and they are not
                          // equally trusted: a project one ships with the
                          // repository rather than being installed by the
                          // user — hence two hint strings.
                          <Badge
                            pill={false}
                            mono
                            title={t(skill.source === 'project'
                              ? 'settings.skills.agentsDirProjectHint'
                              : 'settings.skills.agentsDirHint')}
                          >
                            {t('settings.skills.agentsDirBadge')}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-0.5 break-words text-xs leading-5 text-[var(--color-text-secondary)]">
                        {skill.description}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--color-text-tertiary)]">
                        <span>{sourceLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] tabular-nums">{t('settings.skills.tokenEstimateShort', { count: String(estimateTokens(skill.contentLength)) })}</span>
                        <span aria-hidden="true">·</span>
                        <span>{skill.hasDirectory ? t('settings.skills.ready') : t('settings.skills.unavailable')}</span>
                      </div>
                    </div>
                    {!selectionMode && (
                      <ChevronRight
                        className="mt-1.5 flex-shrink-0 text-[var(--color-text-tertiary)] opacity-60 transition-opacity duration-150 group-hover:opacity-100 motion-reduce:transition-none"
                        size={14}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                    {!selectionMode && exportable && (
                      <IconButton
                        icon={<Download size={14} strokeWidth={1.75} aria-hidden="true" />}
                        label={t('settings.skills.export.rowLabel', { name: skill.displayName || skill.name })}
                        size="sm"
                        tone="muted"
                        data-touch-reveal
                        data-testid="skill-row-export"
                        loading={exportingKey === key}
                        onClick={() => void runRowExport(skill)}
                        className="mr-2 mt-2.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none"
                      />
                    )}
                  </div>
                  )
                })}
              </Card>
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** Label above, figure below: the figure is what the eye lands on. */
function SummaryCard({
  label,
  value,
  icon: Icon,
}: {
  label: string
  value: string
  icon: LucideIcon
}) {
  return (
    <Card radius="lg" surface="none" padding="none" className="v6c-glass-card min-w-0 px-4 py-3">
      <div className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--color-text-tertiary)]">
        <Icon className="flex-shrink-0" size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 truncate text-[22px] font-semibold leading-7 tabular-nums text-[var(--color-text-primary)]">
        {value}
      </div>
    </Card>
  )
}
