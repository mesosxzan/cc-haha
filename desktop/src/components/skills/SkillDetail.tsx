import { useCallback, useMemo, useState } from 'react'
import { Download, Trash2 } from 'lucide-react'
import { useSkillStore } from '../../stores/skillStore'
import { useTranslation } from '../../i18n'
import { useUIStore } from '../../stores/uiStore'
import { marketApi } from '../../api/market'
import { skillsApi } from '../../api/skills'
import { isPublicAccessRuntime } from '../../lib/publicAccessRuntime'
import { downloadBlobFile } from '../../lib/downloadBlob'
import { useMarketStore } from '../../stores/marketStore'
import { SkillDetailView, type SkillDetailMetaItem } from '../market/SkillDetailView'
import type { PreviewFileContent } from '../market/FilePreview'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { LoadingState } from '@/components/ui/LoadingState'

export function SkillDetail({ embedded = false }: { embedded?: boolean }) {
  const { selectedSkill, selectedSkillReturnTab, selectedSkillContext, isDetailLoading, clearSelection, fetchSkills } = useSkillStore()
  const t = useTranslation()
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [uninstalling, setUninstalling] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [exporting, setExporting] = useState(false)

  const handleBack = useCallback(() => {
    const returnTab = selectedSkillReturnTab
    clearSelection()
    if (!embedded && returnTab === 'plugins') {
      useUIStore.getState().setPendingSettingsTab('plugins')
    }
  }, [selectedSkillReturnTab, clearSelection, embedded])

  const files = selectedSkill?.files ?? []

  // The files tab shows the file as it is on disk — frontmatter included. The
  // preview splits the YAML block out and renders it as structured metadata.
  const loadFile = useCallback(
    (path: string): Promise<PreviewFileContent> => {
      const file = files.find((f) => f.path === path)
      if (!file) return Promise.reject(new Error(`File not found: ${path}`))
      return Promise.resolve({
        path: file.path,
        content: file.content,
        language: file.language,
        size: file.content.length,
        truncated: false,
      })
    },
    [files],
  )

  const meta = useMemo<SkillDetailMetaItem[]>(() => {
    if (!selectedSkill) return []
    const skillMeta = selectedSkill.meta
    const items: SkillDetailMetaItem[] = [
      { label: t('settings.skills.summary.source'), value: t(`settings.skills.source.${skillMeta.source}`) },
      { label: t('settings.skills.summary.totalFiles'), value: String(selectedSkill.files.length) },
      {
        label: t('settings.skills.summary.tokens'),
        value: t('settings.skills.tokenEstimateShort', {
          count: String(Math.ceil(skillMeta.contentLength / 4)),
        }),
      },
    ]
    if (selectedSkill.marketMeta?.installedAt) {
      items.push({
        label: t('market.install.state.installed'),
        value: new Date(selectedSkill.marketMeta.installedAt).toLocaleDateString(),
      })
    }
    // SKILL.md frontmatter used to be flattened into this sidebar, where long
    // values and list fields were unreadable. It now renders as a structured
    // panel in the overview tab instead.
    return items
  }, [selectedSkill, t])

  if (isDetailLoading) {
    return <LoadingState label={t('common.loading')} labelHidden />
  }

  if (!selectedSkill) return null

  const skillMeta = selectedSkill.meta
  const marketMeta = selectedSkill.marketMeta
  const entryFile = selectedSkill.files.find((f) => f.isEntry)
  const description = entryFile ? (entryFile.body ?? entryFile.content) : ''
  const descriptionFrontmatter = entryFile?.frontmatter

  const runUninstall = async () => {
    if (!marketMeta) return
    setUninstalling(true)
    try {
      await marketApi.uninstall(marketMeta.id)
      useUIStore.getState().addToast({
        type: 'success',
        message: t('market.uninstall.success', { name: skillMeta.displayName || skillMeta.name }),
      })
      setConfirmUninstall(false)
      clearSelection()
      void fetchSkills(selectedSkillContext || undefined)
      // Keep the market list in sync when it has this skill loaded.
      const market = useMarketStore.getState()
      // ClawHub entries are cached per owner, so drop every copy of this id.
      const detailCache = new Map(
        [...market.detailCache].filter(([, cached]) => cached.id !== marketMeta.id),
      )
      useMarketStore.setState({
        detailCache,
        items: market.items.map((item) =>
          item.id === marketMeta.id
            ? { ...item, installState: 'installable', installedInfo: undefined, notInstallableReason: undefined }
            : item,
        ),
      })
    } catch (err) {
      useUIStore.getState().addToast({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setUninstalling(false)
    }
  }

  const runDelete = async () => {
    setDeleting(true)
    try {
      await skillsApi.delete(skillMeta.name)
      useUIStore.getState().addToast({
        type: 'success',
        message: t('settings.skills.delete.success', { name: skillMeta.displayName || skillMeta.name }),
      })
      setConfirmDelete(false)
      clearSelection()
      void fetchSkills(selectedSkillContext || undefined)
    } catch (err) {
      useUIStore.getState().addToast({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setDeleting(false)
    }
  }

  // Export is read-only: it neither clears the selection nor refreshes the list.
  const runExport = async () => {
    setExporting(true)
    try {
      const { blob, filename } = await skillsApi.exportSkill(
        skillMeta.name,
        skillMeta.source as 'user' | 'project',
        selectedSkillContext || undefined,
      )
      downloadBlobFile(blob, filename)
      useUIStore.getState().addToast({
        type: 'success',
        message: t('settings.skills.export.success', { name: skillMeta.displayName || skillMeta.name }),
      })
    } catch (err) {
      useUIStore.getState().addToast({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setExporting(false)
    }
  }

  const exportAction =
    (skillMeta.source === 'user' || skillMeta.source === 'project') && !isPublicAccessRuntime() ? (
      <Button
        variant="tonal-outline"
        size="base"
        data-testid="skill-detail-export-button"
        loading={exporting}
        icon={<Download size={14} strokeWidth={1.75} aria-hidden="true" />}
        onClick={() => void runExport()}
      >
        {exporting ? t('settings.skills.export.exporting') : t('settings.skills.export.action')}
      </Button>
    ) : undefined

  // Market installs keep the uninstall flow (it syncs market state); a plain
  // user skill — uploaded or hand-placed — deletes through the skills API.
  // Project/plugin skills are not the server's to remove.
  const destructiveAction = marketMeta ? (
    <Button
      variant="danger-outline"
      size="base"
      data-testid="local-skill-uninstall-button"
      loading={uninstalling}
      icon={<Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />}
      onClick={() => setConfirmUninstall(true)}
    >
      {uninstalling ? t('market.uninstall.uninstalling') : t('market.uninstall.action')}
    </Button>
  ) : skillMeta.source === 'user' && !isPublicAccessRuntime() ? (
    <Button
      variant="danger-outline"
      size="base"
      data-testid="user-skill-delete-button"
      loading={deleting}
      icon={<Trash2 size={14} strokeWidth={1.75} aria-hidden="true" />}
      onClick={() => setConfirmDelete(true)}
    >
      {deleting ? t('settings.skills.delete.deleting') : t('settings.skills.delete.action')}
    </Button>
  ) : undefined

  // The detail sidebar stacks direct button children full-width; wrap so two
  // actions keep a gap instead of touching.
  const actions = exportAction || destructiveAction ? (
    <div className="flex flex-col gap-2 [&>button]:w-full [&>button]:justify-center">
      {exportAction}
      {destructiveAction}
    </div>
  ) : undefined

  return (
    <>
      <SkillDetailView
        framed={!embedded}
        banner={embedded && !marketMeta ? (
          <p className="mt-4 text-xs leading-5 text-[var(--color-text-tertiary)]">
            {t('extensions.managedSkillHint')}
          </p>
        ) : undefined}
        name={skillMeta.displayName || skillMeta.name}
        version={skillMeta.version}
        sourceLabel={t(`settings.skills.source.${skillMeta.source}`)}
        summary={skillMeta.description}
        installState={marketMeta ? 'installed' : undefined}
        actions={actions}
        meta={meta}
        description={description}
        descriptionFrontmatter={descriptionFrontmatter}
        files={selectedSkill.files.map((f) => ({
          path: f.path,
          size: f.content.length,
          language: f.language,
        }))}
        loadFile={loadFile}
        onBack={handleBack}
        backLabel={t('settings.skills.back')}
      />

      <ConfirmDialog
        open={confirmUninstall}
        onClose={() => setConfirmUninstall(false)}
        onConfirm={() => void runUninstall()}
        title={t('market.uninstall.confirmTitle')}
        body={t('market.uninstall.confirmMessage', {
          name: skillMeta.displayName || skillMeta.name,
          path: selectedSkill.skillRoot,
        })}
        confirmLabel={t('market.uninstall.action')}
        cancelLabel={t('market.installConfirm.cancel')}
        confirmVariant="danger"
        loading={uninstalling}
      />

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => void runDelete()}
        title={t('settings.skills.delete.confirmTitle')}
        body={t('settings.skills.delete.confirmMessage', {
          name: skillMeta.displayName || skillMeta.name,
        })}
        confirmLabel={t('settings.skills.delete.action')}
        cancelLabel={t('market.installConfirm.cancel')}
        confirmVariant="danger"
        loading={deleting}
      />
    </>
  )
}
