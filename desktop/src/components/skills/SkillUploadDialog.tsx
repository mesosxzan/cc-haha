import { useCallback, useRef, useState } from 'react'
import { FileArchive, FileText, FolderOpen } from 'lucide-react'
import { useTranslation, type TranslationKey } from '@/i18n'
import { skillsApi } from '@/api/skills'
import { useSkillStore } from '@/stores/skillStore'
import { useUIStore } from '@/stores/uiStore'
import {
  SkillBundleError,
  VALID_SKILL_NAME_RE,
  bundleFromMarkdownFile,
  extractSkillZip,
  filesFromDirectoryInput,
  type SkillBundle,
} from '@/lib/skillBundle'
import { formatBytes } from '@/lib/formatBytes'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'

const FAILURE_KEYS: Record<string, TranslationKey> = {
  invalidZip: 'settings.skills.upload.invalidZip',
  unsafePath: 'settings.skills.upload.unsafePath',
  tooManyFiles: 'settings.skills.upload.tooManyFiles',
  tooLarge: 'settings.skills.upload.tooLarge',
  missingSkillMd: 'settings.skills.upload.missingSkillMd',
  invalidName: 'settings.skills.upload.invalidName',
}

/** iOS Safari has no directory picker; the zip entry point covers every platform. */
function supportsDirectoryPicker(): boolean {
  return typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input')
}

/**
 * Upload a local skill (zip bundle, folder, or lone SKILL.md) to the shared
 * server skills root. Desktop and remote browsers use the same JSON endpoint;
 * a same-name conflict first asks before overwriting (skip → confirm → overwrite).
 */
export function SkillUploadDialog({ open, onClose, cwd }: {
  open: boolean
  onClose: () => void
  cwd?: string
}) {
  const t = useTranslation()
  const zipInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const markdownInputRef = useRef<HTMLInputElement>(null)
  const [bundle, setBundle] = useState<SkillBundle | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [confirmOverwrite, setConfirmOverwrite] = useState(false)

  const reset = useCallback(() => {
    setBundle(null)
    setName('')
    setError(null)
    setUploading(false)
    setConfirmOverwrite(false)
  }, [])

  const close = useCallback(() => {
    reset()
    onClose()
  }, [reset, onClose])

  const acceptBundle = useCallback((next: SkillBundle) => {
    setBundle(next)
    setName(next.name)
    setError(null)
  }, [])

  const failWith = useCallback((err: unknown) => {
    if (err instanceof SkillBundleError) {
      setError(t(FAILURE_KEYS[err.reason] ?? 'settings.skills.upload.invalidZip'))
    } else {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [t])

  const pickZip = useCallback(async (file: File | undefined) => {
    if (!file) return
    try {
      acceptBundle(extractSkillZip(new Uint8Array(await file.arrayBuffer())))
    } catch (err) {
      failWith(err)
    }
  }, [acceptBundle, failWith])

  const pickFolder = useCallback(async (files: FileList | null) => {
    if (!files?.length) return
    try {
      acceptBundle(await filesFromDirectoryInput(files))
    } catch (err) {
      failWith(err)
    }
  }, [acceptBundle, failWith])

  const pickMarkdown = useCallback(async (file: File | undefined) => {
    if (!file) return
    try {
      acceptBundle(await bundleFromMarkdownFile(file))
    } catch (err) {
      failWith(err)
    }
  }, [acceptBundle, failWith])

  const submit = useCallback(async (conflictStrategy: 'skip' | 'overwrite') => {
    if (!bundle) return
    const trimmed = name.trim()
    if (!VALID_SKILL_NAME_RE.test(trimmed)) {
      setError(t('settings.skills.upload.invalidName'))
      return
    }
    setUploading(true)
    setError(null)
    try {
      const result = await skillsApi.upload({ name: trimmed, files: bundle.files, conflictStrategy })
      if (result.status === 'skipped') {
        setConfirmOverwrite(true)
        return
      }
      useUIStore.getState().addToast({
        type: 'success',
        message: t(result.status === 'overwritten'
          ? 'settings.skills.upload.overwritten'
          : 'settings.skills.upload.success', { name: trimmed }),
      })
      void useSkillStore.getState().fetchSkills(cwd)
      close()
    } catch (err) {
      failWith(err)
    } finally {
      setUploading(false)
    }
  }, [bundle, name, cwd, t, close, failWith])

  const nameInvalid = bundle !== null && name.trim() !== '' && !VALID_SKILL_NAME_RE.test(name.trim())

  return (
    <>
      <Modal
        open={open}
        onClose={close}
        title={t('settings.skills.upload.dialogTitle')}
        typography="interface"
        width={480}
        footer={
          <>
            <Button variant="secondary" size="base" onClick={close} disabled={uploading}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              size="base"
              data-testid="skill-upload-submit"
              disabled={!bundle || !name.trim() || nameInvalid}
              loading={uploading}
              onClick={() => void submit('skip')}
            >
              {uploading ? t('settings.skills.upload.uploading') : t('settings.skills.upload.submit')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="base"
              icon={<FileArchive size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => zipInputRef.current?.click()}
            >
              {t('settings.skills.upload.pickZip')}
            </Button>
            {supportsDirectoryPicker() && (
              <Button
                variant="secondary"
                size="base"
                icon={<FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />}
                onClick={() => folderInputRef.current?.click()}
              >
                {t('settings.skills.upload.pickFolder')}
              </Button>
            )}
            <Button
              variant="secondary"
              size="base"
              icon={<FileText size={14} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => markdownInputRef.current?.click()}
            >
              {t('settings.skills.upload.pickMarkdown')}
            </Button>
          </div>

          <input
            ref={zipInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            data-testid="skill-upload-zip-input"
            onChange={(event) => {
              void pickZip(event.target.files?.[0])
              event.target.value = ''
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            className="hidden"
            data-testid="skill-upload-folder-input"
            {...{ webkitdirectory: '' }}
            onChange={(event) => {
              void pickFolder(event.target.files)
              event.target.value = ''
            }}
          />
          <input
            ref={markdownInputRef}
            type="file"
            accept=".md,text/markdown"
            className="hidden"
            data-testid="skill-upload-markdown-input"
            onChange={(event) => {
              void pickMarkdown(event.target.files?.[0])
              event.target.value = ''
            }}
          />

          {bundle && (
            <>
              <p className="text-xs text-[var(--color-text-tertiary)]" data-testid="skill-upload-preview">
                {t('settings.skills.upload.previewSummary', {
                  count: String(bundle.files.length),
                  size: formatBytes(bundle.totalBytes),
                })}
              </p>
              <Input
                label={t('settings.skills.upload.nameLabel')}
                size="md"
                mono
                value={name}
                onChange={(event) => setName(event.target.value)}
                error={nameInvalid ? t('settings.skills.upload.invalidName') : undefined}
                data-testid="skill-upload-name-input"
              />
            </>
          )}

          {error && !nameInvalid && (
            <p role="alert" className="text-xs text-[var(--color-error)]">{error}</p>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmOverwrite}
        onClose={() => setConfirmOverwrite(false)}
        onConfirm={() => {
          setConfirmOverwrite(false)
          void submit('overwrite')
        }}
        title={t('settings.skills.upload.conflictTitle')}
        body={t('settings.skills.upload.conflictMessage', { name: name.trim() })}
        confirmLabel={t('settings.skills.upload.conflictOverwrite')}
        cancelLabel={t('common.cancel')}
        loading={uploading}
      />
    </>
  )
}