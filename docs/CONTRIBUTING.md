# 参与开发

欢迎提 Issue 和 PR。提交前请确认：

```sh
npm ci --include=dev
npm run check
npm test
```

- 提 Issue 请写清 macOS 版本、芯片、是否带刘海，以及复现步骤。不要贴含有密钥、账号或个人内容的截图和日志。
- 涉及联网、读取本机文件或剪贴板的改动，需要在 PR 里说明数据范围，并保持默认关闭或可关闭。
- 测试里不要使用真实账号、密钥或个人数据。

## 本地打包

只生成 `dist/AgentNotch.app.zip`，不会替换已安装的应用：

```sh
TARGET_APP="$PWD/dist/AgentNotch.app" bash build-install.command
```

打包使用本机临时签名，不做公证，也不内置 CodexBar。运行开发版前请先退出其他 AgentNotch 实例，以免抢快捷键和端口。
