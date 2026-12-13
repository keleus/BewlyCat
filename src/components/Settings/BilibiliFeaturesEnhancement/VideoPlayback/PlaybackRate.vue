<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Button from '~/components/Button.vue'
import Input from '~/components/Input.vue'
import { settings } from '~/logic'
import { normalizePlaybackRate, normalizePlaybackRateStep } from '~/utils/playbackRate'
import { requestBilibiliTab } from '~/utils/settingsPage'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import SettingsSwitchField from '../../components/SettingsSwitchField.vue'

const { t } = useI18n()
const toast = useToast()

const defaultPlaybackRateEnabled = computed({
  get: () => !settings.value.rememberPlaybackRate && settings.value.enableDefaultPlaybackRate,
  set: (enabled: boolean) => {
    if (settings.value.rememberPlaybackRate && enabled) return
    settings.value.enableDefaultPlaybackRate = enabled
  },
})

function updateRememberPlaybackRate(enabled: boolean) {
  if (enabled && settings.value.enableDefaultPlaybackRate) {
    settings.value = {
      ...settings.value,
      rememberPlaybackRate: true,
      enableDefaultPlaybackRate: false,
    }
    toast.info(t('settings.remember_playback_rate_disabled_default_notice'))
    return
  }
  settings.value.rememberPlaybackRate = enabled
}

const rate = ref<string | number>(settings.value.savedPlaybackRate)
const step = ref<string | number>(settings.value.playbackRateStep)

watch(
  () => settings.value.playbackRateStep,
  (value) => (step.value = value),
)

function saveStep() {
  const value = step.value === '' ? Number.NaN : Number(step.value)
  settings.value.playbackRateStep = normalizePlaybackRateStep(value)
  step.value = settings.value.playbackRateStep
}

async function applyRate() {
  const value = rate.value === '' ? Number.NaN : Number(rate.value)
  if (!Number.isFinite(value)) return
  rate.value = normalizePlaybackRate(value)
  if (await requestBilibiliTab<boolean>({ action: 'applyPlaybackRate', rate: rate.value }))
    toast.success(t('player_state.speed', { rate: rate.value }))
  else toast.info(t('settings.custom_playback_rate_no_video'))
}
</script>

<template>
  <SettingsItemGroup :title="t('settings.group_playback_rate')">
    <SettingsSwitch
      :model-value="settings.rememberPlaybackRate"
      :title="t('settings.remember_playback_rate')"
      :desc="t('settings.remember_playback_rate_desc')"
      @update:model-value="updateRememberPlaybackRate"
    />
    <SettingsSwitchField
      :title="t('settings.enable_default_playback_rate')"
      :desc="
        settings.rememberPlaybackRate
          ? t('settings.enable_default_playback_rate_disabled_desc')
          : t('settings.enable_default_playback_rate_desc')
      "
      v-model="defaultPlaybackRateEnabled"
      :disabled="settings.rememberPlaybackRate"
      v-model:value="settings.defaultPlaybackRate"
      :field-title="t('settings.default_playback_rate')"
      :field-help="t('settings.default_playback_rate_desc')"
      :min="0.25"
      :max="5"
      :step="0.01"
      unit="×"
      :normalize="normalizePlaybackRate"
    />
    <SettingsItem
      :title="t('settings.custom_playback_rate')"
      :desc="t('settings.custom_playback_rate_desc')"
      right-width="auto"
    >
      <div flex="~ wrap items-center gap-2">
        <Input
          v-model="rate"
          type="number"
          :min="0.25"
          :max="5"
          :step="0.01"
          w="100px"
          :aria-label="t('settings.custom_playback_rate')"
          @enter="applyRate"
        />
        <Button @click="applyRate">
          {{ t('settings.custom_playback_rate_apply') }}
        </Button>
      </div>
    </SettingsItem>
    <SettingsItem
      :title="t('settings.playback_rate_step')"
      :desc="t('settings.playback_rate_step_desc')"
      right-width="auto"
    >
      <Input
        v-model="step"
        type="number"
        :min="0.01"
        :max="1"
        :step="0.01"
        w="100px"
        :aria-label="t('settings.playback_rate_step')"
        @blur="saveStep"
        @enter="saveStep"
      />
    </SettingsItem>
    <SettingsSwitch
      :title="t('settings.enable_stepless_playback_rate')"
      :desc="t('settings.enable_stepless_playback_rate_desc')"
      v-model="settings.enableSteplessPlaybackRate"
    />
  </SettingsItemGroup>
</template>
