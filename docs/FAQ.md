# 常见问题

**打开时提示“无法验证开发者”？**　安装包没有 Apple 公证。右键 → 打开；仍被拦截时运行 `xattr -dr com.apple.quarantine /Applications/AgentNotch.app`。

**按快捷键没反应？**　确认没有别的实例在运行，也没有应用占用 ⌘ ⇧ 空格。退出所有 AgentNotch 后重新打开。

**额度显示“--”？**　各平台来源不同，请对号检查：
- Codex：需要本机已登录 Codex，并能访问网络。
- Gemini：在设置里登录 Google。
- Antigravity：需要 CodexBar 和有效的登录状态。
- Grok Bot：需要 CodexBar 里的 Cursor 连接，并且有 Grok Bot 专属额度。
- DeepSeek：读取本地余额文件，或在设置里配置余额查询密钥。

**剪贴里有不想保留的内容？**　在剪贴库里删除，或在设置里关闭剪贴监听。

**怎么卸载？**　退出后把应用拖进废纸篓。再手动删除 `~/Library/Application Support/AgentNotch/`。如果你迁移过外部通知绑定，请用对应配置目录里的 `.bak-agentnotch` 备份恢复，或在迁移前记下的路径手动改回，否则那些工具仍会引用 AgentNotch 的脚本。

**端口被占用？**　用环境变量 `AGENTNOTCH_PORT` 指定别的端口。
