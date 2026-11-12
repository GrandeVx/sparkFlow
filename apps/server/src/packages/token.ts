import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The Hugging Face token for gated packages, in `<DATA_DIR>/hf-token` (mode 0600). It is read by the installer only:
// never sent to the browser, never logged.
export type TokenStore = {
  get(): Promise<string | undefined>;
  set(token: string): Promise<void>;
  clear(): Promise<void>;
};

export function tokenStore(dataDir: string): TokenStore {
  const file = join(dataDir, 'hf-token');
  return {
    async get() {
      try {
        const token = (await readFile(file, 'utf8')).trim();
        return token === '' ? undefined : token;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw new Error(`Reading the Hugging Face token failed (${(error as NodeJS.ErrnoException).code ?? 'unknown error'})`, { cause: error });
      }
    },
    async set(token) {
      // Written whole under another name first, created anew with mode 0600 (not one a stopped write left behind).
      const part = `${file}.part`;
      await rm(part, { force: true });
      await writeFile(part, token, { mode: 0o600, flag: 'wx' });
      await rename(part, file);
    },
    clear: () => rm(file, { force: true }),
  };
}
