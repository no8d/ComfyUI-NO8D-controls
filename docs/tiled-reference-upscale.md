# H3 Reference-Matched：保留参考算法的拆解工作流

主工作流为 examples/NO8D-Reference-Matched.json，API prompt 为同名 .api.json。
这版用于保留参考处理逻辑；NO8D-Official-Full.json 是使用官方分块及合并算法的另一版，二者不等价。

| 操作 | 节点 | 保留原因 |
| --- | --- | --- |
| 最近邻放大、自动规划、逐块种子 | NO8DRefTileSplit | 原作最小采样面积规划、OpenCV 最近邻及 seed+index 无直接等价官方节点 |
| 参考图尺寸准备 | NO8DRefTilePrepare | 保留短边选项、仅缩小、双三次缩放及 32 对齐 |
| 文本/视觉条件与空 latent | 官方 MiniMaxH3ImageConditioning | 直接复用原作调用的官方实现 |
| 参考 VAE 编码 | 官方 VAEEncode | 与原作直接 vae.encode(prepared) 相同 |
| 写入参考 latent | NO8DRefTileAttach | 原尺寸 latent 写入 minimax_refs，不触发官方参考 VAE 自动缩放 |
| 零负面条件 | 官方 ConditioningZeroOut | 直接复用原作实现 |
| 模型/CLIP/VAE/LoRA 加载、采样、解码 | 官方加载器、KSampler、VAEDecode | 保留原作使用的原生处理 |
| 像素对齐 | NO8DRefTileAlign | 解码缩放后先裁到 [0,1]，再执行原作 ECC 仿射与局部位移校正 |
| 颜色匹配 | NO8DRefTileColorMatch | none/wavelet/lab/adain/mkl 保留原算法，不能与官方 ColorTransfer 等同 |
| 拼接 | NO8DRefTileStitch | 保留重叠区中心 96 像素线性羽化，不能与官方正弦混合等同 |

## 接线要点

MiniMaxH3ImageConditioning 的 VAE 插口必须留空。Prepare 输出的 reference 同时进入官方 H3 节点的 images.image_0 和官方 VAEEncode。VAEEncode 的 latent 接 ReferenceAttach；附加参考后的正面条件再进入 ConditioningZeroOut 和 KSampler。

Prepare 的 width/height 是原块向上对齐至 32 的采样尺寸，不能用缩小后的参考图尺寸替代。KSampler seed 接 Split 的 seeds 列表；参考条件、latent、种子均按同一顺序逐块执行，不能重排或 rebatch。

## 参数

参考默认设置：输出长边 3072、目标块尺寸 3072、参考短边 1024、种子 833914818116436；6 步、CFG 1、LCM、simple、denoise 1，颜色匹配 none。
目标块尺寸是规划目标，允许前后 512 像素浮动；至少重叠 256，中心羽化 96。180×318 输入、输出长边 3072 时，目标块 1536 会规划为两个 1739×1664 的块，目标块 3072 时为一个 1739×3072 的块。

本机默认使用已安装的 H3 Image W4A8 模型、MiniMax Qwen3-VL CLIP 和 H3 Image VAE。原封装默认的 INT8 模型及 GH 高清放大 LoRA 并未配齐，因此可选 LoRA 默认旁路。相同处理算法不等于不同模型、LoRA、提示词和种子会产生相同画面。

## 验证边界

按本机 ComfyUI 0.46.4 源码核实官方接口；Context7 无精确版本索引，本轮返回相邻 v0.46.3，只作辅助参考。中间数据对比包含参考源码的规划、最近邻像素、逐块种子、参考条件、负面条件、latent 尺寸、颜色算法和羽化结果。编码接口对比使用模拟 CLIP/VAE，不代表实际权重推理验收。

模型执行顺序、缓存和进度显示由 ComfyUI 图执行器管理，不复刻原封装的私有进度接口、压缩缓存和全局模型释放按钮。GPU 同图输出及实际画质仍待验证。

本轮已通过 11 项专项 unittest、Python 语法、diff 空白检查及真实 ComfyUI API 图校验。与参考源码对照的规划/最近邻/种子/羽化、编码链中间数据、全部颜色模式和解码缩放/裁剪/对齐结果均一致；编码比较使用模拟权重组件。新增节点已同步，重启和 UI 验收待用户确认。
