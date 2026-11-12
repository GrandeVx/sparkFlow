import { nodeOptions, paramValue, selectedGeneration, type MediaAsset } from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { useCapabilities } from '../api/studio';
import { nodeCatalog } from '../canvas/catalog';
import { deleteGenerationOf } from '../canvas/deletion';
import { useCanvas } from '../canvas/store';
import type { CanvasNode } from '../flow/convert';
import { PromptEditor } from '../mentions/PromptEditor';
import { viewGeneration } from '../run/runs';
import { engineCatalogue } from './catalogues';
import { mediaInputs, textInputs } from './layout';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { MediaInputs, OutputPort, TextInputs } from './PortHandle';
import { LengthControl, SamplingControl } from './RangeParams';
import { RunButton } from './RunButton';
import { RunError } from './RunError';
import { RunLine } from './RunProgress';
import { Take } from './Take';
import { useNodeRun } from './useNodeRun';
import { VoiceSection } from './VoiceSection';

// Text to Speech and Music: the takes, newest first, each playable, the output marked; then the prompt (and a
// Music node's lyrics) and Run; length and sampling settings in the params bar.
export function AudioNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  const caps = useCapabilities();
  const run = useNodeRun(id, data);
  const updateNode = useCanvas((state) => state.updateNode);
  const options = caps ? nodeOptions(type, caps, false, data.params) : undefined;
  const specs = options?.params ?? {};
  const catalogue = caps && type === 'music' ? engineCatalogue(caps) : null;
  const engine = paramValue(data.params, 'engine', specs['engine']);
  const model =
    type === 'music'
      ? caps?.music?.engine_names[String(engine)]
      : // Studio names the voice model in its credit line ("Built with Fish Audio").
        typeof caps?.voice?.['credit'] === 'string'
        ? caps.voice['credit'].replace(/^Built with /, '')
        : undefined;
  const output = selectedGeneration({ ...data, id, type, position: { x: 0, y: 0 } })?.id;
  const takes = data.generations.toReversed();
  const { icon: Icon } = nodeCatalog[type];
  const lyrics = data.params['lyrics'];
  const seconds = options?.ranges['seconds'];

  const bar = (
    <ParamsBar id={id} params={data.params} specs={specs} catalogue={catalogue} asset={data.generations.find((one) => one.id === output)?.assets.find((one): one is MediaAsset => one.type === 'audio')}>
      {seconds && <LengthControl id={id} params={data.params} spec={seconds} />}
      {options && <SamplingControl id={id} params={data.params} ranges={options.ranges} />}
    </ParamsBar>
  );

  return (
    <NodeFrame id={id} type={type} name={data.name} selected={selected} model={model} bar={bar}>
      <div className="relative">
        <div className={`${mediaClip()} bg-media`}>
          {run.running && run.view.state !== 'idle' && <RunLine view={run.view} />}
          {takes.length > 0 ? (
            <ul aria-label="Takes" className="nowheel max-h-[200px] divide-y divide-line overflow-y-auto">
              {takes.map((take, index) => (
                <Take
                  key={take.id}
                  take={take}
                  number={takes.length - index}
                  output={take.id === output}
                  onChoose={() => viewGeneration(id, take)}
                  onDelete={() => deleteGenerationOf(id, take.id)}
                  onTrim={() => {
                    viewGeneration(id, take);
                    useCanvas.getState().addTrim(id, 'audio');
                  }}
                />
              ))}
            </ul>
          ) : (
            !run.running && (
              <div className="flex h-14 items-center justify-center gap-2 text-[13px] text-fg-subtle">
                <Icon className="size-4" strokeWidth={1.5} />
                Your {type === 'tts' ? 'speech' : 'song'} will appear here
              </div>
            )
          )}
        </div>
        <MediaInputs nodeId={id} ports={mediaInputs(type)} />
        <OutputPort nodeId={id} type="audio" />
      </div>
      {type === 'tts' && <VoiceSection id={id} params={data.params} />}
      <div className="relative flex items-end gap-3 border-t border-line p-3.5 pl-4">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <PromptEditor
            id={id}
            value={data.prompt}
            label={type === 'tts' ? 'Text to speak' : 'Style'}
            placeholder={type === 'tts' ? 'Write what to say' : 'Describe the style of the song'}
          />
          {type === 'music' && (
            <textarea
              aria-label="Lyrics"
              value={typeof lyrics === 'string' ? lyrics : ''}
              rows={1}
              placeholder="Lyrics, or leave empty for an instrumental"
              onChange={(event) => updateNode(id, { params: { ...data.params, lyrics: event.target.value } })}
              className="nodrag nowheel max-h-40 min-h-8 resize-none rounded-md bg-hover/50 px-2 py-1.5 text-[13px] leading-[1.45] text-fg outline-none field-sizing-content placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus/60"
            />
          )}
        </div>
        <RunButton id={id} run={run} />
        <TextInputs nodeId={id} ports={textInputs(type)} />
      </div>
      <RunError id={id} error={run.error} />
    </NodeFrame>
  );
}
