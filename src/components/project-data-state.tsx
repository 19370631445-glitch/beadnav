import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { colors, spacing } from '@/constants/theme';
import { PrimaryButton } from '@/components/ui/primary-button';

interface ProjectDataStateProps {
  kind: 'initializing' | 'loading' | 'error' | 'empty';
  message?: string | null;
  onRetry?: () => void;
}

/** 列表和首页共用的初始化、加载、错误与空状态。 */
export function ProjectDataState({ kind, message, onRetry }: ProjectDataStateProps) {
  if (kind === 'initializing' || kind === 'loading') {
    return <View style={styles.box}><ActivityIndicator color={colors.primary} /><Text style={styles.text}>{kind === 'initializing' ? '正在打开本地项目…' : '正在更新项目列表…'}</Text></View>;
  }
  if (kind === 'error') {
    return <View style={styles.box}><Text style={styles.title}>无法读取本地项目</Text><Text style={styles.text}>{message ?? '请稍后重试。'}</Text>{onRetry ? <PrimaryButton label="重试" onPress={onRetry} variant="secondary" /> : null}</View>;
  }
  return <View style={styles.box}><Text style={styles.title}>还没有项目</Text><Text style={styles.text}>{message ?? '从一个新项目开始，之后可在这里继续制作。'}</Text></View>;
}

const styles = StyleSheet.create({
  box: { marginTop: spacing.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 18, padding: spacing.lg, gap: spacing.sm, alignItems: 'flex-start' },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  text: { color: colors.mutedText, lineHeight: 21 },
});
