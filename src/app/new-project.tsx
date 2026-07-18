import { useState } from 'react';
import { Image, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { colors, spacing } from '@/constants/theme';
import { useProjects, toProjectErrorMessage } from '@/features/projects/project-provider';
import { chooseImageFromLibrary, takeImageWithCamera } from '@/features/images/image-picker-service';
import type { ImageSourceInput } from '@/storage/project-image-storage';

export default function NewProjectScreen() {
  const router = useRouter();
  const { createProject, isCreating } = useProjects();
  const [name, setName] = useState('');
  const [boardRows, setBoardRows] = useState('52');
  const [boardColumns, setBoardColumns] = useState('52');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [imageSource, setImageSource] = useState<ImageSourceInput | null>(null);
  const [isPickingImage, setIsPickingImage] = useState(false);

  const submit = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMessage('请输入项目名称。');
      return;
    }
    const rows = Number(boardRows);
    const columns = Number(boardColumns);
    if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1) {
      setErrorMessage('拼豆板尺寸必须是正整数。');
      return;
    }
    setErrorMessage(null);
    try {
      const project = await createProject({ name: trimmedName, boardRows: rows, boardColumns: columns }, imageSource);
      router.replace(`/project/${project.id}` as never);
    } catch (error) {
      setErrorMessage(toProjectErrorMessage(error));
    }
  };

  const chooseImage = async (kind: 'library' | 'camera') => {
    setIsPickingImage(true); setErrorMessage(null);
    try { const selected = kind === 'library' ? await chooseImageFromLibrary() : await takeImageWithCamera(); if (selected) setImageSource(selected); }
    catch (error) { setErrorMessage(toProjectErrorMessage(error)); }
    finally { setIsPickingImage(false); }
  };

  return (
    <AppScreen>
      <Text style={styles.heading}>先建立一个项目</Text>
      <Text style={styles.description}>图纸可选；导入后仅保存于当前设备，不会上传到服务器。</Text>
      <Text style={styles.label}>项目名称</Text>
      <TextInput
        value={name}
        onChangeText={(value) => { setName(value); setErrorMessage(null); }}
        style={styles.input}
        placeholder="例如：夏日小屋"
        placeholderTextColor={colors.mutedText}
        maxLength={40}
        autoFocus
      />
      <Text style={styles.label}>默认拼豆板尺寸</Text>
      <View style={styles.sizeRow}>
        <TextInput value={boardRows} onChangeText={setBoardRows} style={[styles.input, styles.sizeInput]} keyboardType="number-pad" maxLength={3} />
        <Text style={styles.times}>×</Text>
        <TextInput value={boardColumns} onChangeText={setBoardColumns} style={[styles.input, styles.sizeInput]} keyboardType="number-pad" maxLength={3} />
      </View>
      <View style={styles.imageActions}>
        <PrimaryButton label="52 × 52" variant="secondary" onPress={() => { setBoardRows('52'); setBoardColumns('52'); }} />
        <PrimaryButton label="104 × 104" variant="secondary" onPress={() => { setBoardRows('104'); setBoardColumns('104'); }} />
      </View>
      <Text style={styles.label}>拼豆图纸（可选）</Text>
      {imageSource ? <View style={styles.imageCard}>
        <Image source={{ uri: imageSource.uri }} resizeMode="contain" style={styles.preview} onError={() => setErrorMessage('图片无法预览，请选择 PNG 或 JPEG。')} />
        <Text style={styles.imageMeta}>{imageSource.fileName ?? '未命名图片'} · {imageSource.width} × {imageSource.height}</Text>
      </View> : <Text style={styles.imageHint}>可从相册选择，或现在拍摄一张图纸。</Text>}
      <View style={styles.imageActions}>
        <PrimaryButton label={isPickingImage ? '正在打开…' : imageSource ? '重新选择图纸' : '从相册选择'} variant="secondary" onPress={() => void chooseImage('library')} disabled={isPickingImage || isCreating} />
        <PrimaryButton label="拍摄图纸" variant="secondary" onPress={() => void chooseImage('camera')} disabled={isPickingImage || isCreating} />
      </View>
      {errorMessage ? <Text accessibilityRole="alert" style={styles.error}>{errorMessage}</Text> : null}
      <View style={styles.infoCard}>
        <Text style={styles.infoTitle}>接下来的流程</Text>
        <Text style={styles.infoText}>导入图纸 → 校准网格 → 管理色号 → 按板块制作</Text>
      </View>
      <PrimaryButton label={isCreating ? '正在创建…' : '创建项目'} onPress={() => void submit()} disabled={isCreating} />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colors.text, fontSize: 26, fontWeight: '800' },
  description: { color: colors.mutedText, marginTop: spacing.sm, lineHeight: 22 },
  label: { color: colors.text, fontWeight: '700', marginTop: spacing.xl, marginBottom: spacing.sm },
  input: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 14, minHeight: 52, paddingHorizontal: spacing.md, color: colors.text, fontSize: 16 },
  sizeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sizeInput: { flex: 1, textAlign: 'center' },
  times: { color: colors.mutedText, fontSize: 22, fontWeight: '700' },
  error: { color: '#B73636', marginTop: spacing.sm, fontWeight: '600' },
  imageHint: { color: colors.mutedText, lineHeight: 20 },
  imageActions: { gap: spacing.sm, marginTop: spacing.sm },
  imageCard: { borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: spacing.sm, backgroundColor: colors.surface, gap: spacing.sm },
  preview: { width: '100%', height: 180, backgroundColor: '#F3F6FA', borderRadius: 12 },
  imageMeta: { color: colors.mutedText, fontSize: 13 },
  infoCard: { backgroundColor: colors.primarySoft, borderRadius: 16, padding: spacing.md, gap: 6, marginVertical: spacing.xl },
  infoTitle: { color: colors.primary, fontWeight: '800' },
  infoText: { color: colors.mutedText, lineHeight: 20 },
});
