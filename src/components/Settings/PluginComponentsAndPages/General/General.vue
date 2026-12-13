<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { settings } from '~/logic'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSectionHeading from '../../components/SettingsSectionHeading.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import ModuleSettings from './ModuleSettings.vue'

const { t, locale } = useI18n()

const langOptions = computed(() => {
  return [
    {
      label: t('settings.select_language_opt.mandarin_cn'),
      value: 'cmn-CN',
    },
    {
      label: t('settings.select_language_opt.mandarin_tw'),
      value: 'cmn-TW',
    },
    {
      label: t('settings.select_language_opt.english'),
      value: 'en',
    },
    {
      label: t('settings.select_language_opt.jyut'),
      value: 'jyut',
    },
  ]
})

watch(
  () => settings.value.language,
  (newValue) => {
    locale.value = newValue
  },
)
</script>

<template>
  <div>
    <SettingsSectionHeading
      :title="$t('settings.menu_general')"
      :desc="$t('settings.category_general_desc')"
      icon="i-mingcute:settings-3-fill"
    />

    <SettingsItemGroup :title="$t('settings.group_language')">
      <SettingsItem :title="$t('settings.select_language')" right-width="auto">
        <Select v-model="settings.language" :options="langOptions" w="160px" />
      </SettingsItem>
    </SettingsItemGroup>

    <SettingsItemGroup :title="$t('settings.group_interaction')">
      <SettingsSwitch
        :title="$t('settings.touch_screen_optimization')"
        :desc="$t('settings.touch_screen_optimization_desc')"
        v-model="settings.touchScreenOptimization"
      />
      <SettingsSwitch
        :title="$t('settings.enable_quick_settings_menu')"
        :desc="$t('settings.enable_quick_settings_menu_desc')"
        v-model="settings.enableQuickSettingsMenu"
      />
    </SettingsItemGroup>

    <ModuleSettings />
  </div>
</template>

<style lang="scss" scoped></style>
