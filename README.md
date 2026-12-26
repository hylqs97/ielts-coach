# IELTS Coach · 雅思私人教练

在 Codex 里练习雅思听说读写。教练一次只出一道口语题，等你交卷后再讲评，也能根据近 14 天的首答记录，判断下一步该做分类练习还是限时套题。

**中文讲解 · 英文出题 · 五个 Skills · 博客草稿笔记本**

[Quick start in English](docs/english.md) · [训练阶段与剑雅选卷](.agents/skills/ielts-strategy/references/stages.md) · [原帖索引](.agents/skills/ielts-strategy/references/sources.md) · [笔记本接口](docs/notebook.md)

## 第一次使用

```bash
git clone https://github.com/hylqs97/ielts-coach.git
cd ielts-coach
```

在 Codex 中打开这个目录并新建对话。项目根目录的 [AGENTS.md](AGENTS.md) 提供主教练规则，五个技能保存在 [.agents/skills](.agents/skills)。不需要配置数据库或额外模型密钥。使用 Codex 本身需要相应的账号和访问权限。

试着输入：

> 今天练雅思阅读。给我一段原创短文和三道 True / False / Not Given。先等我交答案和证据句，再分析我为什么错，最后换一道新题验证。

也可以指定技能。

| 入口 | 可以直接复制的请求 |
| --- | --- |
| `$ielts-listening` | 我会自己播放听力，先让我盲听，第二轮才对照原文找错因。 |
| `$ielts-reading` | 拆解这句长难句，告诉我哪个限定词改变了判断结果。 |
| `$ielts-writing` | 给我一道 Task 2，收到原稿后分四项估分，每项引用证据，先别给范文。 |
| `$ielts-speaking` | 用英文模拟 Part 3，一次问一个问题，结束后再用中文反馈。 |
| `$ielts-strategy` | 我有剑雅 14–19，每天 45 分钟。请安排练习，留两套未见卷。 |

默认按 Academic 训练，以 Band 8 为目标。可指定 General Training、目标分和考试日期。需要单独委派时，可使用项目内的 [ielts-coach 代理](.codex/agents/ielts-coach.toml)。同一对话中已经看到旧分的复评不能当作独立盲评。

## 安装和升级本机副本

只在项目中使用时可以跳过此步。在其他目录也要使用教练时，下面的同步脚本适用于已有 `~/.codex/skills` 和 `~/.codex/agents` 布局的本机安装。请从仓库根目录运行，使用 Python 3.10 或更高版本。

```bash
python scripts/sync.py --check
python scripts/sync.py --apply
python scripts/sync.py --check
```

- 检查是只读的。退出码 0 表示一致，1 表示有差异，2 表示配置或路径问题。可用 `--home` 指定另一套 Codex 根目录。
- 安装只包含五个 Skill 和一个 Agent 的文件清单，不写登录信息、插件或配置文件。笔记本需[另行连接](docs/notebook.md)，MCP 直接运行仓库中的 `blog.mjs`，请保留整个仓库。
- 若存在本地修改或首次接管不同版本，安装会整批停止。先比较差异，只有确认采用仓库版本时才执行 `python scripts/sync.py --apply --force`。旧文件自动保存到 `~/.codex/.ielts-coach/backups/` 下按时间命名的目录。按原相对路径复制回去即可恢复旧文件。每个文件独立替换，中断后先重新检查。
- 后续升级时先在干净工作区执行 `git pull --ff-only`，再按上面的顺序检查、同步、复查。脚本不会定时拉取。更新完成后重启 Codex 并新建对话。
- [Codex 官方的技能目录说明](https://developers.openai.com/codex/skills/)列出的用户级路径是 `~/.agents/skills`。使用该布局时可直接打开本仓库，或将对应技能安装在该路径。避免在多个用户级目录重复安装同名技能。

## 运行学习规划器

只需要 Python 3.10+ 标准库。示例使用虚构记录，固定日期便于复现。

```bash
python .agents/skills/ielts-strategy/scripts/plan.py examples/history.json --today 2026-01-20
python tests/test_plan.py
```

示例中两套阅读题都错在判断范围，规划器建议先分类练习。没有证据的科目先摸底。输出包含各科阶段、依据和七天训练次序。可用 `--targets 8.5 8.5 7.5 7.5` 依次指定听、读、写、说的目标。

## 数据与评分

- 通过 [本机 MCP](docs/notebook.md) 读取 Payload 博客已有雅思文章，同一主题直接追加到原文草稿，新主题才创建文章。仓库不含线上账号、私人笔记或托管服务。不会自动运行每日任务。
- 请将个人导出、作文、录音和密钥留在仓库之外。使用模型处理练习时，提交的内容会按所用客户端和服务的配置处理。
- AI 评分仅供练习。只有文字转录时不给发音分或口语总分。训练晋级阈值属于教练建议，真实分数以考试机构为准。参见 [IELTS 官方计分说明](https://ielts.org/take-a-test/your-results/ielts-scoring-in-detail)。
- 本项目与 IELTS 考试机构无隶属关系，不提供剑桥真题、音频或官方量表副本。经验来源为公开帖子，作者自述成绩未经独立核验。

## 参与开发

查阅[设计评审、官方资料与后续建议](docs/review.md)。使用 Python 3.10+ 和 Node.js 20+ 验证，离线测试仅使用虚构记录和临时目录。

```bash
node --test tests/blog.test.mjs
python tests/test_plan.py
python tests/test_instructions.py
python tests/test_sync.py
```

修改主教练行为时同步更新项目指令与自定义代理。欢迎提交 Issue 或 Pull Request。

[MIT License](LICENSE) 适用于本仓库的原创代码和说明。外部资料、商标和引用内容归各自权利人所有。
