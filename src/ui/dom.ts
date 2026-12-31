type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Builds elements from plain values. Text always becomes a text node, never markup. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && !k.startsWith('aria')) (el as unknown as Props)[k] = v;
    else el.setAttribute(k, String(v));
  }
  el.append(...children.flat().filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return el;
}

export const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const PATHS: Record<string, string> = {
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  micoff: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3M4 3l16 18',
  keys: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8',
  gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  close: 'M6 6l12 12M18 6L6 18',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4',
  cloud: 'M7 18a4 4 0 0 1-.5-8A6 6 0 0 1 18 10a4 4 0 0 1 0 8z',
  rain: 'M7 14a4 4 0 0 1-.5-8A6 6 0 0 1 18 6a4 4 0 0 1 0 8M8 18l-1 3M13 18l-1 3M18 18l-1 3',
  snow: 'M7 14a4 4 0 0 1-.5-8A6 6 0 0 1 18 6a4 4 0 0 1 0 8M8 18h.01M12 20h.01M16 18h.01',
  storm: 'M7 14a4 4 0 0 1-.5-8A6 6 0 0 1 18 6a4 4 0 0 1 0 8M13 11l-3 5h4l-3 5',
  fog: 'M4 8h16M6 12h12M4 16h16',
};

export function icon(name: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', PATHS[name] ?? '');
  s.append(p);
  return s;
}
