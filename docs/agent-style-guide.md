# BewlyCat 样式约定

仅记录从单个组件源码不易直接看出的项目专属视觉契约；具体 token 数值直接查阅 `src/styles/variables.scss`。

## 共享入口与控件契约

- **Token 作用域**：全局视觉变量维护在 `src/styles/variables.scss`；通用组件变量用 `--bew-control-*` / `--bew-segment-*`，仅真正局限于顶栏的变量用 `--bew-top-bar-*`。
- **分段与紧凑控件**：胶囊、标签栏、分段选择器和图标切换器复用 `src/styles/segmentControl.scss` 的 `.bew-segment-control` / `.bew-segment-control__item`（页面主标签加 `--wide`，纯图标项加 `--icon`）。多选一分段切换控件统一接入滑动指示器，选项带 `data-segment-item`，激活项带 `data-active="true"`；仅单个操作按钮或非互斥工具栏才加 `.bew-segment-control--static`。
- **滑动指示器**：统一使用 `src/components/SegmentIndicator.vue`（通过 `active-key` 驱动，必要时调用 ref 的 `updateIndicator(true)`），不要在页面里直接调 `useSegmentIndicator` 或手写 `.bew-segment-indicator` DOM。
- **浮层与菜单**：锚定浮层复用 `.bew-popover-surface`，下拉/右键菜单复用 `src/styles/menu.scss`（`.bew-menu`）；不要在组件内重复维护背景、边框、圆角、阴影和毛玻璃参数。
- **操作按钮**：设置面板内的操作复用 `Button` 和 `--bew-control-action-*`，由面板统一提供模糊。首页独立控件使用 `--bew-control-surface-*`，选中项使用 `--bew-control-surface-active` 并保持正文字色。长列表避免逐项叠加模糊。
- **动态与视频浮窗**：外部操作栏复用 `FrameDialogActions`。遮罩和内容面板分别淡入淡出，保留玻璃按钮及其祖先的不透明度，避免模糊在动效首尾闪烁。
- **弹窗顶部图标按钮**：对话框、确认框与设置浮层顶部的方形图标按钮（关闭、新标签页打开等）统一复用 `.bew-modal-icon-button`（关闭毛玻璃时附加 `.bew-modal-icon-button--no-glass`）与 `bew-control-icon` 图标，不要在单个弹窗里手写 `rounded-8` 或独立按钮样式。
- **标题与状态**：页面主标题复用 `.bew-page-heading`；警告提示复用 `src/components/WarningNotice.vue` 或 `.bew-warning-badge`。

## 易踩坑约束

- **宿主范围**　`src/styles/main.scss` 也会进入原站文档。把通用选择器限制在 `:host`、`.bewly-wrapper` 或具体页面类下。关闭适配后只撤销本次添加的主题类，并检查无关页面。
- **特效与点击**　将模糊、调色限制在背景层，保留封面和视频原色。检查 Dock 透明边缘、遮罩及隐藏中的控件是否拦截点击或拖动滚动条。
- **列表插入**　若代码按高度差补偿 `scrollTop`，避免浏览器滚动锚定和位移动画再次移动内容。对照[顶栏动态](../src/components/TopBar/components/pops/MomentsPop.vue)，比较同一卡片在插入前、插入后首帧和动画结束时的位置。
- **菜单定位**　[Select](../src/components/Select.vue) 将触发器的 `getBoundingClientRect()` 传给 [computeDropdownPosition](../src/utils/floatingMenu.ts)。固定定位使用视口坐标，无需再加页面滚动距离。滚动或缩放后，在视口下边缘检查向上展开和可滚动高度。
- **悬停面板**　入场期间保持可交互，让指针移入触发 `mouseenter`，取消延时关闭。退场时再禁用指针事件。检查快速斜移、键盘聚焦和关闭动效时的表现。
- **详情浮窗**　没有确认动作时给 [Dialog](../src/components/Dialog.vue) 传 `:confirm-on-enter="false"`，让链接和按钮处理回车。遮罩、关闭按钮和 iframe 的关闭请求共用退场流程，在 `close` 事件后清理内容。
- **样式分包**　核对 [站内入口](../src/styles/index.ts)、[独立设置页](../src/options/main.ts) 和 [分包逻辑](../scripts/uiBundlePlugins.ts) 中宿主与 Shadow DOM 的样式顺序。通知库默认样式应先于项目覆盖样式加载，在两处核对通知底色。
- 同组标签的选中与未选中态保持**相同字重**，靠颜色、背景和滑动指示器表达状态，避免字宽变化导致指示器跳动。
- 父子元素共享裁切轮廓时子元素用 `border-radius: inherit`，不要用 `calc(父圆角 - 像素)` 猜测内层圆角。
- 胶囊与面板之间做圆角过渡时，不要直接从 `--bew-radius-full` 插值，起止值使用真实几何半径与语义圆角，避免动画末尾跳变。
- `src/styles/main.scss` 已提供全局 `focus-visible` 兜底，仅在提供等价焦点反馈时才可覆盖。

## 视频页沉浸式表面契约

- 视频页玻璃风格（`src/styles/videoPageGlass.scss`）与视频环境光（`src/styles/ambilight.scss`）共享 `src/styles/_videoPageSurfaces.scss` 中的 `video-page-surface-tokens`、`video-page-unified-controls` 与 `bangumi-page-unified-controls`，不要在两份样式表中分别硬编码选集、弹幕列表、标签、输入框或关注/充电按钮的外观。
- 表面形态统一由 `html[data-bewly-video-surface="seamless" | "card"]` 驱动：`seamless` 下 L2 面板（弹幕列表、选集/合集、播放列表）完全透明穿透，`card` 下同级面板统一使用 `--bew-video-panel-*`（含 `--bew-panel-radius` 与内边框）；主操作按钮保持主题色实底，次级操作按钮统一消费 `--bew-video-control-*`。
- `card` 底衬由基色 `--bew-video-card-base` 与 `--bew-video-panel-alpha` / `--bew-video-control-alpha` 组合；按明暗、环境光或关闭毛玻璃调整时只改这些 token，不要重新拼写 `color-mix`。
- 播放列表多 P 条目的 `.multip-list-item-inner` 包含整组分 P，悬停/选中底色只加在 `.singlep-list-item-inner` 与单个 `.multip-list-item` 上，避免整组容器与分 P 叠加两层底色。
- L3 浮层（吸顶栏、吸底评论栏、合集展开菜单、宽屏抽屉、右下角悬浮按钮）不受 `seamless` / `card` 影响，始终保留独立防叠字底衬。
