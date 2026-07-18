import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { AppScreen } from '@/components/ui/app-screen';
import { PrimaryButton } from '@/components/ui/primary-button';
import { ProjectCard } from '@/components/project-card';
import { ProjectDataState } from '@/components/project-data-state';
import { colors, spacing } from '@/constants/theme';
import { useProjects } from '@/features/projects/project-provider';

export default function ProjectsScreen() {
  const router = useRouter();
  const { status, projects, errorMessage, retry } = useProjects();

  return (
    <AppScreen>
      <Text style={styles.title}>我的项目</Text>
      <Text style={styles.subtitle}>所有项目只保存在当前设备。列表按最近更新排序。</Text>
      {status === 'initializing' || status === 'loading' ? <ProjectDataState kind={status} /> : null}
      {status === 'error' ? <ProjectDataState kind="error" message={errorMessage} onRetry={() => void retry()} /> : null}
      {status === 'ready' && projects.length === 0 ? <>
        <ProjectDataState kind="empty" message="创建一个项目后，它会显示在这里。" />
        <PrimaryButton label="新建拼豆项目" onPress={() => router.push('/new-project')} style={styles.createButton} />
      </> : null}
      {status === 'ready' && projects.length > 0 ? <View style={styles.list}>
        {projects.map((project) => <ProjectCard key={project.id} project={project} onPress={() => router.push(`/project/${project.id}` as never)} />)}
      </View> : null}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 28, fontWeight: '800' },
  subtitle: { color: colors.mutedText, marginTop: 6, lineHeight: 21 },
  list: { marginTop: spacing.lg, gap: spacing.md },
  createButton: { marginTop: spacing.md },
});
