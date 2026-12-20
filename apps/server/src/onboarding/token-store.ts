import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { DiscordTokenStatusDto } from '@tcg-live/core';
import { PrivateFileError, writePrivateFile } from '../../../../scripts/private-files.mjs';
import { HttpError } from '../admin/http/respond.js';

export function configuredToken(root: string, fallback: string | null): string | null {
  try {
    return readFileSync(path.join(root, '.env.discord-token'), 'utf8').trim() || null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

export class DiscordTokenStore {
  constructor(private readonly root: string, private readonly active: string | null) {}

  status(): DiscordTokenStatusDto {
    const saved = configuredToken(this.root, this.active);
    const preview = !saved ? null : saved.length < 16 ? '••••••' :
      saved.slice(0, 4) + '••••••' + saved.slice(-4);
    return { preview, restartRequired: saved !== this.active };
  }

  save(value: unknown): DiscordTokenStatusDto {
    if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{16,256}$/.test(value) || value.trim() !== value)
      throw new HttpError(400, 'bad_request', 'Enter a bot token without spaces or the Bot prefix.');
    try { writePrivateFile(path.join(this.root, '.env.discord-token'), value); }
    catch (error) {
      if (error instanceof PrivateFileError) throw new HttpError(503, 'unavailable', error.message);
      throw error;
    }
    return this.status();
  }
}
