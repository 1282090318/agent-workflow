# @weave/tools

各工具工厂只接收本作用域的能力，通过 [工具执行器](../tool/README.md)完成绑定、校验和等待。推荐为每个实例单独创建注册表。

## 用户提问

`@weave/tools/ask-user` 导出 `askUser(maxQuestions = 5, maxOptions = 6)`。参数 `questions` 包含题干 `question` 和 `type`。类型为 `text`、`single_select` 或 `multi_select`。选项的 `label` 用于展示，`recommended` 只作提示。`allow_custom` 允许自定义选项，`required: false` 允许跳过。业务回答由调用方用 `interaction` 保存，按 `labels` 得到可读文字，结算原调用。等待期间余项保持原参数。

## 角色管理

`@weave/tools/agent-manage` 的 `agentManagement(scope)` 返回创建、停止、回收工具。`templates` 限定可用模板，`temporary` 开启时可接受临时角色正文。工厂外的创建函数负责将临时角色限制在授权能力内。`members` 与 `released` 随模块检查点保存。主持人及外部实例不可操作，重复回收不会新建实例。停止只取消当前调用，回收结束实例并保留历史。

## 文件工具

`createFileTools({cwd, writable, roots, timeout})` 从 `@weave/tools/file` 创建五项操作。工作目录默认可写，额外授权形如 `{path, write: false}`。真实路径按最具体的授权根匹配。新路径解析最近已有祖先。工具拒绝写入 `.git` 和 `.weave`。宿主可以共享 `WriteCoordinator`，重启时用 `hold` 恢复未核对占用，核对后用 `clear` 释放。

| 名称          | 必填参数        | 结果与后续操作                                                                                           |
| ------------- | --------------- | -------------------------------------------------------------------------------------------------------- |
| `read_file`   | `path`          | 原始 `lines` 无行号，`next` 携带下一行、行内码点和变化标记。每次最多 2000 行、50000 码点、单行 2000 码点 |
| `glob`        | `pattern`       | 路径模式，默认忽略隐藏目录、构建目录和 Git 忽略项                                                        |
| `grep`        | `pattern`       | 字面量搜索。可选 `regex`、`ignoreCase`、`include`、`context` 和 `mode`，模式为 files、count 或 content   |
| `write_file`  | `path, content` | 完整覆盖或新建。授权写入可覆盖外部编辑，先读文件不构成版本保护                                           |
| `apply_patch` | `patch`         | 支持 Add、Delete、Update 和 Move。`@@` 块以空格、减号和加号表示上下文、删除和插入                        |

搜索由独立 Worker 运行，默认 10 秒超时。`path` 缩小范围，`includeIgnored` 可包含普通忽略项，搜索不跟随目录链接。`limit` 默认 200、最大 1000，模型展示上限 30000 码点。续页按实际展示的 `cursor` 重发原查询。`SOURCE_CHANGED` 要求重新定位。目录整体没有快照保证。

写入先检查全部目标和上下文，等待授权不持锁。持锁后重查路径和补丁唯一性。文本采用 UTF-8，已有 BOM 保留，补丁保留未变行的换行。文件分别写入临时文件再更名，跨文件不保证原子性。`WRITE_FAILED` 附各路径状态，未知结果进入核对。运行 `node --import tsx --test packages/tools/tests/file.test.ts` 可验证真实临时目录中的竞争、分页和审批。

## Shell

`createShellTools({cwd, owner, stream})` 从 `@weave/tools/shell` 返回 `tools` 和异步 `close()`。每个实例独占一个工厂返回值。`owner` 含实例 ID 与 `notify` 退出回调，缺省时只支持独立前台命令。`stream` 为每个输出流创建一个脱敏器，按序调用 `write` 和 `end`。`env` 显式补充子进程环境，宿主默认只传系统路径、用户目录、临时目录和语言相关变量。

`shell` 接受 `command`、可选 `cwd`、`description`、`background` 与正安全整数 `timeout_ms`。前台默认 120 秒，计时从启动成功开始。每次执行独立解释器。指定 `executable` 不可用直接失败。自动选择按 Linux 的 bash、sh，macOS 的 zsh、bash、sh，Windows 的 pwsh、powershell.exe 顺序查找。审批展现解析后的工作目录、命令和有效时限。

前台返回退出码、终止原因、是否确认退出及 stdout、stderr 的有界节选。后台返回 `process_id`，启动成功不承诺服务就绪。`shell_stop` 只接受当前实例的标识。退出时 `notify` 收到状态，异常退出再附最多 5000 个码点。Unix 使用进程组，Windows 包装器在执行命令前加入关闭时清理的 Job Object。回收调用 `close()`，返回 false 表示清理未确认。

Shell 无沙箱，可以访问文件工具授权范围以外的资源。启动前需审查完整命令。独立测试见 [Shell 进程测试](tests/shell.test.ts)。

可选的 `onExit` 回调接收进程退出状态和有限输出，前台与后台共用。本机服务可独立保存此凭证。工厂关闭后拒绝新启动，关闭期间刚完成启动的进程也会进入终止流程。
