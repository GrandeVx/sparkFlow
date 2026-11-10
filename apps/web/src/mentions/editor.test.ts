import { mentionToken } from '@spark-flow/core';
import { describe, expect, it } from 'vitest';
import { layout, serialise, type DomLike, type Piece } from './editor';

const text = (value: string): DomLike => ({ nodeType: 3, nodeName: '#text', nodeValue: value, childNodes: [] });
const element = (name: string, children: DomLike[] = [], attrs: Record<string, string> = {}): DomLike => ({
  nodeType: 1,
  nodeName: name,
  nodeValue: null,
  childNodes: children,
  getAttribute: (key) => attrs[key] ?? null,
});
const chip = (edge: string) => element('SPAN', [text('@Image 1')], { 'data-edge': edge });

// The DOM render() makes for `pieces`.
const dom = (pieces: Piece[]) =>
  element(
    'DIV',
    pieces.map((piece) => (piece.kind === 'text' ? text(piece.text) : piece.kind === 'break' ? element('BR') : chip(piece.edge))),
  );

const a = mentionToken('e1');
const b = mentionToken('e-2');

describe('prompt field', () => {
  it('lays a prompt out as text, breaks and mentions', () => {
    expect(layout(`Put ${a} on\n${b}`)).toEqual([
      { kind: 'text', text: 'Put ' },
      { kind: 'mention', edge: 'e1' },
      { kind: 'text', text: ' on' },
      { kind: 'break' },
      { kind: 'mention', edge: 'e-2' },
    ]);
    expect(layout('')).toEqual([]);
    expect(layout('a\n')).toEqual([{ kind: 'text', text: 'a' }, { kind: 'break' }, { kind: 'break' }]);
  });

  it('round-trips any prompt through the DOM it renders', () => {
    for (const prompt of ['', 'plain', `${a}${b}`, `x\n\ny ${a}\n`, '\n', `{{edge:bad id}} ${a}`, 'emoji 🎵 and 日本語']) {
      expect(serialise(dom(layout(prompt)))).toBe(prompt);
    }
  });

  it("reads what a browser leaves after editing: lines as blocks, a closing <br>, zero-width and no-break spaces", () => {
    const edited = element('DIV', [text('one'), element('DIV', [text('two '), chip('e1')]), element('DIV', [element('BR')]), text('\u200b')]);
    expect(serialise(edited)).toBe(`one\ntwo ${a}\n`);
    expect(serialise(element('DIV', [text('a'), element('BR')]))).toBe('a');
    expect(serialise(element('DIV', [text('a\u00a0'), chip('e1')]))).toBe(`a ${a}`);
  });
});
