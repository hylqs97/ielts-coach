# 可选的学习笔记本

没有 MCP 时直接在对话中提供学习记录，或参考 [虚构数据](../examples/history.json) 运行规划器。接入远程笔记本需要自行提供兼容的 Streamable HTTP 服务。这里描述客户端约定，仓库不包含服务端。

## 连接

在本机安全设置环境变量 `IELTS_COACH_TOKEN`，只授予下列工具所需权限。将示例域名替换为你自己的 HTTPS 端点。连接前请确认你信任服务运营者。

```sh
codex mcp add ielts-notebook --url https://example.com/mcp --bearer-token-env-var IELTS_COACH_TOKEN
codex mcp get ielts-notebook
```

新开对话，先尝试只读查询。不要把真实密钥写在命令、仓库或聊天中。

| 工具 | 输入 | 返回 |
| --- | --- | --- |
| `list_entries` | 可选 subject、kind、since、offset、limit（最多 50） | 含 total 和 entries 的对象，按日期倒序 |
| `add_entry` | id、date、subject、kind、title、notes，可选 score 和 source | 保存后的记录，重试复用同一 UUID |
| `finish_plan` | id | 完成后的计划，done 为 true |

date 用 YYYY-MM-DD。subject 为听力、阅读、写作或口语。kind 为练习、错题、笔记或计划。score 为 0–9 的半分档，source 为自评、AI 估分、模考或实考。无整项成绩时可省略这两个字段。notes 末行用 `IELTS1 ` 加单行 JSON，参见 [字段说明](../.agents/skills/ielts-strategy/SKILL.md)。

服务端应当验证身份与记录归属，拒绝越权操作。教练只在用户要求保存或已授权时写入。查回记录后再报告成功。导出文件请存放在仓库外。
