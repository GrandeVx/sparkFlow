import type { ModelGroup, ModelGroupId } from '@spark-flow/core';

export type TabId = 'video' | 'image' | 'audio' | 'upscale' | 'llm' | 'other';

// The Models page's tabs and the catalogue's groups each shows; Audio shows speech, music and sound effects in turn.
export const tabs: readonly { id: TabId; label: string; groups: readonly ModelGroupId[] }[] = [
  { id: 'video', label: 'Video', groups: ['video'] },
  { id: 'image', label: 'Image', groups: ['image'] },
  { id: 'audio', label: 'Audio', groups: ['speech', 'music', 'sfx'] },
  { id: 'upscale', label: 'Upscale', groups: ['upscale'] },
  { id: 'llm', label: 'Language', groups: ['llm'] },
  { id: 'other', label: 'Other', groups: ['other'] },
];

// How many cards each tab holds: its groups' models, and `extra` cards of its own (the LTX builds on Video).
export function tabCounts(groups: readonly ModelGroup[], extra: Partial<Record<TabId, number>> = {}): Record<TabId, number> {
  const count = (ids: readonly ModelGroupId[]) => groups.filter((one) => ids.includes(one.id)).reduce((sum, one) => sum + one.models.length, 0);
  return Object.fromEntries(tabs.map((tab) => [tab.id, count(tab.groups) + (extra[tab.id] ?? 0)])) as Record<TabId, number>;
}

// A placeholder's letters: the first of the first two words ("H3 Upscaler" -> "HU"), else the first two ("Foley" -> "Fo").
export function initials(label: string): string {
  const words = label.split(/[\s·:()-]+/).filter(Boolean);
  const [first = '', second] = words;
  return second === undefined ? first.slice(0, 2) : `${first.charAt(0)}${second.charAt(0)}`.toUpperCase();
}
