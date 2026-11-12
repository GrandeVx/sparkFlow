import { frameAt, nodeOutput, type MediaAsset } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { useProbes } from '../api/studio';
import { nodeCatalog } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import { toFlowNode, type CanvasNode } from '../flow/convert';
import { shownGeneration } from '../run/history';
import { useRuns } from '../run/runs';
import { FrameScrubber } from './FrameScrubber';
import { History } from './History';
import { mediaInputs } from './layout';
import { Media, MediaEmpty, RunFailed } from './Media';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { MediaInputs, OutputPort } from './PortHandle';
import { RunButton } from './RunButton';
import { RunError } from './RunError';
import { RunProgress } from './RunProgress';
import { useNodeRun } from './useNodeRun';

// Frame: the still taken from the connected clip on top; under it where in the clip (FrameScrubber), then Run.
export function FrameNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const viewing = useRuns((state) => state.viewing[id]);
  const run = useNodeRun(id, data);
  const updateNode = useCanvas((state) => state.updateNode);
  const clip = useCanvas((state) => {
    const edge = state.edges.find((one) => one.target === id && one.targetHandle === 'video');
    const from = edge && state.nodes.find((node) => node.id === edge.source);
    return from && nodeOutput(toFlowNode(from)).find((asset): asset is MediaAsset => asset.type === 'video')?.path;
  });
  const duration = useProbes(clip === undefined ? [] : [clip])[clip ?? '']?.duration ?? undefined;
  const at = frameAt(data.params);

  const node = toFlowNode({ id, type: 'frame', position: { x: 0, y: 0 }, data });
  const shown = shownGeneration(node, viewing);
  const media = shown?.assets.find((asset): asset is MediaAsset => asset.type !== 'text');
  const still = media ? (
    <Media asset={media} />
  ) : shown && shown.status !== 'ok' ? (
    <RunFailed cancelled={shown.status === 'cancelled'} error={shown.error} />
  ) : (
    <MediaEmpty icon={nodeCatalog.frame.icon} text="The frame will appear here" />
  );
  const where = at instanceof Error ? at.message : `Takes ${at === 'first' ? 'the first frame' : at === 'last' ? 'the last frame' : `the frame at ${at.toFixed(2)} s`}`;

  return (
    <NodeFrame id={id} type="frame" name={data.name} selected={selected} bar={<ParamsBar id={id} params={data.params} specs={{}} asset={run.running ? undefined : media} />}>
      <div className="relative">
        <div className={`relative ${mediaClip()}`}>
          {run.running && run.view.state !== 'idle' ? <RunProgress view={run.view} behind={still} /> : still}
          {!run.running && shown && data.generations.length > 1 && <History nodeId={id} generations={data.generations} shown={shown} />}
        </div>
        <MediaInputs nodeId={id} ports={mediaInputs('frame')} />
        <OutputPort nodeId={id} type="image" />
      </div>
      {clip !== undefined && !(at instanceof Error) && (
        <FrameScrubber clip={clip} duration={duration} at={at} onChange={(next) => updateNode(id, { params: { ...data.params, at: next } })} />
      )}
      <div className="flex items-end gap-3 border-t border-line p-3.5 pl-4">
        <p className="min-w-0 flex-1 self-center text-[13px] text-fg-subtle tabular-nums">
          {clip === undefined ? 'Takes a still from the connected video' : where}
        </p>
        <RunButton id={id} run={run} />
      </div>
      <RunError id={id} error={run.error} />
    </NodeFrame>
  );
}
