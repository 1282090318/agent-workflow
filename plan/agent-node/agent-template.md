# Agent 模板：复用定义，而非共享身份

工作流模板定义连线，Agent 模板定义可编辑的角色配置，模型资源定义请求能力。三个资源可以独立维护。模板中不保存上下文、工作目录的授权凭证、运行进程或可执行函数。

## 模板字段与解析

| 配置 | 作用 |
| --- | --- |
| 名称、描述、标签 | 模板库展示、分类和编排器检索 |
| 系统提示词 | 角色职责；不能借提示词提升权限 |
| 默认模型引用、默认工具集合引用 | 节点没有明确配置时提供默认值；不是凭据或已授权实例 |
| 生成参数 | 在模型允许范围内设置温度、最大生成量等 |
| 上下文配置、总结补充提示 | 窗口、压缩比例、角色关注点；不另选总结模型 |
| `maxSteps`、`enableFinishTask` | 每次调用的可选步数限制，默认不限；完成工具默认开启 |

宿主授权是不可越过的边界。其内按 **本次覆盖及节点配置 → 模板默认 → 框架默认** 决定有效值。明确传入空工具集合与未绑定不是一回事。动态角色也必须接受相同的模型能力、路径及工具授权检查。

```ts
type AgentSource =
  | { type: 'template'; templateId: string; overrides?: AgentOverrides }
  | { type: 'temporary'; definition: AgentDefinition };
type CatalogEntry = {
  templateId: string; version: number; name: string;
  description: string; tags: string[]; capabilitySummary: string;
};
```

这是编排输入草案。`AgentOverrides` 表示允许在本次运行局部覆盖的配置，不是对模板库的写操作。实例标识由运行时分配。单独使用基础包可直接提供解析后的定义。

## 版本在什么时候固定

```mermaid
sequenceDiagram
    participant U as 用户
    participant H as 宿主
    participant P as 编排器
    participant A as Agent 运行时
    U->>H: 启动工作流 v4
    H->>H: 固定可用目录：测试工程师 v2
    H-->>P: 仅提供名称、描述、标签、能力摘要及引用
    U->>H: 发布测试工程师 v3
    P->>H: 查询详情，选择测试工程师
    H->>A: 解析 v2 并核对当前授权，创建实例 A
    P->>H: 修复轮次再次选用
    H->>A: 同一目录中的 v2，创建实例 B
```

启动时固定**整个获准目录**而非等动态节点出现时才取最新版。模板修改或从库中删除不破坏在途版本；新运行读取新目录。存储可保留不可变版本引用或等效快照。固定的是定义，不是未来授权；如资源被撤权，报告绑定失败，不换模型、不扩大权限。

## 两种创建方式

```json
[
  {"type":"template","templateId":"tester","overrides":{"maxSteps":40}},
  {"type":"temporary","definition":{"name":"空白字符分析员","systemPrompt":"列出标题输入中的空白字符边界。"}}
]
```

已有模板通过授权查询工具按需取详情，不把所有系统提示词注入编排器。临时定义只属于本次运行，恢复时读取当时的定义，不自动写入用户资源库。即使引用相同模板，A 和 B 也各有自己的上下文、资源和生命周期。只有所属模块用内部 `AgentHandle` 再次调用原实例才会续接历史。

## 验收

- 运行中编辑、删除模板并重启，修复轮次仍解析原版本；新运行不再列出已删除的模板。
- 同一模板创建两名执行者，其中一个覆盖 `maxSteps`，不影响另一个或库中配置。
- 未授权工具、无法解析的模型、必须调用工具而模型不支持时，在使用前报告具体绑定项；仅缺少可选完成工具时仍允许自然结束。

[Agent 生命周期](README.md) · [任务编排](../workflow-modules/task-planning/README.md) · [返回索引](../README.md)
