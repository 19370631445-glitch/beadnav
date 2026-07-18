# BeadNav（拼豆导航器）

## Phase 3A：基于图例取色的半自动 PatternMap 生成（Web）

项目详情中的“基于图例自动提取”会先为每个稳定 `PaletteEntry.slot` 采集图例参考色，再以 Canvas 读取校准后的格子内部像素，并以 Lab/ΔE 生成高置信度、不确定和未识别草稿。草稿存于本地 IndexedDB，必须经人工预览后才会一次性写入 PatternMap；不确定结果默认不覆盖手工标注。H18/H22 即使参考色接近也按不同 slot 比较，无法可靠区分时会保留为不确定。Native 本阶段显示 Web 使用提示，不读取原生像素。

## Phase 2C：实体板、完成进度与下一颗导航

工作台现按 `boardRows` × `boardColumns` 计算实体板块：104×104 图纸配 104×104 板为一块，配 52×52 板才是 2×2 四块。制作进度保存为独立的 WorkProgress，不会写回 PatternMap；可标记完成、查看板内/全图坐标、切换行优先/蛇形/列优先导航，并在当前色号中跳过已完成格子。

## Phase 2B：大画布与只读拼豆工作台

- 标注页采用大画布优先布局：宽屏下画布与控制栏并列，画布高度约 74vh 且不低于 600px；窄屏保持单列。
- 标注页和工作台提供适应屏幕、适应宽度、100%、缩放及全屏画布。全屏只改变视图状态，Esc 可退出，不会修改图纸校准或标注。
- 工作台路由为 `/project/[id]/workbench`，从项目详情的“开始拼豆”进入。它只读 PatternMap：按稳定的 `PaletteEntry.slot` 高亮，绝不按 `displayColor`、RGB、色号文本或色号数组位置归类。
- 104×104 图纸的同色格子合并为一个 SVG Path；缩放和平移不重新筛选格子，也不会创建 10816 个 Pressable/View。
- 工作台 UI 偏好单独保存在 Web `localStorage`（`beadnav.workbench.preferences.v1.<projectId>`）；不会写入 PatternMap、项目记录或 `updatedAt`。原生端暂用轻量会话实现。
- OCR、自动颜色识别、自动网格识别与摄像头检查仍未实现。

## Phase 2A：色号手动标注

已校准图纸可进入“标注色号”。每张图纸绑定一个色卡档案（当前为 MARD 221 或自定义）；色号身份由 `paletteProfileId`、稳定 slot 与完整 code 决定，显示颜色相同也不会合并。MARD 221 仅提供 H7、H18、H22、C12、M15 五个开发示例，并不限制用户手动添加其他 MARD 色号。

图纸标注独立于项目元数据：Web 使用 IndexedDB `beadnav-pattern-data` 的 `patternMaps`，Native 使用 `Documents/beadnav/projects/<projectId>/pattern-map-v1.json`。不写入 localStorage 或 projects 表。替换/移除图纸会清除校准和标注；实体板尺寸不影响全图标注。标注页提供开发环境可折叠调试信息；自动保存以 700ms 防抖并按 revision 串行写入，避免旧快照覆盖新标注。

本地优先的拼豆辅助应用。当前完成 Phase 1B：图纸导入、拍照与本地图片资产管理。

## 开发环境

- Expo SDK 57、React Native 0.86、React 19、Expo Router、TypeScript。
- 推荐 Node.js 24 LTS（`.nvmrc` 为 `24`）。项目不会修改电脑全局 Node。
- 默认以 Web 开发和验收。iPhone iOS 26 暂不使用 App Store 版 Expo Go；后续使用 EAS development build。Android 可作为免费真机测试路径。

## 启动与验证

```powershell
npm.cmd install
npm.cmd start

npx.cmd expo install --check
npx.cmd expo-doctor
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npx.cmd expo export --platform web
```

在启动终端按 `w` 打开 Web。PowerShell 若阻止 npm 脚本，请继续使用 `npm.cmd` / `npx.cmd`。

## 本地数据与隐私

- 项目元数据：Web 保存在 localStorage `beadnav.projects.v2`；Native 保存在 SQLite `beadnav.db`（schema v2）。
- 图片二进制：Web 保存在 IndexedDB `beadnav-image-assets` 的 `projectImages`；Native 保存在 Documents 的 `beadnav/projects/<projectId>/source.<extension>`。
- `PatternProject.image` 只保存 storageKey 与图片元数据，不保存跨平台 URI、base64 或 Blob；图片不会上传。
- 仅在点击“拍摄图纸”时申请原生相机权限；相册使用系统选择器。取消选择不是错误。

Phase 1C 支持手动校准：拖动四角、输入 1–300 的整张图纸总行列数、SVG 透视感网格预览、重置和保存。实体板尺寸独立保存：新项目默认 52 × 52，可选 104 × 104 或自定义；104 × 104 图纸可以直接使用一块 104 × 104 大板，并不默认拆成四块。校准不修改、裁剪或重编码原始图片；网格只绘制行列线，不创建每格组件。

详见 [PRD](docs/PRD.md)、[技术设计](docs/TECH_DESIGN.md) 和 [路线图](docs/ROADMAP.md)。
