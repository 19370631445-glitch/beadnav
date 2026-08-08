# BeadNav 路线图

## v0.1-alpha：已完成

- [x] Phase 0：Expo Router、TypeScript、ESLint、Jest 与基础页面。
- [x] Phase 1A：本地项目持久化与真实项目管理。
- [x] Phase 1B：相册/相机图纸导入与本地图片资产管理。
- [x] Phase 1C：图纸区域与网格手动校准。
- [x] Phase 2A：PatternMap、色号档案、手工标注与稳定 slot。
- [x] Phase 2B：大画布、按色号高亮与原图检查工作台。
- [x] Phase 2C：实体板计算、独立 WorkProgress 与基础导航。
- [x] Phase 3A：参考色半自动提取、人工审查与安全应用。
- [x] Phase 3B：图例检测、本地 OCR、候选确认与参考色写入。
- [x] Phase 3C：自动识别结果审查与人工纠错记录。
- [x] Phase 4.1：独立空板制作页。
- [x] Phase 4.2：空板按颜色的下一颗导航。

## 下一阶段

### Phase 4.3：空板制作体验完善

在不修改 PatternMap、slot 语义和 WorkProgress 独立边界的前提下，完善空板制作的可用性与反馈。具体范围在开始前单独确认。

## 后续方向

- Native 真机验证：优先 Android；iPhone 采用 EAS development build。
- 摄像头辅助：必须以人工确认和本地处理为前提，尚未开始。
- 整体 UX/UI 美化：保持大图纸性能与清晰触控反馈。
- 发布准备：版本、隐私说明、数据备份/导入导出与商店发布策略。

## 不在当前范围

登录、云同步、后端、远程 AI API、图片上传、在线未经验证色卡下载、实时视频分析与付费功能。
