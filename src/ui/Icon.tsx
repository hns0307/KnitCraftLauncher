/** Original 24-unit stroke icons. Their accessible names belong to the controls. */
const PATHS = {
  home: 'M3 10 12 3l9 7v9a2 2 0 0 1-2 2h-5v-7h-4v7H5a2 2 0 0 1-2-2Z',
  downloads: 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  tools: 'M3 8h18v12H3zM8 8V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v3M3 12h18m-14 0v2m10-2v2',
  settings: 'm9 4 1-2h4l1 2 2 1 2.5-.2 2 3.4L20 11v2l1.5 2.8-2 3.4L17 19l-2 1-1 2h-4l-1-2-2-1-2.5.2-2-3.4L4 13v-2L2.5 8.2l2-3.4L7 5Zm6.5 8a3.5 3.5 0 1 0-7 0 3.5 3.5 0 0 0 7 0',
  tasks: 'M10 5h10m-10 7h10m-10 7h10M3 5l1.5 1.5L7 3.8M3 12l1.5 1.5L7 10.8M3 19l1.5 1.5L7 17.8',
  search: 'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16',
  plus: 'M12 5v14M5 12h14', arrow: 'M4 12h16m-6-6 6 6-6 6', close: 'm6 6 12 12M6 18 18 6',
  check: 'm4 12 5 5L20 6', play: 'M6 4.7a1.2 1.2 0 0 1 1.8-1l12 7.3a1.2 1.2 0 0 1 0 2l-12 7.3a1.2 1.2 0 0 1-1.8-1Z',
  cube: 'm12 2 9 5v10l-9 5-9-5V7Zm0 10 9-5m-9 5L3 7m9 5v10M7.5 4.5l9 5',
  palette: 'M21.5 11c0-4.8-4.6-8.5-9.5-8.5a9.5 9.5 0 0 0 0 19c2.2 0 2.6-1.3 1.7-2.8-1.5-2.8.7-4.3 3.1-4 2.9.3 4.7-1.2 4.7-3.7ZM7 10h.1M11 7h.1M16 8h.1M7.5 15h.1',
  folder: 'M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
  java: 'M4 10h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5ZM17 11h1a3 3 0 0 1 0 6h-1M7 6V4m4 2V2m4 4V4',
  refresh: 'M4 9a8 8 0 0 1 14-3l2 3m0-5v5h-5m5 6a8 8 0 0 1-14 3l-2-3m0 5v-5h5',
  more: 'm7 10 5 5 5-5', monitor: 'M3 4h18v13H3zM8 21h8m-4-4v4',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18m-9-9c-5 5-5 13 0 18 5-5 5-13 0-18Z',
  layers: 'm12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 6v6l4 2',
  navigate: 'M3 4h6v6H3zM15 4h6v6h-6zM3 15h6v6H3zM15 15h6v6h-6z',
  alert: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v6m0 4v-.1',
};

export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"
    fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>;
}

/** A folded K, with separate faces to stay legible on every rail. */
export function KnitMark() {
  return <svg viewBox="0 0 40 42" className="brand-symbol" aria-hidden="true">
    <path fill="var(--mark-top)" d="M20 0 39 10 20 21 1 10Z" />
    <path fill="var(--mark-side)" d="M1 10 20 21v21L1 31Z" />
    <path fill="var(--mark-front)" d="m20 21 19-11v21L20 42Z" />
    <path fill="#fff" d="m23 22 3.7-2v5.3l5-8.1 5.2-2.8-6.3 9.9 6.3 4.8-4.9 2.7-5.3-4.4V35L23 37Z" />
    <path fill="#fff" opacity=".65" d="m5 17 4 2.3v4.5l-4-2.3Zm5 7.3 4 2.2V31l-4-2.2Z" />
  </svg>;
}

export function pageIcon(route: string): IconName {
  switch (route) {
    case 'home': case 'downloads': case 'tools': case 'settings': case 'tasks': return route;
    default: return 'navigate';
  }
}
