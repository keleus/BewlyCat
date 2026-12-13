<script lang="ts" setup>
import { settings } from '~/logic'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'

import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import LinkOpening from '../../Navigation/LinkOpening.vue'

const isBewlyTopBarEnabled = computed(() =>
  shouldShowBewlyTopBar(
    settings.value.enableTopBarModule,
    settings.value.enableTopBar,
    settings.value.useOriginalBilibiliTopBar,
  ),
)
</script>

<template>
  <div>
    <LinkOpening />

    <SettingsItemGroup :title="$t('settings.group_drawer_behavior')">
      <SettingsSwitch
        v-if="isBewlyTopBarEnabled"
        :title="$t('settings.open_notifications_page_as_drawer')"
        v-model="settings.openNotificationsPageAsDrawer"
      />
      <SettingsSwitch
        :title="$t('settings.close_drawer_without_pressing_esc_again')"
        v-model="settings.closeDrawerWithoutPressingEscAgain"
      >
        <template #title>
          <span v-html="$t('settings.close_drawer_without_pressing_esc_again')" />
        </template>
      </SettingsSwitch>
      <SettingsSwitch
        :title="$t('settings.show_drawer_esc_hint')"
        :desc="$t('settings.show_drawer_esc_hint_desc')"
        v-model="settings.showDrawerEscHint"
      />
    </SettingsItemGroup>

    <!-- 横向滚动列表只出现在 Bewly 番剧页。 -->
    <SettingsItemGroup
      v-if="!settings.useOriginalBilibiliHomepage"
      :title="$t('settings.group_list_scrolling')"
    >
      <SettingsSwitch
        :title="$t('settings.enable_horizontal_scrolling')"
        :desc="$t('settings.enable_horizontal_scrolling_desc')"
        v-model="settings.enableHorizontalScrolling"
      />
    </SettingsItemGroup>
  </div>
</template>
