/**
 * Root layout (docs/ui/design_navigation.md §1, §4.1): providers, the one
 * global page stack with her home at its bottom, and the shell's overlays above
 * it: her figure on other pages and the floating dialog.
 */
import { Stack } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppFonts } from '../design/fonts';
import { DesignProvider, useTheme } from '../design/theme';
import { I18nProvider, useDirection } from '../i18n';
import { MeasureHost } from '../view/MeasureHost';
import '../view/app';
import { CompanionBody, FloatingDialog } from '../shell/her';
import { MusicRecord } from '../shell/MusicRecord';
import { ScoreSheet } from '../shell/ScoreSheet';
import { ROUTE } from '../shell/routes';
import { OneHome } from '../shell/OneHomeGate';
import { RestoreGate, RestoreNotice } from '../shell/archive';
import { RecoveryNotice } from '../shell/dataSettings';
import { DemoBar } from '../demo/DemoBar';
import { ShellProvider } from '../shell/ShellProvider';
import { PageStack } from '../shell/pageTransition';
import { SpeedWatch } from '../shell/SpeedWatch';

/** Everything in the shell follows the reading direction (§5.9). */
function ShellRoot({ children }: { children: React.ReactNode }) {
  const direction = useDirection();
  // A native screen may be laid out short of the window's edge: what is left shows this, not the window's black.
  const backgroundColor = useTheme().semantic['surface-page'];
  return <View style={{ flex: 1, direction, backgroundColor }}>{children}</View>;
}

export default function RootLayout() {
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <DesignProvider>
          <OneHome>
            <RestoreGate>
            <ShellProvider>
              <ShellRoot>
                <PageStack>
                  <Stack screenOptions={{ headerShown: false }}>
                    {/* The one base (§5.2). Everything else lies above it and slides in. */}
                    <Stack.Screen name={ROUTE.home} options={{ animation: 'none' }} />
                    {/* The page below stays in view, and the sheet moves by itself (§5.5). */}
                    <Stack.Screen name={ROUTE.sheet} options={{ presentation: 'transparentModal', animation: 'none', gestureEnabled: false, contentStyle: { backgroundColor: 'transparent' } }} />
                    <Stack.Protected guard={__DEV__}>
                      <Stack.Screen name={ROUTE.dev} />
                    </Stack.Protected>
                  </Stack>
                </PageStack>
                <CompanionBody />
                <MusicRecord />
                <ScoreSheet />
                <FloatingDialog />
                <MeasureHost />
                <RecoveryNotice />
                <RestoreNotice />
                <DemoBar />
                <SpeedWatch />
              </ShellRoot>
            </ShellProvider>
            </RestoreGate>
          </OneHome>
        </DesignProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}
