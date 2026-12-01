export interface R2Folder { name: string; prefix: string }
export interface R2File { name: string; key: string; size: number; updatedAt: string | null }
export interface R2BrowserPage {
  bucket: string;
  prefix: string;
  folders: R2Folder[];
  files: R2File[];
  nextCursor: string | null;
}
export type R2Space = 'knowledge' | 'heritage';

