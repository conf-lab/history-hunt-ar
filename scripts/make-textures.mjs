// 3D 모델에 입힐 텍스처를 SVG로 그려 PNG로 만든다. 모두 학습용 재현이다(실물 사진 아님).
// 사용: node scripts/make-textures.mjs [출력 폴더=work/tex]
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] ?? 'work/tex';
mkdirSync(out, { recursive: true });

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}">${body}</svg>`;

/** 세로쓰기: 오른쪽 줄부터 왼쪽으로, 위에서 아래로. */
function vertical(lines, { x0, y0, col, row, size, font, fill = '#2a2018' }) {
  let s = '';
  lines.forEach((line, i) => {
    [...line].forEach((ch, j) => {
      s += `<text x="${x0 - i * col}" y="${y0 + j * row}" font-family="${font}" font-size="${size}" fill="${fill}" text-anchor="middle">${esc(ch)}</text>`;
    });
  });
  return s;
}

const paper = (w, h, color = '#efe3c4') =>
  `<rect width="${w}" height="${h}" fill="${color}"/>` +
  // 오래된 종이 얼룩
  `<rect width="${w}" height="${h}" fill="url(#age)"/>` +
  `<defs><radialGradient id="age" cx="50%" cy="50%" r="75%"><stop offset="60%" stop-color="#000" stop-opacity="0"/><stop offset="100%" stop-color="#7a5a2a" stop-opacity="0.35"/></radialGradient></defs>`;

// 3·1 독립 선언서 첫머리(1919년 원문, 저작권 만료)
const declaration = () => {
  const w = 1024, h = 768;
  const lines = [
    '宣言書',
    '',
    '吾等은玆에我朝鮮의獨立國임과',
    '朝鮮人의自主民임을宣言하노라',
    '此로써世界萬邦에告하야人類平',
    '等의大義를克明하며此로써子孫',
    '萬代에誥하야民族自存의正權을',
    '永有케하노라半萬年歷史의權威',
    '를仗하야此를宣言함이며二千萬',
    '民衆의誠忠을合하야此를佈明함',
    '이며民族의恒久如一한自由發展',
    '을爲하야此를主張함이며人類的',
    '良心의發露에基因한世界改造의',
    '大機運에順應幷進하기爲하야此',
    '를提起함이니是ㅣ天의明命이며',
  ];
  let body = paper(w, h) + vertical(lines.slice(0, 1), { x0: w - 70, y0: 110, col: 0, row: 64, size: 56, font: 'Batang' });
  body += vertical(lines.slice(2), { x0: w - 170, y0: 62, col: 62, row: 45, size: 38, font: 'Batang' });
  return svg(w, h, body);
};

// 독립 공채(학습용 재현): 테두리와 글자만 단순하게
const bond = () => {
  const w = 1024, h = 640;
  let body = paper(w, h, '#f1e6cc');
  body += `<rect x="24" y="24" width="${w - 48}" height="${h - 48}" fill="none" stroke="#6b3b22" stroke-width="10"/>`;
  body += `<rect x="46" y="46" width="${w - 92}" height="${h - 92}" fill="none" stroke="#6b3b22" stroke-width="3"/>`;
  body += `<text x="${w / 2}" y="150" font-family="Batang" font-size="52" text-anchor="middle" fill="#3a2418">大韓民國臨時政府</text>`;
  body += `<text x="${w / 2}" y="290" font-family="Batang" font-size="110" text-anchor="middle" fill="#7a1f1f" letter-spacing="18">獨立公債</text>`;
  body += `<circle cx="180" cy="430" r="78" fill="none" stroke="#7a1f1f" stroke-width="8"/>`;
  body += `<text x="180" y="458" font-family="Batang" font-size="80" text-anchor="middle" fill="#7a1f1f">拾</text>`;
  body += `<circle cx="${w - 180}" cy="430" r="78" fill="none" stroke="#7a1f1f" stroke-width="8"/>`;
  body += `<text x="${w - 180}" y="458" font-family="Batang" font-size="80" text-anchor="middle" fill="#7a1f1f">圓</text>`;
  body += `<text x="${w / 2}" y="420" font-family="Batang" font-size="34" text-anchor="middle" fill="#3a2418">獨立後 元金과 利子를 還報함</text>`;
  body += `<text x="${w / 2}" y="560" font-family="Malgun Gothic" font-size="26" text-anchor="middle" fill="#6b4a32">학습용 재현</text>`;
  return svg(w, h, body);
};

// 《우리말 큰사전》 원고(학습용 재현): 원고지에 손글씨 느낌의 올림말
const dictionary = () => {
  const w = 768, h = 1024;
  let body = paper(w, h, '#f4ead3');
  const cols = 12, rows = 17, cw = 52, ch = 52, x0 = 72, y0 = 90;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      body += `<rect x="${x0 + c * cw}" y="${y0 + r * ch}" width="${cw}" height="${ch}" fill="none" stroke="#c0503a" stroke-width="1.5"/>`;
    }
  }
  const entries = [
    '가갸날 한글날의 처음 이름',
    '겨레 같은 핏줄을 이은 민족',
    '나라 한 겨레가 사는 땅',
    '말 생각을 소리로 나타냄',
    '말모이 사전을 일컫는 말',
    '우리말 우리 겨레의 말',
    '한글 우리나라 글자',
  ];
  entries.forEach((e, i) => {
    [...e].slice(0, cols).forEach((chr, j) => {
      body += `<text x="${x0 + j * cw + cw / 2}" y="${y0 + (i * 2 + 1) * ch + 38}" font-family="Malgun Gothic" font-size="34" text-anchor="middle" fill="#1e2a52">${esc(chr)}</text>`;
    });
  });
  body += `<text x="${w / 2}" y="60" font-family="Malgun Gothic" font-size="30" text-anchor="middle" fill="#6b4a32">학습용 재현</text>`;
  return svg(w, h, body);
};

// 태극기: 국기법 규격(가로:세로=3:2, 태극 지름=세로의 1/2, 괘 길이=지름의 1/2, 효 폭=지름의 1/12)
const taegukgi = () => {
  const w = 1200, h = 800;
  const body = `<g transform="translate(${w / 2} ${h / 2}) scale(${h / 48})">
<rect x="-36" y="-24" width="72" height="48" fill="#fff"/>
<g transform="rotate(-56.3099)">
  <g id="b2"><path id="b" d="M-6-25H6M-6-22H6M-6-19H6" stroke="#000" stroke-width="2"/><use xlink:href="#b" y="44"/></g>
  <path stroke="#fff" d="M0,17v10"/>
  <circle fill="#CD2E3A" r="12"/>
  <path fill="#0047A0" d="M0-12A6,6 0 0 0 0,0A6,6 0 0 1 0,12A12,12 0 0 1 0-12Z"/>
</g>
<g transform="rotate(-123.6901)">
  <use xlink:href="#b2"/>
  <path stroke="#fff" d="M0-23.5v3M0,17v3.5M0,23.5v3"/>
</g></g>`;
  return svg(w, h, body);
};

// 38도선 표지판(학습용 재현)
const sign38 = () => {
  const w = 1024, h = 512;
  let body = `<rect width="${w}" height="${h}" fill="#f2efe4"/><rect x="18" y="18" width="${w - 36}" height="${h - 36}" fill="none" stroke="#202020" stroke-width="14"/>`;
  body += `<text x="${w / 2}" y="190" font-family="Batang" font-size="130" text-anchor="middle" fill="#1a1a1a">北緯 38度線</text>`;
  body += `<text x="${w / 2}" y="330" font-family="Arial" font-weight="bold" font-size="92" text-anchor="middle" fill="#9a1d1d">38th PARALLEL</text>`;
  body += `<text x="${w / 2}" y="440" font-family="Malgun Gothic" font-size="44" text-anchor="middle" fill="#333">북위 38도선 · 학습용 재현</text>`;
  return svg(w, h, body);
};

// 5·10 총선거 기호판(학습용 재현): 후보자 기호를 작대기 수로 나타냄
const ballotBoard = () => {
  const w = 1024, h = 640;
  let body = `<rect width="${w}" height="${h}" fill="#f3ecd8"/>`;
  body += `<text x="${w / 2}" y="92" font-family="Malgun Gothic" font-weight="bold" font-size="64" text-anchor="middle" fill="#222">5·10 총선거 후보자 기호</text>`;
  for (let i = 1; i <= 3; i++) {
    const x = 60 + (i - 1) * 320;
    body += `<rect x="${x}" y="150" width="280" height="400" fill="#fff" stroke="#333" stroke-width="5"/>`;
    body += `<text x="${x + 140}" y="230" font-family="Malgun Gothic" font-size="54" text-anchor="middle" fill="#222">기호 ${i}</text>`;
    for (let k = 0; k < i; k++) {
      const sx = x + 140 + (k - (i - 1) / 2) * 56;
      body += `<rect x="${sx - 12}" y="290" width="24" height="210" fill="#111"/>`;
    }
  }
  body += `<text x="${w / 2}" y="610" font-family="Malgun Gothic" font-size="30" text-anchor="middle" fill="#555">학습용 재현</text>`;
  return svg(w, h, body);
};

const ballotBox = () => {
  const w = 512, h = 512;
  let body = `<rect width="${w}" height="${h}" fill="#8a5a33"/>`;
  for (let y = 0; y < h; y += 23) body += `<rect y="${y}" width="${w}" height="2" fill="#6e4524" opacity="0.6"/>`;
  body += `<rect x="96" y="150" width="320" height="200" fill="#efe6cf" stroke="#3a2412" stroke-width="6"/>`;
  body += `<text x="256" y="290" font-family="Batang" font-size="84" text-anchor="middle" fill="#2a1a10">投票函</text>`;
  return svg(w, h, body);
};

const blackboard = () => {
  const w = 1024, h = 512;
  let body = `<rect width="${w}" height="${h}" fill="#5b4128"/><rect x="24" y="24" width="${w - 48}" height="${h - 48}" fill="#2f4a3a"/>`;
  body += `<text x="${w / 2}" y="170" font-family="Malgun Gothic" font-size="96" text-anchor="middle" fill="#f4f1e6">천막 학교</text>`;
  body += `<text x="${w / 2}" y="330" font-family="Malgun Gothic" font-size="80" text-anchor="middle" fill="#f4f1e6" opacity="0.85">가 갸 거 겨 고 교</text>`;
  body += `<text x="${w / 2}" y="440" font-family="Malgun Gothic" font-size="56" text-anchor="middle" fill="#f4f1e6" opacity="0.7">1 + 2 = 3</text>`;
  return svg(w, h, body);
};

const textures = { declaration, bond, dictionary, taegukgi, sign38, ballotBoard, ballotBox, blackboard };
for (const [name, make] of Object.entries(textures)) {
  await sharp(Buffer.from(make())).png().toFile(join(out, `${name}.png`));
  console.log(`${name}.png`);
}
