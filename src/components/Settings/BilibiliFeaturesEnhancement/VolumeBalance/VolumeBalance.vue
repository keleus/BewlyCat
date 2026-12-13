<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { settings } from '~/logic'
import { normalizeKeyboardVolumeStep } from '~/utils/keyboardVolume'
import { normalizeWheelVolumeStep } from '~/utils/wheelVolume'

import SettingsGrid from '../../components/SettingsGrid.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSliderRow from '../../components/SettingsSliderRow.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import SettingsSwitchField from '../../components/SettingsSwitchField.vue'

const { t } = useI18n()
</script>

<template>
  <div>
    <SettingsItemGroup :title="t('settings.group_volume_control')">
      <SettingsSwitchField
        v-model="settings.customFullscreenWheelVolume"
        v-model:value="settings.fullscreenWheelVolumeStep"
        :title="t('settings.fullscreen_wheel_volume')"
        :desc="t('settings.fullscreen_wheel_volume_desc')"
        :field-title="t('settings.fullscreen_wheel_volume_step')"
        :field-help="t('settings.fullscreen_wheel_volume_step_desc')"
        :min="1"
        :max="50"
        :step="1"
        unit="%"
        :normalize="normalizeWheelVolumeStep"
      />

      <SettingsSwitchField
        v-model="settings.customKeyboardVolume"
        v-model:value="settings.keyboardVolumeStep"
        :title="t('settings.keyboard_volume')"
        :desc="t('settings.keyboard_volume_desc')"
        :field-title="t('settings.keyboard_volume_step')"
        :field-help="t('settings.keyboard_volume_step_desc')"
        :min="1"
        :max="50"
        :step="1"
        unit="%"
        :normalize="normalizeKeyboardVolumeStep"
      />
    </SettingsItemGroup>

    <SettingsItemGroup :title="t('settings.local_loudness.title')">
      <SettingsSwitch
        :title="t('settings.local_loudness.enable')"
        :desc="t('settings.local_loudness.description')"
        v-model="settings.localLoudnessEnabled"
      />
      <SettingsGrid v-if="settings.localLoudnessEnabled">
        <SettingsSliderRow
          v-model="settings.localLoudnessTarget"
          :title="t('settings.local_loudness.target')"
          :desc="t('settings.local_loudness.target_desc')"
          :min="-24"
          :max="-14"
          unit=" LUFS"
        />
        <SettingsSliderRow
          v-model="settings.localLoudnessStrength"
          :title="t('settings.local_loudness.strength')"
          :desc="t('settings.local_loudness.strength_desc')"
          :min="40"
          :max="100"
          unit="%"
        />
      </SettingsGrid>
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="t('settings.player_adjustment.title')"
      :desc="t('settings.player_adjustment.desc')"
    >
      <SettingsSwitch
        :title="t('settings.show_video_loudness_button')"
        :desc="t('settings.show_video_loudness_button_desc')"
        v-model="settings.showLocalLoudnessControl"
      />
      <SettingsGrid>
        <SettingsSwitch
          :title="t('settings.player_adjustment.show_picture')"
          :desc="t('settings.player_adjustment.show_picture_desc')"
          v-model="settings.playerPictureAdjustmentEnabled"
        />
        <SettingsSwitch
          :title="t('settings.player_adjustment.show_audio_delay')"
          :desc="t('settings.player_adjustment.show_audio_delay_desc')"
          v-model="settings.playerAudioDelayEnabled"
        />
      </SettingsGrid>
    </SettingsItemGroup>
  </div>
</template>
