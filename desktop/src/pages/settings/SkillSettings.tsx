import { useTranslation } from '@/i18n'
import { SettingsPageHeader } from '@/components/settings/SettingsSection'
import { useSkillStore } from '@/stores/skillStore'
import { SkillList } from '@/components/skills/SkillList'
import { SkillDetail } from '@/components/skills/SkillDetail'

export function SkillSettings() {
  const selectedSkill = useSkillStore((s) => s.selectedSkill)
  const t = useTranslation()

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
      />
      <SkillList />
    </div>
  )
}
