<script setup lang="ts">
import Radio from '~/components/Radio.vue'

import { useSettingsSearchNode } from '../composables/useSettingsSearchFilter'

const props = defineProps<{
  title: string
  icon?: string
  fieldTitle?: string
  secondaryFieldTitle?: string
  inlineLabel?: boolean
  switchTitle: string
}>()

const slots = useSlots()
const model = defineModel<boolean>({ required: true })
const inputId = useId()
const { visible, selfMatch } = useSettingsSearchNode(() => props.title)
const hasSecondaryField = computed(() =>
  Boolean(props.secondaryFieldTitle || slots['secondary-field']),
)
</script>

<template>
  <div
    v-show="visible"
    class="control-row"
    :class="{
      'control-row--inline': inlineLabel,
      'control-row--two-fields': hasSecondaryField,
      'settings-search-match': selfMatch,
    }"
    :data-settings-title="title"
  >
    <label class="control-row__title" :for="inputId">
      <i v-if="icon" class="bew-control-icon" :class="icon" aria-hidden="true" />
      <span>{{ title }}</span>
    </label>
    <div v-if="$slots.default" class="control-row__field control-row__field--primary">
      <span>{{ fieldTitle }}</span>
      <div class="control-row__input">
        <slot />
      </div>
    </div>
    <div v-if="$slots['secondary-field']" class="control-row__field control-row__field--secondary">
      <span>{{ secondaryFieldTitle }}</span>
      <div class="control-row__input">
        <slot name="secondary-field" />
      </div>
    </div>
    <Radio
      v-model="model"
      class="control-row__switch"
      :input-id="inputId"
      :aria-label="switchTitle + ' ' + title"
    />
  </div>
</template>

<style scoped lang="scss">
.control-row {
  display: grid;
  grid-template-columns: var(--control-list-columns);
  align-items: center;
  gap: var(--bew-space-2) var(--bew-space-4);
  padding-block: var(--bew-space-2);
  border-top: 1px solid var(--bew-border-color);
  overflow-wrap: anywhere;
}

.control-row__title {
  grid-column: 1;
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  min-width: 0;
  min-height: var(--bew-control-height);
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);
  font-weight: var(--bew-font-weight-regular);
  cursor: pointer;

  i {
    color: var(--bew-text-2);
  }
}

.control-row__field {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  min-width: 0;

  > span {
    display: none;
    color: var(--bew-text-2);
    font-size: var(--bew-font-size-control);
    line-height: var(--bew-line-height-control);
  }
}

.control-row__field--primary {
  grid-column: 2;
}

.control-row__field--secondary {
  grid-column: 3;
}

.control-row__input {
  width: min(160px, 100%);
  min-width: 0;
}

.control-row--two-fields .control-row__input {
  width: 100%;
}

.control-row--inline {
  grid-template-columns: minmax(0, 1fr) auto 44px;

  .control-row__field > span {
    display: block;
  }
}

.control-row__switch {
  grid-column: -2;
  grid-row: 1;
  gap: 0;
  justify-self: end;
}

@mixin stacked {
  grid-template-columns: minmax(0, 1fr) auto;

  .control-row__field {
    grid-column: 1 / -1;

    > span {
      display: block;
    }
  }

  .control-row__input {
    width: min(160px, 100%);
  }
}

@container (width < 560px) {
  .control-row--two-fields:not(.control-row--inline) {
    @include stacked;

    &:nth-child(2) {
      border-top: 0;
    }
  }
}

@container (width < 520px) {
  .control-row--inline {
    @include stacked;
  }
}

@container (width < 420px) {
  .control-row:not(.control-row--inline):not(.control-row--two-fields) {
    @include stacked;

    &:nth-child(2) {
      border-top: 0;
    }
  }
}
</style>
