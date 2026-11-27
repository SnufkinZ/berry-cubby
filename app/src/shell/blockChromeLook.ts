import { useContext, useMemo } from 'react';
import { packChrome } from '../blocks/packChrome';
import { PageSettings } from '../render/blocks/pageSettings';
import { useShell } from './ShellProvider';

export function useBlockChromeLook() {
  const { barPreference } = useShell();
  const { pack } = useContext(PageSettings);
  const art = useMemo(() => packChrome(pack), [pack]);
  const variant = art ? (__DEV__ && barPreference !== 'pack' ? barPreference : art.navBar) : 'smooth';
  return { pack, art, variant };
}
