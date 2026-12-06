<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import {
  canRequestDownloadsPermissionDirectly,
  getDownloadsPermissionStatus,
  subscribeDownloadsPermissionChanges,
} from '~/utils/videoScreenshotDownload'

type PromptState = 'checking' | 'ready' | 'granted' | 'denied' | 'unsupported'

const { t } = useI18n()

const state = ref<PromptState>('checking')
const requesting = ref(false)
let unsubscribePermissionChanges: (() => void) | undefined

async function checkPermission() {
  if (!canRequestDownloadsPermissionDirectly()) {
    state.value = 'unsupported'
    return
  }

  const status = await getDownloadsPermissionStatus()
  if (!status.supported) {
    state.value = 'unsupported'
    return
  }

  state.value = status.granted ? 'granted' : 'ready'
}

async function requestPermission() {
  if (requesting.value) return
  if (!canRequestDownloadsPermissionDirectly()) {
    state.value = 'unsupported'
    return
  }

  requesting.value = true
  try {
    // 直接在扩展页点击回调中同步调用，确保 Chrome / Firefox 保留用户手势激活。
    const granted = await browser.permissions.request({ permissions: ['downloads'] })
    state.value = granted ? 'granted' : 'denied'
  } catch (error) {
    console.error('[BewlyCat] 请求下载权限失败:', error)
    await checkPermission()
  } finally {
    requesting.value = false
  }
}

async function closePage() {
  try {
    const currentTab = await browser.tabs.getCurrent()
    if (currentTab?.id !== undefined) {
      await browser.tabs.remove(currentTab.id)
      return
    }
  } catch {
    // 回退到 window.close()
  }
  window.close()
}

onMounted(() => {
  void checkPermission()
  unsubscribePermissionChanges = subscribeDownloadsPermissionChanges((status) => {
    if (!status.supported) state.value = 'unsupported'
    else if (status.granted) state.value = 'granted'
    else if (state.value === 'granted') state.value = 'ready'
  })
})

onBeforeUnmount(() => {
  unsubscribePermissionChanges?.()
  unsubscribePermissionChanges = undefined
})
</script>

<template>
  <main class="downloads-permission-page">
    <section class="downloads-permission-card">
      <header class="downloads-permission-header">
        <div class="downloads-permission-icon" aria-hidden="true">
          <div class="i-tabler-folder-down" />
        </div>
        <h1 class="downloads-permission-title">
          {{ t('settings.video_screenshot_downloads_permission_prompt.title') }}
        </h1>
      </header>

      <p class="downloads-permission-desc">
        {{ t('settings.video_screenshot_downloads_permission_prompt.desc') }}
      </p>

      <p
        v-if="state === 'granted'"
        class="downloads-permission-status is-success"
        role="status"
        aria-live="polite"
      >
        {{ t('settings.video_screenshot_downloads_permission_prompt.granted') }}
      </p>
      <p
        v-else-if="state === 'denied'"
        class="downloads-permission-status is-warning"
        role="status"
        aria-live="polite"
      >
        {{ t('settings.video_screenshot_downloads_permission_prompt.denied') }}
      </p>
      <p
        v-else-if="state === 'unsupported'"
        class="downloads-permission-status is-neutral"
        role="status"
        aria-live="polite"
      >
        {{ t('settings.video_screenshot_downloads_permission_prompt.unsupported') }}
      </p>

      <div class="downloads-permission-actions">
        <template v-if="state === 'granted' || state === 'unsupported'">
          <Button type="primary" @click="closePage">
            {{ t('settings.video_screenshot_downloads_permission_prompt.close_btn') }}
          </Button>
        </template>
        <template v-else>
          <Button type="secondary" @click="closePage">
            {{ t('settings.video_screenshot_downloads_permission_prompt.close_btn') }}
          </Button>
          <Button
            type="primary"
            :disabled="requesting || state === 'checking'"
            @click="requestPermission"
          >
            {{
              state === 'denied'
                ? t('settings.video_screenshot_downloads_permission_prompt.retry_btn')
                : t('settings.video_screenshot_downloads_permission_prompt.grant_btn')
            }}
          </Button>
        </template>
      </div>
    </section>
  </main>
</template>

<style lang="scss" scoped>
.downloads-permission-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--bew-space-6);
  box-sizing: border-box;
  background-color: var(--bew-bg);
}

.downloads-permission-card {
  width: 100%;
  max-width: 480px;
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-4);
  padding: var(--bew-space-6);
  box-sizing: border-box;
  background-color: var(--bew-elevated-solid);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-modal-radius);
  box-shadow: var(--bew-shadow-2);
}

.downloads-permission-header {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
}

.downloads-permission-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: var(--bew-interactive-radius);
  background-color: var(--bew-theme-color-10);
  color: var(--bew-theme-color);
  font-size: var(--bew-icon-size-md);
}

.downloads-permission-title {
  margin: 0;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-heading);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-heading);
}

.downloads-permission-desc {
  margin: 0;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-body);
}

.downloads-permission-status {
  margin: 0;
  padding: var(--bew-space-3);
  border-radius: var(--bew-interactive-radius);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-control);

  &.is-success {
    color: var(--bew-success-color);
    background-color: var(--bew-success-color-10);
  }

  &.is-warning {
    color: var(--bew-warning-color);
    background-color: var(--bew-warning-color-10);
  }

  &.is-neutral {
    color: var(--bew-text-2);
    background-color: var(--bew-fill-1);
  }
}

.downloads-permission-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--bew-space-3);
  padding-top: var(--bew-space-2);
}
</style>
