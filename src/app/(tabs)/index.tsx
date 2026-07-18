import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { ProjectCard } from '@/components/project-card';
import { ProjectDataState } from '@/components/project-data-state';
import { colors, spacing } from '@/constants/theme';
import { getMostRecentProject } from '@/features/projects/project-list';
import { useProjects } from '@/features/projects/project-provider';

export default function HomeScreen() {
  const router = useRouter();
  const { status, projects, errorMessage, retry } = useProjects();
  const recentProject = getMostRecentProject(projects);

  return (
    <AppScreen>
      <View style={styles.hero}>
        <Text style={styles.eyebrow}>BeadNav · 拼豆导航器</Text>
        <Text style={styles.title}>每一颗，都能找到位置。</Text>
        <Text style={styles.subtitle}>先从本地项目开始管理；图纸导入和网格校准将在后续阶段加入。</Text>
      </View>
      <PrimaryButton label="新建拼豆项目" onPress={() => router.push('/new-project')} />
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>继续最近项目</Text>
        {status === 'initializing' || status === 'loading' ? <ProjectDataState kind={status} /> : null}
        {status === 'error' ? <ProjectDataState kind="error" message={errorMessage} onRetry={() => void retry()} /> : null}
        {status === 'ready' && !recentProject ? <ProjectDataState kind="empty" /> : null}
        {status === 'ready' && recentProject ? <>
          <ProjectCard project={recentProject} onPress={() => router.push(`/project/${recentProject.id}` as never)} />
          <PrimaryButton label="继续查看项目" variant="secondary" onPress={() => router.push(`/project/${recentProject.id}` as never)} />
        </> : null}
      </View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  hero: { paddingTop: spacing.sm, paddingBottom: spacing.lg, gap: spacing.sm },
  eyebrow: { color: colors.primary, fontWeight: '700', fontSize: 14 },
  title: { color: colors.text, fontSize: 29, lineHeight: 38, fontWeight: '800' },
  subtitle: { color: colors.mutedText, fontSize: 15, lineHeight: 23 },
  section: { marginTop: spacing.xl, gap: spacing.md },
  sectionTitle: { color: colors.text, fontSize: 19, fontWeight: '800' },
});
