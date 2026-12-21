import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PortableUpdateDto } from '@tcg-live/core';

export const projectRoot = process.env.TCG_PORTABLE_ROOT ||
  fileURLToPath(new URL('../../..', import.meta.url));
export const dataFile = (name: string) => path.join(projectRoot, 'data', name);

export interface PortableControls {
  status(): PortableUpdateDto;
  install(version: unknown): Promise<void>;
  quit(): void;
  restart(): void;
}
export let portableControls: PortableControls | null = null;
export function attachPortableControls(controls: PortableControls) { portableControls = controls; }
