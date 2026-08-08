import { useCallback, useEffect, useState } from 'react';
import { Alert, Image, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { ProjectDataState } from '@/components/project-data-state';
import { colors, spacing } from '@/constants/theme';
import { toProjectErrorMessage, useProjects } from '@/features/projects/project-provider';
import type { PatternProject } from '@/types/pattern';
import { chooseImageFromLibrary, takeImageWithCamera } from '@/features/images/image-picker-service';
import { countPatternMap } from '@/features/pattern/pattern-map-service';

export default function ProjectDetailScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const projectData = useProjects();
  const project = projectData.projects.find((item) => item.id === id);

  if (projectData.status === 'initializing' || projectData.status === 'loading') return <AppScreen><ProjectDataState kind={projectData.status} /></AppScreen>;
  if (projectData.status === 'error') return <AppScreen><ProjectDataState kind="error" message={projectData.errorMessage} onRetry={() => void projectData.retry()} /></AppScreen>;
  if (!project) return <AppScreen><ProjectDataState kind="empty" message="这个项目不存在，可能已被删除。" /><PrimaryButton label="返回项目列表" onPress={() => router.replace('/projects')} style={styles.backButton} /></AppScreen>;

  // 仅在项目数据已就绪后挂载编辑内容，避免直接打开深链接时出现空名称。
  return <ProjectDetailContent key={project.id} project={project} />;
}

function ProjectDetailContent({ project }: { project: PatternProject }) {
  const router = useRouter();
  const { renameProject, updateProject, deleteProject, importProjectImage, removeProjectImage, isImageBusy, resolveProjectImageUri, releaseProjectImageUri, loadPatternMap } = useProjects();
  const [name, setName] = useState(project.name);
  const [boardRows, setBoardRows] = useState(String(project.boardRows));
  const [boardColumns, setBoardColumns] = useState(String(project.boardColumns));
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [displayUri, setDisplayUri] = useState<string | null>(null);
  const [annotationSummary, setAnnotationSummary] = useState<{ annotated: number; unannotated: number; paletteCount: number } | null>(null);

  useEffect(() => {
    let active = true; let uri: string | null = null;
    const resolve = async () => { if (!project.image) { setDisplayUri(null); return; } uri = await resolveProjectImageUri(project.image.storageKey); if (active) setDisplayUri(uri); };
    void resolve().catch(() => { if (active) setMessage('本地图片无法读取，请重新导入。'); });
    return () => { active = false; if (uri) releaseProjectImageUri(uri); };
  }, [project.image, resolveProjectImageUri, releaseProjectImageUri]);

  useEffect(() => {
    let active = true;
    const loadSummary = async () => {
      // 延后到异步任务中更新，避免项目切换时在 effect 同步级联渲染。
      await Promise.resolve();
      if (!project.gridCalibration) { if (active) setAnnotationSummary(null); return; }
      const map = await loadPatternMap(project);
      if (!active || !map) { if (active) setAnnotationSummary(null); return; }
      const counts = countPatternMap(map);
      setAnnotationSummary({ annotated: counts.annotated, unannotated: counts.unannotated, paletteCount: map.palette.length });
    };
    void loadSummary().catch(() => { if (active) setAnnotationSummary(null); });
    return () => { active = false; };
  }, [loadPatternMap, project]);

  // 自动提取页返回时详情页可能仍在导航栈内；焦点恢复时重新读一次持久化的 PatternMap 统计。
  useFocusEffect(useCallback(() => {
    let active = true;
    const refreshSummary = async () => {
      if (!project.gridCalibration) { if (active) setAnnotationSummary(null); return; }
      const map = await loadPatternMap(project);
      if (!active) return;
      if (!map) { setAnnotationSummary(null); return; }
      const counts = countPatternMap(map);
      setAnnotationSummary({ annotated: counts.annotated, unannotated: counts.unannotated, paletteCount: map.palette.length });
    };
    void refreshSummary().catch(() => { if (active) setAnnotationSummary(null); });
    return () => { active = false; };
  }, [loadPatternMap, project]));

  const saveName = async () => {
    if (!name.trim()) {
      setMessage('请输入项目名称。');
      return;
    }
    setIsSaving(true);
    setMessage(null);
    try {
      await renameProject(project.id, name);
      setMessage('项目名称已保存。');
    } catch (error) {
      setMessage(toProjectErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  const saveBoardSize = async () => {
    const nextRows = Number(boardRows);
    const nextColumns = Number(boardColumns);
    if (!Number.isInteger(nextRows) || nextRows <= 0 || !Number.isInteger(nextColumns) || nextColumns <= 0) {
      setMessage('实体板行数和列数必须是正整数。');
      return;
    }
    setIsSaving(true);
    setMessage(null);
    try {
      // PatternMap 独立于项目基础信息；只修改实体板尺寸不会清除已有标注。
      await updateProject(project.id, { boardRows: nextRows, boardColumns: nextColumns });
      setMessage('实体板尺寸已保存，现有色号标注未受影响。');
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
    finally { setIsSaving(false); }
  };

  const selectImage = async (source: 'library' | 'camera') => {
    setMessage(null);
    try {
      const image = source === 'library' ? await chooseImageFromLibrary() : await takeImageWithCamera();
      if (image) await importProjectImage(project.id, image);
    } catch (error) { setMessage(toProjectErrorMessage(error)); }
  };

  const requestImageSelection = (source: 'library' | 'camera') => {
    if (project.image && project.gridCalibration) {
      Alert.alert('替换图纸？', '替换图纸会清除当前校准和全部色号标注。新图纸保存成功前，不会删除旧标注。', [
        { text: '取消', style: 'cancel' },
        { text: '继续替换', style: 'destructive', onPress: () => void selectImage(source) },
      ]);
      return;
    }
    void selectImage(source);
  };

  const requestRemoveImage = () => Alert.alert('移除图纸', '仅移除本项目保存的本地图片，项目本身会保留。', [
    { text: '取消', style: 'cancel' }, { text: '移除', style: 'destructive', onPress: () => void removeProjectImage(project.id).catch((error) => setMessage(toProjectErrorMessage(error))) },
  ]);

  const confirmDelete = async () => {
    try {
      const deleted = await deleteProject(project.id);
      if (deleted) router.replace('/projects');
      else setMessage('项目已经不存在。');
    } catch (error) {
      setMessage(toProjectErrorMessage(error));
    }
  };

  const requestDelete = () => {
    Alert.alert('删除项目？', `“${project.name}”将从当前设备中删除。`, [
      { text: '取消', style: 'cancel' },
      { text: '继续', style: 'destructive', onPress: () => Alert.alert('再次确认删除', '此操作无法恢复，确定要删除吗？', [
        { text: '取消', style: 'cancel' },
        { text: '删除', style: 'destructive', onPress: () => void confirmDelete() },
      ]) },
    ]);
  };

  return (
    <AppScreen>
      <Text style={styles.title}>项目详情</Text>
      <Text style={styles.subtitle}>此阶段只管理项目基础信息，不包含图纸工作台。</Text>
      <View style={styles.card}>
        <Text style={styles.label}>项目名称</Text>
        <TextInput value={name} onChangeText={(value) => { setName(value); setMessage(null); }} style={styles.input} maxLength={40} />
        <PrimaryButton label={isSaving ? '正在保存…' : '保存名称'} onPress={() => void saveName()} disabled={isSaving} />
        {message ? <Text accessibilityRole="alert" style={styles.message}>{message}</Text> : null}
      </View>
      {annotationSummary?.paletteCount ? <PrimaryButton label="进入空板制作" onPress={() => router.push(`/project/${project.id}/make` as never)} /> : null}
      <View style={styles.card}>
        <Text style={styles.label}>图纸</Text>
        {project.image && displayUri ? <Image source={{ uri: displayUri }} resizeMode="contain" style={styles.preview} onError={() => setMessage('图片无法显示，请重新导入 PNG 或 JPEG。')} /> : <Text style={styles.detail}>尚未导入图纸</Text>}
        {project.image ? <Text style={styles.detail}>{project.image.source === 'camera' ? '拍摄' : '相册'} · {project.image.width} × {project.image.height} · {formatBytes(project.image.fileSize)}</Text> : null}
        <PrimaryButton label={isImageBusy ? '正在处理…' : project.image ? '从相册替换图纸' : '从相册导入图纸'} variant="secondary" onPress={() => requestImageSelection('library')} disabled={isImageBusy} />
        <PrimaryButton label="拍摄图纸" variant="secondary" onPress={() => requestImageSelection('camera')} disabled={isImageBusy} />
        {project.image ? <PrimaryButton label="移除图纸" variant="secondary" onPress={requestRemoveImage} disabled={isImageBusy} /> : null}
        {project.image ? <PrimaryButton label={project.gridCalibration ? '重新校准图纸网格' : '校准图纸网格'} variant="secondary" onPress={() => router.push(`/project/${project.id}/calibrate` as never)} /> : null}
        {project.image && project.gridCalibration ? <><PrimaryButton label="标注色号" variant="secondary" onPress={() => router.push(`/project/${project.id}/annotate` as never)} />{annotationSummary?.paletteCount ? <><PrimaryButton label="图例自动检测与 OCR" variant="secondary" onPress={() => router.push(`/project/${project.id}/legend` as never)} /><PrimaryButton label="基于图例自动提取" variant="secondary" onPress={() => router.push(`/project/${project.id}/extract` as never)} /></> : null}<PrimaryButton label="开始拼豆" onPress={() => router.push(`/project/${project.id}/workbench` as never)} />{annotationSummary ? <Text style={styles.detail}>已标注 {annotationSummary.annotated} 格 · 未标注 {annotationSummary.unannotated} 格 · 色号 {annotationSummary.paletteCount} 个</Text> : <Text style={styles.detail}>尚未创建色号标注；可先进入“标注色号”。</Text>}</> : <Text style={styles.detail}>完成图纸校准后，即可进入色号标注和拼豆工作台。</Text>}
      </View>
      <View style={styles.card}>
        <Text style={styles.label}>当前基础状态</Text>
        <Text style={styles.detail}>图纸总行列数与实体板尺寸相互独立；修改实体板不会清空标注。</Text>
        <View style={styles.boardRow}><TextInput value={boardRows} onChangeText={setBoardRows} keyboardType="number-pad" style={styles.boardInput} /><Text style={styles.detail}>×</Text><TextInput value={boardColumns} onChangeText={setBoardColumns} keyboardType="number-pad" style={styles.boardInput} /></View>
        <View style={styles.boardPresets}><PrimaryButton label="52 × 52" variant="secondary" onPress={() => { setBoardRows('52'); setBoardColumns('52'); }} /><PrimaryButton label="104 × 104" variant="secondary" onPress={() => { setBoardRows('104'); setBoardColumns('104'); }} /><PrimaryButton label={isSaving ? '正在保存…' : '保存实体板尺寸'} variant="secondary" onPress={() => void saveBoardSize()} disabled={isSaving} /></View>
        {project.gridCalibration ? <Text style={styles.detail}>已校准：{project.gridCalibration.rows} 行 × {project.gridCalibration.columns} 列</Text> : null}
        <Text style={styles.detail}>最近更新：{new Date(project.updatedAt).toLocaleString('zh-CN')}</Text>
      </View>
      <View style={styles.deleteArea}>
        <Text style={styles.deleteHint}>删除后无法恢复本地项目数据。</Text>
        <PrimaryButton label="删除这个项目" variant="danger" onPress={requestDelete} />
      </View>
    </AppScreen>
  );
}

function formatBytes(size: number): string { return `${(size / 1024 / 1024).toFixed(size >= 1024 * 1024 ? 1 : 2)} MB`; }

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 28, fontWeight: '800' },
  subtitle: { color: colors.mutedText, marginTop: spacing.sm, lineHeight: 21 },
  card: { marginTop: spacing.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 18, padding: spacing.md, gap: spacing.sm },
  label: { color: colors.text, fontWeight: '800', fontSize: 16 },
  input: { minHeight: 52, borderRadius: 14, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, color: colors.text, fontSize: 16 },
  message: { color: colors.mutedText, lineHeight: 20 },
  detail: { color: colors.mutedText, lineHeight: 21 },
  preview: { width: '100%', height: 240, borderRadius: 12, backgroundColor: '#F3F6FA' },
  boardRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  boardInput: { width: 88, minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.sm, color: colors.text, fontSize: 16 },
  boardPresets: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  deleteArea: { marginTop: spacing.xl, gap: spacing.sm },
  deleteHint: { color: colors.mutedText, lineHeight: 20 },
  backButton: { marginTop: spacing.md },
});
