import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DiscordTokenStatusDto } from '@tcg-live/core';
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
    const target = path.join(this.root, '.env.discord-token');
    const temp = target + '.' + randomUUID();
    try {
      writeFileSync(temp, value, { mode: 0o600, flag: 'wx' });
      renameSync(temp, target);
    } finally {
      rmSync(temp, { force: true });
    }
    return this.status();
  }
}
