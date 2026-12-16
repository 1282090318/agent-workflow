# @weave/server

本机进程入口。负责载入环境、打开 [Core 服务](../../packages/core/README.md)、恢复未完成运行、提供 [工作台](../web/README.md) 并响应退出信号。仅监听 127.0.0.1，不支持公网部署。

## 配置

根目录 `.env` 在进程启动时读取，已有环境变量优先。`PORT` 默认 3000。`WEAVE_DB` 指定 SQLite 路径，默认在根目录 data/workflows.sqlite，可用 :memory: 运行临时实例。诊断文件位于 logs。

首次建库使用 `WEAVE_PROVIDER_URL`、`WEAVE_PROTOCOL`、`DEEPSEEK_MODEL`、`WEAVE_MODEL_WINDOW`、`WEAVE_OUTPUT_LIMIT` 初始化供应商和模型。协议取 chat 或 responses，填写根地址。默认单次输出为 65,536 Token。仍处于初始版本且配置与本机默认值一致的 8,192 Token 默认模型会发布新版本，旧运行继续使用固定版本。通过资源设置可以为自定义模型填写供应商上限与单次输出值。`DEEPSEEK_API_KEY` 只供匹配默认供应商地址和协议的连接使用。

`WEAVE_ACTIVE_RUNS`、`WEAVE_COMPUTE_NODES`、`WEAVE_MODEL_REQUESTS` 分别控制活跃运行、单根节点和全局模型并发，默认 4、8、4。数值配置使用正安全整数。

## 运行

开发模式将 Vite 中间件接在 API 后，生产模式加载 dist。先执行根目录 `npm run build` 再以 `npm start` 启动生产入口。SIGINT 和 SIGTERM 停止接收连接，关闭开发中间件并清理宿主资源。工作树和数据库保留在本机。
