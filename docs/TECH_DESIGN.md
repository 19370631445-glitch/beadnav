# BeadNav 技术设计

## Phase 3A：本地像素分析与审查草稿

Web 端从现有 IndexedDB 图片 Blob 创建 object URL，再用 Canvas 的 ImageData 读取像素；不上传图片，也不调用远程 API。`ColorReferenceProfileV1` 按稳定 palette slot 保存多个参考样本，`PatternExtractionDraftV1` 保存每个格子的采样色、最佳/第二 slot、距离、置信分类与人工审查状态。两者位于 IndexedDB `beadnav-analysis-data` 的 `colorReferenceProfiles` 与 `patternExtractionDrafts`；应用前 PatternMap 快照位于 `patternMapBackups`。

扫描以 128 格一批执行，每批让出浏览器主线程且支持取消。格子采样通过校准四边形的双线性内部点得到，因此支持轻微透视；仅在格子 20%–80% 内区取样。RGB 只用于像素测量，转换为 Lab 后以 CIE76 ΔE 计算距离。应用阶段先校验 PatternMap revision，再用 `applySlotAssignments` 一次复制和更新 slots；保存 PatternMap 后由既有协调器仅清理实际 slot 改变格的 WorkProgress。Native 分支只保留分析存储接口和友好提示。

## Phase 2C：进度存储与板块计算

`WorkProgressV1` 与 PatternMap 分开保存：Web 使用 IndexedDB `beadnav-progress-data/workProgress`；Native 使用 `Documents/beadnav/projects/<projectId>/work-progress-v1.json` 并通过临时文件和备份替换写入。完成状态保存为稀疏索引集合及 slot 快照，104×104 不会创建逐格数据库记录。PatternMap 的 code/displayColor 修改保留进度；格子 slot 变化仅清除受影响完成格；行列变化或清空 PatternMap 时清空进度。

`board-layout.ts` 只用总行列和单板尺寸计算 `ceil(pattern / board)`，允许末行/末列不完整板。`navigation-order.ts` 提供行优先、蛇形与列优先三种纯顺序；工作台在完成后只更新 WorkProgress，再选择当前色号下一未完成格。

## Phase 2B：工作台渲染与只读边界

`features/workbench/workbench-service.ts` 是工作台的纯业务边界：以 `cellPaletteSlots[index] === PaletteEntry.slot` 筛选索引，并通过 `generateCellsPath` 合成为单一 SVG `Path` 字符串。它不读取 `displayColor`、不做 RGB 判断、也不使用 palette 数组下标。路径、坐标列表和数量计算只依赖 PatternMap、当前 slot 与校准数据；zoom/pan 不在 memo 依赖中，因此视图移动不会重新筛选格子或重建路径。

工作台复用 Phase 2A 的 `clientPointToViewportPoint` 与 `mapViewportPointToGrid`：`clientX/clientY → interaction rect → viewport local → 去 pan/containOffset → 除 zoom → 图像归一化 → 逆双线性 → row/column/index`。工作台交互层只用于选择与平移，不调用 `applySlots`、不创建 AnnotationOperation，也不保存 PatternMap。

`workbench-preferences.ts` 以独立 Web localStorage key 保存网格、暗化、高亮、最近 slot、坐标排序和面板折叠状态；损坏数据回退默认值。该模块不依赖项目仓储，因此不会影响项目 `updatedAt`。原生端不新增依赖，当前保持轻量会话状态，未来可替换为独立本地偏好存储。

## Phase 2A：PatternMap 与手动标注

标注采用独立、版本化 `PatternMapV1`：`projectId`、`rows`、`columns`、`calibrationUpdatedAt`、`paletteProfileId`、`palette`、`cellPaletteSlots` 与时间字段。数组长度严格等于 `rows * columns`；0 为未标注，正整数是稳定 `PaletteEntry.slot`。实际数量由数组实时统计，不持久化。

`PaletteEntry` 还保存 `paletteProfileId`，并且必须与其 PatternMap 相同。`code` 会 trim 并转大写，在同一档案内不区分大小写地唯一；`displayColor` 只影响显示、允许重复。当前内置 MARD 221 与自定义档案，MARD 五个示例不会构成白名单。Web 存在 IndexedDB 数据库 `beadnav-pattern-data`（v1）的 `patternMaps` store；Native 存在 `Documents/beadnav/projects/<projectId>/pattern-map-v1.json`，采用临时文件、备份和恢复后替换。读取 JSON 必做运行时校验。

`PaletteProfileImportPayload` 已定义为未来离线 JSON/CSV 色卡导入的数据边界；本阶段不读取网络、不下载完整色卡，也不提供导入界面。

格子命中使用四边形正、逆双线性映射。点击先移除 viewport 原点、pan、zoom 和 contain offset，再以最多 20 次 Newton-Raphson 求 `u/v`；未收敛或落在四边形外则返回 null。内部索引为 `row * columns + column`（0-based），界面显示 1-based。覆盖层按当前色号合并为 SVG Path，不为每格创建组件。自动保存约 700ms 防抖，并通过 `PatternMapSaveCoordinator` 按 revision 串行写入，避免旧快照覆盖较新标注；单次拖动是一个去重的历史操作，撤销/重做最多保留 50 步且不持久化。开发环境可展开调试信息查看 zoom/pan、命中格、画笔、拖动数量、计数与保存状态。

## 技术栈与开发策略

Expo SDK 57、React Native 0.86、React 19、Expo Router、TypeScript、ESLint、Jest。默认使用 Web 开发。已知 iPhone iOS 26 在 SDK 54/55 的 App Store Expo Go 与 Hermes 组合存在启动闪退风险；iPhone 后续以 EAS development build 验收，Android 可以作为免费真机路径。

## 项目持久化

页面只经由 `ProjectProvider` 和 `ProjectRepository` 读写项目，页面不直接访问 SQLite 或 localStorage。

- Web：localStorage `beadnav.projects.v2`。
- Native：`expo-sqlite` 的 `beadnav.db`，`PRAGMA user_version = 2`。
- SQLite v1 -> v2 新增图片元数据列；旧项目的 `imageUri` 没有对应的跨平台资产，因此迁移后明确为“无图片”。
- Web v1 -> v2 同样保留项目并清空旧图片引用。损坏数据会产生可见错误，不会静默删除。

## 图片资产边界

`PatternProject.image` 只持久化：`storageKey`、原始文件名、MIME、文件大小、宽高、导入时间和来源（相册/相机）。不持久化 `imageUri`、base64、Blob 或 object URL。

```text
ImagePicker
  -> ImageImportService（保存新资产 -> 写项目元数据 -> 删除旧资产）
      -> ProjectImageStorage
          Web: IndexedDB Blob，显示时临时 object URL
          Native: Documents/beadnav/projects/<projectId>/source.<extension>
```

Web IndexedDB 数据库为 `beadnav-image-assets`，版本为 `1`，object store 为 `projectImages`。`resolveDisplayUri` 创建临时 object URL，组件卸载时 `releaseDisplayUri` 回收。Native 采用 Expo SDK 57 的 `File`、`Directory`、`Paths.document` API，不使用 legacy 文件系统 API。

导入与替换事务规则：先写入新资产，再更新项目元数据，最后删除旧资产；元数据写入失败会删除新资产，旧图片仍可用。删除项目先删除项目记录，随后尽力清理资产；清理失败只记录，不让已删除项目复活。

## 权限、校验与限制

- 配置 `expo-image-picker` 中文相册/相机用途说明，`microphonePermission: false`。
- 单张图片、`mediaTypes: images`、`allowsMultipleSelection: false`、`allowsEditing: false`、`quality: 1`。
- 相册不预请求权限；原生相机在点击后请求，拒绝且不可再询问时显示系统设置提示。Web 相机调用保持在点击事件内。
- 校验 MIME、选择器返回的实际宽高和集中式 25 MB 上限，不按扩展名猜测图片类型。显示失败提示 PNG/JPEG。
- Android `getPendingResultAsync` 恢复选择器结果尚未接入；系统中断时用户可以重新选择，应用不会写入半完成图片记录。

原生文件目录、权限和拍照流程仍需在 Android/iOS development build 做运行时验收；本阶段完成 API 静态检查、Web 构建和业务测试。

## Phase 1C 手动网格校准

项目 schema 已升级到 v3。`GridCalibration` 保存 version、原图宽高、按左上/右上/右下/左下顺序的归一化四角、行列数与时间；屏幕坐标和浏览器尺寸绝不入库。SQLite 保存 JSON 字段并在读取时解析，Web 项目元数据同步迁移，旧项目的 calibration 为 null。

坐标转换在 `features/calibration/grid-geometry.ts` 中以纯函数完成。网格分别在线性插值后的顶/底边和左/右边之间连线，因此可表达非平行四边形的透视感。渲染为至多 rows + columns + 2 条 SVG Line，100×100 仅约 202 条线，不生成 10,000 个单元格组件。原生手势路径完成了 PanResponder 静态打包验证；多指缩放与真实设备触摸仍需 development build 验收。

`GridCalibration.rows` 与 `columns` 是整张图纸的总尺寸；`PatternProject.boardRows` 与 `boardColumns` 是用户选定的单块实体板规格。两者不得互相推断：104 × 104 图纸配 104 × 104 实体板后续是一块板，配 52 × 52 实体板后续才是 2 × 2 板块。
