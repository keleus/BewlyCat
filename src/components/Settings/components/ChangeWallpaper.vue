<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import SegmentIndicator from '~/components/SegmentIndicator.vue'
import Select from '~/components/Select.vue'
import { useDark } from '~/composables/useDark'
import { importSettingsStorage } from '~/composables/useSettingsStorage'
import { WALLPAPERS } from '~/constants/imgs'
import {
  localSettings,
  localSettingsReady,
  settings,
  settingsReady,
  waitForInlineWallpaperMigration,
} from '~/logic'
import {
  extractWallpaperId,
  generateWallpaperId,
  hasLocalWallpaper,
  isLocalWallpaperUrl,
  isWallpaperDataUrl,
  localWallpapersIndexLoaded,
  removeLocalWallpaper,
  storeLocalWallpaperDataUrl,
} from '~/utils/localWallpaper'
import { compressAndResizeImage, readFileAsDataUrl } from '~/utils/main'
import type { LocalWallpaperSlotKey, WallpaperSettingKey } from '~/utils/wallpaper'
import {
  acquireWallpaperSource,
  LOCAL_WALLPAPER_SLOT_KEYS,
  WALLPAPER_SETTING_KEYS,
} from '~/utils/wallpaper'
import {
  DEFAULT_WALLPAPER_CACHE_HOURS,
  isPermanentWallpaperCache,
  WALLPAPER_CACHE_PERMANENT,
} from '~/utils/wallpaperCache'

import SettingsGrid from './SettingsGrid.vue'
import SettingsItem from './SettingsItem.vue'
import SettingsItemGroup from './SettingsItemGroup.vue'
import SettingsSliderRow from './SettingsSliderRow.vue'
import SettingsSwitch from './SettingsSwitch.vue'

const props = defineProps<Props>()

interface Props {
  type: 'global' | 'searchPage'
}
type WallpaperMode = 'buildIn' | 'byUrl'
type EditingTheme = 'light' | 'dark'
type WallpaperCacheMode = 'off' | 'permanent' | 'custom'

const { t } = useI18n()
const toast = useToast()
const pendingUploads = new Map<WallpaperSettingKey, File>()
const { isDark } = useDark()
const uploadWallpaperRef = ref<HTMLInputElement | null>(null)
const editingTheme = ref<EditingTheme>(isDark.value ? 'dark' : 'light')

const isGlobal = computed(() => props.type === 'global')

function hasAnyActiveGlobalWallpaper() {
  return Boolean(
    settings.value.wallpaper ||
    (settings.value.individuallySetDarkModeWallpaper && settings.value.darkModeWallpaper),
  )
}

const individuallySetDarkModeWallpaper = computed<boolean>({
  get: () =>
    isGlobal.value
      ? settings.value.individuallySetDarkModeWallpaper
      : settings.value.searchPageIndividuallySetDarkModeWallpaper,
  set: (enabled) => {
    if (isGlobal.value) settings.value.individuallySetDarkModeWallpaper = enabled
    else settings.value.searchPageIndividuallySetDarkModeWallpaper = enabled

    if (enabled) {
      editingTheme.value = isDark.value ? 'dark' : 'light'
      const lightUrl = isGlobal.value
        ? settings.value.wallpaper
        : settings.value.searchPageWallpaper
      const lightMode = isGlobal.value
        ? settings.value.wallpaperMode
        : settings.value.searchPageWallpaperMode
      const darkUrl = isGlobal.value
        ? settings.value.darkModeWallpaper
        : settings.value.searchPageDarkModeWallpaper

      // 首次开启且深色模式尚未设置壁纸时，沿用当前浅色壁纸，避免切开开关后深色模式立即变空。
      if (!darkUrl && lightUrl) {
        const canCopyLocal =
          !isLocalWallpaper(lightUrl) ||
          !localSettings.value.locallyUploadedDarkWallpaper ||
          localSettings.value.locallyUploadedDarkWallpaper.url === lightUrl

        if (canCopyLocal) {
          if (isGlobal.value) {
            settings.value.darkModeWallpaperMode = lightMode
            settings.value.darkModeWallpaper = lightUrl
          } else {
            settings.value.searchPageDarkModeWallpaperMode = lightMode
            settings.value.searchPageDarkModeWallpaper = lightUrl
          }

          if (
            isLocalWallpaper(lightUrl) &&
            !localSettings.value.locallyUploadedDarkWallpaper &&
            localSettings.value.locallyUploadedWallpaper?.url === lightUrl
          ) {
            localSettings.value.locallyUploadedDarkWallpaper = {
              ...localSettings.value.locallyUploadedWallpaper,
            }
          }
        }
      }
    } else if (isGlobal.value && !settings.value.wallpaper) {
      settings.value.enableWallpaperMasking = false
    }
  },
})

const isEditingDark = computed(
  () => individuallySetDarkModeWallpaper.value && editingTheme.value === 'dark',
)

const activeWallpaperKey = computed<WallpaperSettingKey>(() => {
  if (isGlobal.value) return isEditingDark.value ? 'darkModeWallpaper' : 'wallpaper'
  return isEditingDark.value ? 'searchPageDarkModeWallpaper' : 'searchPageWallpaper'
})

const activeLocalSlotKey = computed<LocalWallpaperSlotKey>(() =>
  isEditingDark.value ? 'locallyUploadedDarkWallpaper' : 'locallyUploadedWallpaper',
)

const activeLocalWallpaper = computed(() => localSettings.value[activeLocalSlotKey.value])

const wallpaperMode = computed<WallpaperMode>({
  get: () => {
    if (isGlobal.value)
      return isEditingDark.value
        ? settings.value.darkModeWallpaperMode
        : settings.value.wallpaperMode
    return isEditingDark.value
      ? settings.value.searchPageDarkModeWallpaperMode
      : settings.value.searchPageWallpaperMode
  },
  set: changeWallpaperType,
})

const isBuildInWallpaper = computed(() => wallpaperMode.value === 'buildIn')

const currentWallpaper = computed<string>({
  get: () => settings.value[activeWallpaperKey.value],
  set: changeWallpaper,
})

const wallpaperModeOptions = computed<{ label: string; value: WallpaperMode }[]>(() => [
  { label: t('settings.wallpaper_mode_opt.build_in'), value: 'buildIn' },
  { label: t('settings.wallpaper_mode_opt.by_url'), value: 'byUrl' },
])

const currentCacheTime = computed<number>({
  get: () =>
    isGlobal.value
      ? settings.value.wallpaperCacheTime
      : settings.value.searchPageWallpaperCacheTime,
  set: (value) => {
    if (isGlobal.value) settings.value.wallpaperCacheTime = value
    else settings.value.searchPageWallpaperCacheTime = value
  },
})

const lastCustomCacheHours = ref(
  currentCacheTime.value > 0 ? currentCacheTime.value : DEFAULT_WALLPAPER_CACHE_HOURS,
)

watch(currentCacheTime, (value) => {
  if (value > 0) lastCustomCacheHours.value = value
})

const wallpaperCacheMode = computed<WallpaperCacheMode>({
  get: () => {
    if (isPermanentWallpaperCache(currentCacheTime.value)) return 'permanent'
    return currentCacheTime.value > 0 ? 'custom' : 'off'
  },
  set: (mode) => {
    if (mode === 'off') {
      currentCacheTime.value = 0
      return
    }
    if (mode === 'permanent') {
      currentCacheTime.value = WALLPAPER_CACHE_PERMANENT
      return
    }
    currentCacheTime.value = Math.min(
      168,
      Math.max(1, Math.round(lastCustomCacheHours.value || DEFAULT_WALLPAPER_CACHE_HOURS)),
    )
  },
})

const wallpaperCacheHours = computed<number>({
  get: () => (currentCacheTime.value > 0 ? currentCacheTime.value : lastCustomCacheHours.value),
  set: (value) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return
    const clamped = Math.min(168, Math.max(1, Math.round(parsed)))
    lastCustomCacheHours.value = clamped
    currentCacheTime.value = clamped
  },
})

const wallpaperCacheModeOptions = computed<{ label: string; value: WallpaperCacheMode }[]>(() => [
  { label: t('settings.wallpaper_cache_mode_opt.off'), value: 'off' },
  { label: t('settings.wallpaper_cache_mode_opt.permanent'), value: 'permanent' },
  { label: t('settings.wallpaper_cache_mode_opt.custom'), value: 'custom' },
])

const isPreviewActive = ref(true)
onActivated(() => {
  isPreviewActive.value = true
})
onDeactivated(() => {
  isPreviewActive.value = false
})

const localIndexReady = ref(false)
void localWallpapersIndexLoaded.then(() => {
  localIndexReady.value = true
})

const resolvedUrlWallpaperPreview = ref('')
let urlPreviewRelease: (() => void) | null = null
let urlPreviewFallback = ''

function commitUrlWallpaperPreview(
  nextUrl: string,
  nextRelease: (() => void) | null,
  nextFallback = '',
) {
  const previousRelease = urlPreviewRelease
  urlPreviewRelease = nextRelease
  urlPreviewFallback = nextFallback
  resolvedUrlWallpaperPreview.value = nextUrl
  if (previousRelease && previousRelease !== nextRelease) {
    previousRelease()
  }
}

function handleUrlWallpaperPreviewLoad() {
  urlPreviewFallback = ''
}

function handleUrlWallpaperPreviewError(event: Event) {
  if (urlPreviewFallback) {
    const fallbackUrl = urlPreviewFallback
    commitUrlWallpaperPreview(fallbackUrl, null, '')
    return
  }

  const target = event.target as HTMLImageElement | null
  if (target) target.style.display = 'none'
}

watch(
  [currentWallpaper, currentCacheTime, isBuildInWallpaper, isPreviewActive],
  ([url, cacheTime, isBuildIn, active], _oldValue, onCleanup) => {
    let aborted = false
    onCleanup(() => {
      aborted = true
    })

    if (!active || isBuildIn || !url) {
      commitUrlWallpaperPreview('', null)
      return
    }

    void acquireWallpaperSource(url, cacheTime)
      .then((handle) => {
        if (aborted) {
          handle.release()
          return
        }

        if (!handle.url) {
          handle.release()
          commitUrlWallpaperPreview(isLocalWallpaper(url) ? '' : url, null)
          return
        }

        commitUrlWallpaperPreview(
          handle.url,
          handle.release,
          handle.isObjectUrl ? handle.fallbackUrl : '',
        )
      })
      .catch(() => {
        if (!aborted) commitUrlWallpaperPreview(isLocalWallpaper(url) ? '' : url, null)
      })
  },
  { immediate: true },
)

// 按需加载并托管本地壁纸缩略图的 Blob URL，切换或卸载时自动释放。
const localWallpaperDisplayUrl = ref('')
let localPreviewRelease: (() => void) | null = null
let localPreviewFallback = ''

function commitLocalWallpaperPreview(
  nextUrl: string,
  nextRelease: (() => void) | null,
  nextFallback = '',
) {
  const previousRelease = localPreviewRelease
  localPreviewRelease = nextRelease
  localPreviewFallback = nextFallback
  localWallpaperDisplayUrl.value = nextUrl
  if (previousRelease && previousRelease !== nextRelease) {
    previousRelease()
  }
}

function handleLocalWallpaperPreviewLoad() {
  localPreviewFallback = ''
}

function handleLocalWallpaperPreviewError() {
  if (!localPreviewFallback) return
  const fallbackUrl = localPreviewFallback
  commitLocalWallpaperPreview(fallbackUrl, null, '')
}

const activeLocalWallpaperUrl = computed(() => activeLocalWallpaper.value?.url || '')
const activeLocalWallpaperAvailable = computed(() => {
  const id = extractWallpaperId(activeLocalWallpaperUrl.value)
  if (!id || !localIndexReady.value) return true
  return hasLocalWallpaper(id)
})

watch(
  [activeLocalWallpaperUrl, activeLocalWallpaperAvailable, isPreviewActive],
  ([url, isAvailable, active], _oldValue, onCleanup) => {
    let aborted = false
    onCleanup(() => {
      aborted = true
    })

    if (!active || !url || !isAvailable) {
      commitLocalWallpaperPreview('', null)
      return
    }

    void acquireWallpaperSource(url, 0)
      .then((handle) => {
        if (aborted) {
          handle.release()
          return
        }

        if (!handle.url) {
          handle.release()
          commitLocalWallpaperPreview(isLocalWallpaper(url) ? '' : url, null)
          return
        }

        commitLocalWallpaperPreview(
          handle.url,
          handle.release,
          handle.isObjectUrl ? handle.fallbackUrl : '',
        )
      })
      .catch(() => {
        if (!aborted) commitLocalWallpaperPreview(isLocalWallpaper(url) ? '' : url, null)
      })
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  pendingUploads.clear()
  commitUrlWallpaperPreview('', null)
  commitLocalWallpaperPreview('', null)
})

// 检查是否为本地壁纸URL
function isLocalWallpaper(url: string): boolean {
  return isLocalWallpaperUrl(url)
}

function setWallpaperForKey(settingKey: WallpaperSettingKey, url: string) {
  const affectsGlobal = settingKey === 'wallpaper' || settingKey === 'darkModeWallpaper'
  const hadActiveGlobal = affectsGlobal && hasAnyActiveGlobalWallpaper()

  settings.value[settingKey] = url

  if (affectsGlobal) {
    const hasActiveGlobal = hasAnyActiveGlobalWallpaper()
    // 首次设置全局壁纸时自动开启遮罩，防止文字难以辨认；全部清空后关闭遮罩。
    if (!hadActiveGlobal && hasActiveGlobal) settings.value.enableWallpaperMasking = true
    else if (!hasActiveGlobal) settings.value.enableWallpaperMasking = false
  }
}

function changeWallpaperType(type: WallpaperMode) {
  pendingUploads.delete(activeWallpaperKey.value)
  if (isGlobal.value) {
    if (isEditingDark.value) settings.value.darkModeWallpaperMode = type
    else settings.value.wallpaperMode = type
  } else {
    if (isEditingDark.value) settings.value.searchPageDarkModeWallpaperMode = type
    else settings.value.searchPageWallpaperMode = type
  }

  // Set the active wallpaper to empty if it's a locally uploaded wallpaper to prevent the `QUOTA_BYTES quota exceeded` error
  if (type === 'byUrl') {
    const activeUrl = settings.value[activeWallpaperKey.value]
    if (activeUrl.startsWith('data:image/') || isLocalWallpaper(activeUrl)) changeWallpaper('')
  }
}

function changeWallpaper(url: string) {
  const targetSettingKey = activeWallpaperKey.value
  pendingUploads.delete(targetSettingKey)
  const targetSlotKey = activeLocalSlotKey.value
  if (isWallpaperDataUrl(url)) {
    const preferredIds = LOCAL_WALLPAPER_SLOT_KEYS.map(
      (slotKey) => localSettings.value[slotKey]?.id,
    ).filter((id): id is string => Boolean(id))
    void storeLocalWallpaperDataUrl(url, targetSettingKey, { preferredIds }).then(
      async (storedRef) => {
        if (!storedRef) return

        const localWallpaperUrl = `local-wallpaper:${storedRef.id}`
        setWallpaperForKey(targetSettingKey, localWallpaperUrl)

        await localSettingsReady
        const currentSlot = localSettings.value[targetSlotKey]
        if (
          !currentSlot?.url ||
          (!currentSlot.isLocal && currentSlot.url === url) ||
          (currentSlot.isLocal && currentSlot.id && !hasLocalWallpaper(currentSlot.id))
        ) {
          localSettings.value[targetSlotKey] = {
            ...storedRef,
            url: localWallpaperUrl,
          }
        }
      },
    )
    return
  }
  setWallpaperForKey(targetSettingKey, url)
}

function triggerUploadWallpaper() {
  uploadWallpaperRef.value?.click()
}

function handleLocalWallpaperClick() {
  const localWallpaperUrl = activeLocalWallpaper.value?.url
  if (localWallpaperUrl) changeWallpaper(localWallpaperUrl)
  else triggerUploadWallpaper()
}

async function handleUploadWallpaper(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  input.value = ''

  const targetSlotKey = activeLocalSlotKey.value
  const targetSettingKey = activeWallpaperKey.value

  pendingUploads.set(targetSettingKey, file)
  try {
    const compressed = await compressAndResizeImage(file, 2560, 1440, 0.9)
    const base64 = await readFileAsDataUrl(compressed)
    await Promise.all([settingsReady, localSettingsReady, waitForInlineWallpaperMigration()])
    // 同一个位置重新选图或离开页面后，较慢的压缩结果不再生效。
    if (pendingUploads.get(targetSettingKey) !== file) return

    const id = generateWallpaperId(compressed.name)
    const image = {
      id,
      name: compressed.name,
      type: compressed.type,
      size: compressed.size,
      lastModified: compressed.lastModified,
      timestamp: Date.now(),
      base64,
    }
    const changes: Record<string, unknown> = { [targetSettingKey]: `local-wallpaper:${id}` }
    if (
      (targetSettingKey === 'wallpaper' ||
        (targetSettingKey === 'darkModeWallpaper' &&
          settings.value.individuallySetDarkModeWallpaper)) &&
      !hasAnyActiveGlobalWallpaper()
    )
      changes.enableWallpaperMasking = true

    // 等后台提交图片和引用后，统一由 storage.onChanged 更新页面和预览。
    await importSettingsStorage(changes, {
      wallpapers: { images: [image], slots: { [targetSlotKey]: id } },
    })
  } catch (error) {
    if (pendingUploads.get(targetSettingKey) !== file) return
    console.error('Failed to save local wallpaper:', error)
    toast.error(t('settings.wallpaper_save_failed'))
  } finally {
    if (pendingUploads.get(targetSettingKey) === file) pendingUploads.delete(targetSettingKey)
  }
}

function handleRemoveCustomWallpaper() {
  const slotKey = activeLocalSlotKey.value
  const settingKey = activeWallpaperKey.value
  pendingUploads.delete(settingKey)
  const removedWallpaper = localSettings.value[slotKey]

  localSettings.value[slotKey] = null

  if (removedWallpaper?.url && settings.value[settingKey] === removedWallpaper.url) {
    setWallpaperForKey(settingKey, '')
  }

  if (removedWallpaper?.isLocal && removedWallpaper.id) {
    const usedByOtherSlot = LOCAL_WALLPAPER_SLOT_KEYS.some(
      (otherSlotKey) =>
        otherSlotKey !== slotKey && localSettings.value[otherSlotKey]?.id === removedWallpaper.id,
    )
    if (!usedByOtherSlot) {
      removeLocalWallpaper(removedWallpaper.id)
      for (const key of WALLPAPER_SETTING_KEYS) {
        if (settings.value[key] === removedWallpaper.url) setWallpaperForKey(key, '')
      }
    }
  }
}

// 检查本地壁纸是否有效，如果无效则清理
async function validateLocalWallpaper() {
  const [, , wallpapersLoaded] = await Promise.all([
    settingsReady,
    localSettingsReady,
    localWallpapersIndexLoaded,
  ])
  if (!wallpapersLoaded) return

  await waitForInlineWallpaperMigration()

  for (const slotKey of LOCAL_WALLPAPER_SLOT_KEYS) {
    const localWallpaper = localSettings.value[slotKey]
    if (localWallpaper?.isLocal && localWallpaper.id && !hasLocalWallpaper(localWallpaper.id)) {
      localSettings.value[slotKey] = null
    }
  }

  for (const settingKey of WALLPAPER_SETTING_KEYS) {
    const id = extractWallpaperId(settings.value[settingKey])
    if (id && !hasLocalWallpaper(id)) {
      setWallpaperForKey(settingKey, '')
    }
  }
}

// 组件挂载时验证本地壁纸
onMounted(() => {
  void validateLocalWallpaper()
})
</script>

<template>
  <SettingsItemGroup :title="$t('settings.group_wallpaper')">
    <SettingsSwitch
      v-if="isGlobal && !settings.useOriginalBilibiliHomepage"
      :title="$t('settings.enable_background')"
      :desc="$t('settings.enable_background_desc')"
      v-model="settings.enableBackground"
    />
    <SettingsSwitch
      v-if="!isGlobal"
      :title="$t('settings.individually_set_search_page_wallpaper')"
      v-model="settings.individuallySetSearchPageWallpaper"
      performance-impact
    />

    <template
      v-if="
        (isGlobal &&
          ((!settings.useOriginalBilibiliHomepage && settings.enableBackground) ||
            settings.videoPageGlassStyle)) ||
        (settings.individuallySetSearchPageWallpaper && !isGlobal)
      "
    >
      <SettingsSwitch
        :title="$t('settings.individually_set_dark_mode_wallpaper')"
        :desc="$t('settings.individually_set_dark_mode_wallpaper_desc')"
        v-model="individuallySetDarkModeWallpaper"
      />

      <SettingsItem
        v-if="individuallySetDarkModeWallpaper"
        :title="$t('settings.wallpaper_theme_target')"
        right-width="auto"
      >
        <div
          class="bew-segment-control bew-segment-control--surface"
          :class="{ 'bew-segment-control--solid': !settings.enableFrostedGlass }"
          role="radiogroup"
          :aria-label="$t('settings.wallpaper_theme_target')"
        >
          <SegmentIndicator :active-key="editingTheme" />
          <button
            type="button"
            class="bew-segment-control__item"
            data-segment-item
            :data-active="editingTheme === 'light'"
            role="radio"
            :aria-checked="editingTheme === 'light'"
            @click="editingTheme = 'light'"
          >
            <span class="bew-segment-control__icon i-mingcute:sun-line" aria-hidden="true" />
            <span>{{ $t('settings.theme_opt.light') }}</span>
          </button>
          <button
            type="button"
            class="bew-segment-control__item"
            data-segment-item
            :data-active="editingTheme === 'dark'"
            role="radio"
            :aria-checked="editingTheme === 'dark'"
            @click="editingTheme = 'dark'"
          >
            <span class="bew-segment-control__icon i-mingcute:moon-line" aria-hidden="true" />
            <span>{{ $t('settings.theme_opt.dark') }}</span>
          </button>
        </div>
      </SettingsItem>

      <SettingsItem
        :title="$t('settings.wallpaper_mode')"
        :desc="$t('settings.wallpaper_mode_desc')"
        right-width="auto"
      >
        <Select
          v-model="wallpaperMode"
          :aria-label="$t('settings.wallpaper_mode')"
          :options="wallpaperModeOptions"
          w="160px"
        />
      </SettingsItem>

      <SettingsItem v-if="isBuildInWallpaper" :title="$t('settings.choose_ur_wallpaper')">
        <template #bottom>
          <div grid="~ xl:cols-5 lg:cols-4 cols-3 gap-4">
            <picture
              class="bew-settings-option--lift"
              aspect-video
              bg="$bew-fill-1"
              rounded="$bew-radius"
              overflow-hidden
              un-border="4 transparent"
              cursor-pointer
              grid
              place-items-center
              :class="{ 'selected-wallpaper': currentWallpaper === '' }"
              @click="changeWallpaper('')"
            >
              <div i-tabler:photo-off text="size-$bew-icon-size-xl $bew-text-3" />
            </picture>

            <Tooltip
              v-for="item in WALLPAPERS"
              :key="item.url"
              placement="top"
              :content="item.name"
              aspect-video
            >
              <picture
                class="bew-settings-option--lift"
                aspect-video
                bg="$bew-fill-1"
                rounded="$bew-radius"
                overflow-hidden
                un-border="4 transparent"
                w-full
                :class="{ 'selected-wallpaper': currentWallpaper === item.url }"
                @click="changeWallpaper(item.url)"
              >
                <img
                  :src="item.thumbnail || item.url"
                  :alt="item.name"
                  w-full
                  h-full
                  object-cover
                  class="img-no-error"
                />
              </picture>
            </Tooltip>

            <Tooltip placement="top" :content="activeLocalWallpaper?.name || ''" aspect-video>
              <!-- Upload wallpaper input -->
              <input
                ref="uploadWallpaperRef"
                type="file"
                accept="image/*"
                hidden
                @change="handleUploadWallpaper"
              />

              <picture
                class="group bew-settings-option--lift"
                :class="{
                  'selected-wallpaper':
                    !!activeLocalWallpaper?.url && currentWallpaper === activeLocalWallpaper.url,
                }"
                aspect-video
                bg="$bew-fill-1"
                rounded="$bew-radius"
                overflow-hidden
                un-border="4 transparent"
                w-full
                flex="~ items-center justify-center"
                @click="handleLocalWallpaperClick"
              >
                <div
                  v-if="activeLocalWallpaper"
                  class="opacity-0 group-hover:opacity-100"
                  duration-300
                  pos="absolute top-1 right-1"
                  z-1
                  flex="~ gap-1"
                  :style="{
                    fontSize: 'var(--bew-font-size-control)',
                    lineHeight: 'var(--bew-line-height-control)',
                  }"
                >
                  <button
                    style="backdrop-filter: var(--bew-filter-glass-1)"
                    bg="$bew-content"
                    rounded-full
                    w-28px
                    h-28px
                    grid
                    place-items-center
                    @click.stop="triggerUploadWallpaper"
                  >
                    <i class="bew-control-icon i-tabler-pencil" aria-hidden="true" />
                  </button>
                  <button
                    style="backdrop-filter: var(--bew-filter-glass-1)"
                    bg="$bew-content"
                    rounded-full
                    w-28px
                    h-28px
                    grid
                    place-items-center
                    @click.stop="handleRemoveCustomWallpaper"
                  >
                    <i class="bew-control-icon i-tabler-trash" aria-hidden="true" />
                  </button>
                </div>
                <div v-if="!activeLocalWallpaper" absolute w-full h-full grid place-items-center>
                  <div i-tabler:photo-up text="size-$bew-icon-size-xl $bew-text-3" />
                </div>
                <img
                  v-else-if="localWallpaperDisplayUrl"
                  :src="localWallpaperDisplayUrl"
                  :alt="activeLocalWallpaper.name"
                  w-full
                  h-full
                  object-cover
                  @load="handleLocalWallpaperPreviewLoad"
                  @error="handleLocalWallpaperPreviewError"
                />
              </picture>
            </Tooltip>
          </div>
        </template>
      </SettingsItem>
      <SettingsItem v-else class="wallpaper-url-item" :title="$t('settings.image_url')">
        <template #bottom>
          <div class="wallpaper-url">
            <picture
              aspect-video
              bg="$bew-fill-1"
              rounded="$bew-radius"
              overflow-hidden
              un-border="4 transparent"
              cursor-pointer
              shrink-0
              w-full
            >
              <img
                v-if="
                  resolvedUrlWallpaperPreview ||
                  (!isLocalWallpaper(currentWallpaper) &&
                    !currentWallpaper.startsWith('data:') &&
                    currentWallpaper)
                "
                :key="resolvedUrlWallpaperPreview || currentWallpaper"
                :src="resolvedUrlWallpaperPreview || currentWallpaper"
                alt=""
                loading="lazy"
                w-full
                h-full
                object-cover
                @load="handleUrlWallpaperPreviewLoad"
                @error="handleUrlWallpaperPreviewError"
              />
            </picture>
            <div>
              <Input v-model="currentWallpaper" :aria-label="$t('settings.image_url')" />
              <p color="sm $bew-text-3" mt-2>
                {{ $t('settings.image_url_hint') }}
              </p>
            </div>
          </div>
        </template>
      </SettingsItem>

      <!-- 缓存时间设置 - 对所有URL壁纸生效 -->
      <SettingsItem :title="$t('settings.wallpaper_cache_time')" right-width="auto">
        <template #desc>
          {{ $t('settings.wallpaper_cache_time_desc') }}
        </template>
        <div class="wallpaper-cache">
          <Select
            v-model="wallpaperCacheMode"
            :options="wallpaperCacheModeOptions"
            :aria-label="$t('settings.wallpaper_cache_time')"
          />
          <Input
            v-if="wallpaperCacheMode === 'custom'"
            v-model="wallpaperCacheHours"
            type="number"
            :min="1"
            :max="168"
            placeholder="24"
            :aria-label="$t('settings.wallpaper_cache_hours')"
          >
            <template #suffix>
              <span text="sm $bew-text-2">h</span>
            </template>
          </Input>
        </div>
      </SettingsItem>

      <SettingsSwitch
        :title="$t('settings.enable_wallpaper_masking')"
        v-model="settings[isGlobal ? 'enableWallpaperMasking' : 'searchPageEnableWallpaperMasking']"
        performance-impact
      />
      <SettingsGrid
        v-if="
          isGlobal ? settings.enableWallpaperMasking : settings.searchPageEnableWallpaperMasking
        "
      >
        <SettingsSliderRow
          v-model="settings[isGlobal ? 'wallpaperMaskOpacity' : 'searchPageWallpaperMaskOpacity']"
          :title="$t('settings.wallpaper_mask_opacity')"
          unit="%"
        />
        <SettingsSliderRow
          v-model="
            settings[isGlobal ? 'wallpaperBlurIntensity' : 'searchPageWallpaperBlurIntensity']
          "
          :title="$t('settings.wallpaper_blur_intensity')"
          :max="60"
          unit="px"
        />
      </SettingsGrid>
    </template>
  </SettingsItemGroup>
</template>

<style lang="scss" scoped>
.selected-wallpaper {
  --uno: 'border-$bew-theme-color-60';
}

.wallpaper-url {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 3fr);
  align-items: center;
  gap: var(--bew-space-4);
  overflow-wrap: anywhere;
}

.wallpaper-cache {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--bew-space-2);

  > :deep(*) {
    min-width: 0;
    max-width: 100%;
    width: 160px;
  }

  > :deep(.b-input) {
    width: 100px;
  }
}

.wallpaper-url-item {
  container-type: inline-size;
}

@container (width < 420px) {
  .wallpaper-url {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--bew-space-2);

    picture {
      max-width: 180px;
    }
  }
}
</style>
