# BewlyCat 样式规范

修改组件视觉、布局或交互样式时按相关章节使用；纯逻辑、文档和 Git 操作无需加载。现有 token 与共享组件是实现入口。

### Token 与复用

- 全局视觉 token 统一维护在 `src/styles/variables.scss`，不要在页面组件中重复定义同义尺寸、字号、字重或状态颜色。
- 紧凑胶囊、标签栏、分段选择器和图标切换器使用 `src/styles/segmentControl.scss` 的 `.bew-segment-control` / `.bew-segment-control__item` 基础类；页面组件只负责定位、宽度和响应式布局。
- 使用液态指示器时，选项必须包含 `data-segment-item`，激活项使用 `data-active="true"`；无液态指示器的分组增加 `.bew-segment-control--static`。
- 液态指示器统一使用 `src/components/LiquidSegmentIndicator.vue`，页面不要重复调用 `useLiquidSegmentIndicator` 或手写 `.bew-liquid-indicator` DOM；组件通过 `active-key` 接收当前值，必要时用组件 ref 调用 `updateIndicator(true)`。
- 同一行的同类控件必须使用一致的 surface 变体、外层高度、padding、gap、圆角、阴影和交互状态，避免一个透明、一个悬浮或各自维护胶囊样式。
- 通用组件 token 使用 `--bew-control-*` / `--bew-segment-*` 命名；仅真正局限于 TopBar 的变量才使用 `--bew-top-bar-*`。

### 排版

- 基础界面文字限定为：caption `12/16px`、control `13/18px`、body `15/24px`、title `15/22px`、heading `20/28px`，优先使用对应的 `--bew-font-size-*` 和 `--bew-line-height-*` token。
- 品牌锁定字等极少量展示文字使用 `--bew-font-size-display`，比分等大号数据使用 `--bew-font-size-data/data-emphasis`；图标字体只使用 `--bew-icon-size-sm/md/lg/xl`。这些不参与正文层级，也不要用任意字号模拟。
- 字重仅使用 `400/500/600/700` 对应的 `--bew-font-weight-regular/medium/semibold/bold`；不要新增 `650`、裸写 `bold` 或其他中间值。
- 正文默认 `400`，次要强调和普通按钮用 `500`，标签/卡片标题/区块标题用 `600`，`700` 仅用于品牌文字、强标题和少量关键数字。
- 页面主标题复用 `.bew-page-heading`，不要在页面里重复组合字号、字重和行高。
- 同组标签的未选中与选中状态保持相同字重，依靠颜色、背景和液态指示器表达状态，避免切换字重导致文字宽度和指示器跳动。
- 新样式不要混用无语义的 px/rem 字号；确需特殊字号时应先判断能否扩充语义 token。

### 紧凑控件

- 默认规格：外层高 `34px`、padding `4px`、gap `4px`、内部项高 `26px`、文字 `13/18px 600`、图标 `16px`。
- 普通文字项水平 padding 为 `12px`；页面主标签使用 `.bew-segment-control__item--wide` 的 `16px`；纯图标项使用 `.bew-segment-control__item--icon`。
- 必须覆盖 default、hover、focus-visible、active、disabled 状态；不要移除键盘焦点反馈。
- `src/styles/main.scss` 提供全局 `focus-visible` 兜底；组件可以细化焦点环，但只有在提供等价反馈时才能覆盖或移除。
- 点击目标不得小于 `24 × 24 CSS px`，普通文本与背景对比度目标不低于 `4.5:1`。

### 间距

- 布局使用 `4px` 基准网格，优先选用 `--bew-space-*`：`4/8/12/16/20/24/32/40/48px`。
- `2px` token 仅用于边框、焦点环和光学微调，不用于常规容器 padding 或同级元素 gap。
- 紧密内联元素使用 `4px`，控件内部或紧凑列表使用 `8px`，关联元素组使用 `12px`，组件/栏位之间使用 `16–24px`，页面区块之间使用 `32–48px`。
- 同层级的卡片、列表和工具栏必须使用相同 gap；避免新增 `3/5/7/10/14/18px` 等一次性布局间距。确有视觉校正需求时需保留局部注释说明原因。
- 区分容器 padding 与同级元素 gap，不用子元素 margin 拼接公共布局间距。

### 圆角

- 圆角使用 `--bew-radius-sm/half/md/lg/xl/2xl/full`（`4/6/8/12/16/24px/full`），不要直接新增 `5/7/10/20/999px` 等一次性值。
- 优先使用语义 token：卡片 `--bew-card-radius`、媒体封面 `--bew-media-radius`、普通面板 `--bew-panel-radius`、Dialog/设置窗口等大型模态容器 `--bew-modal-radius`、顶栏 Pop/浮层 `--bew-popover-radius`、普通交互项 `--bew-interactive-radius`、徽标/胶囊 `--bew-badge-radius`。
- 视频卡片、动态卡片和同层级内容卡片默认使用 `12px`；内部按钮/菜单项通常使用 `8px`；小型状态块和骨架条使用 `4–6px`；头像等真实圆形可使用 `50%`。
- 父子元素需要共享裁切轮廓时，子元素使用 `inherit`；不要通过 `calc(父圆角 - 任意像素)` 猜测内层圆角。
- 同一个 Pop、卡片或媒体容器的四角必须来自同一语义 token，局部直角仅允许用于明确的相邻拼接结构。
- 胶囊与面板之间需要动画时，不要直接从 `--bew-radius-full` 插值；起始值应使用胶囊真实几何半径，结束值使用语义圆角，避免大数值被持续裁切后在动画末尾突然跳变。

### Pop 与浮层

- 顶栏搜索、设置搜索、搜索筛选等同类 Pop 默认与触发控件等宽，并复用 `.bew-popover-surface`；不要在组件内重复维护背景、边框、圆角、阴影和毛玻璃参数。
- Pop 与视口或所属主面板至少保留 `8px` 安全边距；窄屏允许扩展到所属内容区的安全宽度，但不能依赖固定宽度越界后再裁切。
- 结果数量可能变化的 Pop 必须根据下方可用空间限制 `max-height`，内容超出时只在 Pop 内部滚动，并使用 `overscroll-behavior: contain` 避免滚动穿透。

### 视频页沉浸式表面契约

- 视频页玻璃风格（`src/styles/videoPageGlass.scss`）与视频环境光（`src/styles/ambilight.scss`）共享 `src/styles/_videoPageSurfaces.scss` 中的 `video-page-surface-tokens`、`video-page-unified-controls` 与 `bangumi-page-unified-controls`，不要在两份样式表中分别硬编码选集、弹幕列表、标签、输入框或关注/充电按钮的外观。
- 表面形态统一由 `html[data-bewly-video-surface="seamless" | "card"]` 驱动：`seamless` 下 L2 面板（弹幕列表、选集/合集、播放列表）完全透明穿透，`card` 下同级面板统一使用 `--bew-video-panel-*`（含统一的 `--bew-panel-radius` 圆角与内边框）；主操作按钮保持主题色实底，次级操作按钮统一消费 `--bew-video-control-*`。
- `card` 底衬由基色 `--bew-video-card-base` 与不透明度 `--bew-video-panel-alpha` / `--bew-video-control-alpha` 组合；按明暗、环境光（光晕可能很亮，需更高不透明度）或关闭毛玻璃调整时只改这些 token，不要重新拼写 `color-mix`。
- 播放列表多 P 条目的 `.multip-list-item-inner` 包含整组分 P，悬停/选中底色只加在 `.singlep-list-item-inner` 与单个 `.multip-list-item` 上，避免整组容器与分 P 叠加两层底色。
- L3 浮层（吸顶栏、吸底评论栏、合集展开菜单、宽屏抽屉、右下角悬浮按钮）不受 `seamless` / `card` 影响，始终保留独立防叠字底衬。
