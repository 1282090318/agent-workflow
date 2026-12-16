# @weave/tool-shell

本包管理命令预检、进程启动、输出与退出。`shell` 的审批提示交给[通用工具执行器](../tool/README.md#注入工具)，授权范围由[运行服务](../../docs/backend/api.md#9-shell-授权)管理。

## 工厂与命令

`createShellTools({cwd, owner, stream})` 从 `@weave/tool-shell` 返回 `tools` 和异步 `close()`。每个实例独占一个工厂返回值。`owner` 含实例 ID 与 `notify` 退出回调，缺省时只支持独立前台命令。`stream` 为每个输出流创建一个脱敏器，按序调用 `write` 和 `end`。`env` 显式补充子进程环境，宿主默认只传系统路径、用户目录、临时目录和语言相关变量。

`shell` 接受 `command`、可选 `cwd`、`description`、`background` 与正安全整数 `timeout_ms`。前台默认 120 秒，计时从启动成功开始。每次执行独立解释器。指定 `executable` 不可用直接失败。自动选择按 Linux 的 bash、sh，macOS 的 zsh、bash、sh，Windows 的 pwsh、powershell.exe 顺序查找。审批数据为结构化 `shell_approval`，包含解析后的工作目录、命令、解释器、运行模式和有效时限。执行前重新核对目标与宿主授权。

## 审批与退出

`shell_approval.details` 的 `timeout` 以前台毫秒数或后台 `null` 表示。预检后的目标包含命令、真实目录、解释器、模式和时限。批准后目标不一致会返回 `TARGET_CHANGED`，启动前授权失效可返回 `POLICY_CHANGED`。进程意图用 `process_id` 关联退出凭证。并行审批和重启场景见[宿主用例](../../tests/integration/shutdown.test.ts)。

前台返回退出码、终止原因、是否确认退出及 stdout、stderr 的有界节选。后台返回 `process_id`，启动成功不承诺服务就绪。`shell_stop` 只接受当前实例的标识。退出时 `notify` 收到状态，异常退出再附最多 5000 个码点。Unix 使用进程组，Windows 包装器在执行命令前加入关闭时清理的 Job Object。回收调用 `close()`，返回 false 表示清理未确认。

Shell 无沙箱，可以访问文件工具授权范围以外的资源。启动前需审查完整命令。独立测试见 [Shell 进程测试](tests/shell.test.ts)。

可选的 `onExit` 回调接收进程退出状态和有限输出，前台与后台共用。本机服务可独立保存此凭证。工厂关闭后拒绝新启动，关闭期间刚完成启动的进程也会进入终止流程。
