import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '@/constants/theme';
import { getCompletionPercent } from '@/features/projects/project-summary';
import type { PatternProject } from '@/types/pattern';

interface ProjectCardProps {
  project: PatternProject;
  onPress?: () => void;
}

export function ProjectCard({ project, onPress }: ProjectCardProps) {
  const completion = getCompletionPercent(project);
  const gridDetail = project.rows && project.columns ? `${project.rows} × ${project.columns} 格` : '尚未导入图纸';
  const content = (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={styles.preview}><Text style={styles.previewText}>拼</Text></View>
        <View style={styles.titleBlock}>
          <Text style={styles.name}>{project.name}</Text>
          <Text style={styles.meta}>{gridDetail} · 板块 {project.boardRows} × {project.boardColumns}</Text>
        </View>
        <Text style={styles.percent}>{completion}%</Text>
      </View>
      <View style={styles.track}><View style={[styles.progress, { width: `${completion}%` }]} /></View>
      <Text style={styles.detail}>{project.image ? '有图纸 · ' : ''}创建于 {formatDate(project.createdAt)} · 最近更新 {formatDate(project.updatedAt)}</Text>
    </View>
  );

  if (!onPress) return content;
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>{content}</Pressable>;
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '未知时间' : date.toLocaleDateString('zh-CN');
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 18, padding: spacing.md, borderWidth: 1, borderColor: colors.border, gap: spacing.sm },
  pressed: { opacity: 0.8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  preview: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  previewText: { fontSize: 17, fontWeight: '800', color: colors.primary },
  titleBlock: { flex: 1, gap: 3 },
  name: { fontSize: 16, fontWeight: '700', color: colors.text },
  meta: { fontSize: 13, color: colors.mutedText },
  percent: { color: colors.success, fontWeight: '800', fontSize: 15 },
  track: { height: 7, backgroundColor: '#EEF0F5', borderRadius: 99, overflow: 'hidden' },
  progress: { height: '100%', backgroundColor: colors.success, borderRadius: 99 },
  detail: { color: colors.mutedText, fontSize: 13 },
});
