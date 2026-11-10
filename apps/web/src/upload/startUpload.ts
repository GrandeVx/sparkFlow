import { assetFromPath, uploadSuffixes } from '@spark-flow/core';
import { uploadFile } from '../api/upload';
import { useCanvas } from '../canvas/store';

// The suffixes Studio takes, for the file picker.
export const ACCEPT = Object.values(uploadSuffixes).flat().join(',');

// Whether Studio takes a file of this name.
export const isUploadable = (file: File) => assetFromPath(file.name) !== null;

// Uploads `file` into the Upload node `id`, reporting progress and errors on the node.
export async function startUpload(id: string, file: File): Promise<void> {
  const { setUpload, updateNode } = useCanvas.getState();
  if (!isUploadable(file)) {
    setUpload(id, { progress: 0, error: `${file.name} is not a picture, clip or sound Studio takes` });
    return;
  }
  setUpload(id, { progress: 0 });
  try {
    const path = await uploadFile(file, (progress) => setUpload(id, { progress }));
    const asset = assetFromPath(path);
    if (asset === null) throw new Error('Studio stored the file under a name it cannot serve');
    updateNode(id, { asset, name: file.name });
    setUpload(id, null);
  } catch (error) {
    setUpload(id, { progress: 0, error: error instanceof Error ? error.message : 'The upload failed' });
  }
}
