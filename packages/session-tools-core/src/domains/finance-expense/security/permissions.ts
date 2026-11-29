import { chmodSync } from 'node:fs';

export type PrivateDirectoryStatus = 'applied' | 'skipped';

export function ensurePrivateDirectory(directoryPath: string): PrivateDirectoryStatus {
  if (process.platform === 'win32') {
    return 'skipped';
  }
  try {
    chmodSync(directoryPath, 0o700);
    return 'applied';
  } catch {
    return 'skipped';
  }
}
