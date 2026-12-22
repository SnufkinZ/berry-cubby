export const pictureBytes = async (uri: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(uri)).arrayBuffer());

export function letGo(uri: string | undefined): void {
  if (uri?.startsWith('blob:')) URL.revokeObjectURL(uri);
}

export function sweepCopies(): void {}
