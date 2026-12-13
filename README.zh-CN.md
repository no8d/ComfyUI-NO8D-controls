# ComfyUI-NO8D-controls

[English](./README.md) | 简体中文

该自定义节点组提供了从图像加载到图像生成的全链路节点优化方案，重点对图像生成、LoRA叠加、提示词生成等关键节点进行重塑，旨在简化comfyui的搭建流程，提高各节点的生成效率，大大降低了工作流搭建和使用的门槛。

![ComfyUI-NO8D-controls](docs/images/no8d-control-banner-readme.jpg)

## 快速导航

[QQ 交流群](#qq-交流群) · [安装](#安装) · [节点说明](#节点说明) · [API 与 LLM 配置](#提示词-api-与-llm-配置) · [更多技巧](#更多使用技巧与实验性节点) · [许可证](#许可证) · [增长记录](#项目增长记录)

## QQ 交流群

欢迎加入 **iAi互助会**，群号：`482570609`。

<p align="center">
  <img src="docs/images/qq-group-482570609.png" alt="iAi互助会 QQ 群二维码" width="360">
</p>

## 安装

把仓库克隆到 ComfyUI 的 `custom_nodes` 目录：

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/no8d/ComfyUI-NO8D-controls.git
```

通过 ComfyUI Manager 安装时，会自动读取 `requirements.txt` 并安装依赖。如果通过 Git 手动安装或更新，请使用 **ComfyUI 自己的 Python 环境**执行：

```bash
cd ComfyUI/custom_nodes/ComfyUI-NO8D-controls
python -m pip install -r requirements.txt
```

Windows 便携版请在便携版根目录执行：

```bat
python_embeded\python.exe -m pip install -r ComfyUI\custom_nodes\ComfyUI-NO8D-controls\requirements.txt
```

导入和导出 XLSX 提示词库需要 `openpyxl`。请勿将它安装到与 ComfyUI 无关的系统 Python 环境中。

自动抠像和分块处理使用可选依赖，仅在需要时用 ComfyUI 自己的 Python 安装：

```bash
python -m pip install -r requirements-cutout.txt
python -m pip install -r requirements-tiled.txt
```

第一条安装抠像依赖，第二条安装分块处理所需的 OpenCV；不安装它们不影响其他节点加载。已有可用 OpenCV 的环境无须重复安装第二条。

安装后重启 ComfyUI，并在浏览器中强制刷新页面。不需要额外构建前端。

项目内置示例工作流：[examples/NO8D-controls-example.json](examples/NO8D-controls-example.json)。

Prompt Libraries 专属工作流：[examples/NO8D-Prompt-libraries.json](examples/NO8D-Prompt-libraries.json)。

也可以在 [Patreon](https://patreon.com/no8d) 关注 NO8D 的项目动态。

## 节点说明

所有节点位于 `NO8D-control` 或 `NO8D-controls` 分类。

### NO8D-Prompt-libraries

通过可视化界面浏览、管理和组合可复用提示词库。

![NO8D-Prompt-libraries](docs/images/krea2-style-selector-node.png)

- 初次启动时词库为空；可手动导入自己的词库，插件不附带大型词库资源。
- 支持 TXT、CSV、XLSX 和公开 Google Sheets 导入，以及搜索、收藏、历史、编辑和便携导出。
- 支持单选、多选、全部输出和随机输出，提示词按词卡原文输出。
- 支持鼠标及方向键、`PageUp`、`PageDown`、`Home`、`End` 快捷键。

📖 [查看 NO8D-Prompt-libraries Patreon 使用教程](https://www.patreon.com/no8d/posts/no8d-prompt-164632304?utm_medium=clipboard_copy&utm_source=copyLink&utm_campaign=postshare_creator&utm_content=join_link)。

### NO8D-Prompt Merge

按照可见输入端口顺序，把多个 Prompt Libraries 或其他文本节点的输出合并为一条提示词。

### NO8D-LoRA 堆栈

通过 ComfyUI 原生 UNET Loader 加载模型，并在不接入 CLIP 的情况下管理和应用多个 LoRA。

![NO8D-LoRA 堆栈](docs/images/stack-node-readme.jpg)

- 添加、删除、启用、关闭和排序 LoRA。
- 新增 LoRA 默认权重为 `1.0`，默认滑条范围为 `0–2`。
- 合并已启用 LoRA 的触发词并输出文本。
- UNET 控件动态继承 ComfyUI 原生加载器，可随上游更新。

### NO8D-静态提示词

通过配置好的 API 扩写文本、反推参考图，或结合文本与图像生成静态图像正向提示词。

> **首次使用前必须配置：** 该节点只是 API 客户端，本身不包含 LLM。请先连接 OpenAI 兼容 API 或本地 Ollama 服务，具体步骤见[提示词 API 与 LLM 配置](#提示词-api-与-llm-配置)。

![NO8D-提示词](docs/images/prompt-plus-node.png)

- 支持纯文本、纯图像和文本加图像三种输入。
- 提供风格、景别和提示词长度控制，并支持“不描述风格”。
- 将参考图原始媒介与锁定的目标风格分离，检测到风格词冲突时允许自动纠正一次。
- 可分别选择文本模型和图像模型。
- 纯文本提示词需要文本 LLM；参考图反推需要支持图像输入的视觉/多模态模型。

### NO8D-提示词预览

在发送到下游节点前显示和编辑提示词。

![NO8D-提示词预览](docs/images/prompt-view-node.png)

- 自动显示上游提示词。
- 可填写固定提示词，并在实际输出时作为固定前缀拼接。
- 支持手动编辑并一键发送到下游。
- 可暂停自动文本输出，同时保留编辑内容。

### NO8D-图像载入

载入并整理一张或多张本地图像，以 ComfyUI list 形式输出。

![NO8D-图像载入](docs/images/load-images-node.png)

- 支持文件选择、拖拽和剪贴板粘贴。
- 每次导入后自动选中本批次的第一张图像。
- 可选择、排序和预览单张图像；双击查看原图不会改变选择状态。
- 列表非空时始终至少选中一张；恢复或复制节点时默认选中第一张，删除选中图像后自动选中邻近图像。
- 选择 8、16、32 或 64 后，会将每张选中图像自动匹配到最接近的常规比例并从中心裁切，同时保证宽、高均为所选数值的倍数；默认保留原始尺寸、不裁切。
- 仅输出选中的图像；选中全部才输出全部，载入窗口为空时不输出。

### NO8D-生成

把 ComfyUI 采样控制、图像预览、局部重绘和扩图整合到一个紧凑节点中。

![NO8D-生成](docs/images/generate-node.png)

- 控制采样器、调度器、步数、CFG、降噪和种子。
- 支持画布比例、横竖对调、底图移动缩放、套索、羽化、透明度、反转和清除。
- 根据画布状态自动切换普通生成、原生局部重绘和扩图。
- 支持 Flux2 Klein 与 Krea2 Identity Edit 参考图链路；普通生成继续使用已连接的 latent。
- 输出最终生成图像。

### NO8D-移除 Krea2 参考 Latents

从 Ostris Krea2 conditioning 中移除 `reference_latents`，同时保留提示词、视觉语言条件及其他元数据。

### NO8D-匹配 Krea2 参考 Latents

将 Ostris Krea2 的参考 latent 网格调整为目标 latent 尺寸，同时保留其余 conditioning 元数据。

### NO8D-A/B 对比

通过可交互分割预览对比两路图像。

![NO8D-A/B 对比](docs/images/ab-preview-node.png)

- 显示图像 A、图像 B 及其原始尺寸。
- 支持列表翻页和单路图像历史对比。
- 提供独立的 `image_a`、`image_b` 输出接口；自动输出开关控制图像 A 分支。
- 在预览左侧或右侧右键时，ComfyUI 原生图像操作会作用于对应的 A 或 B 图像。

![NO8D-图片标题与多图拼接](docs/images/image-title-grid-nodes.png)

### NO8D-图层合成器

在自由画布编辑器中导入图片并分层合成。节点仅显示缩略图和编辑器按钮；可在编辑器中拖入或粘贴图片。

![NO8D 图层合成器：图层、变换、抠像与描边操作界面](docs/images/image-composer-editor.png)

使用方法：在 `NO8D-control` 分类中添加“NO8D-图层合成器”，打开编辑器，选择画布比例和短边尺寸，再通过文件选择、拖放或粘贴添加图片。调整图层后点击“保存布局”，将节点的图片输出接入后续工作流。

- 用画布比例和短边尺寸设置输出；滚轮缩放视图，空格＋拖动平移。编辑时，超出输出画布的图片部分仍可见。
- 可调整图层顺序、显隐和锁定状态，框选多层，并移动、缩放、旋转或镜像图片；缩放与旋转也支持键盘输入精确数值。
- 支持自动抠像，抠像后可按需开启描边，或用橡皮擦只擦除当前图层。抠像需要在 ComfyUI 使用的 Python 环境中另行安装 `rembg`；首次使用时还需下载约 176 MB 的 U2Net 模型。可从[官方地址下载](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx)，并保存为 `u2net.onnx`：旧版默认路径是 `%USERPROFILE%\.u2net\u2net.onnx`，新版默认路径是 `%USERPROFILE%\.rembg\models\u2net\u2net.onnx`；若设置了 `U2NET_HOME` 或 `REMBG_HOME`，则放入相应模型目录。下载失败可查看 ComfyUI 控制台报错。模型缓存后通常无需再次联网；编辑器的其他功能不依赖 `rembg`。
- 按 `V` 显示或隐藏图层、`Ctrl＋L` 锁定或解锁、`Delete` 删除未锁定的选中图层。方向键每次移动 1 像素，`Shift＋方向键` 每次移动 10 像素。
- 编辑器保留 20 步撤销记录（Ctrl＋Z），支持 Ctrl＋Shift＋Z 或 Ctrl＋Y 重做。历史记录仅在本次打开编辑器期间保留；要在工作流中保留合成结果，请点击“保存布局”。文字随 ComfyUI 的中英文设置切换。
- 最终输出按黑色画布裁切，并同时输出宽度和高度。

### NO8D-多图拼接

把多路图片或图片批次拼接成一张图。

- 支持横向、纵向和自动网格拼接，并以第一张图的尺寸作为缩放基准。
- 提供标准、居左、居中和居右裁切；两张图组成的内容区域保持第一张图的尺寸。
- 裁切模式向外扩展画布绘制外边距和两图间距，不缩小图片内容，并使用背景颜色填充。
- 裁切结果服从拼接方向：横向左右排列，纵向上下排列，单列网格同样上下排列。
- 统一设置外边距与图片间距，网格留白自动使用加深后的背景色。

### NO8D-图片标题

在图片顶部或底部添加外置标题栏，或在图片中间叠加标题。

- 批次图片可通过逐行文本设置独立标题；标题为空时跳过标题绘制。
- 可在绘制标题前按最长边缩放为原始尺寸、1K、2K 或 4K，并保持原始宽高比。
- 可控制标题底色、透明度、位置、高度、字号、间距、文字颜色和对齐。
- 顶部和底部会增加输出高度；中间标题保持原图尺寸。
- 图内顶部和图内底部覆盖在图片边缘，不改变输出尺寸。
- 标题栏透明度和高度均使用百分比；标题栏高度按输入图片高度计算。
- 缩放优先调用 ComfyUI 原生 Lanczos 工具，并在缩放完成后绘制标题栏和文字。

### NO8D-图文保存

保存图像和对应文本，适合制作图文数据集。

![NO8D-图文保存](docs/images/save-node.png)

- 用固定文本、原文件名、日期时间和尺寸等级组合文件名。
- 支持拖动调整命名部分的顺序。
- 为每张图像同时保存 caption 文本。

### NO8D-空 latent

选择尺寸后，通过 ComfyUI 原生 `EmptyLatentImage` 节点创建 latent。

![NO8D-空 latent](docs/images/empty-latent-node-readme.jpg)

- 提供常用横竖比例、短边预设，以及手动短边/长边覆盖。
- 旧工作流中的模型类型和宽高参数会自动迁移到新控件。
- 输出 latent 及计算后的宽度和高度。

## 提示词 API 与 LLM 配置

`NO8D-提示词` 会把文本或参考图发送给已配置的大语言模型（LLM），再返回生成后的提示词。节点支持连接 OpenAI 兼容 API，也支持本机运行的 Ollama 服务。

### 1. 打开 API 管理器

打开 **ComfyUI 设置**，在左侧选择 **NO8D-control**，然后在 Prompt 面板的 **Prompt API configuration（提示词 API 配置）**一栏点击 **API Manager**。

![从 ComfyUI 设置打开 NO8D 提示词 API 管理器](docs/images/prompt-api-settings-entry.png)

### 2. 添加并验证服务

1. 在左侧选择已有服务，或点击 **+ Add service（添加服务）**。
2. 服务类型选择 **OpenAI-compatible API（OpenAI 兼容 API）**或 **Local LLM (Ollama)（本地 LLM）**。
3. 填写服务商提供的 **Base URL**，并按需填写 **API key**；本地 Ollama 不需要 API key。
4. 点击 **Validate API（验证 API）**。验证成功后，从模型列表中选择文本模型和视觉模型。
5. 点击 **Save（保存）**。

![配置并验证 LLM 服务](docs/images/prompt-api-manager.png)

### 3. 选择正确的模型

- **文本模型：**用于扩写文本和生成纯文本提示词。
- **视觉模型：**用于纯图像或文本加图像的提示词生成，必须支持图像输入。
- 如果一个多模态模型同时支持文本和图像输入，也可以同时用于两种任务。

保存后回到 Prompt 设置页，在 **Default prompt API（默认提示词 API）**中选中刚才配置的服务。如果没有显示模型，请检查 Base URL 和 API key，然后重新验证；使用 Ollama 时，还需确认 Ollama 已启动并已在本地安装所需模型。

API key 仅保存在本地 ComfyUI 环境中，请勿提交到仓库。

## 更多使用技巧与实验性节点

想了解更多使用技巧、工作流思路和实验性 NO8D 节点，欢迎前往 [Patreon](https://patreon.com/no8d)。你也可以在那里关注后续动态并支持项目持续开发。

## 许可证

MIT。详见 [LICENSE](./LICENSE)。

## 项目增长记录

[![NO8D 节点组 Star History 增长曲线](docs/images/star-history.svg)](https://www.star-history.com/?repos=no8d%2FComfyUI-NO8D-controls&type=date&legend=top-left)
