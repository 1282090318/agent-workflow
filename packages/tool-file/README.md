# @weave/tool-file

本包提供按目录授权的文本读写和搜索工具。由[通用工具执行器](../tool/README.md)绑定并调度。文件工具的目录规则不限制本机 [Shell](../tool-shell/README.md)。

## 文件工具

`createFileTools({cwd, writable, roots, timeout})` 从 `@weave/tool-file` 创建五项操作。工作目录默认可写，额外授权形如 `{path, write: false}`。真实路径按最具体的授权根匹配。新路径解析最近已有祖先。工具拒绝写入 `.git` 和 `.weave`。通过第二个参数 `createFileTools(access, locks)`，宿主可以在多个注册表和规格导出之间共享 `WriteCoordinator`，重启时用 `hold` 恢复未核对占用，核对后用 `clear` 释放。

| 名称          | 必填参数        | 结果与后续操作                                                                                           |
| ------------- | --------------- | -------------------------------------------------------------------------------------------------------- |
| `read_file`   | `path`          | 原始 `lines` 无行号，`next` 携带下一行、行内码点和变化标记。每次最多 2000 行、50000 码点、单行 2000 码点 |
| `glob`        | `pattern`       | 路径模式，默认忽略隐藏目录、构建目录和 Git 忽略项                                                        |
| `grep`        | `pattern`       | 字面量搜索。可选 `regex`、`ignoreCase`、`include`、`context` 和 `mode`，模式为 files、count 或 content   |
| `write_file`  | `path, content` | 完整覆盖或新建。授权写入可覆盖外部编辑，先读文件不构成版本保护                                           |
| `apply_patch` | `patch`         | 支持 Add、Delete、Update 和 Move。`@@` 块以空格、减号和加号表示上下文、删除和插入                        |

搜索由独立 Worker 运行，默认 10 秒超时。`path` 缩小范围，`includeIgnored` 可包含普通忽略项，搜索不跟随目录链接。`limit` 默认 200、最大 1000，模型展示上限 30000 码点。续页按实际展示的 `cursor` 重发原查询。`SOURCE_CHANGED` 要求重新定位。目录整体没有快照保证。

写入先检查全部目标和上下文，等待授权不持锁。持锁后重查路径和补丁唯一性。文本采用 UTF-8，已有 BOM 保留，补丁保留未变行的换行。文件分别写入临时文件再更名，跨文件不保证原子性。`WRITE_FAILED` 附各路径状态，未知结果进入核对。运行 `node --import tsx --test packages/tool-file/tests/file.test.ts` 可验证真实临时目录中的竞争、分页和审批。
