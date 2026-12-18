# 微信马赛克文字识别与还原 · WeChat Mosaic

**[试试通知卡片 →](https://enoughnow.github.io/wechat-mosaic/#card)**　·　[自动混排示例](https://enoughnow.github.io/wechat-mosaic/#mixed)　·　[分析自己的截图](https://enoughnow.github.io/wechat-mosaic/)　·　[下载离线 HTML](https://github.com/enoughnow/wechat-mosaic/releases/download/v1.7.3/wechat-mosaic.html)　·　[WorkBuddy 技能包](#导入-workbuddy)　·　[安装 Codex Skill](#安装到-codex)　·　[命令行](#命令行)

微信截图打了马赛克，还能看出哪些字？点下面的图，在浏览器里跑一次真实比对。演示只用合成图片，无需登录或提供私人截图。

<a href="https://enoughnow.github.io/wechat-mosaic/#green"><img src="docs/preview.png" alt="点击运行合成示例，对比微信马赛克色块与候选文字「明天去公园」" width="620"></a>

上图是[绿色气泡](https://enoughnow.github.io/wechat-mosaic/#green)示例。也可以试试[深色气泡](https://enoughnow.github.io/wechat-mosaic/#demo)，点一个字查看其他可能。如果这个实验对你有帮助，欢迎在本页右上角点 **Star** 收藏。分享给朋友时，演示页的「复制演示链接」只会复制公开样例网址。

**v1.7.3 支持深色通知卡片、多行气泡和长句中的多段中英数字混排。** 保持「自动检测」，字数和英文候选留空。程序会逐条测量格距、估计缩放、比较字形，在符合条件的深色气泡中自动搜索字母、数字和空格。可用[深色中英混排图](tests/dark_word21.png)试试自动搜索，用[一张含不同字号的图](tests/dark_shift.png)试试「全部分析」，或用[浏览器合成图](tests/adaptive_canvas.png)测试本机字形比对。

**候选不能证明原文。** 工具把候选文字重新打码，与截图逐格比对。多个字可能产生同样的色块，字形、网格起点和缩放也会影响结果。请只处理自己有权分析的图片。需要保护聊天内容时，建议裁掉敏感区域或用不透明色块完全覆盖，导出后再检查。

## 网页版

1. 打开 [马赛克文字分析](https://enoughnow.github.io/wechat-mosaic/)，选择、拖入或粘贴一张原尺寸截图。支持浅色、深色、绿色气泡、浅底预览、深色通知卡片和红笔遮挡的单字，图片全程在本机处理。
2. 选中一条消息，点「开始分析」。检测出多个区域时可以点「全部分析」。多行深色消息尽量保留整个气泡。通知卡片请保留至少两行左侧对齐的明文，方便估计打码行的起点。
3. 色块宽高、缩放和字形默认自动估计。已知参数时可展开「高级选项」。怀疑含有特定英文短词时，可在第二次分析时补充候选词。只有反色副本时可用「校正反色」。
4. 点候选中的字查看备选。浅色与深色模式用下划线标出近似字，连续英文或数字可能整体占一个位置，请核对大小写、空格和数字。可复制文字或保存对照图。对照图包含原始选区，分享前请检查。

**离线使用**　点击网页底部的「下载离线版 HTML」，或在仓库中下载 [docs/index.html](docs/index.html)，用新版 Edge 或 Chrome 直接打开即可。网页版包含所需数据，无需安装 Python、Node.js 或 Codex。

| 合成测试图 | 样例候选 | 匹配方式 |
| --- | --- | --- |
| ![深色通知卡片](tests/dark_card.png) | [你已加入“读书会”和“创作社”](https://enoughnow.github.io/wechat-mosaic/#card) | 明文对齐、全角引号和行末留白 |
| ![多段混排](tests/dark_runs.png) | [36人一起 出发后用app签到](https://enoughnow.github.io/wechat-mosaic/#mixed) | 自动搜索数字、空格和字母 |
| ![两行气泡](tests/dark_lines.png) | 下午五点一起去公园<br>记得带水 | 同气泡自动分行 |
| ![合成浅色气泡](tests/light.png) | 你好、我们去吃饭 | 浅色气泡，9 × 9 px，多条定位 |
| ![矩形色块](tests/rect.png) | 今天下雨 | 9 × 8 px，水平和垂直间距分开测量 |
| ![合成混排消息](tests/mix_app.png) | [这是app吗](https://enoughnow.github.io/wechat-mosaic/#light) | 半像素位置与中英混排 |
| ![合成英文短词](tests/mix_code.png) | 今天写code了 | 词宽筛选，逐格核对 |
| ![深色气泡内嵌英文](tests/dark_word21.png) | 今天用app看天气 | 21 px 正文，中文中间插入半角文字 |
| ![深色气泡英文开头](tests/dark_word14.png) | Python可以用来写脚本 | 14 px 正文，句首英文和中文联合比对 |
| ![合成绿色消息](tests/green.png) | 明天去公园 | 18 px 网格，内置色块统计 |
| ![深色双气泡](tests/dark_pair.png) | 今晚一起去看电影吗、下班了吗 | 两排色块，垂直采样偏移半像素 |
| ![不同深色采样位置](tests/dark_shift.png) | 明天见、明天见、今天晚上吃什么 | 21 与 14 px 正文，不同方向的采样偏移 |
| ![合成深色消息](tests/sample.png) | 周六一起去吃饭吗 | 13.5 px 网格，Windows DirectWrite |

以上图片均为合成测试数据。示例通过同一套比对程序运行，误差无法换算成识别正确率。

## 自动模式如何选择参数

1. 逐条寻找平坦色块和重复的颜色边缘，分别估计横纵格距、网格起点及底色。结合聊天布局和纹理过滤疑似头像，检查多行气泡和卡片中的重复选区。手动框选时保留指定的内容。
2. 气泡轮廓与网格都支持二次缩放时，将色块投影到常用微信采样网格，合并重复定位。结果中的坐标按输入图报告。
3. 预设模型不匹配时，对横排等宽中文，从 10–42 px 中选取最多五组排版假设，比较本机字形、基线和起笔位置。对字形积分后计算每格覆盖量，联合比较跨格的相邻字，再用完整字表复核候选。可探索的源格宽高各为 3–28 px，源格宽须小于字宽。自适应分支尝试约 0.55–2.55 倍的等比缩放。以上范围表示搜索边界，不能保证全部组合可识别。
4. 匹配结果按需返回 `fontFamily`（参考字形）、`fontSize`（估计源字号）、`scale`（估计二次缩放）与 `sourceBlock`（估计源格宽高）。`grid` 是当前图上的测量值。`model` 中的 `resampled` 表示重新采样，`adaptive` 表示比较了本机字形。`tried` 可查看比较过的字体数和字号。结果不代表设备 DPI 或原始字体的唯一解。

Windows 命令行和 WorkBuddy 通过 DirectWrite 和 Pillow 比较微软雅黑、宋体、黑体、楷体、等线、仿宋等可用字形。浏览器在本机用 OffscreenCanvas 绘制，可用字体取决于浏览器和操作系统。相同字体在不同环境下的像素可能不同。保留整条气泡、尽量使用原图能减少偏差。英文混排和红笔仍由专用模型处理。

## 导入 WorkBuddy

下载 [WorkBuddy 专用 ZIP（v1.7.3）](https://github.com/enoughnow/wechat-mosaic/releases/download/v1.7.3/wechat-mosaic.zip)。在 WorkBuddy 技能管理页选择「导入技能」和「选择 ZIP 文件」，直接导入压缩包。导入后新建对话，附原尺寸截图，要求按顺序列出候选和存疑位置。已装过旧版时，可检查脚本输出的 `version` 是否为 `1.7.3`。脚本依赖与下方命令行相同。浏览器版可独立运行。

## 安装到 Codex

准备 Git、Python 3.10+、Node.js 18+。优先使用带有 Microsoft YaHei UI 和 Microsoft YaHei 的 Windows 环境。运行时只需要 Python 包 Pillow，Node.js 侧只用内置模块。

在 Windows PowerShell 中执行以下命令。设置了 `CODEX_HOME` 时请使用对应的技能目录。

```powershell
$root = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$skill = Join-Path $root 'skills/wechat-mosaic'
git clone https://github.com/enoughnow/wechat-mosaic.git $skill
python -m pip install -r (Join-Path $skill 'requirements.txt')
python -B (Join-Path $skill 'scripts/recognize.py') (Join-Path $skill 'tests/green.png')
```

macOS 或 Linux 可用以下命令。建议在 Codex 使用的 Python 环境内安装依赖。

```sh
skill="${CODEX_HOME:-$HOME/.codex}/skills/wechat-mosaic"
git clone https://github.com/enoughnow/wechat-mosaic.git "$skill"
python3 -m pip install -r "$skill/requirements.txt"
python3 -B "$skill/scripts/recognize.py" "$skill/tests/green.png"
```

新开 Codex 对话，附一张原尺寸截图，输入以下内容。如技能列表尚未刷新，重启 Codex 后再试。

> $wechat-mosaic 按顺序分析截图里的打码消息，保留原有错别字，不确定的字用 □ 标出。

## 命令行

在仓库目录运行。建议优先用未缩放的 PNG，保留完整气泡或卡片。首次尝试直接传入图片路径。

```sh
python -B scripts/recognize.py tests/adaptive_dark.png tests/adaptive_green.png tests/adaptive_scale.png
python -B scripts/recognize.py tests/dark_pair.png tests/dark_shift.png
python -B scripts/recognize.py tests/dark_word21.png tests/dark_word14.png
python -B scripts/recognize.py tests/light.png tests/mix_app.png tests/green.png
python -B scripts/recognize.py --mode light --block 9 --block-y 8 tests/rect.png
python -B scripts/recognize.py --mode light --term code tests/mix_code.png
python -B scripts/recognize.py --mode dark --rect 72,60,235,67 --block 13.5 --count 8 tests/sample.png
python -B scripts/recognize.py --mode red "单字.png"
python -B scripts/recognize.py "第一张.png" "第二张.png"
```

| 参数 | 含义 |
| --- | --- |
| `--mode auto\|light\|dark\|green\|red` | 默认自动定位，最多返回 25 个区域。可指定浅色、深色、绿色或红笔单字。 |
| `--rect X,Y,W,H` | 原图左上角为原点，按像素指定横坐标、纵坐标、宽、高。每次指定一个选区。 |
| `--count N` | 指定等宽字数，批量输入会共用该值。多行消息或可能含有字母、数字、空格时请留空。 |
| `--block B` | 图上格宽，默认自动估计。深色常见 9 或 13.5，绿色常见 9、13.5 或 18。 |
| `--block-y H` | 指定图上格高，3–48 的整数，留空自动检测。 |
| `--font-size N` | 可选的源字号，整数 10–42 px。默认自动选取。 |
| `--background N` | 手动指定浅底灰度 210–255。 |
| `--term WORD` | 深色或浅色混排可追加短词，可重复指定。最多 30 个，每个 1–12 个可打印 ASCII 字符。 |
| `--invert` | 已知输入为反色副本时可强制在内存中校正。自动模式也能识别部分微信反色配色。 |
| `--font FILE` | 指定本地中文字体文件，使用 Pillow 近似渲染。 |

脚本通过标准输出返回 UTF-8 JSON。每张图的 `rows` 包含选区 `box`、模式 `mode`、候选 `text` 和状态 `status`。匹配成功时可查看 `grid`、`model`、逐位置备选 `charOptions`、误差 `error` 和计算方式 `metric`。输入出错时退出码非零，其他图片仍会继续分析。没有匹配时 `text` 为 `null`。

如需在本地复用少量已知英文拼写，可按 [local-terms.txt](scripts/data/local-terms.txt) 中的说明填写，最多 100 条。默认留空。程序只读取词表，不会把识别结果写回。请勿将私人词条提交到公开仓库。

### 如何读多行、混排和卡片结果

| 输出 | 含义 |
| --- | --- |
| `layout=multi-line` | 同一张图内按 `messageIndex` 分组，用 `lineIndex` 和 `lineCount` 恢复换行。`box` 是单行区域，`sourceBox` 是原气泡。`grid.rows` 只表示纵向色块排数，一行字也可能跨两三排。 |
| `mixedSearch` | `strategy` 为 `character-search` 时逐字符查找半角拼写，为 `multi-run` 时联合比对多段文字。`compatibleTerms` 只统计宽度相符的词表条目。 |
| `segments` / `latinTerms` | 按原顺序查看中文、半角段和空格。单独的空格标作 `space`，不计入 `latinTerms`。 |
| `surface=card` | `alignedLines` 记录辅助定位的明文行数。卡片候选始终需要复核。 |

深色模式会按气泡高度与留白估计正文字宽，昵称字号不能代表正文。输出包含 `fontSize`、色块起点 `grid.origin`、采样偏移 `grid.offset` 和最大通道偏差 `maxError`。13.5 px 网格中，相同的格距也可能有不同的采样位置。算法分别搜索水平和垂直方向的偏移，检查末字边缘是否被裁切，并比较不同采样位置下的近似解。

深色和浅色结果中，`ink` 分别表示各格相对底色的变亮量与变暗量，`masked` 用 □ 标注存疑字，`uncertain` 列出对应位置与备选。英文词整体计一位。实测只剩一排时，程序保留网格数据，不猜写整句。

| 状态 | 如何使用 |
| --- | --- |
| `close` | 模拟色块接近观测值。仍需考虑多个字形给出相似结果的可能。 |
| `review` | 需要核对的候选。多行、卡片或混排即使偏差很低也可能需要复核。 |
| `low` | 红笔遮挡下的单字假设。完全覆盖处的原笔画不可读。 |
| `unmatched` / `error` | 缺少可靠匹配或运行失败，检查 `note` 或图片级 `error`。 |

## 原理和边界

- 浅色模式优先识别原始高度约 36 px 的 Windows 微信气泡，拾取画笔边缘残存的浅色行，分别估算水平与垂直间距。缺少完整气泡时，浅底色条的位置和基线只做估测。14 px 模式可依据实际字宽筛选一段短英文，按半像素对齐字形后与中文一起比对。CLI 的混排功能依赖 Windows DirectWrite，网页自带对应的采样数据。结果受有限词表约束。
- 深色气泡按原始像素上的连续色块定位。9 或 13.5 px 网格可结合气泡高度尝试分行，每格模拟 9 × 9 采样。算法联合计算跨字色块的贡献，用动态规划搜索序列，再拟合偏移并逐字替换验证。遇到露出的笔画时，会检查剩余色块是否仍有连续、稳定的同色区域。
- 深色 14 或 21 px 正文支持单段混排。21 px 正文配 13.5 px 网格时，程序还会在长句中按实际字宽搜索多段大小写字母、数字、单个空格和部分标点，尝试 `@` 提及和词表外拼写。多段搜索最多尝试 8 段半角文本，每段最多 16 个字符，只保留一部分得分较高的候选。这个范围与 `--term` 的输入长度限制相互独立。
- 深色通知卡片按相邻明文的共同左边界定位，无需识别周围字段的文字。卡片模型使用 Microsoft YaHei 的中文字形及全角标点，复核起笔、引号间距与末尾留白。适用于 21 px 等宽中文、13.5 px 原生网格中跨两到三排色块的一行正文。网页内嵌相应的采样数据，命令行需 Windows DirectWrite。
- 18 px 绿色模型使用两种渲染配置的 3 × 3 聚合色值及常见二字词频。该模式无需本机中文字体。其他模式优先在 Windows 上调用系统 DirectWrite 临时生成字模。macOS、Linux 或自选字体使用近似渲染，与原截图字体不符时可能无法识别。
- 红笔模式只尝试浅底上的单字。根据红绿通道之差估算被覆盖的范围，约束候选的深色量。其误差按超出该范围的部分计算，与普通通道均差不能直接比较。误差不代表正确率。
- 两行文字共用一排色块、连续空格、特殊字体、表情、过度压缩、缩放或反复涂抹可能导致漏检或误匹配。相似数字和字母仍可能有多个解。工具不处理头像或照片。
- 识别脚本本地运行，无需浏览器和云端接口。不会把截图发往外部服务或主动写出识别记录。终端和对话客户端可能各自保留输出。

## 测试与数据

```sh
python -B tests/test_skill.py -v
```

测试覆盖深色通知卡片、多段混排、同气泡分行、多字体、17 px 正文、矩形网格和放大缩小后的坐标映射，还覆盖深色半像素偏移、浅色气泡、矩形色块、反色图、残缺边缘、中英混排、信息不足、合成绿色气泡、重复气泡、红笔单字、空白对照、越界选区、部分输入失败及 Windows 深色样例。仓库包含 6,016 个字符及其频率、绿色模型聚合数据和[合成样例](tests/)。网页版内嵌常见微信字号的采样数据，也会用浏览器绘制本机可用字形。仓库没有真实聊天截图、字体安装文件或预编译 DLL。

网页由 GitHub Pages 从 `main` 分支的 `docs/` 目录发布。`index.html` 包含界面、比对算法和压缩数据。`preview.png` 是合成分享图，`sitemap.xml` 列出公开主页，同目录的校验文本用于 [IndexNow](https://www.indexnow.org/documentation) 验证页面路径。

修改脚本端的比对算法后，可同步网页里的同一套匹配逻辑和合成示例。日常同步复用已内嵌的字形数据，只需要 Python 标准库。

```sh
python tools/sync_web.py
python tools/sync_web.py --check
```

如需更新字形采样，在有 Microsoft YaHei UI 和 Microsoft YaHei 的 Windows 环境中执行 `python -B tools/build_web_samples.py --out samples.local.json`，然后执行 `python tools/sync_web.py --dict samples.local.json`。

字符和词频数据由 [jieba 0.42.1](https://github.com/fxsjy/jieba) 的 `dict.txt` 聚合而来，见 [jieba 的 MIT 声明](scripts/data/jieba-LICENSE.txt)。如需重建统计表，请从仓库根目录执行下面的命令，替换成本机的词典与已授权字体路径。默认输出位于根目录，原表在 `scripts/data/`。构建依赖见 [build_green.py](tools/build_green.py)，普通使用无需安装。

```sh
python tools/build_chars.py dict.txt chars.json
python tools/build_green.py --lexicon chars.json --dict dict.txt --medium medium.otf --regular regular.otf --out green.bin.gz
```

绿色统计表以苹方简体的中等和常规字重为参考，字体版本或栅格化引擎不同会改变数值。
