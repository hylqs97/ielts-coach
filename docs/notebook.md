# 在 Payload 博客的 Posts 中整理雅思笔记

本机 MCP 进程 `ielts-blog` 通过 HTTPS 调用博客的 Users 登录和 Posts API。需要 Windows、Node.js 20+、启用草稿和 Lexical 的 Payload 博客，以及可以读写文章的账号。确认博客只允许授权用户读取草稿。其他有草稿权限的编辑也能看到记录。

## 连接

保留仓库中的 `blog.mjs`、`lib/` 和 `login.ps1`，在项目目录用 PowerShell 运行以下命令，将示例域名换成自己的博客。先核对地址，再在本机提示中输入邮箱和密码。

```powershell
$blog = 'https://blog.example.org'
powershell.exe -NoProfile -File .\login.ps1 $blog
codex mcp add ielts-blog -- node (Resolve-Path .\blog.mjs).Path $blog
```

登录脚本验证账号和文章读取权限后，将邮箱和 Windows DPAPI 加密的密码保存到当前用户的 `%LOCALAPPDATA%\IELTS-Coach\域名.xml`。同一用户下的程序可以解密。删除该文件并重启客户端可断开本机连接。不要将登录信息发到聊天或放进仓库。停用此前使用的其他笔记服务，完全退出并重启 Codex，然后查询最近的计划验证连接。

## 按专题维护文章

在 Payload 的 Categories 建立雅思目录，科目分类的 slug 使用 `ielts-listening`、`ielts-reading`、`ielts-writing`、`ielts-speaking`，写作子分类使用 `ielts-writing-task-1` 和 `ielts-writing-task-2`，复盘分类使用 `ielts-review`。手写文章选相应科目或写作子分类即可。没有分类时也识别以“雅思小作文”等科目开头的文章及旧版教练草稿。

1. 用 `list_entries` 按科目分页查全历史。相同文章 ID 优先读取最新草稿，返回纯文本、postId 和全目录的 revision。文章日期仅表示更新时间，练习和计划有独立日期。
2. 教练按标题、小节和内容选择同主题文章。调用 `add_entry` 传 postId、revision 和本次新增内容。只有确认没有同题文章时才传 newTopic=true 并省略 postId。写作可传 task 为 1 或 2。工具会复用唯一的同名专题，阻止未指定目标的隐式新建。语义相近但标题不同的主题由教练阅读后判断。
3. 笔记追加到正文，传短标题和新增段落，不附成绩。笔记返回整篇文章的稳定 ID，按 postId 和新增文字回读。练习、错题和计划使用 UUID 分节保存。保留记录标题、编号和 IELTS1 行。用 `finish_plan` 按 UUID 标记完成。
4. 版本冲突或请求超时后重新查询，核对原文，用相同 UUID 重试。单个进程串行写入，多个客户端请避免同时编辑同一篇文章。工具只保存草稿，不会发布或删除。公开文章的新草稿须由你在后台检查后自行决定是否发布。

## 读取不完整或保存未确认时

- 翻页时把首页返回的 `revision` 传给后续 `list_entries` 请求。如果版本变化，丢弃旧分页并从首页重查。
- 如果响应含非空 `warnings`，先检查相应 `postId` 的文章分类、记录标题和编号。仍可读取其他文章或明确指定一篇正常文章补充。修复前不自动新建。
- 知识笔记只在目标文章的笔记正文内按完整行或连续多行判重。写前复查目标版本，写后按文章编号重新读取草稿，核对原文、格式、标题、分类和链接。若后台自动调整了格式，可能会出现未确认。先到后台核对，避免重复追加。
- 全局同步和笔记工具分开更新。修改仓库中的 MCP 文件后重启客户端，已有登录一般可以继续使用。
