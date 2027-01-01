import { useEffect, useId, useState } from 'react'
import { Check, Pencil, Trash2 } from 'lucide-react'
import type {
  VoiceProviderStatus,
  VoiceRemoteService,
  VoiceRemoteServiceInput,
  VoiceRemoteServiceKind,
} from '@/api/voice'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { IconButton } from '@/components/ui/IconButton'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { SelectField } from '@/components/ui/SelectField'
import { useTranslation } from '@/i18n'
import type { TranslationKey } from '@/i18n/locales/en'
import { useVoiceInputStore } from '@/stores/voiceInputStore'

const KIND_LABEL_KEYS: Record<VoiceRemoteServiceKind, TranslationKey> = {
  'openai-compatible': 'voice.settings.remote.kind.openai',
  deployed: 'voice.settings.remote.kind.deployed',
  dashscope: 'voice.settings.remote.kind.dashscope',
}

const KIND_HINT_KEYS: Record<VoiceRemoteServiceKind, TranslationKey> = {
  'openai-compatible': 'voice.settings.remote.form.kindHint.openai',
  deployed: 'voice.settings.remote.form.kindHint.deployed',
  dashscope: 'voice.settings.remote.form.kindHint.dashscope',
}

const BASE_URL_PLACEHOLDER_KEYS: Record<VoiceRemoteServiceKind, TranslationKey> = {
  'openai-compatible': 'voice.settings.remote.form.baseUrlPlaceholder.openai',
  deployed: 'voice.settings.remote.form.baseUrlPlaceholder.deployed',
  dashscope: 'voice.settings.remote.form.baseUrlPlaceholder.dashscope',
}

type VoiceRemoteServiceRowProps = {
  provider: VoiceProviderStatus
  /** Undefined for a service supplied by server environment variables (read-only). */
  service?: VoiceRemoteService
  active: boolean
  groupName: string
  onSelect: () => void
  onEdit?: () => void
  onDelete?: () => void
}

/** One configured remote service (or the read-only env-configured one) in the model list. */
export function VoiceRemoteServiceRow({
  provider,
  service,
  active,
  groupName,
  onSelect,
  onEdit,
  onDelete,
}: VoiceRemoteServiceRowProps) {
  const t = useTranslation()
  const nameId = useId()
  const detailId = useId()
  const { info, preparation } = provider
  const { phase } = preparation
  const kindLabel = service
    ? t(KIND_LABEL_KEYS[service.kind])
    : t('voice.settings.remote.kind.env')

  const summary = service
    ? service.kind !== 'deployed'
      ? `${service.baseUrl} · ${service.model}`
      : `${service.baseUrl} · ${t('voice.settings.remote.deployedModelNote')}`
    : t('voice.settings.remote.env.description')

  return (
    <div
      data-testid="voice-remote-service-row"
      data-provider={info.id}
      data-phase={phase}
      data-active={active || undefined}
      className="flex items-start gap-3 px-4 py-3.5"
    >
      <input
        type="radio"
        name={groupName}
        checked={active}
        disabled={phase !== 'ready'}
        onChange={onSelect}
        aria-labelledby={nameId}
        aria-describedby={detailId}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] disabled:cursor-not-allowed"
      />

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span id={nameId} className="min-w-0 text-[13px] font-medium leading-5 text-[var(--color-text-primary)]">
            {info.name}
          </span>
          <Badge tone="neutral" size="xs" pill={false}>{kindLabel}</Badge>
          {active ? <Badge tone="success" size="xs" pill={false}>{t('voice.settings.model.activeBadge')}</Badge> : null}
        </div>
        <div id={detailId} className="space-y-0.5 text-xs leading-[1.5] text-[var(--color-text-tertiary)]">
          <p className="break-all">{summary}</p>
          <p>{t('voice.settings.remote.audioNotice')}</p>
          {phase === 'ready' && !active ? <p>{t('voice.settings.model.switchHint')}</p> : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {phase === 'ready' ? (
          <span className="inline-flex items-center gap-1 text-xs text-[var(--color-success)]">
            <Check size={14} strokeWidth={1.75} aria-hidden="true" />
            {t('voice.settings.model.cloudReady')}
          </span>
        ) : null}
        {service && onEdit ? (
          <IconButton
            icon={<Pencil size={15} strokeWidth={1.75} aria-hidden="true" />}
            label={t('voice.settings.remote.editNamed', { name: info.name })}
            size="sm"
            tone="muted"
            onClick={onEdit}
          />
        ) : null}
        {service && onDelete ? (
          <IconButton
            icon={<Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />}
            label={active
              ? t('voice.settings.remote.deleteActiveHint')
              : t('voice.settings.remote.deleteNamed', { name: info.name })}
            size="sm"
            tone="muted"
            hoverTone="danger"
            disabled={active}
            onClick={onDelete}
          />
        ) : null}
      </div>
    </div>
  )
}

type VoiceRemoteServiceDialogProps = {
  open: boolean
  /** Null creates a new service; an existing service edits it. */
  service: VoiceRemoteService | null
  onClose: () => void
  onSaved: (service: VoiceRemoteService, created: boolean) => void | Promise<void>
}

const EMPTY_SERVICE: VoiceRemoteService = {
  id: '',
  kind: 'openai-compatible',
  name: '',
  baseUrl: '',
  model: '',
  hasApiKey: false,
}

/** Add / edit dialog for a remote speech service. The API key is write-only. */
export function VoiceRemoteServiceDialog({
  open,
  service,
  onClose,
  onSaved,
}: VoiceRemoteServiceDialogProps) {
  const t = useTranslation()
  const formId = useId()
  const createRemoteService = useVoiceInputStore(state => state.createRemoteService)
  const updateRemoteService = useVoiceInputStore(state => state.updateRemoteService)

  const editing = service !== null
  const [kind, setKind] = useState<VoiceRemoteServiceKind>('openai-compatible')
  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [timeoutMs, setTimeoutMs] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    const source = service ?? EMPTY_SERVICE
    setKind(source.kind)
    setName(source.name)
    setBaseUrl(source.baseUrl)
    setModel(source.kind !== 'deployed' ? source.model : '')
    setApiKey('')
    setTimeoutMs(source.timeoutMs !== undefined ? String(source.timeoutMs) : '')
    setError(null)
    setSaving(false)
  }, [open, service])

  const submit = async () => {
    if (saving) return
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError(t('voice.settings.remote.form.error.name'))
      return
    }
    const trimmedUrl = baseUrl.trim()
    let validUrl = false
    try {
      const parsed = new URL(trimmedUrl)
      validUrl = parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
      validUrl = false
    }
    if (!validUrl) {
      setError(t('voice.settings.remote.form.error.baseUrl'))
      return
    }
    if (kind !== 'deployed' && !model.trim()) {
      setError(t('voice.settings.remote.form.error.model'))
      return
    }
    if (kind === 'deployed' && !service?.hasApiKey && !apiKey.trim()) {
      setError(t('voice.settings.remote.form.error.apiKey'))
      return
    }
    if (kind === 'dashscope' && !service?.hasApiKey && !apiKey.trim()) {
      setError(t('voice.settings.remote.form.error.dashscopeKey'))
      return
    }
    let parsedTimeout: number | undefined
    if (timeoutMs.trim()) {
      const value = Number(timeoutMs)
      if (!Number.isInteger(value) || value < 1000 || value > 600_000) {
        setError(t('voice.settings.remote.form.error.timeout'))
        return
      }
      parsedTimeout = value
    }

    const payload: VoiceRemoteServiceInput = {
      kind,
      name: trimmedName,
      baseUrl: trimmedUrl,
      ...(kind !== 'deployed' ? { model: model.trim() } : {}),
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(parsedTimeout !== undefined ? { timeoutMs: parsedTimeout } : {}),
    }
    setSaving(true)
    setError(null)
    try {
      const saved = service
        ? await updateRemoteService(service.id, payload)
        : await createRemoteService(payload)
      await onSaved(saved, !service)
      onClose()
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : t('voice.settings.remote.form.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  const tokenPlaceholder = service?.hasApiKey ? t('voice.settings.remote.form.apiKeySavedHint') : undefined
  const keyHint = kind === 'deployed'
    ? t('voice.settings.remote.form.tokenHint')
    : kind === 'dashscope'
      ? t('voice.settings.remote.form.dashscopeKeyHint')
      : t('voice.settings.remote.form.apiKeyHint')
  const baseUrlHint = kind === 'dashscope'
    ? t('voice.settings.remote.form.baseUrlHint.dashscope')
    : t('voice.settings.remote.form.baseUrlHint')

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={editing ? t('voice.settings.remote.editTitle') : t('voice.settings.remote.addTitle')}
      width={520}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={saving}>
            {t('voice.settings.remote.form.save')}
          </Button>
        </>
      )}
    >
      <form
        id={formId}
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <SelectField<VoiceRemoteServiceKind>
          label={t('voice.settings.remote.form.kind')}
          value={kind}
          onChange={setKind}
          hint={t(KIND_HINT_KEYS[kind])}
          options={[
            { value: 'openai-compatible', label: t('voice.settings.remote.kind.openai') },
            { value: 'deployed', label: t('voice.settings.remote.kind.deployed') },
            { value: 'dashscope', label: t('voice.settings.remote.kind.dashscope') },
          ]}
        />
        <Input
          label={t('voice.settings.remote.form.name')}
          value={name}
          onChange={event => setName(event.target.value)}
          placeholder={t('voice.settings.remote.form.namePlaceholder')}
          required
        />
        <Input
          label={t('voice.settings.remote.form.baseUrl')}
          value={baseUrl}
          onChange={event => setBaseUrl(event.target.value)}
          placeholder={t(BASE_URL_PLACEHOLDER_KEYS[kind])}
          hint={baseUrlHint}
          mono
          required
        />
        {kind !== 'deployed' ? (
          <Input
            label={t('voice.settings.remote.form.model')}
            value={model}
            onChange={event => setModel(event.target.value)}
            placeholder={t(kind === 'dashscope'
              ? 'voice.settings.remote.form.modelPlaceholder.dashscope'
              : 'voice.settings.remote.form.modelPlaceholder')}
            mono
            required
          />
        ) : null}
        <Input
          label={kind === 'deployed' ? t('voice.settings.remote.form.token') : t('voice.settings.remote.form.apiKey')}
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={event => setApiKey(event.target.value)}
          placeholder={tokenPlaceholder}
          hint={service?.hasApiKey
            ? t(kind === 'deployed' ? 'voice.settings.remote.form.tokenSavedHint' : 'voice.settings.remote.form.apiKeySavedHint')
            : keyHint}
          mono
          required={(kind === 'deployed' || kind === 'dashscope') && !service?.hasApiKey}
        />
        <Input
          label={t('voice.settings.remote.form.timeout')}
          type="number"
          inputMode="numeric"
          min={1000}
          max={600_000}
          step={1000}
          value={timeoutMs}
          onChange={event => setTimeoutMs(event.target.value)}
          placeholder={t('voice.settings.remote.form.timeoutPlaceholder')}
          hint={t('voice.settings.remote.form.timeoutHint')}
          mono
        />
        {error ? <p role="alert" className="text-xs leading-5 text-[var(--color-error)]">{error}</p> : null}
      </form>
    </Modal>
  )
}
