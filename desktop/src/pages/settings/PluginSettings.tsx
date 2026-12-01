import { useTranslation } from '@/i18n'
import { SettingsPageHeader } from '@/components/settings/SettingsSection'
import { usePluginStore } from '@/stores/pluginStore'
import { PluginList } from '@/components/plugins/PluginList'
import { PluginDetail } from '@/components/plugins/PluginDetail'

export function PluginSettings() {
  const selectedPlugin = usePluginStore((s) => s.selectedPlugin)
  const t = useTranslation()

  if (selectedPlugin) {
    return (
      <div className="w-full min-w-0">
        <PluginDetail />
      </div>
    )
  }

  return (
    <div className="w-full min-w-0">
      <SettingsPageHeader
        title={t('settings.tab.plugins')}
        description={t('settings.plugins.description')}
        className="mb-5"
      />
      <PluginList />
    </div>
  )
}
