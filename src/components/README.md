# Components

Shared Vue components live here alongside their styles. Check [the global registry](index.ts) before using a component by name in a template. Import other components where you use them.

## Interaction checks

- Tab to a card before hovering. Check that its controls can receive focus and that closing a menu returns focus to its trigger.
- On a clickable row, verify that Delete does not follow the link or open a drawer. The title should still open the video. If the card supports Undo, keep it reachable while the rest of the card is disabled.
- Check which listeners need the event before stopping propagation. The [Bewly Widescreen button](../contentScripts/bewlyWidescreenControl.ts) lets clicks reach the window so the player can update keyboard focus. Replacing a control between pointer down and release can also lose the click.
- Start a preview and reuse the card for another video before the first request finishes. A late response must leave the new player alone.

See the [regression checklist (Chinese)](../../docs/lessons-learned.md#交互与焦点) for related keyboard and focus checks.

## Icons

[UnoCSS](../../unocss.config.ts) uses `presetIcons` with local collections from `@iconify/json`. For a fixed icon, use the full utility class.

```vue
<span class="i-mingcute:home-5-line" aria-hidden="true" />
```

[Icon.vue](Icon.vue) adds the `i-` prefix. Import it explicitly when passing an icon name as a prop.

```vue
<script setup lang="ts">
import Icon from '~/components/Icon.vue'
</script>

<template>
  <Icon icon="mingcute:home-5-line" aria-hidden="true" />
</template>
```

Check `ICON_COLLECTIONS` for the collection. If UnoCSS cannot see the complete class in the source, add it to `safelist` in `unocss.config.ts`, including the `i-` prefix.
