# BeadNav 开发约定

## 范围与隐私

- 默认本地优先；没有明确需求时不得上传项目数据或图片。
- 没有明确需求时不得引入登录、后端、云同步或远程 AI API。
- 相册、相机和图像处理依赖应在对应功能进入范围后按需安装。

## 数据建模

- `PaletteEntry.slot` 是 PatternMap 格子的稳定颜色身份；`cellPaletteSlots` 不得写入 code、RGB、displayColor 或 palette 数组下标。
- H18/H22 等相近颜色必须保持独立 slot；不得仅凭 RGB、近似颜色或颜色聚类合并色号。
- `displayColor` 只用于显示；统计、筛选、自动提取、导航和完成进度必须根据稳定 slot。
- `PatternMapV1` 与 `WorkProgressV1` 必须独立保存。完成状态、当前板和导航位置绝不写回 PatternMap。
- `boardRows` / `boardColumns` 是实体板尺寸，和图纸总行列独立；不得假设 104 × 104 必须拆成四块 52 × 52。
- 新增持久化实现必须遵守 `ProjectRepository` 接口。

## 代码结构

- 页面和导航放入 `src/app`。
- 通用 UI 放入 `src/components`，业务逻辑放入 `src/features`。
- 图片分析逻辑必须与 UI 分离，未来放在独立 feature/service 中。
- 核心逻辑使用清晰的中文注释。
- 工作台不得长期渲染一个格子对应一个独立 `Pressable`；优先板块或可视区域渲染。
- `workbench` 是原图检查模式；`/project/[id]/make` 是空板制作模式，禁止在 make 页面读取或展示原图。
- 自动提取和 OCR 结果必须经过可见审查；不确定结果不得静默覆盖用户数据。

## 验证

每次修改后按影响范围运行：

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
```

除非用户明确要求，不要创建 Git commit。
