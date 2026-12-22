/**
 * The bundled icon set (docs/ui/design_navigation.md §4.2, §5.4): simple line
 * icons on a 24 grid. Dock entries and chrome pick icons by name from here.
 */
import Svg, { Circle, Path } from 'react-native-svg';

const ICONS = {
  sun: (
    <>
      <Circle cx={12} cy={12} r={4} />
      <Path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
    </>
  ),
  home: <Path d="M3.5 11 12 4l8.5 7M6 9.5V20h4.5v-5h3v5H18V9.5" />,
  heart: <Path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" />,
  chat: <Path d="M4 5.5h16v10.5H9l-4 3.5v-3.5H4zM8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01" />,
  check: <Path d="M4.5 4.5h15v15h-15zM8 12l3 3 5-6" />,
  person: (
    <>
      <Circle cx={12} cy={8.5} r={3.5} />
      <Path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6" />
    </>
  ),
  pin: <Path d="m8 3 9 3-2 2-1 5 1 3-5-1-3 5 1-6-4-2 3-2 3-5z" />,
  back: <Path d="M15 5l-7 7 7 7" />,
  close: <Path d="M6 6l12 12M18 6L6 18" />,
  mic: (
    <>
      <Path d="M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z" />
      <Path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
    </>
  ),
  image: (
    <>
      <Path d="M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5" />
      <Circle cx={15} cy={9.5} r={1.5} />
    </>
  ),
  send: <Path d="M4 12l16-7-6 15-2.5-6.5z" />,
  expand: <Path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />,
} as const;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

export function Icon({ name, size = 24, color, mirrored = false }: { name: IconName; size?: number; color: string; mirrored?: boolean }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={mirrored ? { transform: [{ scaleX: -1 }] } : undefined}
    >
      {ICONS[name]}
    </Svg>
  );
}
