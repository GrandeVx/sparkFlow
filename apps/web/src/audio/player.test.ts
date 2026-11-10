import { describe, expect, it, vi } from 'vitest';
import { claim, release } from './player';

const player = () => ({ pause: vi.fn() });

describe('one sound at a time', () => {
  it('pauses the playing element when another starts, and not one that already stopped', () => {
    const a = player();
    const b = player();
    const c = player();
    claim(a);
    claim(b);
    expect(a.pause).toHaveBeenCalledOnce();
    release(b);
    claim(c);
    expect(b.pause).not.toHaveBeenCalled();
    claim(c);
    expect(c.pause).not.toHaveBeenCalled();
    release(c);
  });
});
