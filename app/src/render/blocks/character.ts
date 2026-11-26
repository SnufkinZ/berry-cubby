import { art1, sheet } from '../../blocks/build';

// The platform's round, leaf-topped placeholder character, on the room grid.
export const roomCharacter = art1(
  sheet(21, 21, (x, y) => {
    if (y < 5 && x >= 10 && x + y <= 16 && x + y >= 13) return 'grass:mint';
    if ((x - 10) ** 2 + (y - 12) ** 2 > 64) return null;
    if ((y === 11 && (x === 7 || x === 13)) || (y === 15 && x >= 9 && x <= 11)) return 'paint:ink';
    if (y === 14 && (x === 5 || x === 15)) return 'paint:honey';
    return 'paint:rose';
  }),
);
