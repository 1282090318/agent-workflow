# @weave/web

浏览器入口通过 React DOM 挂载 [@weave/client](../../packages/client/README.md)。HTML 定义页面语言、视口和工作台挂载点。

根目录的 Vite 配置以此应用为根，生产资源输出到仓库的 `dist/`。开发和生产服务均由 [@weave/server](../server/README.md) 启动。执行 `npm run build` 验证入口、样式和资源打包。
