# BeadNav（拼豆导航器）

> 本地优先的拼豆图纸校准、色号识别与制作导航工具。当前为 **v0.1-alpha**。

BeadNav 面向带有规则方格与色号文字的拼豆图纸。它保留明确的色号身份，例如 `H18`、`H22`，帮助用户从图纸校准、人工标注或半自动提取，过渡到按实体板和颜色逐颗制作。

## 它解决什么问题

- 大型图纸中难以定位某个指定色号的位置。
- 相近颜色（例如 H18 与 H22）不能仅凭 RGB 或显示颜色合并。
- 104 × 104 等大图纸需要按实际使用的实体板制作并记录进度。
- 自动提取结果需要人工审查，而不能静默覆盖用户已有标注。

## 当前核心流程

```text
导入图纸
  → 手动校准图案区域与总行列
  → 管理色号 / 手工标注
  → 图例检测与本地 OCR 候选确认
  → 基于参考色自动提取
  → 人工审查与纠错
  → 空板制作
  → 按颜色导航下一颗
```

`/project/[id]/workbench` 是带原图的检查模式，用于核对图纸、色号和坐标。`/project/[id]/make` 是主要的空板制作模式：不读取或显示原图，只使用 PatternMap、WorkProgress 和实体板尺寸。

## Alpha 状态

v0.1-alpha 已完成项目管理、图纸导入与校准、手工标注、色号高亮、图例检测/OCR、参考色自动提取与审查，以及空板制作和下一颗导航。

项目、图片、标注、分析草稿和完成进度默认只保存在用户设备本地；不会上传图纸、调用云端 AI、要求登录或同步到后端。

## 本地运行（Web）

推荐 Node.js 24 LTS。PowerShell 如阻止 npm 脚本，请使用 `npm.cmd` 与 `npx.cmd`。

```powershell
npm.cmd install
npm.cmd start
```

在 Expo 启动终端按 `w` 打开 Web。常用验证命令：

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test -- --runInBand
npx.cmd expo install --check
npx.cmd expo-doctor --verbose
npx.cmd expo export --platform web
npx.cmd expo export --platform android
```

## 技术栈

- React Native、Expo SDK 57、Expo Router
- TypeScript、ESLint、Jest
- Web：localStorage 与 IndexedDB
- Native：Expo SQLite、Documents 文件存储接口
- Web-first Canvas、SVG 与本地 Tesseract OCR

## 已知限制

- OCR 与像素自动提取目前主要经过 Web 流程验证；自动结果可能需要人工纠错，特别是 H18/H22、C21 等相近浅色。
- Native 真机尚未完成完整验收；iPhone 后续应使用 EAS development build，Android 是优先的免费真机验证路径。
- 不包含摄像头辅助、实时视频检查、云同步、登录、后端、在线色卡下载或逐格 OCR。
- Alpha 数据格式和界面仍可能调整，请对重要本地项目自行保留备份。

## Roadmap

下一阶段为 Phase 4.3：完善空板制作体验。后续包括 Native 真机验证、摄像头辅助、整体 UX/UI 美化与发布准备。详见 [路线图](docs/ROADMAP.md)。

## License

仓库保留现有 [MIT License](LICENSE)。
