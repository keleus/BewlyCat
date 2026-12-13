<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type { VideoCardFontSizeSetting } from '~/logic/storage'

import SettingsItem from '../../components/SettingsItem.vue'
import SettingsSearchContainer from '../../components/SettingsSearchContainer.vue'

const fields = [
  { key: 'videoCardTitleFontSize', title: 'settings.video_card_title_font_size' },
  { key: 'videoCardAuthorFontSize', title: 'settings.video_card_author_font_size' },
  { key: 'videoCardMetaFontSize', title: 'settings.video_card_meta_font_size' },
] as const

const { t } = useI18n()

const fontSizeOptionValues: VideoCardFontSizeSetting[] = ['xs', 'sm', 'base', 'lg']
const videoCardFontSizeOptions = computed(() =>
  fontSizeOptionValues.map((value) => ({
    label: t(`settings.font_size_option.${value}`),
    value,
  })),
)
</script>

<template>
  <SettingsSearchContainer class="card-fonts">
    <div class="card-fonts__fields">
      <SettingsItem
        v-for="field in fields"
        :key="field.key"
        :title="t(field.title)"
        right-width="auto"
      >
        <Select
          v-model="settings[field.key]"
          :aria-label="t(field.title)"
          :options="videoCardFontSizeOptions"
          class="card-fonts__select"
        />
      </SettingsItem>
    </div>
  </SettingsSearchContainer>
</template>

<style scoped lang="scss">
.card-fonts {
  container-type: inline-size;
  padding-block: var(--bew-space-3);
}

.card-fonts__fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  align-items: end;
  gap: var(--bew-space-2) var(--bew-space-4);

  > :deep(.b-settings-item) {
    border: 0;
    padding: 0;
  }

  :deep(.settings-item-content) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 128px;
    gap: var(--bew-space-1) var(--bew-space-2);
  }

  :deep(.settings-item-title) {
    font-size: var(--bew-font-size-control);
    line-height: var(--bew-line-height-control);
  }

  :deep(.right-content),
  .card-fonts__select {
    width: 100%;
  }
}

// 中等宽度仍可并排三个选择器，把标题移到上方给选项留足空间。
@container (width < 280px) or (512px <= width < 716px) {
  .card-fonts__fields :deep(.settings-item-content) {
    grid-template-columns: minmax(0, 1fr);
  }
}

@container (width < 512px) {
  .card-fonts__fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
