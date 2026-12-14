import {
  clipEngine,
  editModelNotice,
  engineSteps,
  estimateBody,
  isTelaImageNode,
  isTelaVideoNode,
  lookProblems,
  lipSyncOn,
  lookRecipes,
  ltxLipSyncLine,
  ltxOptions,
  ltxProblems,
  modelCatalogue,
  modelParam,
  nodeOptions,
  outputType,
  paramValue,
  promptPort,
  runFacts,
  sizeNote,
  telaImageOptions,
  telaVideoOptions,
  videoEngineOf,
  type FlowNode,
  type MediaAsset,
} from '@spark-flow/core';
import type { NodeProps } from '@xyflow/react';
import { MicVocal, Volume2, VolumeX } from 'lucide-react';
import { useCapabilities, useDiscover, useEstimate, useVideoEngines } from '../api/studio';
import { useTelaStatus } from '../api/tela';
import { nodeCatalog } from '../canvas/catalog';
import { useCanvas } from '../canvas/store';
import type { CanvasNode } from '../flow/convert';
import { ServiceStrip, useServiceControl } from '../llm/ServiceControl';
import { PromptEditor } from '../mentions/PromptEditor';
import { shownGeneration } from '../run/history';
import { useRuns } from '../run/runs';
import { NodeEstimate } from '../stats/NodeEstimate';
import { nodeFacts } from '../stats/nodeFacts';
import { Tooltip } from '../ui/Tooltip';
import { upscaleCatalogue, withEngines, withTela } from './catalogues';
import { DraftReviewPanel } from './DraftReviewPanel';
import { History } from './History';
import { InputThumbs } from './InputThumbs';
import { mediaInputs, textInputs } from './layout';
import { Media, MediaEmpty, RunFailed } from './Media';
import { mediaClip, NodeFrame } from './NodeFrame';
import { icon, ParamsBar } from './ParamsBar';
import { MediaInputs, OutputPort, TextInputs } from './PortHandle';
import { RunButton } from './RunButton';
import { RunError } from './RunError';
import { LookChips } from './LookChips';
import { LooksPicker } from './LooksPicker';
import { RunProgress } from './RunProgress';
import { LengthControl, SamplingControl } from './RangeParams';
import { useNodeRun } from './useNodeRun';

// Image, Video and Upscale: media on top, prompt (none for Upscale) and Run below, params under the card when selected.
// A Video node on an engine of ours (LTX-2.5) offers that engine's params, shows its state with Start or Stop, and says
// which inputs it cannot use yet; with an audio connected, the clip is as long as the audio.
export function GenerateNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  const caps = useCapabilities();
  const discover = useDiscover();
  const engines = useVideoEngines();
  const telaStatus = useTelaStatus().data;
  const isTelaVideo = type === 'video' && (isTelaVideoNode(data.params) || (caps === undefined && data.params['quality'] === undefined));
  const isTelaImage = type === 'image' && (isTelaImageNode(data.params) || (caps === undefined && data.params['image_model'] === undefined));
  const isTela = isTelaVideo || isTelaImage;
  const engine = type === 'video' && !isTelaVideo ? videoEngineOf(data.params, engines) : undefined;
  const control = useServiceControl(engine, true);
  // An Image node with pictures connected runs as an edit, which offers other params.
  const editing = useCanvas((state) => type === 'image' && state.edges.some((e) => e.target === id && e.targetHandle === 'images'));
  // What a Video node has connected, by port: reference videos can also give their sound, looks have rules.
  const ports = useCanvas((state) =>
    type === 'video' ? state.edges.flatMap((e) => (e.target === id && e.targetHandle ? [e.targetHandle] : [])).toSorted().join(' ') : '',
  ).split(' ');
  const count = (...names: string[]) => ports.filter((port) => names.includes(port)).length;
  const refVideos = count('refVideos') > 0;
  const references = count('refs', 'refVideos', 'refAudios');
  // An Upscale node's clip: the run upstream that made it, whose size and length an estimate needs.
  const made = useCanvas((state) => {
    if (type !== 'upscale') return undefined;
    const source = state.nodes.find((one) => one.id === state.edges.find((e) => e.target === id && e.targetHandle === 'video')?.source)?.data;
    const ok = source?.generations.filter((one) => one.status === 'ok');
    return ok?.find((one) => one.id === source?.selected) ?? ok?.at(-1);
  });
  const viewing = useRuns((state) => state.viewing[id]);
  const run = useNodeRun(id, data);
  const updateNode = useCanvas((state) => state.updateNode);

  const options = isTelaVideo
    ? telaVideoOptions(data.params)
    : isTelaImage
      ? telaImageOptions()
      : engine
        ? ltxOptions(engine, data.params, count('refAudios') > 0)
        : caps
          ? nodeOptions(type, caps, editing, data.params)
          : undefined;
  const specs = options?.params ?? {};
  const studioCatalogue = caps ? (type === 'upscale' ? upscaleCatalogue(caps) : modelCatalogue(type, caps, discover, editing)) : null;
  const withLtx = type === 'video' && engines ? withEngines(studioCatalogue, engines) : studioCatalogue;
  const catalogue = type === 'video' || type === 'image' ? withTela(withLtx, type, telaStatus) : withLtx;
  const param = modelParam[type];
  const modelSpec = param === undefined ? undefined : specs[param];
  const modelValue = param && modelSpec ? paramValue(data.params, param, modelSpec) : null;
  const model = modelSpec?.options.find((option) => option.value === modelValue)?.label;

  const node: FlowNode = { ...data, id, type, position: { x: 0, y: 0 } };
  const shown = shownGeneration(node, viewing);
  const media = shown?.assets.find((asset): asset is MediaAsset => asset.type !== 'text');
  const { icon: Icon, label } = nodeCatalog[type];
  const noun = label.toLowerCase();
  const sound = data.params['reference_video_sound'] === true;
  // An LTX clip made to an audio lip-syncs it unless turned off.
  const voiced = engine !== undefined && count('refAudios') === 1;
  const lipSync = voiced && lipSyncOn(data.params, true);

  const still = media ? (
    <Media asset={media} frameFrom={id} />
  ) : shown && shown.status !== 'ok' ? (
    <RunFailed cancelled={shown.status === 'cancelled'} error={shown.error} />
  ) : (
    <MediaEmpty icon={Icon} text={type === 'upscale' ? 'The upscaled video will appear here' : `Your ${noun} will appear here`} />
  );

  const looks = data.looks ?? [];
  const recipes = caps && type === 'video' ? lookRecipes(caps) : [];
  const { steps, ...ranges } = options?.ranges ?? {};
  // Quiet lines under the prompt: why an edit runs another model, what the looks need; on an engine of ours, what it
  // cannot use.
  const notices = isTela
    ? [
        ...(telaStatus && !telaStatus.available && telaStatus.why ? [telaStatus.why] : []),
        ...(shown?.refinedFrom
          ? [`Refined from draft · t*=${shown.refinedFrom.resumeT} · ${shown.refinedFrom.targetQuant.toUpperCase()} (${shown.refinedFrom.steps} steps)`]
          : []),
      ]
    : engine
    ? [
        ...ltxProblems(engine.label, ports, looks.length),
        ...(lipSync ? [`Lip sync starts the clip on the first sound and adds to the prompt: "${ltxLipSyncLine}"`] : []),
        ...(shown?.note ? [shown.note] : []),
      ]
    : caps
    ? [
        ...(editing ? [editModelNotice(caps, data.params)].filter((one) => one !== null) : []),
        ...(type === 'video' ? [sizeNote(caps, data.params)].filter((one) => one !== null) : []),
        ...(type === 'video' ? lookProblems(looks, caps, { first: count('first') > 0, last: count('last') > 0, references }) : []),
      ]
    : [];
  // Studio's time for the clip, when it measured one for such a clip (a named size, no passes set, no looks).
  const refMedia = count('refVideos', 'refAudios') > 0;
  const seconds = useEstimate(caps && type === 'video' && !engine && !isTela ? estimateBody(caps, node, { first: count('first') > 0, references, media: refMedia }) : null);
  // Our own run times, where Studio gives no time.
  const presets = caps && Object.fromEntries(Object.entries(caps.state.presets).map(([key, preset]) => [key, preset.size]));
  const clip = made && { ...runFacts(made.request, { presets }), ...made.facts };
  const facts = typeof seconds === 'number' ? null : nodeFacts(type, data.params, specs, { engine: engine?.id, ports: editing ? ['images'] : ports, caps, clip });
  const negative = data.params['negative'];
  const startFirst =
    engine && (engine.service.state === 'stopped' || engine.service.state === 'failed')
      ? () => control.ask('start', `${engine.label} is not running. Start it?`)
      : undefined;

  const bar = (
    <ParamsBar id={id} params={data.params} specs={specs} catalogue={catalogue} asset={run.running ? undefined : media}>
      {steps && (isTela || engine || caps) && (
        <LengthControl id={id} params={data.params} spec={isTela || engine || !caps ? steps : { ...steps, default: engineSteps(caps, data.params, references > 0) }} name="steps" label="Steps" unit="steps" />
      )}
      {type === 'video' && !engine && !isTela && <LooksPicker id={id} looks={looks} recipes={recipes} />}
      {typeof seconds === 'number' ? (
        <span className="px-2 text-[13px] text-fg-subtle">about {Math.max(1, Math.round(seconds / 60))} min</span>
      ) : (
        <NodeEstimate facts={facts} />
      )}
      {options && !engine && <SamplingControl id={id} params={data.params} ranges={ranges} title="More settings" />}
      {engine && (
        <SamplingControl id={id} params={data.params} ranges={ranges} title="More settings" note={`Empty fields use ${engine.label}'s defaults; an empty seed is new on each run.`}>
          <label className="flex flex-col gap-1.5">
            <span className="text-fg-muted">Negative prompt</span>
            <textarea
              rows={2}
              value={typeof negative === 'string' ? negative : ''}
              placeholder="What the clip should avoid"
              onChange={(event) => updateNode(id, { params: { ...data.params, negative: event.target.value } })}
              className="resize-none rounded-md bg-hover px-2 py-1.5 text-fg outline-none placeholder:text-fg-subtle focus-visible:ring-2 focus-visible:ring-focus"
            />
          </label>
        </SamplingControl>
      )}
      {voiced && (
        <Tooltip label={lipSync ? 'Lip sync: the mouth follows the audio (about twice as slow)' : 'Lip sync is off'}>
          <button
            type="button"
            aria-label="Lip sync"
            aria-pressed={lipSync}
            onClick={() => updateNode(id, { params: { ...data.params, lipSync: !lipSync } })}
            className={`${icon} aria-pressed:bg-hover aria-pressed:text-fg`}
          >
            <MicVocal className="size-4" strokeWidth={1.75} />
          </button>
        </Tooltip>
      )}
      {refVideos && !engine && (
        <Tooltip label={sound ? 'Reference videos give their sound too' : "Reference videos' sound is left out"}>
          <button
            type="button"
            aria-label="Use the reference videos' sound"
            aria-pressed={sound}
            onClick={() => updateNode(id, { params: { ...data.params, reference_video_sound: !sound } })}
            className={icon}
          >
            {sound ? <Volume2 className="size-4" strokeWidth={1.75} /> : <VolumeX className="size-4" strokeWidth={1.75} />}
          </button>
        </Tooltip>
      )}
    </ParamsBar>
  );

  return (
    <NodeFrame id={id} type={type} name={data.name} selected={selected} model={isTela ? model : engine?.label ?? ((caps && type === 'video' && clipEngine(caps, data.params, references > 0)) || model)} bar={bar}>
      <div className="relative">
        <div className={`relative ${mediaClip()}`}>
          {run.running && run.view.state !== 'idle' ? <RunProgress view={run.view} behind={still} /> : still}
          <InputThumbs nodeId={id} />
          {!run.running && shown && data.generations.length > 1 && <History nodeId={id} generations={data.generations} shown={shown} />}
        </div>
        <MediaInputs nodeId={id} ports={mediaInputs(type)} />
        <OutputPort nodeId={id} type={outputType(node)} />
      </div>
      {!run.running && data.draftSession?.state === 'awaiting_approval' && <DraftReviewPanel nodeId={id} draft={data.draftSession} />}
      {engine && <ServiceStrip label={engine.label} service={engine.service} control={control} />}
      <div className={`relative flex items-end gap-3 p-3.5 pl-4 ${engine ? 'border-t border-line' : ''}`}>
        {promptPort[type] === undefined ? (
          <p className="min-w-0 flex-1 self-center text-[13px] text-fg-subtle">Upscales the connected video</p>
        ) : (
          <PromptEditor id={id} value={data.prompt} placeholder={engine ? '[VISUAL] what is seen [SPEECH] what is said [SOUNDS] what is heard' : `Describe the ${noun} you want`} />
        )}
        <RunButton id={id} run={run} {...(startFirst ? { onRun: startFirst } : {})} />
        <TextInputs nodeId={id} ports={textInputs(type)} />
      </div>
      <LookChips id={id} looks={looks} recipes={recipes} />
      {notices.map((notice) => (
        <p key={notice} className="-mt-1 px-4 pb-3 text-xs text-fg-subtle">
          {notice}
        </p>
      ))}
      <RunError id={id} error={run.error} />
    </NodeFrame>
  );
}
