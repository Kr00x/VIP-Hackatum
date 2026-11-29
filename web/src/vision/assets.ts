export const wasmSource = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
export const modelAssets = {
  face: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  pose: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
};

export function localAsset(source: string): string {
  return '/mediapipe/' + source.slice(source.lastIndexOf('/') + 1);
}

export async function preferLocal(source: string): Promise<string> {
  const path = localAsset(source);
  try {
    const response = await fetch(path, { method: 'HEAD' });
    // A missing file on a single-page host may return index.html with HTTP 200.
    if (response.ok && !response.headers.get('content-type')?.includes('text/html')) return path;
  } catch { /* The remote asset remains available if the local probe fails. */ }
  return source;
}
