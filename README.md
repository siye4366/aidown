# aidown

把 AI 的痕迹，慢慢放下来。

AIdown 是一个本地运行的文档优化工作台：它把同一篇文档一轮一轮地重新阅读、评估、改写，每次都从空白对话开始，只把上一轮的关键问题压成一张「回声卡」带进下一轮。

> AIGC 率是 AI 基于文本痕迹给出的估算，不是知网、维普或任何第三方检测器的正式检测报告。

## 启动

1. 双击 aidown.exe。
2. 稍等 1–3 秒，会打开一个独立的「aidown」应用窗口。
3. 第一次使用，进入「设置」选择模型、填写 API 地址与 Key。

> 首次启动若出现 Windows SmartScreen，点击「更多信息」→「仍要运行」。这是未做商业代码签名的本地程序会遇到的正常提示。

系统要求：

- Windows 10/11 x64
- 本机已安装 .NET 9 Desktop Runtime（当前开发机已安装）
- 本机已安装 Microsoft Edge WebView2 Runtime（Windows 10/11 通常已随 Edge 安装）

程序使用内嵌 WebView2 内核，运行在原生 Windows 窗口中，没有地址栏、标签页或 Edge 品牌栏。Node 服务只监听 127.0.0.1。

## 使用

1. 设置：选择 DeepSeek / OpenAI / Moonshot / 智谱 / OpenRouter / 硅基流动，或「自定义接口」填写任意 OpenAI Chat Completions 兼容地址、模型名和 API Key，点「测试连接」。
2. 工作台：拖入或选择文档，设定目标 AIGC 率（10%–90%）、最多循环轮次，以及本次写作要求。
3. 开始下行：工作台下方会实时出现每一轮的检测分数、具体理由、重复问题与采取的改写动作。
4. 结束：最终文档单独保存；过程资料（原文提取、每轮版本、回声卡、运行清单）压缩成 ZIP。
5. 过往记录：打开最终稿、另存为其他格式、保存过程包，或「以最终稿继续 / 选择新文档，带着回声卡」开始新一轮。

### 支持的输入

docx、doc、pdf、txt、md、html、htm、rtf、odt、epub、xlsx、xls、csv、pptx、json

- 文本类文档会提取为带标题层级的 Markdown 再处理。
- doc、pdf 以文字提取为主；扫描版 PDF 需要先 OCR。
- 表格与 PPT 会转为文字处理，复杂公式、图表、版式不保留。
- 单次最多约 6 万字；超过 7,200 字会自动分段改写，再拼回完整文档。

### 支持的输出

docx、pdf、md、html、txt、rtf

默认按输入类型选择：Word/PDF 输入输出 docx，Markdown 输入输出 md，其余输出 docx。其他格式可从「另存」菜单选择。PDF 由本机 Edge 无头模式渲染，中文字体沿用系统字体。

## 它是怎么工作的

每一轮都执行同一套无记忆流程：

1. 评估：把当前全文交给 AI，得到 0–100 的 AIGC 率、简短理由、文本画像。
2. 比对回声：读取上一轮的「x 文件」echo.json / echo.md，让 AI 标出两次都出现的底层问题。重复问题会在下一轮被优先处理。
3. 改写：把原文画像、当前全文、本轮理由、重复重点、写作底线一起交给 AI；只做语言层面的收紧，不改主旨、事实、数字、引文和章节结构。
4. 清空：下一轮检测重新构造消息，不带任何前文；唯一保留的是回声卡。
5. 停止：分数 ≤ 目标就停；否则继续，直到达到上限。到达上限时交付分数最低的一版。

用户填写在「写作底线」里的要求，会在每一次改写前原样附加。

### 关于「x 文件」

回声卡只记录最小必要信息：

- 本轮分数
- 本轮最关键的 2–5 个问题
- 与上一轮重复的问题
- 下一轮优先处理的方向

它保存在每次工作目录的 echo.json / echo.md，并进入过程包。

## 检查更新

设置页底部有「检查更新」。发现新版本后点「一键更新」：程序会从 GitHub Releases 下载更新包，校验 SHA-256，关闭后替换程序文件并自动重启；`data/` 里的设置和历史会保留。

仓库：https://github.com/siye4366/aidown

## 文件与隐私

- 本地服务只绑定 127.0.0.1，不对外网开放。
- 文档只在你点击「开始下行」后发送给你配置的 AI 接口。
- AIdown 不做云同步。
- API Key 使用 Windows DPAPI 加密后写入本机设置文件。
- 优先使用程序目录下的 data/（便携模式）；若程序目录不可写，自动回退到 %APPDATA%/aidown。
- 历史记录：data/runs 或 %APPDATA%/aidown/runs
- 设置文件：data/settings.json 或 %APPDATA%/aidown/settings.json
- WebView2 临时数据：data/WebView2 或 %LOCALAPPDATA%/aidown/WebView2

### 关于 --no-sandbox

AIdown 启动 WebView2 时传入 --no-sandbox 与 --test-type。这是为了兼容部分 Windows 环境（包括本机）对 Chromium 渲染器沙箱的限制；页面只加载本机 127.0.0.1 的静态资源，不渲染外部网页。若你的环境不需要，可以在 host/Program.cs 中移除该参数并重新编译。

## 开发

    npm install
    npm run build:renderer
    node server/index.cjs

服务会打印 AIDOWN_PORT=xxxxx，用浏览器打开对应地址即可调试。Electron 目录是早期实验代码，正式运行链路是：

    aidown.exe（.NET 启动器）
      → runtime/node.exe server/index.cjs
      → 原生窗口内嵌 WebView2

打包：

    npm run package:win

会生成 release/aidown/ 和 release/aidown-1.1.1-win-x64.zip。

## 限制

- AIGC 评分取决于所选模型，不能替代第三方检测报告。
- 事实、格式与篇幅保真由模型 + 本地相似度校验共同约束；专业排版会退化为文本结构。
- 联网搜索工具使用 Bing 网页结果；接口若不支持 tool calls，可在设置中关闭。
- 扫描件、图片、复杂公式、图表需要额外 OCR / 转换工具。

## License

MIT
