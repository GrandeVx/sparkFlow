import type { NodeProps } from '@xyflow/react';
import { Upload } from 'lucide-react';
import { useRef } from 'react';
import { useCanvas } from '../canvas/store';
import type { CanvasNode } from '../flow/convert';
import { ACCEPT, startUpload } from '../upload/startUpload';
import { Media } from './Media';
import { mediaClip, NodeFrame } from './NodeFrame';
import { ParamsBar } from './ParamsBar';
import { OutputPort } from './PortHandle';

// A picture, clip or sound from this Mac, uploaded to Studio.
export function UploadNode({ id, type, data, selected }: NodeProps<CanvasNode>) {
  const upload = useCanvas((state) => state.uploads[id]);
  const input = useRef<HTMLInputElement>(null);
  const choose = () => input.current?.click();
  const busy = upload !== undefined && upload.error === undefined;

  const bar = (
    <ParamsBar id={id} params={data.params} specs={{}} asset={data.asset}>
      {data.asset && (
        <button
          type="button"
          onClick={choose}
          disabled={busy}
          className="h-8 rounded-lg px-2.5 text-[13px] font-medium hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
        >
          Replace
        </button>
      )}
    </ParamsBar>
  );

  return (
    <NodeFrame id={id} type={type} name={data.name} selected={selected} bar={bar}>
      <div className="relative">
        <div className={mediaClip(!upload?.error)}>
          <input
            ref={input}
            type="file"
            accept={ACCEPT}
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void startUpload(id, file);
            }}
          />
          {busy ? (
            <div className="flex aspect-video flex-col items-center justify-center gap-3 bg-media px-10 text-[13px] text-fg-muted">
              Uploading {Math.round(upload.progress * 100)}%
              <div className="h-1 w-full overflow-hidden rounded-full bg-hover">
                <div className="h-full rounded-full bg-fg transition-[width]" style={{ width: `${upload.progress * 100}%` }} />
              </div>
            </div>
          ) : data.asset ? (
            <Media asset={data.asset} frameFrom={id} />
          ) : (
            <button
              type="button"
              onClick={choose}
              className="nodrag flex aspect-video w-full flex-col items-center justify-center gap-2 bg-media text-[13px] text-fg-subtle hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none focus-visible:ring-inset"
            >
              <Upload className="size-5" strokeWidth={1.5} />
              <span>
                Drop a file on the canvas or <span className="text-fg underline underline-offset-2">choose one</span>
              </span>
            </button>
          )}
        </div>
        <OutputPort nodeId={id} type={data.asset?.type ?? null} />
      </div>
      {upload?.error && (
        <p role="alert" className="border-t border-line px-4 py-2.5 text-[13px] text-danger">
          {upload.error}
        </p>
      )}
    </NodeFrame>
  );
}
