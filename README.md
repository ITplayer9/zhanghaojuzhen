# Runway 自动化插件

一个基于 Chrome Manifest V3 的 Runway 页面注入扩展。

它不会依赖随机 class，而是尽量通过文本、ARIA、可见性和几何关系去定位真实控件，并在页面右下角注入一个悬浮任务面板，帮助做连续队列、参考图上传、参数切换和批量生成。

## 主要能力

- 页面内悬浮控制面板，无需 popup
- 任务卡队列：`PENDING / RUNNING / GENERATING / COMPLETED / ERROR`
- 最大双并发：`MAX_CONCURRENT = 2`
- Prompt、素材、参数、重复次数都支持按任务卡管理
- 参考图物理清理、上传后稳定等待、真实 `Generate` 点击
- 抗假按钮：优先命中真实 Runway 控件
- 支持面板一键最小化，缩成胶囊悬浮窗

## 目录说明

- [extension/manifest.json](./extension/manifest.json)
- [extension/content.js](./extension/content.js)
- [extension/content.css](./extension/content.css)
- [scripts/test-runway-content.mjs](./scripts/test-runway-content.mjs)
- [scripts/raw-cdp-capture-panel.mjs](./scripts/raw-cdp-capture-panel.mjs)
- [scripts/start-runway-debug-chrome.ps1](./scripts/start-runway-debug-chrome.ps1)

## 安装扩展

1. 打开 Chrome，进入 `chrome://extensions/`
2. 开启右上角“开发者模式”
3. 点击“加载已解压的扩展程序”
4. 选择本仓库里的 [extension](./extension) 文件夹
5. 打开 [https://app.runwayml.com/](https://app.runwayml.com/) 并进入视频生成页
6. 页面右下角会出现 `Runway 连续任务面板`

## 使用方式

1. 先在素材池中上传需要复用的图片或视频素材
2. 点击“添加新任务”创建任务卡
3. 为每张任务卡填写：
   - Prompt
   - 素材选择
   - Model / Aspect Ratio / Resolution / Duration
   - 运行次数
4. 点击“开始批量处理”
5. 如果遮挡预览区，可以点击面板右上角的 `➖` 收起为胶囊模式

## 本地脚本

安装依赖：

```powershell
npm install
```

静态检查：

```powershell
npm run check
```

启动带远程调试端口的 Chrome：

```powershell
npm run chrome:debug
```

真实页面板热注入预览：

```powershell
npm run panel:runway
```

真实页烟测：

```powershell
npm run test:runway
```

真实页真提交模式：

```powershell
npm run test:runway:real -- --real-prompt "your prompt"
```

本地合成页测试：

```powershell
npm run test:runway:local
```

## 注意事项

- 扩展目标站点固定为 `https://app.runwayml.com/*`
- 自动化依赖真实登录态，建议在独立 Chrome 调试会话中运行
- 参考图上传和 Runway 排队可能耗时较长，当前逻辑偏保守，会耐心等待而不是激进超时
- 仓库中的 `scripts/` 主要用于调试、注入和真实页验证，不是扩展加载的必需文件
