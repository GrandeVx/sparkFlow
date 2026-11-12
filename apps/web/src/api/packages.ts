import { hfTokenViewSchema, packageViewSchema, type PackageView } from '@spark-flow/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

export type LtxPackage = PackageView;

const packagesKey = ['app', 'packages'];
const tokenKey = ['app', 'hf-token'];
const errorSchema = z.looseObject({ error: z.string() });

// Null when the server has no such route yet (404): the page says installing is not available.
async function getOrNull<T>(url: string, schema: z.ZodType<T>): Promise<T | null> {
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${url} failed (${res.status})`);
  return schema.parse(await res.json());
}

async function send(url: string, method: 'POST' | 'PUT' | 'DELETE', body?: object): Promise<void> {
  const res = await fetch(url, {
    method,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(errorSchema.safeParse(await res.json().catch(() => null)).data?.error ?? `The request failed (${res.status})`);
}

// `GET /app-api/packages` (core's packageViewSchema): the LTX-2.5 builds and which one the engine uses. One odd
// package must not hide the others; read every 2 s while one installs.
export const usePackages = () =>
  useQuery({
    queryKey: packagesKey,
    queryFn: () =>
      getOrNull(
        '/app-api/packages',
        z.array(z.unknown()).transform((items) => items.flatMap((item) => packageViewSchema.safeParse(item).data ?? [])),
      ),
    refetchInterval: (query) => (query.state.data?.some((one) => one.state === 'installing') ? 2000 : 30_000),
    retry: false,
  });

export type PackageAction = 'install' | 'cancel' | 'activate' | 'delete';

// Installs, cancels, activates or deletes a package; the list is read again after.
export function usePackageAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: PackageAction }) => {
      const url = `/app-api/packages/${encodeURIComponent(id)}`;
      return action === 'delete' ? send(url, 'DELETE') : send(`${url}/${action}`, 'POST', {});
    },
    onSettled: () => client.invalidateQueries({ queryKey: packagesKey }),
  });
}

// Whether a Hugging Face token is saved on the server (it is never sent back); null without the route.
export const useHfToken = () =>
  useQuery({ queryKey: tokenKey, queryFn: () => getOrNull('/app-api/hf-token', hfTokenViewSchema), retry: false });

// Saves a token (`token`) or clears it (null).
export function useSaveHfToken() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (token: string | null) => (token === null ? send('/app-api/hf-token', 'DELETE') : send('/app-api/hf-token', 'PUT', { token })),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: tokenKey }), client.invalidateQueries({ queryKey: packagesKey })]),
  });
}
