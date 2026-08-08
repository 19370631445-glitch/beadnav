import { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { EmptyBoardCanvas } from '@/components/make/empty-board-canvas';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { buildEmptyBoardRenderModel, completeEmptyBoardCellAndFindNext, findNextEmptyBoardCell } from '@/features/make/empty-board-service';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import { calculateBoardGrid, getBoardBounds } from '@/features/workbench/board-layout';
import { reconcileWorkProgress, toggleCompleted } from '@/features/workbench/completion-map';
import type { PatternMapV1, WorkProgressV1 } from '@/types/pattern';

export default function MakeScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects, loadPatternMap, loadWorkProgress, createEmptyWorkProgress, saveWorkProgress } = useProjects();
  const project = projects.find((item) => item.id === id);
  const [map, setMap] = useState<PatternMapV1 | null>(null);
  const [progress, setProgress] = useState<WorkProgressV1 | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveRevision = useRef(0);

  const persistProgress = useCallback((candidate: WorkProgressV1) => {
    if (!project) return;
    const revision = ++saveRevision.current;
    setProgress(candidate);
    setSaveState('saving');
    saveQueue.current = saveQueue.current.catch(() => undefined).then(async () => {
      try {
        await saveWorkProgress(project.id, candidate);
        if (revision === saveRevision.current) setSaveState('saved');
      } catch (error) {
        if (revision === saveRevision.current) {
          setSaveState('failed');
          setMessage(`进度保存失败：${toProjectErrorMessage(error)}`);
        }
      }
    });
  }, [project, saveWorkProgress]);

  useFocusEffect(useCallback(() => {
    if (!project) return undefined;
    let active = true;
    const load = async () => {
      const nextMap = await loadPatternMap(project);
      if (!nextMap) throw new Error('尚未创建 PatternMap，请先完成色号标注或自动提取。');
      const storedProgress = await loadWorkProgress(project.id) ?? await createEmptyWorkProgress(project.id, nextMap);
      const reconciled = reconcileWorkProgress(storedProgress, nextMap);
      const grid = calculateBoardGrid(nextMap.rows, nextMap.columns, project.boardRows, project.boardColumns);
      const nextProgress = {
        ...reconciled.progress,
        currentBoardRow: Math.min(reconciled.progress.currentBoardRow, grid.boardRowCount - 1),
        currentBoardColumn: Math.min(reconciled.progress.currentBoardColumn, grid.boardColumnCount - 1),
      };
      if (!active) return;
      setMap(nextMap);
      setProgress(nextProgress);
      setMessage(reconciled.cleared ? `PatternMap 有变化，已清除 ${reconciled.cleared} 个受影响的完成标记。` : null);
      if (reconciled.cleared || reconciled.reset || nextProgress.currentBoardRow !== storedProgress.currentBoardRow || nextProgress.currentBoardColumn !== storedProgress.currentBoardColumn) {
        await saveWorkProgress(project.id, nextProgress);
      }
    };
    void load().catch((error) => { if (active) setMessage(toProjectErrorMessage(error)); });
    return () => { active = false; };
  }, [createEmptyWorkProgress, loadPatternMap, loadWorkProgress, project, saveWorkProgress]));

  const boardGrid = useMemo(() => map && project ? calculateBoardGrid(map.rows, map.columns, project.boardRows, project.boardColumns) : null, [map, project]);
  const bounds = useMemo(() => map && progress && project ? getBoardBounds(progress.currentBoardRow, progress.currentBoardColumn, map.rows, map.columns, project.boardRows, project.boardColumns) : null, [map, progress, project]);
  const selectedSlot = progress?.currentPaletteSlot ?? null;
  const selectedIndex = progress?.selectedCellIndex ?? null;
  const renderModel = useMemo(() => map && progress && bounds && project
    ? buildEmptyBoardRenderModel(map, progress, bounds, project.boardRows, project.boardColumns, selectedSlot)
    : null, [bounds, map, progress, project, selectedSlot]);
  const selectedEntry = selectedSlot === null ? null : map?.palette.find((entry) => entry.slot === selectedSlot) ?? null;

  if (!project) return <AppScreen><Text style={styles.error}>找不到这个项目。</Text><PrimaryButton label="返回项目列表" onPress={() => router.replace('/projects')} /></AppScreen>;
  if (!map || !progress || !boardGrid || !bounds || !renderModel) return <AppScreen><Text style={styles.title}>空板拼豆制作</Text><Text style={message ? styles.error : styles.hint}>{message ?? '正在加载 PatternMap 与制作进度…'}</Text><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;

  const boardNumber = progress.currentBoardRow * boardGrid.boardColumnCount + progress.currentBoardColumn + 1;
  const boardTotal = boardGrid.boardRowCount * boardGrid.boardColumnCount;
  const completed = new Set(progress.completedCellIndices);

  const chooseSlot = (slot: number) => {
    const candidate = { ...progress, currentPaletteSlot: slot, selectedCellIndex: null, updatedAt: new Date().toISOString() };
    setMessage(null);
    persistProgress(candidate);
  };
  const chooseBoard = (boardRow: number, boardColumn: number) => {
    const candidate = { ...progress, currentBoardRow: boardRow, currentBoardColumn: boardColumn, selectedCellIndex: null, updatedAt: new Date().toISOString() };
    persistProgress(candidate);
  };
  const markCell = (index: number) => {
    if (selectedSlot === null) { setMessage('请先选择要制作的色号。'); return; }
    if (map.cellPaletteSlots[index] !== selectedSlot) { setMessage('该位置不属于当前选择的色号。'); return; }
    if (completed.has(index)) { setMessage('该格已经完成。'); return; }
    const candidate = { ...toggleCompleted(progress, index, true), selectedCellIndex: index };
    persistProgress(candidate);
    setMessage(`已完成第 ${Math.floor(index / map.columns) + 1} 行、第 ${index % map.columns + 1} 列。`);
  };

  const findNext = () => {
    if (selectedSlot === null) { setMessage('请先选择要制作的色号。'); return; }
    const nextIndex = findNextEmptyBoardCell(map, progress, selectedSlot, bounds, progress.selectedCellIndex);
    if (nextIndex === null) {
      persistProgress({ ...progress, selectedCellIndex: null, updatedAt: new Date().toISOString() });
      setMessage('当前实体板内该色号已完成。请选择下一个色号或切换实体板。');
      return;
    }
    persistProgress({ ...progress, selectedCellIndex: nextIndex, updatedAt: new Date().toISOString() });
    setMessage(`下一颗：第 ${Math.floor(nextIndex / map.columns) + 1} 行、第 ${nextIndex % map.columns + 1} 列。`);
  };

  const completeAndFindNext = () => {
    if (selectedSlot === null || selectedIndex === null) { setMessage('请先点击“下一颗”定位一个待完成位置。'); return; }
    try {
      const result = completeEmptyBoardCellAndFindNext(map, progress, selectedSlot, selectedIndex, bounds);
      persistProgress(result.progress);
      setMessage(result.nextIndex === null
        ? '已完成当前格，当前实体板内该色号已全部完成。'
        : `已完成当前格，下一颗：第 ${Math.floor(result.nextIndex / map.columns) + 1} 行、第 ${result.nextIndex % map.columns + 1} 列。`);
    } catch (error) {
      setMessage(toProjectErrorMessage(error));
    }
  };

  const changeNavigationOrder = (navigationOrder: WorkProgressV1['navigationOrder']) => {
    persistProgress({ ...progress, navigationOrder, updatedAt: new Date().toISOString() });
    setMessage(`导航顺序已切换为${navigationOrder === 'row-major' ? '行优先' : navigationOrder === 'serpentine' ? '蛇形' : '列优先'}。`);
  };

  return (
    <AppScreen contentStyle={styles.page}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>空板拼豆制作</Text>
          <Text style={styles.hint}>只读取 PatternMap slot 与 WorkProgress；不加载原图，完成状态不会写入 PatternMap。</Text>
        </View>
        <PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} />
      </View>

      <View style={styles.summary}>
        <Text style={styles.summaryTitle}>当前板：{boardNumber}/{boardTotal}</Text>
        <Text style={styles.hint}>实体板 {project.boardRows} × {project.boardColumns} · 当前有效区域 {bounds.rows} × {bounds.columns}</Text>
        <Text style={styles.summaryTitle}>当前颜色：{selectedEntry?.code ?? '未选择'}</Text>
        <Text style={styles.hint}>{selectedEntry ? `slot：${selectedEntry.slot} · 当前板数量：${renderModel.selectedTotal} · 已完成：${renderModel.selectedCompleted} · 剩余：${renderModel.pendingSelectedIndices.length}` : '请选择色号后查看当前实体板内的制作导航。'}</Text>
        {selectedEntry && renderModel.pendingSelectedIndices.length === 0 ? <Text style={styles.finished}>当前色号完成。请选择下一个色号。</Text> : null}
        {selectedIndex !== null ? <Text style={styles.next}>下一颗位置：第 {Math.floor(selectedIndex / map.columns) + 1} 行 · 第 {selectedIndex % map.columns + 1} 列</Text> : null}
        <Text style={saveState === 'failed' ? styles.error : styles.hint}>进度状态：{saveState === 'saving' ? '保存中…' : saveState === 'failed' ? '保存失败' : '已保存'}</Text>
      </View>

      {boardTotal > 1 ? <View style={styles.card}><Text style={styles.cardTitle}>选择实体板</Text><View style={styles.toolbar}>{Array.from({ length: boardTotal }, (_, index) => { const row = Math.floor(index / boardGrid.boardColumnCount); const column = index % boardGrid.boardColumnCount; return <PrimaryButton key={index} label={`${index + 1}`} variant={index + 1 === boardNumber ? 'primary' : 'secondary'} onPress={() => chooseBoard(row, column)} />; })}</View></View> : null}

      <View style={styles.card}>
        <Text style={styles.cardTitle}>选择颜色</Text>
        <View style={styles.palette}>
          {map.palette.map((entry) => {
            const total = map.cellPaletteSlots.reduce((count, slot) => count + (slot === entry.slot ? 1 : 0), 0);
            const done = progress.completedCellIndices.reduce((count, index) => count + (map.cellPaletteSlots[index] === entry.slot ? 1 : 0), 0);
            return <Pressable key={entry.slot} onPress={() => chooseSlot(entry.slot)} style={[styles.paletteItem, selectedSlot === entry.slot && styles.paletteItemSelected]}><View style={[styles.swatch, { backgroundColor: entry.displayColor }]} /><View><Text style={styles.code}>{entry.code} · slot {entry.slot}</Text><Text style={styles.hint}>{done}/{total}</Text></View></Pressable>;
          })}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>制作导航</Text>
        <Text style={styles.hint}>下一颗仅在当前实体板内按所选稳定 slot 查找；顺序不会改变图纸或颜色身份。</Text>
        <View style={styles.toolbar}>
          <PrimaryButton label="下一颗" onPress={findNext} disabled={selectedSlot === null || renderModel.pendingSelectedIndices.length === 0} />
          <PrimaryButton label="完成并下一颗" onPress={completeAndFindNext} disabled={selectedIndex === null || selectedSlot === null || map.cellPaletteSlots[selectedIndex] !== selectedSlot || completed.has(selectedIndex)} />
        </View>
        <View style={styles.toolbar}>
          <PrimaryButton label={progress.navigationOrder === 'row-major' ? '行优先 ✓' : '行优先'} variant="secondary" onPress={() => changeNavigationOrder('row-major')} />
          <PrimaryButton label={progress.navigationOrder === 'serpentine' ? '蛇形 ✓' : '蛇形'} variant="secondary" onPress={() => changeNavigationOrder('serpentine')} />
          <PrimaryButton label={progress.navigationOrder === 'column-major' ? '列优先 ✓' : '列优先'} variant="secondary" onPress={() => changeNavigationOrder('column-major')} />
        </View>
      </View>

      <EmptyBoardCanvas
        bounds={bounds}
        physicalBoardRows={project.boardRows}
        physicalBoardColumns={project.boardColumns}
        patternColumns={map.columns}
        palette={map.palette}
        model={renderModel}
        selectedSlot={selectedSlot}
        selectedIndex={selectedIndex}
        onCellPress={markCell}
      />
      {message ? <Text accessibilityRole="alert" style={message.includes('失败') ? styles.error : styles.message}>{message}</Text> : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  page: { gap: spacing.md },
  header: { gap: spacing.sm },
  title: { color: colors.text, fontSize: 27, fontWeight: '800' },
  hint: { color: colors.mutedText, lineHeight: 20 },
  error: { color: '#B73636', lineHeight: 20 },
  message: { color: colors.primary, lineHeight: 20 },
  next: { color: '#B73636', fontWeight: '800', lineHeight: 20 },
  finished: { color: '#167542', fontWeight: '800', lineHeight: 20 },
  summary: { padding: spacing.md, borderRadius: 16, backgroundColor: '#EEF4FF', borderWidth: 1, borderColor: '#B8D0FF', gap: 4 },
  summaryTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  card: { padding: spacing.md, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.sm },
  cardTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  palette: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  paletteItem: { minWidth: 150, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 9, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: '#F8FAFD' },
  paletteItemSelected: { borderColor: colors.primary, borderWidth: 2, backgroundColor: colors.primarySoft },
  swatch: { width: 32, height: 32, borderRadius: 9, borderWidth: 2, borderColor: '#25314A' },
  code: { color: colors.text, fontWeight: '800' },
});
