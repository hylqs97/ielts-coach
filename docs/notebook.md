# 在 Payload 博客的 Posts 中整理雅思笔记

本机 MCP 进程 `ielts-blog` 通过 HTTPS 调用博客的 Users 登录和 Posts API。需要 Windows、Node.js 20+、启用草稿和 Lexical 的 Payload 博客，以及可以读写文章的账号。确认博客只允许授权用户读取草稿。其他有草稿权限的编辑也能看到记录。

## 连接

在项目目录用 PowerShell 运行以下命令，将示例域名换成自己的博客。先核对地址，再在本机提示中输入邮箱和密码。

```powershell
$blog = 'https://blog.example.org'
powershell.exe -NoProfile -File .\login.ps1 $blog
codex mcp add ielts-blog -- node (Resolve-Path .\blog.mjs).Path $blog
```

登录脚本验证账号和文章读取权限后，将邮箱和 Windows DPAPI 加密的密码保存到当前用户的 `%LOCALAPPDATA%\IELTS-Coach\域名.xml`。同一用户下的程序可以解密。删除该文件并重启客户端可断开本机连接。不要将登录信息发到聊天或放进仓库。停用此前使用的其他笔记服务，完全退出并重启 Codex，然后查询最近的计划验证连接。

## 整理草稿

- 每条记录对应一篇草稿，标题示例为「【雅思｜2026-12-22｜听力｜计划｜待完成】剑雅精听」。可编辑标题后半段和正文，请保留标题前缀、正文末尾的 IELTS1 行和 `ielts-coach-<uuid>` 固定链接。读取时将富文本转为纯文本。
- 教练仅在你要求或授权后写入。不会发布或删除文章。手动发布的文章会退出教练的草稿列表。原有笔记不会自动导入。
- `list_entries` 按科目、类别和起始日筛选，使用 offset 和 limit 分页，每页最多 50 条。`add_entry` 使用相同 UUID 重试并查回内容。`finish_plan` 仅修改匹配的计划草稿标题，保留正文。写入未确认时先查回，请勿换 ID 重试。
