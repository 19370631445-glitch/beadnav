import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { colors } from '@/constants/theme';
import { ProjectProvider } from '@/features/projects/project-provider';

export default function RootLayout() {
  return (
    <ProjectProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="new-project" options={{ title: '新建拼豆项目', presentation: 'modal' }} />
        <Stack.Screen name="project/[id]" options={{ title: '项目详情' }} />
        <Stack.Screen name="project/[id]/annotate" options={{ title: '标注色号' }} />
      </Stack>
    </ProjectProvider>
  );
}
