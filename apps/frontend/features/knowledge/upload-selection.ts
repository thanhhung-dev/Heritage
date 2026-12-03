/** Keep the selected directory's root and every subdirectory in the R2 key. */
export function uploadLocation(file: Pick<File, 'name' | 'webkitRelativePath'>, destination: string, relativePath = file.webkitRelativePath || file.name) {
  const parts = relativePath.split('/');
  if (!parts.length || parts.at(-1) !== file.name || parts.some(part => !part || part === '.' || part === '..'
      || part !== part.trim() || part !== part.normalize('NFC') || /[\\%?#":*<>|\p{Cc}\p{Cf}\p{Cs}]/u.test(part)
      || new TextEncoder().encode(part).length > 255)) {
    throw new Error('Use folder names without path, control characters or surrounding spaces.');
  }
  const folder = destination + parts.slice(0, -1).map(part => part + '/').join('');
  if ((destination && (!destination.endsWith('/') || destination.startsWith('/')))
      || /[\\\p{Cc}]/u.test(destination) || (destination && destination.slice(0, -1).split('/').some(part => !part || part === '.' || part === '..'))
      || new TextEncoder().encode(folder + file.name).length > 1024) {
    throw new Error('The destination path is invalid or exceeds the R2 key limit (1,024 bytes).');
  }
  return { folder, relativePath };
}

export interface SelectedUpload { file: File; relativePath: string }
interface DropEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  file: (success: (file: File) => void, failure: (error: DOMException) => void) => void;
  createReader: () => { readEntries: (success: (entries: DropEntry[]) => void, failure: (error: DOMException) => void) => void };
}

/** Capture entries synchronously: browsers protect DataTransfer after the drop event. */
export function readDroppedUploads(data: DataTransfer): Promise<{ files: SelectedUpload[]; emptyFolders: number }> {
  const entries = Array.from(data.items).filter(item => item.kind === 'file').map(item => ({
    entry: item.webkitGetAsEntry?.() as DropEntry | null, file: item.getAsFile(),
  }));
  const fallback = Array.from(data.files);
  return (async () => {
    const files: SelectedUpload[] = []; let emptyFolders = 0;
    async function visit(entry: DropEntry, parent: string): Promise<void> {
      const relativePath = parent + entry.name;
      if (entry.isFile) {
        const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
        files.push({ file, relativePath });
      } else if (entry.isDirectory) {
        const reader = entry.createReader(); let count = 0;
        // Chromium returns directory entries in batches, often only 100 at a time.
        for (;;) {
          const children = await new Promise<DropEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
          if (!children.length) break;
          count += children.length;
          for (const child of children) await visit(child, relativePath + '/');
        }
        if (!count) emptyFolders += 1;
      }
    }
    if (!entries.length) for (const file of fallback) files.push({ file, relativePath: file.webkitRelativePath || file.name });
    for (const { entry, file } of entries) {
      if (entry) await visit(entry, '');
      else if (file) files.push({ file, relativePath: file.webkitRelativePath || file.name });
    }
    return { files, emptyFolders };
  })();
}
