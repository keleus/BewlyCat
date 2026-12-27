# BewlyCat

![GitHub Release](https://img.shields.io/github/v/release/keleus/BewlyCat?label=Github) ![Chrome Web Store Version](https://img.shields.io/chrome-web-store/v/oopkfefbgecikmfbbapnlpjidoomhjpl?label=Chrome) ![Edge Addons Version](https://img.shields.io/badge/dynamic/json?color=blue&label=Edge&query=%24.version&url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Faaammfjdfifgnfnbflolojihjfhdploj&prefix=v) ![Firefox Version](https://img.shields.io/amo/v/bewlycat?label=Firefox)

![Github Downloads](https://img.shields.io/github/downloads/keleus/BewlyCat/total?label=Github%20Downloads) ![Chrome Web Store Users](https://img.shields.io/chrome-web-store/users/oopkfefbgecikmfbbapnlpjidoomhjpl?label=Chrome%20Users) ![Edge Addons Users](https://img.shields.io/badge/dynamic/json?label=Edge%20Users&query=%24.activeInstallCount&url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Faaammfjdfifgnfnbflolojihjfhdploj) ![Firefox Users](https://img.shields.io/amo/users/bewlycat?label=Firefox%20Users)

此项目基于[BewlyBewly](https://github.com/BewlyBewly/BewlyBewly)开发，并在其基础上进行功能扩充和调整，并合并了一些其他拓展的功能。

<p align="center" style="margin-bottom: 0px !important;">
<img width="300" alt="BewlyCat icon" src="./assets/icon-512.png"><br/>
</p>

<p align="center">只需对您的 Bilibili 主页进行一些小更改即可。</p>

## 👋 介绍

> [!IMPORTANT]
> 本插件及Fork代码禁止以任何形式的客户端封装！！！插件的目的是仅优化B站官方网站的使用体验。
>
> 该项目面向我个人使用习惯修改。当然，欢迎功能建议与bug反馈。
>
> 浏览器拓展商店上架均同时提交审核，实际更新速度取决于各个商店审核速度。请勿在issue中催促审核，商店异常行为由商店导致！
>
> 不会打包safari，也不会在项目里做大量的safari only适配，如果有需要欢迎自行打包。
>
> 本项目由MIT许可在原项目基础上开发，并亦与原作者联系取得了授权，包括上架Chrome应用商店等权利。

> [!CAUTION]
> 为了本项目能够在Github中直接被搜索到，项目将脱离BewlyBewly的Fork网络，成为一个独立的项目。但项目基于BewlyBewly是不变的～项目不会移除历史贡献者和原项目信息。
>
> B站于2026年1月调整了首页推荐API，请更新至`1.5.6`版本及以上，以适配新的首页推荐，排行榜和分区。

## 主要功能异同

### 新增功能

1. 视频卡片、番剧卡片和顶栏链接可设为在后台标签页打开。

2. 在「设置 → 播放器 → 播放设置」选择「视频默认显示模式」。可关闭「调整显示模式后滚动」，或让播放器居中、保持弹幕栏可见。隐藏弹幕栏时可改为保持播放器底部可见。

3. 可从顶栏用户面板进入大会员权益页，也可以在「站内增强」设置 B 币券和每日经验的领取方式。

4. 启用「首页前进后退」后，刷新 Bewly 首页的「个性推荐」，点击 Dock 上的按钮可回到上一组推荐，再点一次可前进。Bilibili 原版首页有独立开关，启用后可在「换一换」旁前进或后退，最多保留 5 组推荐。

5. 想让合集中的视频播完就停，可在「设置 → 播放器 → 连播与顺序」关闭「使用 Bilibili 默认自动播放行为」，将「合集视频」设为「播完暂停」。

6. 首页「个性推荐」中的「按点赞数筛选」仅适用于 Web 推荐。开启后只保留点赞数大于设定值的视频。若同时启用「不过滤已关注用户的视频」，已关注 UP 主的视频不受此限制。

7. 在「设置 → 快捷键」自定义 BewlyCat 快捷键，Bilibili 官方快捷键仅供查阅。截图快捷键遵循「截图后行为」设置，选择「仅复制到剪贴板」时不会下载文件。部分快捷操作参考了 `Extension for Bilibili Player`。

8. 开启「记住倍速」后，下次打开视频会沿用上次的倍速。也可以选择「默认倍速」，两者不能同时启用。

9. 为多 P 视频、合集、稍后再看或播放列表启用自定义播放后，可选择顺序、逆序或随机播放，并编辑列表。

10. 开启「稍后再看按钮外置」后，可在视频页工具栏直接添加或移除视频。

11. 可自定义「深色模式基准颜色」。

12. 在「视频默认显示模式」中打开「启用按场景覆盖」，可为合集视频、分 P 视频、稍后再看等场景单独选择显示模式。

13. 局部音量均衡：在「设置 → 播放器 → 声音与画面调节」启用，把不同视频的响度拉向同一目标，同时平滑单个视频内的大小声，并通过播放器组件关闭原生均衡。支持目标响度、强度调整及运行状态显示，详见[算法与资源管理](docs/local-loudness.md)。

14. 收藏夹整理：在「设置 → 站内增强 → 收藏与稍后再看」为收藏夹设置 UP 主、分区、标题关键词组合规则，支持一键三连后自动同步到对应收藏夹，以及手动批量整理默认收藏夹（只复制，不移出默认收藏夹）。

15. Bewly 宽屏：在「设置 → 播放器 → 播放设置」设为默认显示模式，或通过播放器按钮、快捷键切换，可在「设置 → 播放器 → Bewly 宽屏」调整侧栏位置、宽度与标签优先级。

16. 视频环境光：在「设置 → 播放器 → 视频环境光」选择生效范围。「仅页面背景」适用于默认和普通宽屏模式。「页面与黑边」还会在全屏、网页全屏和 Bewly 宽屏下点亮视频黑边。「仅视频黑边」只照亮已有黑边。小窗模式会暂停环境光。

17. 沉浸式模式：从首页个性推荐标签栏右侧进入，以 Bewly 宽屏连续播放推荐视频，支持滚轮和键盘切换。

18. 在「设置 → 页面 → 搜索」管理插件搜索结果页。启用「去个性化搜索」会以游客身份搜索，结果可能包含账号已屏蔽的 UP 主。隐藏登录 / 游客快速切换按钮不会改变搜索身份。

19. 评论区树状显示：在「设置 → 站内增强 → 评论」启用，按树状结构展示评论回复，支持多种展示模式和分页方式。

20. 功能模块：在「设置 → 通用」按需开关 Bewly 页面、顶栏、Dock（含悬浮侧栏）、页面样式适配、评论增强、播放器增强和快捷键。关闭 Bewly 页面后，视频卡片等从属设置随之隐藏。Dock 仍可独立使用，并可直接跳转到 B 站原版页面。

21. 设置入口：点击浏览器工具栏的插件图标会打开或切换到独立设置页。点击站内 Dock 或悬浮侧栏的设置按钮会打开浮层，可查看「本页相关」、浏览分类、搜索设置或在新标签页打开。内嵌页面无法显示浮层时，会改用独立设置页。

22. 使用 BewlyCat 顶栏时，「通知角标计入的消息」只影响角标总数，下拉菜单仍显示各类未读数。在「设置 → 组件与交互 → 交互行为」中可开启通知抽屉，并选择按一次或连续按两次 Esc 关闭。按键提示可单独隐藏。

### 删除功能

1. ~~删除了原插件广东话翻译~~广东话翻译由BewlyBewly插件原作者维护（缺少翻译情况下默认显示英文翻译结果）
2. 删除了内置字体，减少打包体积（14.4M -> 600K）
3. 删除了旧版顶栏（减少开发成本），并重构了原项目的顶栏组件（功能无差异）
4. 移除了播放器「听视频」功能和动态页「想看」分组，仍可使用「固定 UP 主」。

## ⬇️ 安装

### 在线安装

[Chrome应用商店](https://chromewebstore.google.com/detail/oopkfefbgecikmfbbapnlpjidoomhjpl)

[Edge应用商店](https://microsoftedge.microsoft.com/addons/detail/bewlycat/aaammfjdfifgnfnbflolojihjfhdploj):审核周期不定

[Firefox应用商店](https://addons.mozilla.org/en-US/firefox/addon/bewlycat/):已上线～（`1.0.2`版本已经修复抽屉问题）

> [!CAUTION]
> 审核可能存在延迟，Chrome一般会晚30分钟-15天，Edge一般会晚3-30天，Firefox一般会晚1-30分钟

### 本地安装

[CI](https://github.com/keleus/BewlyCat/actions)：使用最新代码自动构建

[Releases](https://github.com/keleus/BewlyCat/releases)：稳定版

#### Edge 和 Chrome(推荐)

> 确保您下载了 [extension.zip](https://github.com/keleus/BewlyCat/releases)。

在 Edge 浏览器中打开 `edge://extensions` 或者在 Chrome 浏览器中打开 `chrome://extensions` 界面，只需将下载的 `extension.zip` 文件拖放到浏览器中即可完成安装。

<details>
 <summary> Edge & Chrome 的另一种安装方法 </summary>

#### Edge

> 确保您下载了 [extension.zip](https://github.com/keleus/BewlyCat/releases) 并解压缩该文件。

1. 在地址栏输入 `edge://extensions/` 并按回车
2. 打开 `开发者模式` 并点击 `加载已解压的拓展程序` <br/> <img width="655" alt="image" src="https://user-images.githubusercontent.com/33394391/232246901-e3544c16-bde2-480d-b770-ca5242793963.png">
3. 在浏览器中加载解压后的扩展文件夹

#### Chrome

> 确保您下载了 [extension.zip](https://github.com/keleus/BewlyCat/releases) 并解压缩该文件。

1. 在地址栏输入 `chrome://extensions/` 并按回车
2. 打开 `开发者模式` 并点击 `加载已解压的拓展程序` <br/> <img width="655" alt="Snipaste_2022-03-27_18-17-04" src="https://user-images.githubusercontent.com/33394391/160276882-13da0484-92c1-47dd-add8-7655c5c2bf1c.png">
3. 在浏览器中加载解压后的扩展文件夹

</details>

## 🤝 构建项目参考

查看 [CONTRIBUTING.md](docs/CONTRIBUTING-cmn_CN.md)

### BewlyCat&BewlyBewly贡献者

[![Contributors](https://contrib.rocks/image?repo=keleus/BewlyCat)](https://github.com/keleus/BewlyCat/graphs/contributors)

## ❤️ 鸣谢

- [BewlyBewly](https://github.com/BewlyBewly/BewlyBewly) - 该项目的基础
- [vitesse-webext](https://github.com/antfu/vitesse-webext) - 该项目使用的模板
- [UserScripts/bilibiliHome](https://github.com/indefined/UserScripts/tree/master/bilibiliHome),
  [bilibili-app-recommend](https://github.com/magicdawn/bilibili-app-recommend) - 获取访问密钥的参考来源
- [Bilibili-Evolved](https://github.com/the1812/Bilibili-Evolved) - 部分功能实现
- [bilibili-API-collect](https://github.com/SocialSisterYi/bilibili-API-collect)
- [PiliPlus](https://github.com/bggRGjQaUbCoE/PiliPlus)
