import { mentionToken } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { copied, markup, pasted } from './clipboard';

const own = mentionToken('e1');
const other = mentionToken('e9');
const labels: Record<string, string> = { e1: 'Image', e9: 'Logo' };
const label = (edge: string) => labels[edge] ?? 'input';

describe('copy and paste between prompt fields', () => {
  it('copies plain text with labels, and the prompt with its tokens', () => {
    const { text, data } = copied(`Put ${other} on ${own}\n`, label);
    expect(text).toBe('Put @Logo on @Image\n');
    expect(JSON.parse(data)).toEqual({ prompt: `Put ${other} on ${own}\n`, labels: { e9: 'Logo', e1: 'Image' } });
  });

  it("keeps a mention only of the pasting node's own inputs; another becomes its label", () => {
    const { data } = copied(`Put ${other} on ${own}`, label);
    expect(pasted(data, new Map([['e1', 'Image']]))).toEqual([
      { kind: 'text', text: 'Put ' },
      { kind: 'text', text: '@Logo' },
      { kind: 'text', text: ' on ' },
      { kind: 'mention', edge: 'e1' },
    ]);
    expect(pasted(data, new Map())?.some((piece) => piece.kind === 'mention')).toBe(false);
  });

  it('takes nothing that is not its own copy, and writes text literally', () => {
    expect(pasted('{{edge:e1}}', new Map([['e1', 'Image']]))).toBeNull();
    expect(pasted('{"prompt":1}', new Map())).toBeNull();
    expect(markup([{ kind: 'text', text: '<b>{{x}}</b>' }, { kind: 'break' }, { kind: 'mention', edge: 'e1' }], label)).toBe(
      '&lt;b&gt;{{x}}&lt;/b&gt;<br><span contenteditable="false" data-edge="e1" class="mention">@Image</span>',
    );
  });
});
