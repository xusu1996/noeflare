# 技能目录（SKILL.md）

NoefLare 默认不预置任何内置写作技能，保持系统提示词干净。
如需使用自定义技能，遵循开放的 `SKILL.md` 约定：文件头写 `name` 与 `description`，正文是做法说明。
Noe 在系统说明里只看到已启用技能的名称和一句话描述，需要时再用 `skill_load` 读取全文。

加载与覆盖顺序（由低到高）：本机共享 `~/.agents/skills/` < 全局 `<数据目录>/skills/` < 工作区 `.agents/skills/` 或 `.noeflare/skills/`。同名时近的生效，也可在「设置 → 技能与插件」中新建、导入或停用。
