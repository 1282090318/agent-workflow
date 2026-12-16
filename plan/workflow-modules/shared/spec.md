# workflow-modules / shared · 规格版本与 Markdown 交付

规格组件管理章节、需求、决定、验收条件及不可变版本。它不负责调度讨论，也不负责磁盘渲染。下游取得内部版本与正文，而不是读取 `.weave/specs/`。

## 数据契约草案

```ts
type VersionRef = { id: string; version: number };
type SpecSection = { id: string; title: string; order: number; markdown: string };
type RequirementItem = { id: string; text: string; sectionId: string };
type UserDecision = { id: string; answerRef: string; text: string };
type AcceptanceCriterion = { id: string; text: string; requirementIds: string[] };
type RequirementSpec = VersionRef & {
  title: string; sections: SpecSection[];
  requirements: RequirementItem[]; decisions: UserDecision[];
};
type DesignSpec = VersionRef & {
  title: string; requirementSpec?: VersionRef;
  sections: SpecSection[]; acceptanceCriteria: AcceptanceCriterion[];
};
```

内部设计引用具体需求版本，不跟随库中最新版。用户主动导入的外部设计可无内部需求引用，必须形成独立正文与可供验收的条件。外部设计没有内部需求版本时，`requirementIds` 为空数组，外部编号仅作来源说明；存在内部需求版本时逐项验证引用属于该版本，并列出未覆盖需求，补齐后才发布。缺少必要内容时先补齐或报告导入问题，不能以文件仍存在作为成功依据。标识、版本和提交顺序由程序维护。

## 正文如何与工具调用关联

```mermaid
sequenceDiagram
    participant M as 规格编写模型
    participant A as Agent
    participant S as 规格组件
    participant G as 讨论模块
    participant E as 导出组件
    M-->>A: 同一响应：Markdown 正文和 submit_section
    A->>S: 传入本响应正文引用及已校验参数
    S-->>A: 已保存章节 S1，回填原调用 ID
    A->>M: 继续业务请求
    M-->>A: add_acceptance_criterion
    A->>S: 登记条件及已存在的需求引用
    S-->>A: 返回验收条件标识
    A->>M: 回填工具结果并继续
    M-->>A: 后续步骤 finalize_design_spec
    A->>S: 校验并发布不可变版本
    S-->>A: 版本引用，仍按普通工具回填
    A->>M: 回填发布结果
    M-->>A: 正常自然结束
    A-->>G: 交付正式版本引用
    G->>E: 导出该版本的章节与验收条件
```

示例响应包含正文“保存前去掉标题两端空格，结果为空则拒绝保存。”和原生调用 `submit_section({"title":"标题校验"})`。工具工厂绑定当前响应的正文来源，不把整段文档复制进参数，也不从前一条助手消息猜测章节。此步普通正文全部属于章节，不能混写“我将开始撰写”等过程说明。推理摘要、协议数据和工具结果不是正文。

| 工具 | 修改范围与校验 |
| --- | --- |
| `submit_section`、`update_section` | 在本草稿新增、替换或调整顺序；提交正文时只取同次响应的正文块 |
| `remove_section`、`list_sections` | 按稳定 ID 操作或读取，不能跨草稿删除 |
| `add_requirement` | 登记需求并关联章节，返回程序生成的 ID |
| `add_acceptance_criterion` | 登记可观察条件和适用需求引用，例如 `AC-1`：只含空格的标题不能保存 |
| `finalize_requirement_spec`、`finalize_design_spec` | 检查必填结构、顺序及引用；设计必须有验收条件。发布后编辑产生新版本 |

一次响应最多消费正文一次。空正文或多个竞争同一正文的提交调用都报对应工具错误，不猜测切分点，其他合法调用照常处理。`finish_task` 必须单独调用。一次调用每个正式输出槽只绑定一个版本，发布后修订另开调用和草稿。[节点成功](../../agent-node/README.md#调用结果与节点输出)后才允许下游消费。正式规格发布不代表审查通过，也不会终止 Agent；独立审查负责内容质量，交付时核对获准的版本。

## 失败、恢复与验收

- 分章节生成在 S2 前中断：已提交 S1 保留，未完成片段不进入正式文档。恢复已成功的调用时返回原章节标识，不重复插入。
- 删除被引用章节后发布：指出失效引用，保留草稿供修正。正式版本不原地改变。
- 设计 v2 引用需求 v1，之后出现需求 v3：已启动的任务仍按固定的设计和验收条件执行。修改导出文件不改变引用。
- 最后一句“规格已提交”可作为调用正文，但只有实际发布的章节供下游和导出使用。

## Markdown 输出

需求规格、设计规格和编排任务均产出实体 Markdown，放在用户项目独立的规格目录中。`task.md` 由编排器制定的任务内容生成。文件只用于阅读、归档和交付，不参与执行、重编排、验收或恢复。

需求和设计正文直接来自模型文本块，不把整篇文章塞进工具参数。长文可按章节提交，程序维护章节顺序和版本。只收集本次交付的正文，不把过程发言、工具结果或未完成片段拼进文档。

[Agent 最终正文](../../agent-node/README.md)只取最后一次业务响应。若已分章提交正文，最后回复是“规格已提交”，导出的是程序保存的正式章节，而非这句回复。反过来，只有一句提交声明不会产生正式章节。

### 目录与文件契约

`workflow-modules/shared` 中的导出函数负责渲染、目录分配、冲突处理和导出记录，不维护计划、不判断审查是否通过、不调度任务。每项需求分配独立目录，例如：

```text
.weave/specs/001-feature-name/
├── requirement.md
├── design.md
└── task.md
```

| 内部数据 | 文件 | 下游真正读取的内容 |
| --- | --- | --- |
| 需求规格 | `requirement.md` | 经审查的需求规格数据 |
| 设计规格与验收条件 | `design.md` | 内部设计规格及验收条件 |
| 本轮结构化计划 | `task.md` | 任务内容、依赖和验证要求 |

由导出函数将[规格](spec.md)和[计划](../task-planning/README.md)的正式版本渲染到文件。导出和业务处理消费同一份数据，不把写入结果接成下游任务输入。用户主动导入外部规格是独立入口，导入后创建内部数据，不持续监听原文件。

### 一份计划，两种用途

```mermaid
flowchart TD
    A[编排器逐项提交任务] --> B[正式任务计划]
    B --> C[满足确认策略后构建执行子图]
    B --> D[渲染任务清单]
    D --> E[项目目录中的 task.md]
    C --> F[调度执行 Agent]
```

图中没有从 `task.md` 返回调度器的箭头。例如用户在文件中划掉 T002，工作流仍按内部计划执行 T002。修改执行计划应走重新编排或执行前修订流程，而不是监听磁盘变化。

| 场景 | 处理边界 |
| --- | --- |
| 用户主动选择外部规格 | 导入后创建内部输入，这是一次明确操作 |
| 导出后用户修改或删除文件 | 不改变已固定的规格、审查依据或恢复点 |
| 导出遇到只读目录 | 保留内部结果，报告失败路径并允许单独重试输出 |
| 分章节生成时中断 | 将未提交章节保留为草稿，不把过程说明混入正式文件 |

将导出结果与业务完成状态分别呈现。这样用户能区分“计划没有提交”和“计划已提交但文件未写出”。

### 稳定文件名与覆盖保护

每个标准路径指向最近一次成功导出的正式版本，历史版本保存在数据库。重新编排更新 `task.md`，不累积 `task-v2.md` 等文件。导出记录关联版本、路径、成功时内容摘要值及失败原因。

- 目标不存在则创建。存在且与上次成功导出摘要一致时允许更新。
- 内容不同或同名文件没有可信的导出记录时，先让用户选择保留、覆盖或另存。保留不改变上次成功记录；另存单独记路径，不把它当成标准路径已更新。
- 写入失败不推进成功版本。重试只读取指定内部版本，不重新调用模型。摘要比较仅保护业务导出，不给通用[文件写入](../../tools/file/README.md#写入与补丁)增加预读或历史版本要求。

导出使用[同一写入协调器](../../tools/file/README.md#同一宿主的并发写入)。记录标准路径的当前目标版本和导出代次；补写或覆盖前在锁内复核代次、版本与目标摘要。过期任务不得回退标准文件，只允许另存。用户作出选择期间不持锁，文件再次改变须重新确认。

不自动修改 `.gitignore`，也不自动提交这三个文件。数据库、临时工作树、日志和凭据均不得放入规格目录。

### 验收场景

修改或删除 `task.md` 不改变实际任务；修改 `design.md` 不改变在途验收条件。

[需求模板](../requirement-analysis/README.md) · [计划](../task-planning/README.md)

[返回设计索引](../../README.md)
