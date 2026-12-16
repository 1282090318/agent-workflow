# 织序 Weave

在本机连接工作流节点、运行 Agent、审批工具调用并查看交付。使用 Node.js 22.13 以上版本，推荐 Node.js 24。工作台和 API 只监听回环地址。

## 本地使用

```sh
npm ci
cp .env.example .env
npm run dev
```

已有 `.env` 可以直接编辑。打开终端给出的本机地址，选择工作区。在工作流库创建空白图，输入文字并运行即可验证本地服务。包含 Agent 的工作流需要在资源设置中配置模型和凭据，或在环境变量中提供默认连接密钥。

Shell 直接在本机运行，默认逐次审批。请核对完整命令和路径。文件工具以绑定的工作区及授权目录为范围。数据库、诊断日志和工作树保留在本机。配置参考见[服务入口](apps/server/README.md)。

## 构建和验证

```sh
npm run build
npm start
```

使用 `npm test` 执行离线测试，`npm run check` 检查类型和工作区依赖，`npm run verify-notes` 验证决策记录。浏览器测试需要执行 `npx playwright install chromium`。生产构建后运行 `npm run test:e2e`。

## 工程入口

[使用与设计文档](docs/README.md)列出各应用和私有包的详细说明。[目标设计](plan/README.md)记录总体约束与验收范围。[贡献指南](CONTRIBUTING.md)说明本地开发与提交约定。

[重构验收记录](tests/README.md)包含独立复跑步骤、桌面和窄屏截图、故障注入范围及真实模型测试限制。
