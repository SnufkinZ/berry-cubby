/** The speed test's part on the UI thread, and the standard test while it runs (docs/in_process/plan_feel.md §0). */
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { BackHandler, View } from 'react-native';
import { useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { Button, Card, Text } from '../design/components';
import { space } from '../design/tokens';
import { useT } from '../i18n';
import { countFrame, noFrames, speed, useSpeedOn, type Frames } from '../render/speed';
import { cancelStandard, runStandard, useStandard } from './speedRun';
import { useShell } from './ShellProvider';

let counting: SharedValue<Frames> | null = null;

export const uiFrames = (): Frames => counting?.get() ?? noFrames();

/** The frame after the next begins once the next one is through with drawing. */
function tellDrawn(done: (at: number) => void) {
  'worklet';
  requestAnimationFrame(() => {
    requestAnimationFrame(() => scheduleOnRN(done, performance.now()));
  });
}

export function SpeedWatch() {
  const on = useSpeedOn();
  const standard = useStandard();
  return (
    <>
      {on ? <Counter /> : null}
      {standard ? <Standard round={standard.round} rounds={standard.rounds} /> : null}
    </>
  );
}

function Counter() {
  const frames = useSharedValue<Frames>(noFrames());
  useEffect(() => {
    counting = frames;
    speed.drawWith((done) => scheduleOnUI(tellDrawn, done));
    return () => {
      counting = null;
      speed.drawWith(null);
    };
  }, [frames]);
  useFrameCallback(({ timeSincePreviousFrame }) => {
    if (timeSincePreviousFrame !== null) frames.set(countFrame(frames.get(), timeSincePreviousFrame));
  });
  return null;
}

/** Drives the app through the standard test and keeps other touches out of it. */
function Standard({ round, rounds }: { round: number; rounds: number }) {
  const t = useT();
  const shell = useShell();
  const router = useRouter();
  const latest = useRef(shell);
  useEffect(() => {
    latest.current = shell;
  }, [shell]);
  useEffect(() => {
    void runStandard({ shell: () => latest.current, router, uiFrames });
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      cancelStandard();
      return true;
    });
    return () => back.remove();
  }, [router]);
  return (
    <View testID="speed-standard" onStartShouldSetResponder={() => true}
      style={{ position: 'absolute', inset: 0, justifyContent: 'center', padding: space.l }}>
      <Card padding="m" gap="s">
        <Text>{t('shell.feel_auto_running', { round, rounds })}</Text>
        <Button size="small" tone="ghost" onPress={cancelStandard}>{t('shell.feel_auto_cancel')}</Button>
      </Card>
    </View>
  );
}
