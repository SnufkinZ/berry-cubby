import { StatusBar } from 'expo-status-bar';

import { useAppFonts } from './src/design/fonts';
import { DesignProvider } from './src/design/theme';
import { Gallery } from './src/dev/Gallery';
import { I18nProvider } from './src/i18n';

// Until the navigation shell exists, the app opens the development component gallery.
export default function App() {
  const fontsReady = useAppFonts();
  if (!fontsReady) return null;
  return (
    <I18nProvider>
      <DesignProvider>
        <Gallery />
        <StatusBar style="dark" />
      </DesignProvider>
    </I18nProvider>
  );
}
