/** 작은 DOM 도우미. 글은 항상 textContent로 넣어 HTML로 해석되지 않게 한다. */
type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> & { class?: string; on?: Record<string, (e: Event) => void> };

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) node.addEventListener(ev, fn);
    else if (k === 'text') node.textContent = String(v);
    else if (k in node && typeof v !== 'string') (node as unknown as Record<string, unknown>)[k] = v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

export function button(label: string, onClick: () => void, cls = '', extra: Props = {}) {
  return el('button', { type: 'button', class: cls, on: { click: onClick }, ...extra }, label);
}

export function link(label: string, href: string, cls = 'button') {
  return el('a', { href, class: cls }, label);
}

let toastTimer = 0;
export function toast(text: string, seconds = 4) {
  const t = document.getElementById('toast')!;
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), seconds * 1000);
}
