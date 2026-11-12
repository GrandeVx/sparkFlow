import { caps } from '@spark-flow/core/fixtures';
import { ltxOptions, nodeOptions } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { nodeFacts } from './nodeFacts';

describe('nodeFacts', () => {
  it('describes an LTX clip, a Studio clip on references and an upscale of a known clip as runs are described', () => {
    const ltx = ltxOptions({ id: 'ltx25', label: 'LTX-2.5' }, { size: '1280x704', frames: 241 });
    expect(nodeFacts('video', { size: '1280x704', frames: 241 }, ltx.params, { engine: 'ltx25', ports: ['first'] })).toEqual({
      kind: 'video', engine: 'ltx25', width: 1280, height: 704, frames: 241, seconds: 10, first: true,
    });
    const studio = nodeOptions('video', caps, false, { preset: 'small' }).params;
    expect(nodeFacts('video', { quality: 'fh8', seconds: 5 }, studio, { ports: ['refs', 'refs'], caps })).toMatchObject({ engine: 'ref2va', seconds: 5, references: 2 });
    const upscale = nodeOptions('upscale', { ...caps, actions: { upscale: { ready: true, why: '', megapixels: [], recavsr_ready: true, recavsr_why: '' } } }, false, {}).params;
    expect(nodeFacts('upscale', { backend: 'recavsr', scale: 2 }, upscale, { ports: [], clip: { kind: 'video', engine: 'fh8', width: 864, height: 480, seconds: 5 } })).toEqual({
      kind: 'upscale', engine: 'recavsr', scale: 2, input: { width: 864, height: 480, seconds: 5 },
    });
  });
});
