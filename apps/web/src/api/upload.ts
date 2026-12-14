import { assetPathSchema } from '@spark-flow/core';
import { z } from 'zod';

const uploadedSchema = z.object({ path: assetPathSchema });

// XHR rather than fetch: only XHR reports upload progress. Uploads directly to Spark Flow's own media folder.
export function uploadFile(file: File, onProgress: (fraction: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/app-api/media/upload');
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
    xhr.onerror = () => reject(new Error('The upload could not reach the server'));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error(`The upload was refused (${xhr.status})`));
      try {
        resolve(uploadedSchema.parse(JSON.parse(xhr.responseText)).path);
      } catch {
        reject(new Error('The server answered the upload with something unexpected'));
      }
    };
    const body = new FormData();
    body.append('file', file);
    xhr.send(body);
  });
}
