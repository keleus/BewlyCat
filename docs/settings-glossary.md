# BewlyCat 设置文案术语表

维护 `src/_locales/`（`cmn-CN.yml`、`cmn-TW.yml`、`jyut.yml`、`en.yml`）中 `settings` 与 `quick_settings` 文案时遵循本表，四份语言文件保持键集合一致，只改值、不重排键、不删注释。设置路径以当前设置菜单定义和四份语言文件为准。菜单或功能移动后同步核对 README 与本表。

## 设置导航、浮层与抽屉

修改设置标题或选项时，保留稳定的选项值和翻译键。语言切换后，已有选中项的标签、侧栏和设置搜索结果都要随之更新。分别在独立设置页和设置浮层中切换语言，再用新语言的选项名搜索。参见[设置与持久化](lessons-learned.md#设置与持久化)。

设置浮层与独立设置页共用以下一级分类。分类和子页的可见性见[设置菜单定义](../src/components/Settings/settingsMenuDefinitions.ts)。

| 一级分类                 | `cmn-CN`   | `cmn-TW`   | `jyut`     | `en`                     |
| ------------------------ | ---------- | ---------- | ---------- | ------------------------ |
| General                  | 通用       | 一般       | 一般       | General                  |
| Appearance               | 外观       | 外觀       | 版面       | Appearance               |
| Bewly pages              | 页面       | 頁面       | 頁面       | Pages                    |
| Components & Interaction | 组件与交互 | 元件與互動 | 元件同互動 | Components & Interaction |
| Player                   | 播放器     | 播放器     | 播放器     | Player                   |
| Site features            | 站内增强   | 站內增強   | 站內增強   | Site Features            |
| Shortcuts                | 快捷键     | 快捷鍵     | 快捷鍵     | Keyboard Shortcuts       |
| Data & About             | 数据与关于 | 資料與關於 | 資料同關於 | Data & About             |

- 浏览器标签页中的完整设置称为「独立设置页」，站内打开的面板称为「设置浮层」。浮层中的上下文入口使用界面原文「本页相关」。
- 播放器分类依赖「播放器增强」，评论设置依赖「评论增强」。AI 评论过滤依赖「静态评论过滤」，静态规则优先执行，UP 主与当前登录者本人评论始终免过滤。视频卡片、顶栏和 Dock 的设置分别依赖 Bewly 页面、顶栏和 Dock 模块。启用 Bewly 页面或 Bewly 顶栏时才显示「交互行为」。

| 界面语义           | `cmn-CN`               | `cmn-TW`               | `jyut`             | `en`                              |
| ------------------ | ---------------------- | ---------------------- | ------------------ | --------------------------------- |
| 抽屉行为           | 抽屉行为               | 抽屜行為               | 抽屜行為           | Drawer Behavior                   |
| 链接打开方式：抽屉 | 抽屉打开               | 抽屜開啟               | 喺櫃桶度開啟       | Open in drawer                    |
| 通知抽屉设置项     | 以抽屉形式打开通知页面 | 以抽屜形式開啟通知頁面 | 用櫃桶打開通知頁面 | Open notifications page as drawer |

通知抽屉由 Bewly 顶栏提供。`close_drawer_without_pressing_esc_again` 决定按一次还是连续按两次 Esc 关闭抽屉，`show_drawer_esc_hint` 只控制提示是否可见。

提示里引用的菜单和按钮要与该语言的实际标签一致。版本提醒的关闭路径为「设置 → 数据与关于 → 关于」，恢复搜索页 Logo 的路径为「设置 → 页面 → 搜索 → Logo 可见性」。改名时同时检查 `version_reminder`、`quick_settings` 和 `layout_editor`，并对照[布局编辑入口](../src/contentScripts/views/App.vue)指向的目标。繁体设置正文用「評論」，引用原版动态页的[收起按钮](../src/contentScripts/features/originalMomentsFoldComments.ts)时用按钮原文「收起留言」。

## 当前功能入口术语

| 功能/设置页    | `cmn-CN`       | `cmn-TW`       | `jyut`         | `en`                    |
| -------------- | -------------- | -------------- | -------------- | ----------------------- |
| 音量均衡所在页 | 声音与画面调节 | 聲音與畫面調節 | 聲音同畫面調節 | Sound & Picture         |
| 视频环境光     | 视频环境光     | 影片環境光     | 影片環境光     | Video Ambient Light     |
| 收藏与稍后再看 | 收藏与稍后再看 | 收藏與稍後觀看 | 收藏同稍後再睇 | Favorites & Watch Later |
| 评论           | 评论           | 評論           | 留言           | Comments                |

环境光的范围选项统一保留实际含义「仅页面背景 / 页面与黑边 / 仅视频黑边」。[小窗模式](../src/contentScripts/ambilightControl.ts)会暂停环境光，各模式的生效条件见 [README](../README.md)。隐藏[局部音量均衡](local-loudness.md)控制项会清除本页临时停用状态，全局开关保持不变。如果画面旋转与镜像或音画同步仍开启，控制栏仍会显示调整按钮。

「自定义播放」包括多 P 视频、合集、稍后再看和播放列表。「订阅合集」的起播位置只用于 Bewly 收藏页与 Bilibili 个人空间。引用播放按钮时核对 `common.play_all`。截图快捷键和控制栏按钮共用「截图后行为」，只有选择下载时才涉及保存目录。

## 搜索身份与推荐筛选

| 设置         | `cmn-CN`                      | `cmn-TW`                      | `jyut`                        | `en`                                  |
| ------------ | ----------------------------- | ----------------------------- | ----------------------------- | ------------------------------------- |
| 搜索框热搜   | 显示热搜                      | 顯示熱門搜尋                  | 顯示熱搜                      | Show hot searches                     |
| 搜索请求身份 | 去个性化搜索                  | 去除個人化搜尋                | 去個人化搜尋                  | Depersonalized search                 |
| 切换入口     | 显示登录 / 游客快速切换按钮组 | 顯示登入 / 訪客快速切換按鈕組 | 顯示登入 / 訪客快速切換按鈕組 | Show signed-in / guest quick switcher |
| Web 推荐阈值 | 按点赞数筛选                  | 依按讚數篩選                  | 根據點讚數篩選                | Filter by like count                  |

- `showHotSearchInTopBar` 同时控制顶栏搜索框和插件搜索页的热搜列表。动态页侧栏的热搜另有开关。
- [搜索设置](../src/components/Settings/PluginComponentsAndPages/SearchPage/SearchResultControls.vue)中，`depersonalizeSearchResults` 控制是否以游客身份搜索，`showSearchIdentitySwitcher` 只控制切换按钮是否可见。即使隐藏按钮，原来的搜索身份也会保留。
- [推荐筛选](../src/utils/recommendationFilters.ts)中的 `filterByLikeCount` 只适用于 Web 推荐。[筛选逻辑](../src/composables/useFilter.ts)使用严格大于比较，文案用「超过」，等于阈值的视频也会被滤掉。启用已关注用户豁免时，该用户的视频跳过筛选。不要写成点赞率或赞播比。

「通知角标计入的消息」指[顶栏总数的统计范围](../src/utils/notificationBadge.ts)。取消某一类只会把它排除在总数之外，[下拉菜单](../src/components/TopBar/components/pops/NotificationsPop.vue)仍显示该类实际未读数。不要表述成隐藏该类消息、清除未读或停止接收。调整 `notification_badge_types_desc` 时，用同一组未读数据对照两处显示。

## 动词与状态

| 语义          | `cmn-CN`        | `cmn-TW`        | `jyut`          | `en`                        |
| ------------- | --------------- | --------------- | --------------- | --------------------------- |
| 功能/模块开关 | 启用 / 关闭     | 啟用 / 關閉     | 啟用 / 關閉     | Enable / Disable (Turn off) |
| UI 元素显隐   | 显示 / 隐藏     | 顯示 / 隱藏     | 顯示 / 隱藏     | Show / Hide                 |
| 打开页面/浮层 | 打开            | 開啟            | 打開 / 開啟     | Open                        |
| 恢复默认      | 重置 / 恢复默认 | 重設 / 還原預設 | 重設 / 還原預設 | Reset / Restore default     |

- 开关条件说明统一用「启用后，…… / 关闭后……」与 `When enabled, ... / When disabled, ...`。

## 专词与易混术语

| 概念             | `cmn-CN`                                     | `cmn-TW`                                     | `jyut`                                       | `en`                                              |
| ---------------- | -------------------------------------------- | -------------------------------------------- | -------------------------------------------- | ------------------------------------------------- |
| 扩展本体         | 扩展 / BewlyCat                              | 擴充功能 / BewlyCat                          | 擴充功能 / BewlyCat                          | extension / BewlyCat                              |
| 站点与原版界面   | Bilibili / 原版                              | Bilibili / 原版                              | Bilibili / 原版                              | Bilibili / original Bilibili                      |
| 站点内置能力     | Bilibili 原生 / 原生                         | Bilibili 原生 / 原生                         | Bilibili 原生 / 原生                         | native Bilibili                                   |
| Bewly 模块页面   | Bewly 页面 / 首页 / 动态页 / 搜索页 / 番剧页 | Bewly 頁面 / 首頁 / 動態頁 / 搜尋頁 / 番劇頁 | Bewly 頁面 / 主頁 / 動態頁 / 搜尋頁 / 番劇頁 | Bewly pages / homepage / Moments / Search / Anime |
| 首页与推荐标签   | 首页 / 「个性推荐」                          | 首頁 / 「為你推薦」                          | 主頁 / 「估你心水」                          | homepage (Home) / For you                         |
| 动态             | 动态 / 动态页                                | 動態 / 動態頁                                | 動態 / 動態頁                                | Moments / moment(s)                               |
| 播放器 vs 视频页 | 播放器 / 视频页                              | 播放器 / 影片頁                              | 播放器 / 影片頁                              | player / video page                               |
| 导航与卡片       | 顶栏 / Dock / 侧栏 / 视频卡片                | 頂部列 / Dock / 側欄 / 影片卡片              | 頂欄 / Dock / 側欄 / 影片卡片                | top bar / Dock / sidebar / video card             |
| 悬浮侧栏模块     | 悬浮侧栏                                     | 懸浮側欄                                     | 懸浮側欄                                     | Floating sidebar                                  |
| 悬停预览         | 悬停预览                                     | 懸停預覽                                     | 懸停預覽                                     | hover preview                                     |
| Bewly 宽屏       | Bewly 宽屏                                   | Bewly 寬螢幕                                 | Bewly 闊螢幕                                 | Bewly Widescreen                                  |
| 稍后再看         | 稍后再看                                     | 稍後觀看                                     | 稍後再睇                                     | Watch Later                                       |
| 评论 / 弹幕      | 评论 / 弹幕                                  | 評論 / 彈幕                                  | 留言 / 彈幕                                  | comments / danmaku                                |
| 自动连播/播放    | 自动连播 / 自动播放                          | 自動連播 / 自動播放                          | 自動連播 / 自動播放                          | autoplay                                          |
| UP 主 / 热搜     | UP 主 / 热搜                                 | UP 主 / 熱門搜尋                             | UP 主 / 熱搜                                 | uploader / hot searches                           |
| 快捷键 / 关键词  | 快捷键 / 关键词                              | 快捷鍵 / 關鍵字                              | 快捷鍵 / 關鍵字                              | shortcut(s) / keyword(s)                          |
| 浏览器标签页     | 新标签页 / 后台标签页                        | 新分頁 / 背景分頁 / 目前分頁                 | 新分頁 / 後台分頁 / 目前分頁                 | new tab / background tab / current tab            |
| 其他 / 人称      | 其他 / 你                                    | 其他 / 你                                    | 其他 / 你                                    | Other / you                                       |

## 格式与大小写

- **中英/数字间距**：中文与英文、数字间加半角空格（如 `Bewly 宽屏`、`UP 主`、`快进 5 秒`），全角标点旁、域名、代码语法和路径示例除外。
- **标点**：中文统一用 `「」`、`（）`、`！`；英文用直双引号 `"..."`。标题、菜单项、选项、按钮与极短快捷键动作不加句末标点，完整描述句（`*_desc`）以句号结尾。
- **英文大小写**：菜单与分组标题用 Title Case（如 `Video Card`、`Top Bar`），设置项、选项、按钮与描述用 Sentence case；专有名词保持原样（`BewlyCat`、`Bewly`、`Bilibili`、`Dock`、`Logo`、`URL`、`IP`、`CSS`、`JSON`、`PNG`、`AI`、`VIP`、`LV6`、`LUFS`、`Esc`、`Enter`）。
