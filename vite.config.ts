import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/**
 * 오프라인용: 빌드 결과와 public 파일 목록으로 sw.js와 precache.json을 만든다.
 * 버전은 모든 파일 내용의 해시라서, 내용이 바뀌면 새 서비스 워커가 된다.
 */
function offline(): Plugin {
  return {
    name: 'offline-precache',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const hash = createHash('sha256');
      const built = Object.keys(bundle)
        .filter((f) => !f.endsWith('.map'))
        .sort();
      for (const f of built) {
        const b = bundle[f]!;
        hash.update(f);
        hash.update(b.type === 'chunk' ? b.code : typeof b.source === 'string' ? b.source : Buffer.from(b.source));
      }
      const pub = walk('public')
        .map((p) => relative('public', p).replace(/\\/g, '/'))
        .sort();
      for (const f of pub) {
        hash.update(f);
        hash.update(readFileSync(join('public', f)));
      }
      const template = readFileSync('src/sw-template.js', 'utf8');
      hash.update(template);
      const version = hash.digest('hex').slice(0, 12);
      const files = [...new Set(['index.html', 'precache.json', ...built, ...pub])].map((f) => `./${f}`);
      this.emitFile({ type: 'asset', fileName: 'precache.json', source: JSON.stringify({ version, files }) });
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template.replace("'__VERSION__'", JSON.stringify(version)).replace('__FILES__', JSON.stringify(files)),
      });
    },
  };
}

// 상대 경로라서 하위 폴더(GitHub Pages /history-hunt-ar/)에 올려도 그대로 동작한다.
export default defineConfig({
  base: './',
  plugins: [offline()],
  build: { chunkSizeWarningLimit: 1500 },
});
