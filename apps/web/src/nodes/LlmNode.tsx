import { llmProviderOf } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { Check, CircleSlash, Copy, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useLlmProviders } from '../api/studio';
import type { CanvasNode } from '../flow/convert';
import { ServiceStrip, useServiceControl } from '../llm/ServiceControl';
import { PromptEditor } from '../mentions/PromptEditor';
import { shownGeneration } from '../run/history';
import { useRuns } from '../run/runs';
import { Tooltip } from '../ui/Tooltip';
import { providerCatalogue, providerSpec } from './catalogues';
import { History } from './History';
import { mediaInputs, textInputs } from './layout';
import { RunFailed } from './Media';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { MediaInputs, OutputPort, TextInputs } from './PortHandle';
import { RunButton } from './RunButton';
import { RunError } from './RunError';
import { RunLine } from './RunProgress';
import { useNodeRun } from './useNodeRun';

// The answer, copied as plain text.
function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Tooltip label={copied ? 'Copied' : 'Copy the answer'}>
      <button
        type="button"
        aria-label="Copy the answer"
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            (error: unknown) => console.error('[llm] copying the answer failed:', error),
          )
        }
        className="nodrag flex size-8 items-center justify-center rounded-lg bg-black/60 text-fg-muted backdrop-blur-md hover:text-fg focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
      >
        {copied ? <Check className="size-4" strokeWidth={2} /> : <Copy className="size-4" strokeWidth={1.75} />}
      </button>
    </Tooltip>
  );
}

// An LLM: the answer on top, as selectable text with its history; the prompt and Run below; the model (a configured
// provider) in the params bar. A provider that is not running says so before Run is pressed; one the server starts and
// stops shows its state with Start or Stop, and Run offers to start it.
export function LlmNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  const providers = useLlmProviders();
  const viewing = useRuns((state) => state.viewing[id]);
  const run = useNodeRun(id, data);
  const provider = providers && llmProviderOf(data.params, providers);
  const control = useServiceControl(provider);
  const service = provider?.service;
  const startFirst =
    provider && (service?.state === 'stopped' || service?.state === 'failed')
      ? () => control.ask('start', `${provider.label} is not running. Start it?`)
      : undefined;
  const shown = shownGeneration({ ...data, id, type, position: { x: 0, y: 0 } }, viewing);
  const answer = shown?.assets.flatMap((asset) => (asset.type === 'text' ? [asset.text] : [])).join('\n\n');

  const bar = (
    <ParamsBar
      id={id}
      params={data.params}
      specs={providers ? { provider: providerSpec(providers) } : {}}
      catalogue={providers && providers.length > 0 ? providerCatalogue(providers) : null}
    />
  );

  return (
    <NodeFrame id={id} type={type} name={data.name} selected={selected} model={provider?.label} bar={bar}>
      <div className="relative">
        <div className={`relative ${mediaClip()} bg-media`}>
          {run.running && run.view.state !== 'idle' ? (
            <RunLine view={run.view} text="Writing the answer…" />
          ) : answer ? (
            <>
              <div className="nodrag nowheel max-h-80 min-h-[160px] cursor-text overflow-y-auto px-4 py-3.5 pr-24 text-[13px] leading-[1.55] whitespace-pre-wrap text-fg select-text">
                {answer}
              </div>
              {shown?.truncated && (
                <p className="border-t border-line px-4 py-2 text-xs text-fg-subtle">Answer was cut off at the model's length limit</p>
              )}
              <div className="absolute top-2.5 right-2.5 flex gap-1.5">
                {data.generations.length > 1 && shown && <History nodeId={id} generations={data.generations} shown={shown} inline />}
                <CopyAnswer text={answer} />
              </div>
            </>
          ) : shown && shown.status !== 'ok' ? (
            <>
              <RunFailed cancelled={shown.status === 'cancelled'} error={shown.error} />
              {data.generations.length > 1 && <History nodeId={id} generations={data.generations} shown={shown} />}
            </>
          ) : (
            <div className="flex h-[160px] flex-col items-center justify-center gap-2 text-[13px] text-fg-subtle">
              <Sparkles className="size-5" strokeWidth={1.5} />
              The answer will appear here
            </div>
          )}
        </div>
        <MediaInputs nodeId={id} ports={mediaInputs(type)} />
        <OutputPort nodeId={id} type="text" />
      </div>
      {providers && providers.length === 0 && (
        <p className="flex items-center gap-2 border-t border-line px-4 py-2 text-xs text-fg-muted">
          <CircleSlash className="size-3.5 shrink-0" strokeWidth={1.75} />
          No LLM is configured on the server.
        </p>
      )}
      {provider && service && <ServiceStrip label={provider.label} service={service} control={control} />}
      {provider && !service && !provider.reachable && (
        <p role="status" className="flex items-center gap-2 border-t border-line px-4 py-2 text-xs text-fg-muted">
          <CircleSlash className="size-3.5 shrink-0" strokeWidth={1.75} />
          {provider.label} is not running. Start it on the Spark to run this node.
        </p>
      )}
      <div className="relative flex items-end gap-3 border-t border-line p-3.5 pl-4">
        <PromptEditor id={id} value={data.prompt} placeholder="Ask anything" />
        <RunButton id={id} run={run} {...(startFirst ? { onRun: startFirst } : {})} />
        <TextInputs nodeId={id} ports={textInputs(type)} />
      </div>
      <RunError id={id} error={run.error} />
    </NodeFrame>
  );
}
