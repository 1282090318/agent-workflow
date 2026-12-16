# 旧工作台视觉基线

[采集脚本](baseline.mjs)使用旧工作台组件和虚构的笔记项目，拦截页面的 /api/ 请求。目标样式见[视觉基线](../../plan/web/README.md#视觉基线)。这些图片记录旧版行为，不能证明新工作流的命令和恢复语义。

## 复现

在仓库根目录运行 npm ci 和 npx playwright install chromium。启动独立的开发服务，另开终端采集。脚本覆盖 [baseline](baseline/) 中的图片，查看 git diff 后再决定是否接受变化。

```sh
npm run baseline:dev
# 第二个终端
npm run baseline
```

可用 BASELINE_URL 指向其他本地服务，CHROMIUM 指向指定浏览器。参照环境为 Linux、Chromium Headless Shell 151.0.7922.34、Noto Sans CJK、中文、UTC、缩放 100%。脚本固定时间、标识及报告正文，关闭动画，等待字体和布局。不同浏览器版本和字体可能改变换行与抗锯齿。

## 对照步骤

| 文件前缀 | 操作 | 核对内容 |
| --- | --- | --- |
| home、directory | 输入保存目标后打开目录选择器，模拟读取失败 | 长工作区名截断，失败时保留输入 |
| discussion | 进入需求任务，窄屏先打开抽屉 | 长 Markdown、空标题问题和读取审批共存 |
| parallel、report | 进入并行验证，选保存逻辑并读取报告 | 桌面显示画布，700px 显示列表，两者均展示同一节点的第二次发言 |

脚本另在 1180、1100、700、600px 两侧各取 1px，检查页面横向溢出及相应的输入区、侧栏和执行区布局。旧版没有通用子图编辑和版本核对场景。

## 新工作台回归

安装浏览器后在仓库根目录运行 `npm run build` 和 `npm run test:e2e`。[工作台用例](workbench.mjs)启动一个仅监听本机的生产实例，使用临时主目录、数据库和空密钥。它验证空白图保存与运行、目录弹窗、屏幕断点、刷新后定位任务、键盘关闭报告、导入独立提问节点、保存草稿和正式消费。此命令不覆盖旧参考图。

旧入口和配套组件测试集中在 [src/client](../../src/client/)。运行 `npm run test:reference` 单独核对原始布局和交互。日常 `npm test` 只运行新工作区和跨包测试。
