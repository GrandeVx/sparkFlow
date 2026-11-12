import { audioTrack, exportSizes, nodeOutput, timeline, trackLevel, type MediaAsset } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { useShallow } from 'zustand/react/shallow';
import { useCapabilities, useProbes } from '../api/studio';
import { nodeCatalog } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import { toFlowNode, type CanvasNode } from '../flow/convert';
import { shownGeneration } from '../run/history';
import { useRuns } from '../run/runs';
import { History } from './History';
import { Media, MediaEmpty, RunFailed } from './Media';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { OutputPort } from './PortHandle';
import { RunButton } from './RunButton';
import { RunError } from './RunError';
import { RunProgress } from './RunProgress';
import { formatTime, shownLength } from './clipEdits';
import type { TimelineTrack } from './AudioLane';
import { Timeline, type TimelineClip } from './Timeline';
import { useNodeRun } from './useNodeRun';

const pathOf = (node: CanvasNode | undefined, type: MediaAsset['type']) =>
  node === undefined ? undefined : nodeOutput(toFlowNode(node)).find((asset): asset is MediaAsset => asset.type === type)?.path;

// Composition: the exported video on top, like a Video node's; under it the timeline of the connected clips and the
// audio tracks; then the total length and Run. Size in the params bar.
export function CompositionNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const caps = useCapabilities();
  const viewing = useRuns((state) => state.viewing[id]);
  const run = useNodeRun(id, data);
  const edges = useCanvas(useShallow((state) => state.edges.filter((edge) => edge.target === id)));
  const sources = useCanvas(useShallow((state) => edges.map((edge) => state.nodes.find((node) => node.id === edge.source))));
  const inputs = edges.map((edge, i) => ({ port: edge.targetHandle, node: sources[i] }));
  const clipNodes = inputs.flatMap((input) => (input.port === 'clips' && input.node ? [input.node] : []));
  const soundNodes = inputs.flatMap((input) => (input.port === 'soundtrack' && input.node ? [input.node] : []));
  const clipPaths = new Map(clipNodes.map((node) => [node.id, pathOf(node, 'video')]));
  const soundPaths = new Map(soundNodes.map((node) => [node.id, pathOf(node, 'audio')]));
  const probes = useProbes([...clipPaths.values(), ...soundPaths.values()].filter((path) => path !== undefined));

  const clips: TimelineClip[] = timeline(data.params, clipNodes.map((node) => node.id)).map((edit) => {
    const path = clipPaths.get(edit.node);
    return {
      edit,
      name: clipNodes.find((node) => node.id === edit.node)?.data.name ?? edit.node,
      path,
      duration: path === undefined ? undefined : (probes[path]?.duration ?? undefined),
    };
  });
  const known = clips.every((clip) => clip.duration !== undefined);
  const total = clips.reduce((sum, clip) => sum + shownLength(clip.edit, clip.duration), 0);
  const first = clips[0]?.path === undefined ? undefined : probes[clips[0].path];
  const tracks: TimelineTrack[] = soundNodes.map((node) => {
    const path = soundPaths.get(node.id);
    // A song starts at Studio's song level (and is ducked under the other sounds when mixed).
    const song = node.type === 'music';
    const edit = audioTrack(data.params, node.id, song);
    const duration = path === undefined ? undefined : (probes[path]?.duration ?? undefined);
    return { edit, db: trackLevel(edit, song, caps), name: node.data.name, path, duration };
  });

  const node = toFlowNode({ id, type: 'composition', position: { x: 0, y: 0 }, data });
  const shown = shownGeneration(node, viewing);
  const media = shown?.assets.find((asset): asset is MediaAsset => asset.type !== 'text');
  const still = media ? (
    <Media asset={media} frameFrom={id} />
  ) : shown && shown.status !== 'ok' ? (
    <RunFailed cancelled={shown.status === 'cancelled'} error={shown.error} />
  ) : (
    <MediaEmpty icon={nodeCatalog.composition.icon} text="The exported video will appear here" />
  );

  const bar = (
    <ParamsBar id={id} params={data.params} specs={{ size: exportSizes(first) }} asset={run.running ? undefined : media} />
  );

  return (
    <NodeFrame id={id} type="composition" name={data.name} selected={selected} bar={bar}>
      <div className="relative">
        <div className={`relative ${mediaClip()}`}>
          {run.running && run.view.state !== 'idle' ? <RunProgress view={run.view} behind={still} /> : still}
          {!run.running && shown && data.generations.length > 1 && <History nodeId={id} generations={data.generations} shown={shown} />}
        </div>
        <OutputPort nodeId={id} type="video" />
      </div>
      <Timeline id={id} params={data.params} clips={clips} tracks={tracks} />
      <div className="flex items-end gap-3 border-t border-line p-3.5 pl-4">
        <p className="min-w-0 flex-1 self-center text-[13px] text-fg-subtle tabular-nums">
            {clips.length === 0
              ? 'Joins the connected clips into one video'
              : `${clips.length} ${clips.length === 1 ? 'clip' : 'clips'} · ${known ? formatTime(total, true) : 'length not known yet'}`}
        </p>
        <RunButton id={id} run={run} />
      </div>
      <RunError id={id} error={run.error} />
    </NodeFrame>
  );
}
