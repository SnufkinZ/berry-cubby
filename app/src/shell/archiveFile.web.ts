/** The web downloads the archive and asks for it back through a file field. */
export async function saveArchive(name: string, text: string, kind = 'application/json'): Promise<boolean> {
  const url = URL.createObjectURL(new Blob([text], { type: kind }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** A browser gives no folder to keep. */
export const pickFolder = async (): Promise<{ uri: string } | null> => null;

export function openArchive(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const field = document.createElement('input');
    field.type = 'file';
    field.accept = '.json,application/json';
    field.onchange = () => {
      const file = field.files?.[0];
      if (file) file.text().then(resolve, reject);
      else resolve(null);
    };
    field.addEventListener('cancel', () => resolve(null));
    field.click();
  });
}
