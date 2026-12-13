<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { settings } from '~/logic'

import SettingsItem from '../components/SettingsItem.vue'
import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import SettingsSwitch from '../components/SettingsSwitch.vue'

const { t } = useI18n()

// 关闭 / 仅提醒 / 自动领取三选一，底层仍读写 showBCoinReceiveReminder 与 autoReceiveBCoinCoupon。
type BCoinCouponMode = 'off' | 'remind' | 'auto'

const bcoinCouponMode = computed<BCoinCouponMode>({
  get: () => {
    if (!settings.value.showBCoinReceiveReminder) return 'off'
    return settings.value.autoReceiveBCoinCoupon ? 'auto' : 'remind'
  },
  set: (mode) => {
    if (mode === 'off') {
      settings.value.showBCoinReceiveReminder = false
      return
    }
    settings.value.showBCoinReceiveReminder = true
    settings.value.autoReceiveBCoinCoupon = mode === 'auto'
  },
})

const bcoinCouponModeOptions = computed<{ label: string; value: BCoinCouponMode }[]>(() => [
  { label: t('settings.bcoin_coupon_mode_opt.off'), value: 'off' },
  { label: t('settings.bcoin_coupon_mode_opt.remind'), value: 'remind' },
  { label: t('settings.bcoin_coupon_mode_opt.auto'), value: 'auto' },
])
</script>

<template>
  <div>
    <SettingsItemGroup :title="$t('settings.group_common')">
      <SettingsSwitch
        :title="$t('settings.enable_native_home_feed_history')"
        :desc="$t('settings.enable_native_home_feed_history_desc')"
        v-model="settings.enableNativeHomeFeedHistory"
      />
      <SettingsSwitch
        :title="$t('settings.prevent_mobile_redirect')"
        :desc="$t('settings.prevent_mobile_redirect_desc')"
        v-model="settings.preventMobileRedirect"
      />
    </SettingsItemGroup>

    <SettingsItemGroup
      :title="$t('settings.bilibili_features.vip_features')"
      :desc="$t('settings.category_bilibili_vip_desc')"
    >
      <SettingsItem
        :title="$t('settings.bcoin_coupon_mode')"
        :desc="$t('settings.bcoin_coupon_mode_desc')"
        right-width="auto"
      >
        <Select
          v-model="bcoinCouponMode"
          :aria-label="$t('settings.bcoin_coupon_mode')"
          :options="bcoinCouponModeOptions"
          w="160px"
        />
      </SettingsItem>
      <SettingsSwitch
        :title="$t('settings.auto_receive_vip_exp')"
        v-model="settings.autoReceiveVipExp"
      />
    </SettingsItemGroup>
  </div>
</template>
