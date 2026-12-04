import { useState } from 'react'
import { Upload } from 'lucide-react'
import { useTranslation } from '@/i18n'
import { SettingsPageHeader } from '@/components/settings/SettingsSection'
import { useSkillStore } from '@/stores/skillStore'
import { useSessionStore } from '@/stores/sessionStore'
import { isPublicAccessRuntime } from '@/lib/publicAccessRuntime'
import { Button } from '@/components/ui/Button'
import { SkillList } from '@/components/skills/SkillList'
import { SkillDetail } from '@/components/skills/SkillDetail'
import { SkillUploadDialog } from '@/components/skills/SkillUploadDialog'

export function SkillSettings() {
  const selectedSkill = useSkillStore((s) => s.selectedSkill)
  const sessions = useSessionStore((s) => s.sessions)
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const [uploadOpen, setUploadOpen] = useState(false)
  const t = useTranslation()
  // Same cwd rule as SkillList's fetch, so the post-upload refresh hits the
  // list the user is looking at.
  const currentWorkDir = sessions.find((session) => session.id === activeSessionId)?.workDir || undefined

  if (selectedSkill) {
    return (
      <div className="w-full min-w-0">
        <SkillDetail />
      </div>
    )
  }

  return (
    <div className="w-full min-w-0">
      <SettingsPageHeader
        title={t('settings.tab.skills')}
        description={t('settings.skills.description')}
        className="mb-5"
        action={!isPublicAccessRuntime() ? (
          <Button
            variant="primary"
            size="base"
            data-testid="skill-upload-open"
            icon={<Upload size={14} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => setUploadOpen(true)}
          >
            {t('settings.skills.upload.action')}
          </Button>
        ) : undefined}
      />
      <SkillList />
      <SkillUploadDialog open={uploadOpen} onClose={() => setUploadOpen(false)} cwd={currentWorkDir} />
    </div>
  )
}