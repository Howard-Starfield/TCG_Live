export class PrivateFileError extends Error {}
export function privateFiles(root: string): string[];
export function writePrivateFile(file: string, content: string | Uint8Array, options?: { exclusive?: boolean }): void;
export function assertPrivateFilesReadable(files: readonly string[]): void;
export function protectPrivateFiles(files: readonly string[]): void;
