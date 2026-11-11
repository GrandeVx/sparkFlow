import { assetFromPath, uploadSuffixes } from '@spark-flow/core';
import { uploadFile } from '../api/upload';
import { useCanvas, type Upload } from '../canvas/store';
import { changeLeftFlow, leftFailed, saveNow } from '../flow/autosave';

// The suffixes Studio takes, for the file picker.
export const ACCEPT = Object.values(uploadSuffixes).flat().join(',');

// Whether Studio takes a file of this name.
export const isUploadable = (file: File) => assetFromPath(file.name) !== null;

// Uploads `file` into the Upload node `id` of the open flow, reporting progress and errors on the node. It may end
// after the user left that flow: then the file goes into that flow through the server, never into the one open.
export async function startUpload(id: string, file: File): Promise<void> {
  const flow = useCanvas.getState().meta;
  if (!flow) return;
  const here = () => useCanvas.getState().meta?.id === flow.id;
  const show = (upload: Upload | null) => here() && useCanvas.getState().setUpload(id, upload);
  if (!isUploadable(file)) {
    show({ progress: 0, error: `${file.name} is not a picture, clip or sound Studio takes` });
    return;
  }
  show({ progress: 0 });
  try {
    const path = await uploadFile(file, (progress) => show({ progress }));
    const asset = assetFromPath(path);
    if (asset === null) throw new Error('Studio stored the file under a name it cannot serve');
    if (here()) {
      useCanvas.getState().updateNode(id, { asset, name: file.name });
      show(null);
      void saveNow();
      return;
    }
    await changeLeftFlow(flow.id, flow.name, (stored) => ({
      ...stored,
      nodes: stored.nodes.map((node) => (node.id === id ? { ...node, asset, name: file.name } : node)),
    }));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The upload failed';
    if (here()) show({ progress: 0, error: message });
    else leftFailed(flow.id, flow.name, `the upload of ${file.name} failed: ${message}`);
  }
}
