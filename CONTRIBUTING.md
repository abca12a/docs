# 参与 DimiLinks 文档贡献

感谢你协助完善 DimiLinks 开发者文档。本站基于 Mintlify 构建，以简体中文为主源，并同步维护英文（`en/`）与日文（`jp/`）版本。

## 本地预览

1. 克隆仓库并切出新分支：

```bash
git clone https://github.com/abca12a/docs.git
cd docs
git checkout -b docs/your-topic
```

2. 安装并启动 Mintlify CLI 预览（可选）：

```bash
npm i -g mint
mint dev
```

默认预览地址为 `http://localhost:3000`。

## 变更前必须运行的检查

提交 Pull Request 前，请在仓库根目录执行以下校验脚本：

```bash
# 校验导航结构、多语言一致性、OpenAPI 绑定、站内链接与公开口径合规
node scripts/verify-docs.mjs

# 若仅在中文主源草拟阶段自检，可使用：
node scripts/verify-docs.mjs --cn-only

# 只读比对线上公开 /api/pricing 与 /api/status，确认模型、分组与价格无漂移
node scripts/check-live-drift.mjs
```

若本机已安装 Mintlify CLI，建议同时执行 `mint broken-links` 复核链接。

## 编写规范

- **以简体中文为主源**：涉及结构、接口参数或价格变更时，先定稿中文主源，再同步更新 `en/` 与 `jp/` 对应页面并保持标题与组件结构一致。
- **使用现网真实模型与分组**：模型 ID、分组名称及价格以 `GET https://api-direct.dimilinks.com/api/pricing` 为准；非模型总览页优先使用常青主力型号，避免把大量易变动型号散落到多页。
- **公开安全边界**：仅记录面向外部开发者的公开接口行为，绝不提交任何真实 API Key、账号凭据或内部基础设施细节。
- **保持表达简洁**：使用第二人称、主动语态，接口路径、参数名、命令与环境变量统一使用行内代码格式。
