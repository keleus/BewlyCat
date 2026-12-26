<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { localSettings, settings } from '~/logic'

import ChangeWallpaper from '../components/ChangeWallpaper.vue'
import FontFamilyInput from '../components/FontFamilyInput.vue'
import SettingsItem from '../components/SettingsItem.vue'
import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import SettingsSwitch from '../components/SettingsSwitch.vue'

const { t } = useI18n()

const fontPreferenceOptions = computed(() => {
  return [
    {
      label: t('settings.customize_font_opt.default'),
      value: 'default',
    },
    {
      label: t('settings.customize_font_opt.recommend'),
      value: 'recommend',
    },
    {
      label: t('settings.customize_font_opt.custom'),
      value: 'custom',
    },
  ]
})

const showWallpaperGroup = computed(() => {
  return !settings.value.useOriginalBilibiliHomepage || settings.value.videoPageGlassStyle
})
</script>

<template>
  <div>
    <ChangeWallpaper v-if="showWallpaperGroup" type="global" />

    <SettingsItemGroup :title="$t('settings.group_fonts')">
      <SettingsItem :title="$t('settings.customize_font')" right-width="auto">
        <Select v-model="settings.customizeFont" :options="fontPreferenceOptions" w="160px" />
        <template v-if="settings.customizeFont === 'custom'" #bottom>
          <FontFamilyInput v-model="settings.fontFamily" />
          <div
            class="bew-control-text"
            text="$bew-text-2"
            mt-1
            v-html="t('settings.customize_font_desc')"
          />
        </template>
      </SettingsItem>
      <SettingsSwitch
        :title="$t('settings.remove_the_indent_from_chinese_punctuation')"
        :desc="$t('settings.remove_the_indent_from_chinese_punctuation_desc')"
        v-model="settings.removeTheIndentFromChinesePunctuation"
      />
      <SettingsSwitch
        :title="$t('settings.cjk_latin_autospace')"
        :desc="$t('settings.cjk_latin_autospace_desc')"
        v-model="settings.enableCjkLatinAutospace"
      />
      <SettingsSwitch
        :title="$t('settings.override_danmaku_font')"
        :desc="$t('settings.override_danmaku_font_desc')"
        v-model="settings.overrideDanmakuFont"
      />
    </SettingsItemGroup>

    <SettingsItemGroup>
      <SettingsSwitch
        :title="$t('settings.customize_css')"
        :desc="$t('settings.customize_css_desc')"
        warning
        icon="i-tabler-alert-triangle"
        :badge="$t('settings.badge_advanced')"
        v-model="localSettings.customizeCSS"
      >
        <template v-if="localSettings.customizeCSS" #bottom>
          <CodeEditor
            v-model="localSettings.customizeCSSContent"
            language="css"
            @keydown.stop.passive="() => {}"
          />
        </template>
      </SettingsSwitch>
    </SettingsItemGroup>
  </div>
</template>
