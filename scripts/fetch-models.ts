import { copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { localAsset, modelAssets } from '../web/src/vision/assets';

const publicRoot = new URL('../web/public/', import.meta.url);
await mkdir(new URL('mediapipe/', publicRoot), { recursive: true });

// Use the WASM shipped with the same package as the browser's JS bindings.
const names = ['vision_wasm_internal', 'vision_wasm_module_internal'];
for (const part of names) {
  for (const ext of ['js', 'wasm']) {
    const name = part + '.' + ext;
    const source = new URL(import.meta.resolve('@mediapipe/tasks-vision/' + name));
    await copyFile(source, new URL('mediapipe/' + name, publicRoot));
  }
}

for (const source of Object.values(modelAssets)) {
  const target = new URL(localAsset(source).slice(1), publicRoot);
  const temporary = new URL(target.href + '.' + process.pid + '.part');
  try {
    const res = await fetch(source, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(source + ' returned HTTP ' + res.status);
    const bytes = Buffer.from(await res.arrayBuffer());
    // A .task bundle is a ZIP archive with an end-of-central-directory record.
    if (!bytes.subarray(-22).includes(Buffer.from([80, 75, 5, 6]))) throw new Error('Invalid model archive: ' + source);
    await writeFile(temporary, bytes);
    await rename(temporary, target);
    console.log(basename(target.pathname), bytes.length, 'bytes');
  } finally {
    await rm(temporary, { force: true });
  }
}
