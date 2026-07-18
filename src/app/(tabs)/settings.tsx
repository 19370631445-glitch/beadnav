import { StyleSheet, Text, View } from 'react-native';
import { AppScreen } from '@/components/ui/app-screen';
import { colors, spacing } from '@/constants/theme';

const settings = [
  ['数据保存', 'Web 版保存在浏览器本地；Android 和 iOS 将保存在设备 SQLite 数据库。'],
  ['默认拼豆板', '新建项目默认使用 29 × 29 格，可在创建时修改。'],
  ['隐私', '当前不会请求相册或相机权限，也不会上传任何图片或项目数据。'],
];

export default function SettingsScreen() {
  return (
    <AppScreen>
      <Text style={styles.title}>设置</Text>
      <Text style={styles.subtitle}>应用级选项会在后续阶段逐步开放。</Text>
      <View style={styles.list}>{settings.map(([title, detail]) => <View key={title} style={styles.item}><Text style={styles.itemTitle}>{title}</Text><Text style={styles.itemDetail}>{detail}</Text></View>)}</View>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 28, fontWeight: '800' },
  subtitle: { color: colors.mutedText, marginTop: 6 },
  list: { marginTop: spacing.lg, gap: spacing.sm },
  item: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: spacing.md, gap: 5 },
  itemTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  itemDetail: { color: colors.mutedText, fontSize: 14, lineHeight: 20 },
});
