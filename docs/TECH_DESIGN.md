# BeadNav 技术设计

## v0.1-alpha 架构

应用使用 Expo SDK 57、React Native、Expo Router、TypeScript、ESLint 与 Jest。页面位于 `src/app`，通用组件位于 `src/components`，纯业务逻辑位于 `src/features`，页面通过 `ProjectProvider` 与仓储接口访问本地数据。

Web 是当前主要开发与验收环境。Web 使用 localStorage 保存项目元数据，使用 IndexedDB 保存图像 Blob、PatternMap、WorkProgress、参考色和分析草稿；Native 使用 Expo SQLite 和 Documents 文件存储接口。图片与分析数据不上传。

## 核心数据边界

### PatternMap 与调色板

`PatternMapV1` 保存项目的总行列、校准版本、色卡档案、`PaletteEntry[]` 与 `cellPaletteSlots[]`。数组长度严格等于 `rows × columns`：0 表示未标注，正整数为稳定 `PaletteEntry.slot`。

`PaletteEntry.slot` 是唯一稳定颜色身份。`code` 在同一色卡档案中大小写不敏感且唯一；`displayColor` 只参与界面预览。所有筛选、统计、导航、提取和完成状态协调均按 slot，而非 RGB、HEX、Lab、code 文本或 palette 数组下标执行。

### WorkProgress

`WorkProgressV1` 与 PatternMap 分开保存，包含完成格稀疏索引、slot 快照、当前板、当前色号、当前导航格和导航顺序。它绝不修改 PatternMap。PatternMap 中只有发生 slot 变化的格才会清除相应完成状态；修改 code 或 displayColor 不影响已有进度。

`boardRows/boardColumns` 描述用户实际使用的单块实体板尺寸。板块计算为 `ceil(pattern / board)`，支持 52 × 52、104 × 104 和自定义尺寸，也支持边缘不完整板；104 × 104 不默认拆分为四块小板。

## 页面模式

- `/project/[id]/workbench`：带原图的只读检查模式。原图、校准和 SVG 高亮共享同一坐标变换，用于核对色号与坐标。
- `/project/[id]/make`：主要的空板制作模式。不解析、不加载、不显示原图；只从 PatternMap、WorkProgress 和实体板尺寸生成 SVG 空板。

空板将完成格按 slot 合并为 SVG Path，将当前 slot 的待完成格合并为另一 Path，并以两条合并网格 Path 显示 52 × 52、104 × 104 或自定义网格。因此不会为 104 × 104 创建 10816 个长期存在的 React 组件。下一颗导航复用 `navigation-order.ts` 的行优先、蛇形和列优先纯函数，在当前实体板和当前稳定 slot 内寻找未完成格；目标位置写回 WorkProgress 并触发 SVG 视口定位。

## 图像、校准与标注

图片元数据与二进制分离保存；页面显示时才生成临时显示 URI。校准保存原图尺寸、归一化四角和总行列，屏幕坐标、缩放与平移不入库。四边形双线性与逆双线性映射负责把 viewport 指针坐标转换为 row/column/index，支持轻微透视。

手工标注使用独立 PatternMap 存储和 revision 串行保存协调器。覆盖层合并为 SVG Path；单次连续拖动去重并形成一条历史操作。读取损坏或档案不一致的数据必须报错，而不能静默混用。

## 图例、OCR 与自动提取（Web-first）

图例检测草稿、参考色档案和提取草稿位于 IndexedDB `beadnav-analysis-data` 的独立 stores。图例框保存原图归一化坐标；色块检测、文字裁图和 OCR 都只处理用户框选区域。OCR 只识别图例色号文字，必须先由用户检查裁图，再把候选绑定到已存在的稳定 slot。

`ColorReferenceProfileV1.samplesByPaletteSlot` 保存图例自动或人工采集的多个参考样本。扫描在 Canvas 中读取每个校准格 20%–80% 内部区域，使用稳健聚合、Lab 转换和 ΔE 距离比较，生成 `confident`、`uncertain` 或 `unassigned` 草稿。自动结果先审查再应用；不确定或未识别格默认不覆盖 PatternMap。人工修正记录与 PatternMap、WorkProgress 分离。

## 平台状态与限制

- iPhone iOS 26 不使用 App Store 版 Expo Go 作为主要验收路径；后续采用 EAS development build。
- Android 可作为免费真机测试路径，但 Native 真机尚未完成完整验收。
- OCR、Canvas 像素读取与自动提取以 Web 流程验证为主；Native 仅保留清晰接口和友好提示。
- 不实现云端 AI、登录、后端、云同步或自动上传图片。
