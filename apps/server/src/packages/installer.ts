import type { LtxModels, PackageView } from '@spark-flow/core';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { mkdir, readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { defaultActive, fileName, modelPackages, type ModelPackage, type PackageFile } from './catalogue';
import { checkListed, downloadFile, type Hub } from './hf';
import type { TokenStore } from './token';

export type PackageResult = { status: ContentfulStatusCode; body: { package: PackageView } | { error: string } };

export type Packages = {
  list(): Promise<PackageView[]>;
  // Starts the download in the background (202); one install at a time.
  install(id: string): Promise<PackageResult>;
  // Stops the install; what it downloaded stays for the next one to resume.
  cancel(id: string): Promise<PackageResult>;
  // Deletes the package's folder. Refused for the active variant, while its engine is up, and for one installed by hand.
  remove(id: string): Promise<PackageResult>;
  // Makes it the variant its family's engine runs on. Refused while the engine is up.
  activate(id: string): Promise<PackageResult>;
  // The loader's files of the family's active variant, as ComfyUI names them; undefined for a family we do not know.
  models(family: string): Promise<LtxModels | undefined>;
  // At start: writes the extra model paths file for LTX-2.5's ComfyUI, and removes unfinished downloads of packages no
  // longer offered (the others resume). Installs wait for it.
  prepare(): Promise<void>;
};

type Options = {
  // `<DATA_DIR>/models`, absolute: a package of ours is in `<modelsDir>/<id>/<kind>/<file>`.
  modelsDir: string;
  hub: Hub;
  tokens: TokenStore;
  // Why the family's engine must not have its files changed now (it is loaded, or loading), or null.
  engineBusy(family: string): Promise<string | null>;
  freeBytes?(dir: string): Promise<number>;
  catalogue?: readonly ModelPackage[];
};

// Room kept free beside a download, for Studio's renders and our own files.
export const spareBytes = 20 * 1024 ** 3;
const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const activeSchema = z.record(z.string(), z.string());
const sizeOf = (file: string) => stat(file).then((one) => one.size, () => 0);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const diskFree = async (dir: string) => {
  const fs = await statfs(dir);
  return fs.bavail * fs.bsize;
};

export function createPackages({ modelsDir, hub, tokens, engineBusy, freeBytes = diskFree, catalogue = modelPackages }: Options): Packages {
  const activeFile = join(modelsDir, 'active.json');
  const failures = new Map<string, string>();
  let current: { id: string; controller: AbortController; task: Promise<void> } | undefined;

  const find = (id: string) => catalogue.find((one) => one.id === id);
  const dirOf = (pkg: ModelPackage) => pkg.installedAt ?? join(modelsDir, pkg.id);
  const pathOf = (pkg: ModelPackage, file: PackageFile) => join(dirOf(pkg), file.kind, fileName(file));
  const partOf = (pkg: ModelPackage, file: PackageFile) => join(dirOf(pkg), file.kind, `.${fileName(file)}.part`);
  // Ours are found through our extra model paths file, whose root is `modelsDir`; one installed by hand through
  // ComfyUI's own, by its bare name.
  const comfyName = (pkg: ModelPackage, file: PackageFile) => (pkg.installedAt === undefined ? `${pkg.id}/${file.kind}/${fileName(file)}` : fileName(file));
  // A file has its final name only once its size and sha256 were checked.
  const present = async (pkg: ModelPackage, file: PackageFile) => (await sizeOf(pathOf(pkg, file))) === file.size;
  const installed = async (pkg: ModelPackage) => (await Promise.all(pkg.files.map((file) => present(pkg, file)))).every(Boolean);
  const done = async (pkg: ModelPackage) =>
    (await Promise.all(pkg.files.map(async (file) => ((await present(pkg, file)) ? file.size : Math.min(file.size, await sizeOf(partOf(pkg, file))))))).reduce((a, b) => a + b, 0);

  // The active variant of each family; a missing or unreadable file is no choice made (the defaults).
  async function actives(): Promise<Record<string, string>> {
    try {
      const read = activeSchema.safeParse(JSON.parse(await readFile(activeFile, 'utf8')));
      if (!read.success) console.error(`[packages] ${activeFile} is not a map of families to packages; using the defaults`);
      return { ...defaultActive, ...read.data };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`[packages] reading ${activeFile} failed; using the defaults:`, message(error));
      return { ...defaultActive };
    }
  }

  // Install's checks, deletes and activations run one at a time: none sees the folders or the choice half changed.
  let queue: Promise<unknown> = Promise.resolve();
  const locked = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task);
    queue = next.catch(() => undefined);
    return next;
  };
  // Set by prepare: an install waits until it has run.
  let prepared: Promise<void> = Promise.resolve();

  async function view(pkg: ModelPackage): Promise<PackageView> {
    const total = pkg.files.reduce((sum, file) => sum + file.size, 0);
    const [isInstalled, bytes, active] = await Promise.all([installed(pkg), done(pkg), actives()]);
    const installing = current?.id === pkg.id;
    const error = failures.get(pkg.id);
    const state = installing ? 'installing' : isInstalled ? 'installed' : error !== undefined ? 'failed' : 'not-installed';
    return {
      id: pkg.id,
      label: pkg.label,
      family: pkg.family,
      variant: pkg.variant,
      state,
      sizeBytes: total,
      ...(state !== 'installed' && (installing || bytes > 0) ? { downloaded: { done: bytes, total } } : {}),
      ...(state === 'failed' && error !== undefined ? { error } : {}),
      needsToken: pkg.needsToken,
      licence: pkg.licence,
      repo: pkg.repo,
      active: active[pkg.family] === pkg.id,
    };
  }

  const ok = async (pkg: ModelPackage, status: ContentfulStatusCode = 202): Promise<PackageResult> => ({ status, body: { package: await view(pkg) } });
  const refuse = (status: ContentfulStatusCode, error: string): PackageResult => ({ status, body: { error } });

  async function run(pkg: ModelPackage, token: string | undefined, signal: AbortSignal): Promise<void> {
    const started = Date.now();
    await Promise.all(pkg.files.map((file) => mkdir(join(dirOf(pkg), file.kind), { recursive: true })));
    const repos = [...new Set(pkg.files.map((file) => `${file.repo}@${file.revision}`))];
    for (const repo of repos) await checkListed(hub, pkg.files.filter((file) => `${file.repo}@${file.revision}` === repo), token, signal);
    for (const file of pkg.files) {
      if (await present(pkg, file)) continue;
      console.info(`[packages] ${pkg.id}: downloading ${file.repo}/${file.path}`);
      await downloadFile(hub, file, { dest: pathOf(pkg, file), part: partOf(pkg, file) }, token, signal);
    }
    console.info(`[packages] ${pkg.id} installed in ${Math.round((Date.now() - started) / 1000)} s`);
  }

  // Unfinished downloads of a package still in the catalogue stay, for its next install to resume (the size and
  // sha256 are checked at the end); those of a package no longer in it go.
  async function prepareNow(): Promise<void> {
    await mkdir(modelsDir, { recursive: true });
    const known = new Set(catalogue.map((one) => one.id));
    const folders = (await readdir(modelsDir, { withFileTypes: true })).filter((one) => one.isDirectory() && !known.has(one.name));
    for (const folder of folders) {
      for (const kind of await readdir(join(modelsDir, folder.name)).catch(() => [] as string[])) {
        const dir = join(modelsDir, folder.name, kind);
        const parts = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.startsWith('.') && name.endsWith('.part'));
        await Promise.all(parts.map((name) => rm(join(dir, name), { force: true })));
        if (parts.length > 0) console.info(`[packages] removed ${parts.length} unfinished download(s) of ${folder.name}, no longer offered`);
      }
    }
    // Every file under modelsDir, named `<package>/<kind>/<file>`: the same file name in two packages stays apart.
    const yaml = [
      '# Written by Spark Flow at each start (apps/server/src/packages): the model packages it installs, for',
      "# LTX-2.5's ComfyUI (--extra-model-paths-config in deploy/spark-flow-ltx.service).",
      'spark_flow_packages:',
      `  base_path: ${JSON.stringify(modelsDir)}`,
      '  diffusion_models: .',
      '  text_encoders: .',
      '  vae: .',
      '',
    ].join('\n');
    await writeFile(join(modelsDir, 'extra_model_paths.yaml.part'), yaml);
    await rename(join(modelsDir, 'extra_model_paths.yaml.part'), join(modelsDir, 'extra_model_paths.yaml'));
  }


  return {
    list: () => Promise.all(catalogue.map(view)),

    install: (id) =>
      locked(async () => {
        await prepared;
        const pkg = find(id);
        if (pkg === undefined) return refuse(404, 'Not found');
        if (pkg.installedAt !== undefined) return refuse(409, `${pkg.label} was installed by hand in ${pkg.installedAt}; Spark Flow does not install it`);
        if (current !== undefined) return refuse(409, current.id === id ? `${pkg.label} is already installing` : `${find(current.id)?.label ?? current.id} is installing: one install at a time`);
        const controller = new AbortController();
        // Ends when the install does, or when its checks refuse it: a cancel waits for it.
        let settle = () => {};
        const claim = { id, controller, task: new Promise<void>((resolve) => (settle = resolve)) };
        // Claimed before the checks below: a cancel meanwhile is taken into account before the download starts.
        current = claim;
        const release = (result: PackageResult | Promise<PackageResult>) => {
          current = undefined;
          settle();
          return result;
        };
        try {
          if (await installed(pkg)) return release(refuse(409, `${pkg.label} is already installed`));
          const token = await tokens.get();
          if (pkg.needsToken && token === undefined) return release(refuse(409, `${pkg.label} needs a Hugging Face token: set one, of an account that accepted the licence at https://huggingface.co/${pkg.repo}`));
          await mkdir(modelsDir, { recursive: true });
          const missing = (await Promise.all(pkg.files.map(async (file) => ((await present(pkg, file)) ? 0 : file.size - Math.min(file.size, await sizeOf(partOf(pkg, file))))))).reduce((a, b) => a + b, 0);
          const free = await freeBytes(modelsDir);
          if (free < missing + spareBytes) return release(refuse(507, `${pkg.label} needs ${gb(missing)} more and ${gb(spareBytes)} to spare; the disk has ${gb(free)} free`));
          if (controller.signal.aborted) return release(ok(pkg));
          failures.delete(id);
          void run(pkg, pkg.needsToken ? token : undefined, controller.signal)
            .catch((error: unknown) => {
              if (controller.signal.aborted) return console.info(`[packages] ${id}: install cancelled`);
              failures.set(id, message(error));
              console.error(`[packages] ${id}: install failed:`, message(error));
            })
            .finally(() => {
              if (current === claim) current = undefined;
              settle();
            });
          return ok(pkg);
        } catch (error) {
          current = undefined;
          settle();
          throw error;
        }
      }),

    // Not queued behind the others: it must reach an install in its checks or its download.
    async cancel(id) {
      const pkg = find(id);
      if (pkg === undefined) return refuse(404, 'Not found');
      const running = current;
      if (running?.id !== id) return refuse(409, `${pkg.label} is not installing`);
      running.controller.abort();
      await running.task;
      return ok(pkg);
    },

    remove: (id) =>
      locked(async () => {
        const pkg = find(id);
        if (pkg === undefined) return refuse(404, 'Not found');
        if (pkg.installedAt !== undefined) return refuse(409, `${pkg.label} was installed by hand in ${pkg.installedAt} (root-owned): remove it by hand`);
        if (current?.id === id) return refuse(409, `${pkg.label} is installing: cancel it first`);
        if ((await actives())[pkg.family] === id) return refuse(409, `${pkg.label} is the variant in use: activate another first`);
        const busy = await engineBusy(pkg.family);
        if (busy !== null) return refuse(409, busy);
        await rm(dirOf(pkg), { recursive: true, force: true });
        failures.delete(id);
        console.info(`[packages] ${id} deleted`);
        return ok(pkg);
      }),

    activate: (id) =>
      locked(async () => {
        const pkg = find(id);
        if (pkg === undefined) return refuse(404, 'Not found');
        const now = await actives();
        if (now[pkg.family] === id) return ok(pkg, 200);
        if (current?.id === id || !(await installed(pkg))) return refuse(409, `${pkg.label} is not installed`);
        const busy = await engineBusy(pkg.family);
        if (busy !== null) return refuse(409, busy);
        await mkdir(modelsDir, { recursive: true });
        await writeFile(`${activeFile}.part`, `${JSON.stringify({ ...now, [pkg.family]: id }, null, 2)}\n`);
        await rename(`${activeFile}.part`, activeFile);
        console.info(`[packages] ${pkg.family} now runs on ${id}`);
        return ok(pkg, 200);
      }),

    async models(family) {
      const pkg = find((await actives())[family] ?? '');
      if (pkg === undefined) return undefined;
      return Object.fromEntries(pkg.files.map((file) => [file.role, comfyName(pkg, file)])) as LtxModels;
    },

    prepare() {
      prepared = prepareNow();
      return prepared;
    },
  };
}
