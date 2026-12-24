import { useContext, useMemo } from 'react';
import { packChrome } from '../blocks/packChrome';
import { PageSettings } from '../render/blocks/pageSettings';

export function useBlockChromeLook() {
  const { pack } = useContext(PageSettings);
  const art = useMemo(() => packChrome(pack), [pack]);
  const variant = art ? art.navBar : 'smooth';
  return { pack, art, variant };
}
