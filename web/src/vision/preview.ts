import { FaceLandmarker, PoseLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { visible } from './pose';

export function createPreview(container: HTMLElement) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', 'Mirrored vision preview');
  Object.assign(canvas.style, {
    display: 'block',
    width: '160px',
    maxWidth: '100%',
    height: 'auto',
    transform: 'scaleX(-1)',
    borderRadius: '10px',
    overflow: 'hidden',
  });
  const ctx = canvas.getContext('2d');
  container.append(canvas);
  let debug = new URLSearchParams(window.location.search).get('debug') === '1';

  function overlay(points: NormalizedLandmark[], links: { start: number; end: number }[], color: string, pose: boolean) {
    if (!ctx) return;
    ctx.beginPath();
    for (const { start, end } of links) {
      const a = points[start];
      const b = points[end];
      if (!a || !b || (pose && (!visible(a) || !visible(b)))) continue;
      ctx.moveTo(a.x * canvas.width, a.y * canvas.height);
      ctx.lineTo(b.x * canvas.width, b.y * canvas.height);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  return {
    toggle() {
      debug = !debug;
    },
    draw(video: HTMLVideoElement, face?: NormalizedLandmark[], pose?: NormalizedLandmark[]) {
      if (!ctx || canvas.hidden || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return;
      const width = 360;
      const height = Math.round(width * video.videoHeight / video.videoWidth);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.drawImage(video, 0, 0, width, height);
      if (debug) {
        if (pose) overlay(pose, PoseLandmarker.POSE_CONNECTIONS, '#70efff', true);
        if (face) overlay(face, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, '#ffdd72', false);
      }
    },
    dispose() { canvas.remove(); },
  };
}
