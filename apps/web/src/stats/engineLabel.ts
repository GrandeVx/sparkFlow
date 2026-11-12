import { referenceRuns, upscaleMethods, type Capabilities, type LlmProviderView, type VideoEngineView } from '@spark-flow/core';

export type LabelSources = { caps?: Capabilities | undefined; engines?: readonly VideoEngineView[] | undefined; providers?: readonly LlmProviderView[] | undefined };

// An engine's name as Studio, our engines and LLMs call it, else as the reference measurements do, else its id. An
// upscale method is looked up first for an upscale (`h3` is a method and a video quality).
export function engineLabel(id: string, kind: string, { caps, engines, providers }: LabelSources): string {
  if (id === 'ref2va') return 'MiniMax H3 Ref2VA';
  const method = kind === 'upscale' && caps ? upscaleMethods(caps).find((one) => one.id === id)?.label : undefined;
  const named =
    method ??
    engines?.find((one) => one.id === id)?.label ??
    providers?.find((one) => one.id === id)?.label ??
    caps?.state.qualities[id] ??
    [...(caps?.state.image_models ?? []), ...(caps?.edit.models ?? [])].find((one) => one.id === id)?.label ??
    (caps ? upscaleMethods(caps).find((one) => one.id === id)?.label : undefined) ??
    caps?.music?.engine_names[id] ??
    referenceRuns.find((one) => one.facts.engine === id)?.label;
  return named ?? (id === 'voice' ? 'Text to speech' : id === 'export' ? 'Composition export' : id);
}
