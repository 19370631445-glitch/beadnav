# BeadNav 开发约定

## 范围与隐私

- 默认本地优先；没有明确需求时不得上传项目数据或图片。
- 没有明确需求时不得引入登录、后端、云同步或远程 AI API。
- 相册、相机和图像处理依赖应在对应功能进入范围后按需安装。

## 数据建模

- `PatternCell.colorCode` 必须保存完整色号字符串，例如 `H18`。
- 不得仅凭 RGB、近似颜色或颜色聚类合并色号。
- `displayColor` 只用于显示；统计、筛选和导航必须根据 `colorCode`。
- 新增持久化实现必须遵守 `ProjectRepository` 接口。

## 代码结构

- 页面和导航放入 `src/app`。
- 通用 UI 放入 `src/components`，业务逻辑放入 `src/features`。
- 图片分析逻辑必须与 UI 分离，未来放在独立 feature/service 中。
- 核心逻辑使用清晰的中文注释。
- 工作台不得长期渲染一个格子对应一个独立 `Pressable`；优先板块或可视区域渲染。

## 验证

每次修改后按影响范围运行：

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
```

除非用户明确要求，不要创建 Git commit。
