/** The web copies. */
export async function shareText(text: string): Promise<boolean> {
  await navigator.clipboard.writeText(text);
  return true;
}
