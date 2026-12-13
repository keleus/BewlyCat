# BewlyCat 设置文案术语表

维护 `src/_locales/`（`cmn-CN.yml`、`cmn-TW.yml`、`jyut.yml`、`en.yml`）中 `settings` 与 `quick_settings` 文案时遵循本表，四份语言文件保持键集合一致，只改值、不重排键、不删注释。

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
| 首页与推荐标签   | 首页 / 「个性推荐」                          | 首頁 / 「為你推薦」                          | 主頁 / 「估你心水」                          | homepage (Home) / For You                         |
| 动态             | 动态 / 动态页                                | 動態 / 動態頁                                | 動態 / 動態頁                                | Moments / moment(s)                               |
| 播放器 vs 视频页 | 播放器 / 视频页                              | 播放器 / 影片頁                              | 播放器 / 影片頁                              | player / video page                               |
| 导航与卡片       | 顶栏 / Dock / 侧栏 / 视频卡片                | 頂部列 / Dock / 側欄 / 影片卡片              | 頂欄 / Dock / 側欄 / 影片卡片                | top bar / Dock / sidebar / video card             |
| 悬浮侧栏模块     | 悬浮侧栏                                     | 懸浮側欄                                     | 懸浮側欄                                     | Floating sidebar                                  |
| 悬停预览         | 悬停预览                                     | 懸停預覽                                     | 懸停預覽                                     | hover preview                                     |
| Bewly 宽屏       | Bewly 宽屏                                   | Bewly 寬螢幕                                 | Bewly 闊螢幕                                 | Bewly Widescreen                                  |
| 稍后再看         | 稍后再看                                     | 稍後觀看                                     | 稍後再睇                                     | Watch Later                                       |
| 评论 / 弹幕      | 评论 / 弹幕                                  | 評論 / 彈幕                                  | 留言 / 彈幕                                  | comments / danmaku                                |
| 自动连播/播放    | 自动连播 / 自动播放                          | 自動連播 / 自動播放                          | 自動連播 / 自動播放                          | autoplay                                          |
| UP 主 / 热搜     | UP 主 / 热搜                                 | UP 主 / 熱門搜尋                             | UP 主 / 熱搜                                 | uploader / hot search                             |
| 快捷键 / 关键词  | 快捷键 / 关键词                              | 快捷鍵 / 關鍵字                              | 快捷鍵 / 關鍵字                              | shortcut(s) / keyword(s)                          |
| 浏览器标签页     | 新标签页 / 后台标签页                        | 新分頁 / 背景分頁 / 目前分頁                 | 新分頁 / 後台分頁 / 目前分頁                 | new tab / background tab / current tab            |
| 其他 / 人称      | 其他 / 你                                    | 其他 / 你                                    | 其他 / 你                                    | Other / you                                       |

## 格式与大小写

- **中英/数字间距**：中文与英文、数字间加半角空格（如 `Bewly 宽屏`、`UP 主`、`快进 5 秒`），全角标点旁、域名、代码语法和路径示例除外。
- **标点**：中文统一用 `「」`、`（）`、`！`；英文用直双引号 `"..."`。标题、菜单项、选项、按钮与极短快捷键动作不加句末标点，完整描述句（`*_desc`）以句号结尾。
- **英文大小写**：菜单与分组标题用 Title Case（如 `Video Card`、`Top Bar`），设置项、选项、按钮与描述用 Sentence case；专有名词保持原样（`BewlyCat`、`Bewly`、`Bilibili`、`Dock`、`Logo`、`URL`、`IP`、`CSS`、`JSON`、`PNG`、`AI`、`VIP`、`LV6`、`LUFS`、`Esc`、`Enter`）。
