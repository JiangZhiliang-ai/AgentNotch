![AgentNotch](assets/hero.png)

# AgentNotch

中文 · [English](README.en.md)

**几个 AI 同时跑，谁在等你确认？**

你在写方案，Codex 整理好了清单，Claude 还在等你确认下一步。把这两个应用设为「仅需处理时弹窗」，清单就留在收件箱，Mac 刘海只在需要确认或任务失败时提醒你。

按 **⌘ ⇧ 空格** 展开工作台，从剪贴历史找回刚才的截图，再从指令库复制常用提示词。首页卡片可以拖动、调整大小，把常一起用的工具放在手边。

**[下载 Mac 版（M 系列芯片）](https://github.com/JiangZhiliang-ai/AgentNotch/releases/download/v1.0.0/AgentNotch-1.0.0-arm64.zip)**　[安装方法](#安装) · [功能一览](#功能一览) · [隐私与数据](docs/PRIVACY.md) · [所有版本](https://github.com/JiangZhiliang-ai/AgentNotch/releases)

![首页、待办、剪贴、笔记、指令和设置的快速浏览](assets/demo.gif)

[试试刘海提醒，浏览工作台](https://jiangzhiliang-ai.github.io/scenes/desk.html) · [看 69 秒演示视频](assets/demo.mp4)　演示和截图使用示例数据。

## 安装

适用于 M1、M2、M3、M4 等 Apple 芯片的 Mac，需要 macOS 13 或更高版本。Intel Mac 请[从源码运行](#从源码运行)。

1. **[下载 AgentNotch-1.0.0-arm64.zip](https://github.com/JiangZhiliang-ai/AgentNotch/releases/download/v1.0.0/AgentNotch-1.0.0-arm64.zip)**，双击解压。
2. 把 AgentNotch 拖进「应用程序」。
3. 第一次打开：在 Finder 里右键 AgentNotch → 打开 → 再点打开。

这个安装包没有 Apple 公证，所以系统会提醒“无法验证开发者”。如果右键打开后仍被拦截，可以在终端运行下面这行，再打开一次：

```sh
xattr -dr com.apple.quarantine /Applications/AgentNotch.app
```

按 **⌘ ⇧ 空格** 展开或收起工作台，按 **Esc** 收起。

## 功能一览

| 想做什么 | 怎么用 |
| --- | --- |
| 同时跑多个 AI 任务，知道哪个做完了 | 刘海会弹出提醒，指针移到屏幕顶部中央能看最近 20 条。在「设置 → 消息通知」里按软件选择全部弹窗、减少弹窗、仅需处理时弹窗、仅收件箱或忽略（Orca 默认减少弹窗，其他默认全部弹窗）。 |
| 看各平台额度 | 首页顶部显示 Codex、DeepSeek、Antigravity、Gemini、Grok Bot。部分读数需要你本机已登录，或另装 CodexBar。 |
| 按自己的习惯排首页 | 点「排版」拖动、缩放卡片，也可以保存成预设。顶部导航里常用的入口可以固定。 |
| 记下待办 | 待办分板块，可设截止时间，按紧急程度换颜色，到期前自动换成倒计时。 |
| 找回刚复制过的东西 | 剪贴历史记录文字和截图，带复制时间和来源。普通记录默认保留 14 天，收藏和链接不按天清理，但存储或条数达到上限时仍可能被清理。剪贴来源（前台应用、网址）仅在系统允许时记录。 |
| 随手记 | 随笔记支持贴图片。常用指令按用途分类，搜索后一键复制。 |
| 录音 | 录音保存在本机。要转文字时再自己开启在线转写。 |

[已知限制](docs/KNOWN-LIMITATIONS.md) · [常见问题](docs/FAQ.md)

## 界面截图

| 任务完成提醒 | 待确认提醒 |
| --- | --- |
| ![刘海里的完成提醒](assets/screens/notch-done.png) | ![刘海里的待确认提醒](assets/screens/notch-confirm.png) |

| 失败提醒 | 提醒收件箱与额度 |
| --- | --- |
| ![刘海里的失败提醒](assets/screens/notch-error.png) | ![刘海里的收件箱与额度](assets/screens/notch-inbox.png) |

| 待办 | 剪贴 |
| --- | --- |
| ![待办库](assets/screens/todo.png) | ![剪贴库](assets/screens/clip.png) |

| 录音与转写文字 |
| --- |
| ![录音库](assets/screens/recordings.png) |

| 笔记 | 指令 |
| --- | --- |
| ![笔记库](assets/screens/notes.png) | ![指令库](assets/screens/commands.png) |

截图使用示例数据。

## 数据与隐私

待办、笔记、剪贴历史、录音和主要设置存在你的 Mac 上（`~/Library/Application Support/AgentNotch/`），安装包里不带任何个人数据。运行时错误日志可能写在系统临时目录；如果你主动迁移外部通知绑定，对应工具的配置目录里会留下备份。

- **剪贴监听默认开启**，复制的密码、密钥也可能进入历史。可以在设置里关闭，或关闭来源记录。
- **额度刷新默认开启**，会联网：启动后和每 45 秒读取本机已有的登录凭据（例如 Codex 的登录文件），向对应平台的官方接口查询额度。不需要时在设置里关闭自动刷新。
- **其他联网功能默认关闭**，只有你主动开启才会发送数据：通义百炼转写（发送音频）、DeepSeek 智能整理（发送所选笔记、转写文本或网址，可能产生费用）。这些密钥使用系统支持的加密存储保管。
- 提醒接口只监听本机，默认端口 43821，可用环境变量 `AGENTNOTCH_PORT` 修改。
- 「共享屏幕时尝试隐藏工作台」**默认关闭**，需要在设置里开启，开启后部分共享工具仍可能拍到。展示敏感内容前请关闭消息预览。

详细说明见[隐私与数据](docs/PRIVACY.md)。

## 从源码运行

需要 macOS、Node.js 22.12 或更高版本、npm、Python 3 和 Xcode 命令行工具。项目在 Apple 芯片上验证。

```sh
npm ci --include=dev
npm run check
npm test
npm start
```

打包说明见[参与开发](docs/CONTRIBUTING.md)。

## 文档导航

[隐私与数据](docs/PRIVACY.md) · [常见问题](docs/FAQ.md) · [已知限制](docs/KNOWN-LIMITATIONS.md) · [版本记录](CHANGELOG.md) · [参与开发](docs/CONTRIBUTING.md)

## 致谢与许可

AgentNotch 基于 Electron 开发。使用的第三方开源组件及其许可见[第三方声明](THIRD_PARTY_NOTICES.md)。

[MIT 许可证](LICENSE)
