/**
 * Root layout (docs/ui/design_navigation.md §1, §4.1): providers, the one
 * global page stack, and the shell's overlays above it — the dock, her
 * peeking figure and the floating dialog.
 */
import { Stack } from 'expo-router';
import { Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { useAppFonts } from '../design/fonts';
import { DesignProvider, useTheme } from '../design/theme';
import { I18nProvider, useDirection } from '../i18n';
import { MeasureHost } from '../view/MeasureHost';
import '../view/app';
import { Dock } from '../shell/chrome';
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
                    <Stack.Screen
                      name={ROUTE.root}
                      // A base switch cross-fades; a room reached by a jump slides in like any push (§5.2).
                      options={({ route }) => ({ animation: (route.params as { _go?: string } | undefined)?._go ? 'default' : 'fade' })}
                    />
                    <Stack.Screen
                      name={ROUTE.sheet}
                      options={{ presentation: Platform.OS === 'web' ? 'modal' : 'formSheet', sheetGrabberVisible: true }}
                    />
                    <Stack.Screen name={ROUTE.chat} options={{ animation: 'fade' }} />
                    <Stack.Protected guard={__DEV__}>
                      <Stack.Screen name={ROUTE.dev} />
                    </Stack.Protected>
                  </Stack>
                </PageStack>
                <CompanionBody />
                <Dock />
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
