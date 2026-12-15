import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ScreenHeader } from '@/components/ScreenHeader';
import { colors } from '@/lib/theme';
import { settingsStyles as styles } from './settingsStyles';

export function SettingsDetailScreen({ title, subtitle, children, busy = false, busyLabel = 'Working…' }: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  busy?: boolean;
  busyLabel?: string;
}) {
  return (
    <View style={styles.safe}>
      <ScreenHeader title={title} subtitle={subtitle} onBack={() => router.back()} />
      {busy ? (
        <View style={styles.busyWrap}><ActivityIndicator size="large" color={colors.accent} /><Text style={styles.busyText}>{busyLabel}</Text></View>
      ) : (
        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} showsVerticalScrollIndicator={false}>
          {children}
        </ScrollView>
      )}
    </View>
  );
}
