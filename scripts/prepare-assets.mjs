// Blender 결과를 앱용으로 정리한다.
// - GLB: 중복 제거, 정점 합치기, 텍스처를 JPEG(최대 1024px)로. Scene Viewer·Quick Look이 읽는 형식만 쓴다.
// - 미리보기: WebP 512px(3D를 못 불러올 때 대신 보여 줌)
// - 실루엣: 카드와 도감의 잠긴 칸에 쓰는 검은 그림자 WebP
// 사용: node scripts/prepare-assets.mjs [GLB 폴더=work/glb] [PNG 폴더=work/png]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress, weld } from '@gltf-transform/functions';
import sharp from 'sharp';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

const [glbDir = 'work/glb', pngDir = 'work/png'] = process.argv.slice(2);
const modelsOut = 'public/models';
const imagesOut = 'public/images';
mkdirSync(modelsOut, { recursive: true });
mkdirSync(imagesOut, { recursive: true });

const MAX_BYTES = 1024 * 1024;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

for (const file of readdirSync(glbDir).filter((f) => /^\d-\d\d\.glb$/.test(f))) {
  const doc = await io.read(join(glbDir, file));
  await doc.transform(
    dedup(),
    weld(),
    textureCompress({ encoder: sharp, targetFormat: 'jpeg', resize: [1024, 1024], quality: 85 }),
    prune(),
  );
  const out = join(modelsOut, file);
  await io.write(out, doc);
  const size = statSync(out).size;
  if (size > MAX_BYTES) throw new Error(`${file}가 1MB를 넘습니다: ${size}`);
  console.log(`${file} ${(size / 1024).toFixed(0)}KB`);
}

for (const file of readdirSync(pngDir).filter((f) => /^\d-\d\d\.png$/.test(f))) {
  const id = basename(file, '.png');
  const src = sharp(join(pngDir, file)).trim();
  await src.clone().resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 82 }).toFile(join(imagesOut, `${id}.webp`));
  // 알파만 남겨 짙은 남색 그림자로
  const { data, info } = await src.clone().resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 38;
    data[i + 1] = 44;
    data[i + 2] = 66;
  }
  await sharp(data, { raw: info }).webp({ quality: 80 }).toFile(join(imagesOut, `${id}-s.webp`));
  console.log(`${id}.webp, ${id}-s.webp`);
}
