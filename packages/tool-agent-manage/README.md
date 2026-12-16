# @weave/tool-agent-manage

通过[通用工具执行器](../tool/README.md)注册和调用此包提供的工具。

## 角色管理

`@weave/tool-agent-manage` 的 `agentManagement(scope)` 返回创建、停止、回收工具。`templates` 限定可用模板，`temporary` 开启时可接受临时角色正文。工厂外的创建函数负责将临时角色限制在授权能力内。`members` 与 `released` 随模块检查点保存。主持人及外部实例不可操作，重复回收不会新建实例。停止只取消当前调用，回收结束实例并保留历史。
