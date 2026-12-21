import { Share } from 'react-native';

/** Hands the text to the system's share sheet, which also copies. True when it was copied here instead. */
export async function shareText(text: string): Promise<boolean> {
  await Share.share({ message: text });
  return false;
}
