// 배포 전 점검: 이미지 권리 점검표에서 "사용"인 파일만 dist에 들어갔는지, 교과서 PDF가 없는지,
// sw.js와 precache.json이 맞는지, 모델이 1MB 이하인지 확인한다.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const DIST = 'dist';
const errors = [];

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(DIST).map((p) => relative(DIST, p).replace(/\\/g, '/'));

// 1. 점검표의 "사용" 행에서 허용 패턴을 만든다. "a/3-01.webp ~ a/3-12.webp" 형태를 펼친다.
const md = readFileSync('docs/image-rights.md', 'utf8');
const allowed = new Set();
for (const line of md.split('\n')) {
  const cells = line.split('|').map((c) => c.trim());
  if (cells.length < 8 || cells.at(-2) !== '사용') continue;
  const spec = cells[1];
  const m = /^(\S+?)(\d)-(\d\d)(\S*)\s*~\s*\S+?\d-(\d\d)\S*$/.exec(spec);
  if (m) {
    const [, pre, unit, from, post, to] = m;
    for (let i = Number(from); i <= Number(to); i++) allowed.add(`${pre}${unit}-${String(i).padStart(2, '0')}${post}`);
  } else allowed.add(spec);
}
for (const f of files) {
  if (/^(images|models)\//.test(f) && !allowed.has(f)) errors.push(`점검표에 "사용"으로 없는 그림/모델: ${f}`);
  if (/\.pdf$/i.test(f)) errors.push(`PDF가 배포본에 있음: ${f}`);
  if (f.endsWith('.glb') && statSync(join(DIST, f)).size > 1024 * 1024) errors.push(`1MB 초과 모델: ${f}`);
}

// 2. 오프라인 목록
for (const f of ['sw.js', 'precache.json', 'index.html']) if (!existsSync(join(DIST, f))) errors.push(`${f} 없음`);
if (existsSync(join(DIST, 'precache.json'))) {
  const { version, files: list } = JSON.parse(readFileSync(join(DIST, 'precache.json'), 'utf8'));
  const sw = readFileSync(join(DIST, 'sw.js'), 'utf8');
  if (!sw.includes(JSON.stringify(version))) errors.push('sw.js와 precache.json의 버전이 다름');
  for (const f of list) if (!existsSync(join(DIST, f))) errors.push(`미리 받기 목록의 파일이 없음: ${f}`);
  for (const f of files) if (f !== 'sw.js' && !list.includes(`./${f}`)) errors.push(`미리 받기 목록에 빠진 파일: ${f}`);
  if (sw.includes('__FILES__') || sw.includes('__VERSION__')) errors.push('sw.js 자리표시자가 남음');
}

if (errors.length) {
  console.error('배포 점검 실패:\n' + errors.map((e) => ` - ${e}`).join('\n'));
  process.exit(1);
}
console.log(`배포 점검 통과: 파일 ${files.length}개, 허용 그림·모델 ${allowed.size}개`);
