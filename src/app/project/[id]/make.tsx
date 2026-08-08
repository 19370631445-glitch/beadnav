import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { EmptyBoardCanvas } from '@/components/make/empty-board-canvas';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { buildEmptyBoardRenderModel, completeEmptyBoardCellAndFindNext, findNextEmptyBoardCell } from '@/features/make/empty-board-service';
import { loadMakePreferences, saveMakePreferences, type MakePreferences } from '@/features/make/make-preferences';
import { MakeProgressSaveCoordinator, type MakeSaveSnapshot } from '@/features/make/make-progress-save-coordinator';
import {
  boardForMakeIndex,
  applyMakeCellPress,
  buildMakeColorTasks,
  buildMakeProgressSummary,
  filterAndSortMakeTasks,
  jumpToMakeCell,
  makeBoardLabel,
  recommendNextMakeTask,
  undoLastMakeCompletion,
  type MakeColorTask,
} from '@/features/make/make-task-service';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import { calculateBoardGrid, getBoardBounds } from '@/features/workbench/board-layout';
import { reconcileWorkProgress, toggleCompleted } from '@/features/workbench/completion-map';
import type { PatternMapV1, WorkProgressV1 } from '@/types/pattern';

const initialSaveSnapshot: MakeSaveSnapshot = { state: 'saved', savedAt: null, error: null };

export default function MakeScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects, loadPatternMap, loadWorkProgress, createEmptyWorkProgress, saveWorkProgress } = useProjects();
  const project = projects.find((item) => item.id === id);
  const projectId = project?.id ?? null;
  const [map, setMap] = useState<PatternMapV1 | null>(null);
  const [progress, setProgress] = useState<WorkProgressV1 | null>(null);
  const [preferences, setPreferences] = useState<MakePreferences>(() => projectId ? loadMakePreferences(projectId) : loadMakePreferences('default'));
  const [message, setMessage] = useState<string | null>(null);
  const [saveSnapshot, setSaveSnapshot] = useState<MakeSaveSnapshot>(initialSaveSnapshot);
  const [jumpRow, setJumpRow] = useState('');
  const [jumpColumn, setJumpColumn] = useState('');
  const [showResume, setShowResume] = useState(false);

  const saveCoordinator = useMemo(() => projectId ? new MakeProgressSaveCoordinator(
    (candidate) => saveWorkProgress(projectId, candidate),
    (snapshot) => {
      setSaveSnapshot(snapshot);
      if (snapshot.state === 'failed') setMessage(`进度保存失败：${toProjectErrorMessage(snapshot.error)}`);
    },
  ) : null, [projectId, saveWorkProgress]);

  const persistProgress = useCallback((candidate: WorkProgressV1) => {
    setProgress(candidate);
    if (!saveCoordinator) return;
    void saveCoordinator.enqueue(candidate).catch(() => undefined);
  }, [saveCoordinator]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (saveSnapshot.state === 'saved') return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [saveSnapshot.state]);

  useFocusEffect(useCallback(() => {
    if (!project) return undefined;
    let active = true;
    const load = async () => {
      const nextMap = await loadPatternMap(project);
      if (!nextMap) throw new Error('尚未创建 PatternMap，请先完成色号标注或自动提取。');
      const storedProgress = await loadWorkProgress(project.id) ?? await createEmptyWorkProgress(project.id, nextMap);
      const reconciled = reconcileWorkProgress(storedProgress, nextMap);
      const grid = calculateBoardGrid(nextMap.rows, nextMap.columns, project.boardRows, project.boardColumns);
      const nextProgress: WorkProgressV1 = {
        ...reconciled.progress,
        makeUndoHistory: reconciled.progress.makeUndoHistory ?? [],
        currentBoardRow: Math.min(reconciled.progress.currentBoardRow, grid.boardRowCount - 1),
        currentBoardColumn: Math.min(reconciled.progress.currentBoardColumn, grid.boardColumnCount - 1),
      };
      if (!active) return;
      setMap(nextMap);
      setProgress(nextProgress);
      setPreferences(loadMakePreferences(project.id));
      setShowResume(Boolean(nextProgress.currentPaletteSlot || nextProgress.selectedCellIndex !== null || nextProgress.completedCellIndices.length));
      setMessage(reconciled.cleared ? `PatternMap 有变化，已清除 ${reconciled.cleared} 个受影响的完成标记。` : null);
      if (reconciled.cleared || reconciled.reset || nextProgress.currentBoardRow !== storedProgress.currentBoardRow || nextProgress.currentBoardColumn !== storedProgress.currentBoardColumn) {
        await saveWorkProgress(project.id, nextProgress);
      }
    };
    void load().catch((error) => { if (active) setMessage(toProjectErrorMessage(error)); });
    return () => { active = false; };
  }, [createEmptyWorkProgress, loadPatternMap, loadWorkProgress, project, saveWorkProgress]));

  const boardGrid = useMemo(() => map && project ? calculateBoardGrid(map.rows, map.columns, project.boardRows, project.boardColumns) : null, [map, project]);
  const boardRow = progress?.currentBoardRow ?? 0;
  const boardColumn = progress?.currentBoardColumn ?? 0;
  const bounds = useMemo(() => map && project ? getBoardBounds(boardRow, boardColumn, map.rows, map.columns, project.boardRows, project.boardColumns) : null, [boardColumn, boardRow, map, project]);
  const selectedSlot = progress?.currentPaletteSlot ?? null;
  const selectedIndex = progress?.selectedCellIndex ?? null;
  const completedCellIndices = progress?.completedCellIndices;
  const completed = useMemo(() => new Set(completedCellIndices ?? []), [completedCellIndices]);
  const renderModel = useMemo(() => map && completedCellIndices && bounds && project
    ? buildEmptyBoardRenderModel(map, completedCellIndices, bounds, project.boardRows, project.boardColumns, selectedSlot)
    : null, [bounds, completedCellIndices, map, project, selectedSlot]);
  const tasks = useMemo(() => map && completedCellIndices && bounds ? buildMakeColorTasks(map, completedCellIndices, bounds) : [], [bounds, completedCellIndices, map]);
  const visibleTasks = useMemo(() => filterAndSortMakeTasks(tasks, preferences.taskFilter, preferences.taskSort), [preferences.taskFilter, preferences.taskSort, tasks]);
  const selectedTask = tasks.find((task) => task.entry.slot === selectedSlot) ?? null;
  const recommendation = useMemo(() => recommendNextMakeTask(tasks, selectedSlot), [selectedSlot, tasks]);
  const summary = useMemo(() => buildMakeProgressSummary(tasks, selectedSlot), [selectedSlot, tasks]);
  const selectedEntry = selectedTask?.entry ?? null;
  const selectedCellSlot = selectedIndex === null ? null : map?.cellPaletteSlots[selectedIndex] ?? null;
  const selectedCellEntry = selectedCellSlot && selectedCellSlot > 0 ? map?.palette.find((entry) => entry.slot === selectedCellSlot) ?? null : null;

  const markCell = useCallback((index: number) => {
    if (!progress || !map) return;
    const result = applyMakeCellPress(map, progress, index, preferences.completionMode);
    persistProgress(result.progress);
    setMessage(result.completed
      ? `已完成第 ${Math.floor(index / map.columns) + 1} 行、第 ${index % map.columns + 1} 列。`
      : result.reason === 'selected-only'
        ? '已选中格子。防误触模式下，点击不会修改完成状态。'
        : result.reason === 'already-completed'
          ? '该格已完成，可使用“取消当前格完成”修正。'
          : '该格不属于当前色号，只显示信息，不会自动切换色号。');
  }, [map, persistProgress, preferences.completionMode, progress]);

  if (!project) return <AppScreen><Text style={styles.error}>找不到这个项目。</Text><PrimaryButton label="返回项目列表" onPress={() => router.replace('/projects')} /></AppScreen>;
  if (!map || !progress || !boardGrid || !bounds || !renderModel) return <AppScreen><Text style={styles.title}>空板拼豆制作</Text><Text style={message ? styles.error : styles.hint}>{message ?? '正在加载 PatternMap 与制作进度…'}</Text><PrimaryButton label="返回项目详情" variant="secondary" onPress={() => router.back()} /></AppScreen>;

  const boardNumber = progress.currentBoardRow * boardGrid.boardColumnCount + progress.currentBoardColumn + 1;
  const boardTotal = boardGrid.boardRowCount * boardGrid.boardColumnCount;

  const savePreferencePatch = (patch: Partial<MakePreferences>) => {
    const next = saveMakePreferences(project.id, { ...preferences, ...patch });
    setPreferences(next);
  };

  const chooseSlot = (slot: number) => {
    const nextIndex = findNextEmptyBoardCell(map, progress, slot, bounds, null);
    persistProgress({ ...progress, currentPaletteSlot: slot, selectedCellIndex: nextIndex, updatedAt: new Date().toISOString() });
    setMessage(nextIndex === null ? '该色号在当前实体板已完成；仍可查看并取消误标的格子。' : `已切换色号并定位下一颗：第 ${Math.floor(nextIndex / map.columns) + 1} 行，第 ${nextIndex % map.columns + 1} 列。`);
  };

  const chooseBoard = (nextBoardRow: number, nextBoardColumn: number) => {
    const nextBounds = getBoardBounds(nextBoardRow, nextBoardColumn, map.rows, map.columns, project.boardRows, project.boardColumns);
    const candidate: WorkProgressV1 = { ...progress, currentBoardRow: nextBoardRow, currentBoardColumn: nextBoardColumn, selectedCellIndex: null, updatedAt: new Date().toISOString() };
    candidate.selectedCellIndex = selectedSlot === null ? null : findNextEmptyBoardCell(map, candidate, selectedSlot, nextBounds, null);
    persistProgress(candidate);
    setMessage(`已切换到${makeBoardLabel(nextBoardRow, nextBoardColumn, boardGrid)}。`);
  };

  const findNext = (fromIndex: number | null = progress.selectedCellIndex) => {
    if (selectedSlot === null) { setMessage('请先选择要制作的色号。'); return; }
    const nextIndex = findNextEmptyBoardCell(map, progress, selectedSlot, bounds, fromIndex);
    persistProgress({ ...progress, selectedCellIndex: nextIndex, updatedAt: new Date().toISOString() });
    setMessage(nextIndex === null ? '当前实体板内该色号已完成。' : `下一颗：第 ${Math.floor(nextIndex / map.columns) + 1} 行、第 ${nextIndex % map.columns + 1} 列。`);
  };

  const completeAndFindNext = () => {
    if (selectedSlot === null || selectedIndex === null) { setMessage('请先点击“下一颗”定位一个待完成位置。'); return; }
    try {
      const result = completeEmptyBoardCellAndFindNext(map, progress, selectedSlot, selectedIndex, bounds);
      persistProgress(result.progress);
      setMessage(result.nextIndex === null ? '已完成当前格；当前实体板内该色号已全部完成。' : `已完成当前格；下一颗：第 ${Math.floor(result.nextIndex / map.columns) + 1} 行、第 ${result.nextIndex % map.columns + 1} 列。`);
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
  };

  const undoLast = () => {
    const result = undoLastMakeCompletion(progress);
    if (result.index === null) { setMessage('本次制作没有可撤销的完成操作。'); return; }
    const targetBoard = boardForMakeIndex(result.index, map, project.boardRows, project.boardColumns);
    persistProgress({ ...result.progress, currentBoardRow: targetBoard.boardRow, currentBoardColumn: targetBoard.boardColumn });
    setMessage(`已撤销第 ${Math.floor(result.index / map.columns) + 1} 行、第 ${result.index % map.columns + 1} 列，并回到该位置。`);
  };

  const uncompleteSelected = () => {
    if (selectedIndex === null || !completed.has(selectedIndex)) { setMessage('当前格尚未完成。'); return; }
    persistProgress({ ...toggleCompleted(progress, selectedIndex, false), selectedCellIndex: selectedIndex });
    setMessage('已取消当前格的完成标记。');
  };

  const jump = () => {
    try {
      const target = jumpToMakeCell(jumpRow, jumpColumn, map.rows, map.columns);
      const targetBoard = boardForMakeIndex(target.index, map, project.boardRows, project.boardColumns);
      persistProgress({ ...progress, currentBoardRow: targetBoard.boardRow, currentBoardColumn: targetBoard.boardColumn, selectedCellIndex: target.index, updatedAt: new Date().toISOString() });
      setMessage(`已跳转到第 ${target.row + 1} 行、第 ${target.column + 1} 列；当前色号未改变。`);
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
  };

  const changeNavigationOrder = (navigationOrder: WorkProgressV1['navigationOrder']) => {
    persistProgress({ ...progress, navigationOrder, updatedAt: new Date().toISOString() });
    setMessage(`导航顺序已切换为${navigationOrder === 'row-major' ? '行优先' : navigationOrder === 'serpentine' ? '蛇形' : '列优先'}。`);
  };

  const leavePage = async () => {
    if (saveSnapshot.state === 'failed') {
      setMessage('进度保存失败，请先点击“重试保存”，避免离开时丢失本次制作状态。');
      return;
    }
    try {
      if (saveSnapshot.state === 'saving') await saveCoordinator?.waitForIdle();
      router.back();
    } catch { setMessage('进度尚未保存，请重试保存后再离开。'); }
  };

  return (
    <AppScreen contentStyle={styles.page}>
      <View style={styles.header}>
        <View style={styles.flexOne}>
          <Text style={styles.title}>空板拼豆制作</Text>
          <Text style={styles.hint}>不读取原图；PatternMap 只读，完成状态仅保存到 WorkProgress。</Text>
        </View>
        <PrimaryButton label="返回项目详情" variant="secondary" onPress={() => { void leavePage(); }} />
      </View>

      {showResume ? <View style={styles.resumeCard}>
        <Text style={styles.cardTitle}>继续上次制作</Text>
        <Text style={styles.hint}>已恢复实体板、色号、导航目标、顺序、防误触模式和最近撤销历史。</Text>
        <View style={styles.toolbar}>
          <PrimaryButton label="继续" onPress={() => setShowResume(false)} />
          <PrimaryButton label="从当前颜色重新找下一颗" variant="secondary" onPress={() => { setShowResume(false); findNext(null); }} disabled={selectedSlot === null} />
        </View>
      </View> : null}

      <View style={styles.summary}>
        <Text style={styles.summaryTitle}>当前实体板：{boardNumber} / {boardTotal} · {makeBoardLabel(progress.currentBoardRow, progress.currentBoardColumn, boardGrid)}</Text>
        <Text style={styles.hint}>整体进度：完成 {summary.overall.completed} / {summary.overall.total}（{Math.round(summary.overall.ratio * 100)}%）</Text>
        <Text style={styles.hint}>当前板：完成 {summary.currentBoard.completed} / {summary.currentBoard.total}</Text>
        <Text style={styles.hint}>当前色号：{selectedEntry?.code ?? '未选择'} · 完成 {summary.currentColor.completed} / {summary.currentColor.total}</Text>
        <Text style={styles.hint}>颜色完成数：{summary.completedColors} / {summary.totalColors}</Text>
        {selectedIndex !== null ? <Text style={styles.next}>当前目标：第 {Math.floor(selectedIndex / map.columns) + 1} 行 · 第 {selectedIndex % map.columns + 1} 列</Text> : null}
        <Text style={saveSnapshot.state === 'failed' ? styles.error : styles.hint}>保存状态：{saveSnapshot.state === 'saving' ? '正在保存' : saveSnapshot.state === 'failed' ? '保存失败' : '已保存'}{saveSnapshot.savedAt ? ` · ${new Date(saveSnapshot.savedAt).toLocaleTimeString()}` : ''}</Text>
        {saveSnapshot.state === 'failed' ? <PrimaryButton label="重试保存" variant="danger" onPress={() => { void saveCoordinator?.retry().catch(() => undefined); }} /> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>实体板切换</Text>
        <View style={styles.toolbar}>
          <PrimaryButton label="上一板" variant="secondary" disabled={boardNumber <= 1} onPress={() => { const index = boardNumber - 2; chooseBoard(Math.floor(index / boardGrid.boardColumnCount), index % boardGrid.boardColumnCount); }} />
          <PrimaryButton label="下一板" variant="secondary" disabled={boardNumber >= boardTotal} onPress={() => { const index = boardNumber; chooseBoard(Math.floor(index / boardGrid.boardColumnCount), index % boardGrid.boardColumnCount); }} />
        </View>
        {boardTotal > 1 ? <View style={styles.boardList}>{Array.from({ length: boardTotal }, (_, index) => {
          const row = Math.floor(index / boardGrid.boardColumnCount);
          const column = index % boardGrid.boardColumnCount;
          return <PrimaryButton key={index} label={makeBoardLabel(row, column, boardGrid)} variant={index + 1 === boardNumber ? 'primary' : 'secondary'} onPress={() => chooseBoard(row, column)} />;
        })}</View> : <Text style={styles.finished}>当前图案使用一块完整实体板，不进行拆分。</Text>}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>颜色任务列表</Text>
        <View style={styles.toolbar}>
          {(['all', 'unfinished', 'in-progress', 'completed'] as const).map((filter) => <PrimaryButton key={filter} label={`${taskFilterLabel(filter)}${preferences.taskFilter === filter ? ' ✓' : ''}`} variant="secondary" onPress={() => savePreferencePatch({ taskFilter: filter })} />)}
        </View>
        <View style={styles.toolbar}>
          {(['current-order', 'remaining', 'code'] as const).map((sort) => <PrimaryButton key={sort} label={`${taskSortLabel(sort)}${preferences.taskSort === sort ? ' ✓' : ''}`} variant="secondary" onPress={() => savePreferencePatch({ taskSort: sort })} />)}
        </View>
        <View style={styles.palette}>{visibleTasks.map((task) => <ColorTaskItem key={task.entry.slot} task={task} selected={selectedSlot === task.entry.slot} onPress={() => chooseSlot(task.entry.slot)} />)}</View>
        {visibleTasks.length === 0 ? <Text style={styles.hint}>当前筛选条件下没有色号。</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>制作导航与防误触</Text>
        <Text style={styles.hint}>默认模式 B：点击格子只查看，必须使用“完成并下一颗”修改进度。</Text>
        <View style={styles.toolbar}>
          <PrimaryButton label={`模式 A：点击完成${preferences.completionMode === 'tap' ? ' ✓' : ''}`} variant="secondary" onPress={() => savePreferencePatch({ completionMode: 'tap' })} />
          <PrimaryButton label={`模式 B：按钮完成${preferences.completionMode === 'button' ? ' ✓' : ''}`} variant="secondary" onPress={() => savePreferencePatch({ completionMode: 'button' })} />
        </View>
        <View style={styles.toolbar}>
          <PrimaryButton label="下一颗" onPress={() => findNext()} disabled={selectedSlot === null || renderModel.pendingSelectedIndices.length === 0} />
          <PrimaryButton label="完成并下一颗" onPress={completeAndFindNext} disabled={selectedIndex === null || selectedSlot === null || map.cellPaletteSlots[selectedIndex] !== selectedSlot || completed.has(selectedIndex)} />
          <PrimaryButton label="撤销上一颗" variant="secondary" onPress={undoLast} disabled={(progress.makeUndoHistory?.length ?? 0) === 0} />
        </View>
        <View style={styles.toolbar}>
          <PrimaryButton label={`${progress.navigationOrder === 'row-major' ? '✓ ' : ''}行优先`} variant="secondary" onPress={() => changeNavigationOrder('row-major')} />
          <PrimaryButton label={`${progress.navigationOrder === 'serpentine' ? '✓ ' : ''}蛇形`} variant="secondary" onPress={() => changeNavigationOrder('serpentine')} />
          <PrimaryButton label={`${progress.navigationOrder === 'column-major' ? '✓ ' : ''}列优先`} variant="secondary" onPress={() => changeNavigationOrder('column-major')} />
        </View>
        {selectedTask?.currentBoardRemaining === 0 ? <View style={styles.recommendation}>
          <Text style={styles.finished}>当前色号在当前板已完成。</Text>
          {recommendation ? <><Text style={styles.summaryTitle}>推荐下一个色号：{recommendation.entry.code} · 剩余 {recommendation.remaining}</Text><View style={styles.toolbar}><PrimaryButton label={`开始 ${recommendation.entry.code}`} onPress={() => chooseSlot(recommendation.entry.slot)} /><PrimaryButton label="返回颜色列表" variant="secondary" onPress={() => setMessage('请在上方颜色任务列表中选择色号。')} /><PrimaryButton label="切换实体板" variant="secondary" onPress={() => setMessage('请使用上方实体板切换控件。')} /></View></> : <Text style={styles.hint}>当前板没有其他待完成色号。</Text>}
        </View> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>跳转到位置</Text>
        <View style={styles.inputRow}>
          <TextInput value={jumpRow} onChangeText={setJumpRow} placeholder={`行 1–${map.rows}`} keyboardType="number-pad" style={styles.input} />
          <TextInput value={jumpColumn} onChangeText={setJumpColumn} placeholder={`列 1–${map.columns}`} keyboardType="number-pad" style={styles.input} />
          <PrimaryButton label="跳转并居中" onPress={jump} />
        </View>
        {selectedIndex !== null ? <View style={styles.selectedInfo}>
          <Text style={styles.summaryTitle}>第 {Math.floor(selectedIndex / map.columns) + 1} 行 · 第 {selectedIndex % map.columns + 1} 列 · index {selectedIndex}</Text>
          <Text style={styles.hint}>色号：{selectedCellEntry?.code ?? '未标注'} · slot {selectedCellSlot ?? 0} · {completed.has(selectedIndex) ? '已完成' : '未完成'}</Text>
          <Text style={styles.hint}>属于当前实体板：是 · 属于当前色号：{selectedCellSlot === selectedSlot ? '是' : '否'}</Text>
          <View style={styles.toolbar}>
            {selectedCellEntry && selectedCellSlot !== selectedSlot ? <PrimaryButton label={`切换到 ${selectedCellEntry.code}`} variant="secondary" onPress={() => chooseSlot(selectedCellEntry.slot)} /> : null}
            {completed.has(selectedIndex) ? <PrimaryButton label="取消当前格完成" variant="danger" onPress={uncompleteSelected} /> : null}
          </View>
        </View> : null}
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

function ColorTaskItem({ task, selected, onPress }: { task: MakeColorTask; selected: boolean; onPress(): void }) {
  return <Pressable onPress={onPress} style={[styles.paletteItem, selected && styles.paletteItemSelected]}>
    <View style={[styles.swatch, { backgroundColor: task.entry.displayColor }]} />
    <View style={styles.flexOne}>
      <Text style={styles.code}>{task.entry.code} · slot {task.entry.slot}</Text>
      <Text style={styles.hint}>总 {task.total} · 完成 {task.completed} · 剩余 {task.remaining}</Text>
      <Text style={styles.hint}>当前板剩余 {task.currentBoardRemaining} · {taskStatusLabel(task.status)}</Text>
      {task.status === 'all-complete' ? <Text style={styles.reopen}>重新打开这个色号</Text> : null}
    </View>
  </Pressable>;
}

function taskStatusLabel(status: MakeColorTask['status']) {
  return status === 'not-started' ? '未开始' : status === 'in-progress' ? '进行中' : status === 'current-board-complete' ? '当前板完成' : '全部完成';
}
function taskFilterLabel(filter: MakePreferences['taskFilter']) { return filter === 'all' ? '全部' : filter === 'unfinished' ? '未完成' : filter === 'in-progress' ? '进行中' : '已完成'; }
function taskSortLabel(sort: MakePreferences['taskSort']) { return sort === 'current-order' ? '制作顺序' : sort === 'remaining' ? '剩余数量' : 'code'; }

const styles = StyleSheet.create({
  page: { gap: spacing.md },
  header: { gap: spacing.sm, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  flexOne: { flex: 1, minWidth: 220 },
  title: { color: colors.text, fontSize: 27, fontWeight: '800' },
  hint: { color: colors.mutedText, lineHeight: 20 },
  error: { color: '#B73636', lineHeight: 20 },
  message: { color: colors.primary, lineHeight: 20 },
  next: { color: '#B73636', fontWeight: '800', lineHeight: 20 },
  finished: { color: '#167542', fontWeight: '800', lineHeight: 20 },
  reopen: { color: colors.primary, fontWeight: '700', marginTop: 2 },
  summary: { padding: spacing.md, borderRadius: 16, backgroundColor: '#EEF4FF', borderWidth: 1, borderColor: '#B8D0FF', gap: 4 },
  summaryTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  resumeCard: { padding: spacing.md, borderRadius: 16, backgroundColor: '#FFF8DD', borderWidth: 1, borderColor: '#E8C75C', gap: spacing.sm },
  card: { padding: spacing.md, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: spacing.sm },
  cardTitle: { color: colors.text, fontSize: 18, fontWeight: '800' },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  boardList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  palette: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  paletteItem: { minWidth: 240, maxWidth: 360, flexGrow: 1, flexBasis: 260, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: '#F8FAFD' },
  paletteItemSelected: { borderColor: colors.primary, borderWidth: 2, backgroundColor: colors.primarySoft },
  swatch: { width: 36, height: 36, borderRadius: 9, borderWidth: 2, borderColor: '#25314A' },
  code: { color: colors.text, fontWeight: '800' },
  recommendation: { gap: 8, padding: 12, borderRadius: 12, backgroundColor: '#F1FAF5', borderWidth: 1, borderColor: '#9DD8B9' },
  inputRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  input: { minWidth: 130, minHeight: 48, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: '#FFFFFF', color: colors.text },
  selectedInfo: { gap: 4, padding: 12, borderRadius: 12, backgroundColor: '#F7F8FC' },
});
