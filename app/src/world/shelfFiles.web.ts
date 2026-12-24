/** A browser keeps no pictures: it draws them again. */
export const files = {
  there: false,
  names: (): string[] => [],
  read: async (_name: string): Promise<Uint8Array> => { throw new Error('No files here'); },
  write: async (_name: string, _bytes: Uint8Array): Promise<void> => undefined,
  trim(_most: number) {},
};
