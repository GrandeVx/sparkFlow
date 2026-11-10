import { modelCatalogue, modelParam, nodeOptions, outputType, paramValue, type FlowNode, type MediaAsset } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { X } from 'lucide-react';
import { useCapabilities, useDiscover, useJob } from '../api/studio';
import { nodeCatalog } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import type { CanvasNode } from '../flow/convert';
import { shownGeneration } from '../run/history';
import { cancelNode, dismissError, runNode, useRuns } from '../run/runs';
import { runView } from '../run/runView';
import { useLive } from '../status/live';
import { History } from './History';
import { InputThumbs } from './InputThumbs';
import { mediaInputs, textInputs } from './layout';
import { Media, MediaEmpty, RunFailed } from './Media';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { MediaInputs, OutputPort, TextInputs } from './PortHandle';
import { Prompt } from './Prompt';
import { RunButton } from './RunButton';
import { RunProgress } from './RunProgress';

// Image and Video: media on top, prompt and Run below, params under the card when selected.
export function GenerateNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  const caps = useCapabilities();
  const discover = useDiscover();
  // An Image node with pictures connected runs as an edit, which offers other params.
  const editing = useCanvas((state) => type === 'image' && state.edges.some((e) => e.target === id && e.targetHandle === 'images'));
  const starting = useRuns((state) => state.starting[id] ?? false);
  const refused = useRuns((state) => state.errors[id]);
  const viewing = useRuns((state) => state.viewing[id]);
  const jobs = useLive((state) => state.jobs);
  const job = useJob(data.pendingJob?.jobId);

  const specs = caps ? nodeOptions(type, caps, editing).params : {};
  const catalogue = caps ? modelCatalogue(type, caps, discover, editing) : null;
  const param = modelParam[type];
  const modelSpec = param === undefined ? undefined : specs[param];
  const modelValue = param && modelSpec ? paramValue(data.params, param, modelSpec) : null;
  const model = modelSpec?.options.find((option) => option.value === modelValue)?.label;

  const node: FlowNode = { ...data, id, type, position: { x: 0, y: 0 } };
  const view = runView(data, starting, job, jobs);
  const running = view.state !== 'idle';
  const shown = shownGeneration(node, viewing);
  const media = shown?.assets.find((asset): asset is MediaAsset => asset.type !== 'text');
  const { icon, label } = nodeCatalog[type];
  const noun = label.toLowerCase();
  // A refusal Studio also recorded as a failed run is shown once, in the media.
  const error = refused !== undefined && refused !== data.generations.at(-1)?.error ? refused : undefined;

  const still = media ? (
    <Media asset={media} />
  ) : shown && shown.status !== 'ok' ? (
    <RunFailed cancelled={shown.status === 'cancelled'} error={shown.error} />
  ) : (
    <MediaEmpty icon={icon} text={`Your ${noun} will appear here`} />
  );

  return (
    <NodeFrame
      type={type}
      name={data.name}
      selected={selected}
      model={model}
      bar={<ParamsBar id={id} params={data.params} specs={specs} catalogue={catalogue} asset={running ? undefined : media} />}
    >
      <div className="relative">
        <div className={`relative ${mediaClip()}`}>
          {running ? <RunProgress view={view} behind={still} /> : still}
          <InputThumbs nodeId={id} />
          {!running && shown && data.generations.length > 1 && <History nodeId={id} generations={data.generations} shown={shown} />}
        </div>
        <MediaInputs nodeId={id} ports={mediaInputs(type)} />
        <OutputPort nodeId={id} type={outputType(node)} />
      </div>
      <div className="relative flex items-end gap-3 p-3.5 pl-4">
        <Prompt id={id} value={data.prompt} placeholder={`Describe the ${noun} you want`} />
        <RunButton running={running} busy={starting} onRun={() => void runNode(id)} onCancel={() => void cancelNode(id)} />
        <TextInputs nodeId={id} ports={textInputs(type)} />
      </div>
      {error && (
        <div role="alert" className="flex items-start gap-2 border-t border-line px-4 py-2.5 text-[13px] text-danger">
          <span className="flex-1 select-text">{error}</span>
          <button type="button" aria-label="Dismiss" onClick={() => dismissError(id)} className="nodrag mt-0.5 text-fg-subtle hover:text-fg">
            <X className="size-3.5" />
          </button>
        </div>
      )}
    </NodeFrame>
  );
}
