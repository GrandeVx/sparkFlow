import { nodeOutput, outputType, trimRange, trimSpan, withTrimSpan, type MediaAsset, type TrimMedia } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { useProbes } from '../api/studio';
import { nodeCatalog } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import { toFlowNode, type CanvasNode } from '../flow/convert';
import { shownGeneration } from '../run/history';
import { useRuns } from '../run/runs';
import { History } from './History';
import { mediaInputs } from './layout';
import { Media, MediaEmpty, RunFailed } from './Media';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { MediaInputs, OutputPort } from './PortHandle';
import { RunButton } from './RunButton';
import { RunError } from './RunError';
import { RunProgress } from './RunProgress';
import { TrimRange } from './TrimRange';
import { useNodeRun } from './useNodeRun';

const time = (seconds: number) => `${seconds.toFixed(2)} s`;

// Trim: the part cut from the connected clip or sound on top; under it which part (TrimRange), then Run.
export function TrimNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const viewing = useRuns((state) => state.viewing[id]);
  const run = useNodeRun(id, data);
  const updateNode = useCanvas((state) => state.updateNode);
  // The connected port, and what the node there gives it.
  const port = useCanvas((state) => state.edges.find((one) => one.target === id)?.targetHandle);
  const media: TrimMedia | undefined = port === 'video' || port === 'audio' ? port : undefined;
  const input = useCanvas((state) => {
    const edge = state.edges.find((one) => one.target === id);
    const from = edge && state.nodes.find((node) => node.id === edge.source);
    return from && nodeOutput(toFlowNode(from)).find((asset): asset is MediaAsset => asset.type === media)?.path;
  });
  const node = toFlowNode({ id, type: 'trim', position: { x: 0, y: 0 }, data });
  const shown = shownGeneration(node, viewing);
  const made = shown?.assets.find((asset): asset is MediaAsset => asset.type !== 'text');
  const probes = useProbes([input, made?.path].filter((path) => path !== undefined));
  const duration = input === undefined ? undefined : (probes[input]?.duration ?? undefined);
  const madeLength = made === undefined ? undefined : (probes[made.path]?.duration ?? undefined);
  const span = trimSpan(data.params);

  const result = made ? (
    <Media asset={made} frameFrom={id} />
  ) : shown && shown.status !== 'ok' ? (
    <RunFailed cancelled={shown.status === 'cancelled'} error={shown.error} />
  ) : (
    <MediaEmpty icon={nodeCatalog.trim.icon} text="The cut will appear here" />
  );
  const range = span instanceof Error || duration === undefined ? span : trimRange(span, duration);
  const last = !(span instanceof Error) && typeof span.from === 'object' ? `the last ${span.from.last} s` : undefined;
  const what =
    range instanceof Error
      ? range.message
      : 'start' in range
        ? `Cuts ${last === undefined ? '' : `${last}: `}${time(range.start)} to ${time(range.end)}, ${time(range.end - range.start)}`
        : `Cuts ${last ?? `${typeof range.from === 'number' ? time(range.from) : 'the start'} to ${range.to === 'end' ? 'the end' : time(range.to)}`}`;

  return (
    <NodeFrame id={id} type="trim" name={data.name} selected={selected} bar={<ParamsBar id={id} params={data.params} specs={{}} asset={run.running ? undefined : made} />}>
      <div className="relative">
        {/* Tall enough for both input handles beside a sound's short player. */}
        <div className={`relative min-h-20 bg-media ${mediaClip()}`}>
          {run.running && run.view.state !== 'idle' ? <RunProgress view={run.view} behind={result} /> : result}
          {!run.running && shown && data.generations.length > 1 && <History nodeId={id} generations={data.generations} shown={shown} />}
        </div>
        <MediaInputs nodeId={id} ports={mediaInputs('trim')} />
        <OutputPort nodeId={id} type={outputType(node)} />
      </div>
      {input !== undefined && media !== undefined && !(span instanceof Error) && (
        <TrimRange clip={input} media={media} duration={duration} span={span} onChange={(next) => updateNode(id, { params: withTrimSpan(data.params, next) })} />
      )}
      <div className="flex items-end gap-3 border-t border-line p-3.5 pl-4">
        <p className="min-w-0 flex-1 self-center text-[13px] text-fg-subtle tabular-nums">
          {input === undefined ? 'Cuts a part of the connected video or sound' : what}
          {madeLength !== undefined && <span className="block text-xs">The cut shown is {time(madeLength)} long</span>}
        </p>
        <RunButton id={id} run={run} />
      </div>
      <RunError id={id} error={run.error} />
    </NodeFrame>
  );
}
