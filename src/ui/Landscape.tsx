import { memo, useId } from 'react';
import { Airship, Cabin, Citadel, Observatory } from './Landmarks.js';
import type { ThemeId } from './themes.js';

const WORLDS = {
  forest: {
    sky: '#60bfe3', horizon: '#fff4ac', sun: '#fffadc', cloud: '#fffbe4', far: '#78b8be', near: '#49969a',
    shore: '#318882', water: '#69c8bd', wave: '#c3efcb', rock: '#705554', shade: '#3c4949',
    grass: '#70a748', light: '#bde36a', leaf: '#298362', pine: '#13564e', deep: '#0a3c3b', flower: '#ffd154',
  },
  sky: {
    sky: '#2687d7', horizon: '#9aedff', sun: '#ffffeb', cloud: '#f4faff', far: '#97cceb', near: '#68aadf',
    shore: '#638fc0', water: '#bfdff5', wave: '#f1fcff', rock: '#8b7d81', shade: '#545875',
    grass: '#68ba93', light: '#d7f38a', leaf: '#45959f', pine: '#226385', deep: '#163f65', flower: '#fff3a0',
  },
  night: {
    sky: '#191641', horizon: '#e377a1', sun: '#fff0be', cloud: '#b383cc', far: '#8e5caa', near: '#56488a',
    shore: '#453b78', water: '#655098', wave: '#d49ec9', rock: '#563852', shade: '#282340',
    grass: '#775992', light: '#d481bf', leaf: '#65549a', pine: '#40316c', deep: '#1b1a3f', flower: '#ffd57b',
  },
  sand: {
    sky: '#e66746', horizon: '#ffda82', sun: '#fff0ab', cloud: '#ffc682', far: '#e59050', near: '#c76848',
    shore: '#a4503b', water: '#eba055', wave: '#ffcc78', rock: '#a44937', shade: '#723a36',
    grass: '#dc8543', light: '#ffd179', leaf: '#6c8559', pine: '#3b6150', deep: '#333e3a', flower: '#fce486',
  },
};

type World = typeof WORLDS[ThemeId];

/** A stepped ridge through hand-placed waypoints, in a 640 × 200 view box. */
function ridge(points: readonly number[], step: number): string {
  let path = 'M0 210';
  for (let x = 0; x < 640; x += step) {
    const t = x * (points.length - 1) / 640;
    const i = Math.floor(t);
    const height = points[i]! + (points[i + 1]! - points[i]!) * (t - i) + 3 * Math.sin(x * 1.35);
    path += 'V' + Math.round(height / 4) * 4 + 'h' + step;
  }
  return path + 'V210Z';
}

const FAR = ridge([100, 68, 86, 32, 77, 67, 104, 66, 38, 72, 100, 66, 100, 62, 87, 27, 84], 8);
const MID = ridge([135, 60, 102, 86, 113, 97, 60, 96, 110, 90, 120, 109, 100, 115, 68, 61, 105], 5);
const NEAR = ridge([148, 99, 110, 98, 126, 98, 75, 100, 120, 124, 114, 138, 136, 113, 101, 85, 55], 4);
const STARS = Array.from({ length: 160 }, (_, i) => 'M' + (198 + i * 137 % 449) + ' ' + (i * i * 7 % 103) +
  (i % 9 === 0 ? 'h2v-2h1v2h2v1h-2v2h-1v-2h-2Z' : 'h1v1h-1Z')).join('');
const WAVES = Array.from({ length: 45 }, (_, i) => 'M' + (130 + i * 127 % 365) + ' ' + (147 + 3 * (i * 11 % 17)) +
  'h' + (i % 7 * 4 + 3) + 'v1h-' + (i % 7 * 4 + 3) + 'Z').join('');

function Clouds({ color }: { color: string }) {
  return <g fill={color} opacity=".84">
    <path d="M272 35h16V25h22v-7h30v7h8v9h28v7H272zm-104 9h55v-7h18v13h-73zm306 7h27v-8h13V32h36v8h9v7h30v7H474z" />
    <path opacity=".62" d="M313 47h42v3h-42zm121-29h19v-5h29v8h-48zm93 42h37v3h-37zm-289 4h19v-7h27v12h-46z" />
  </g>;
}

function Highland({ world, desert }: { world: World; desert: boolean }) {
  return <>
    <path fill={world.far} d={FAR} />
    {!desert && <path fill={world.cloud} opacity=".8" d="M294 56h9v-9h9v-7h16v8h8v7h9v8h-16v-5h-9v6h-9v-7h-10v7h-15v-5h8zm283-2h8V43h8V32h15v10h8v12h8v10h-14v-7h-9v6h-7v-7h-11v7h-9z" />}
    <path fill={world.near} d={MID} />
    <path fill={world.shore} d={NEAR} />
    <path fill={world.water} d="M0 143h640v57H0z" />
    <path fill={world.wave} d={WAVES} />
    <path fill={world.sun} opacity=".66" d="M323 145h43v2h-43zm12 4h24v2h-24zm-10 5h46v2h-46zm4 6h23v2h-23zm-12 6h39v2h-39zm11 7h17v2h-17z" />
  </>;
}

function Terrace({ world }: { world: World }) {
  return <g>
    <path fill={world.shade} d="M640 121h-87v12h-69v10h-98v8h-12v19h31v7h23v5h28v18h184z" />
    <path fill={world.rock} d="M390 148h39v9h31v17h13v10h34v16h-51v-18h-28v-5h-23v-7h-15zm100 8h23v9h18v14h-32v-10h-9z" />
    <path fill={world.grass} d="M640 121h-87v12h-69v10h-98v5h-12v8h17v-3h17v5h25v6h39v5h28v8h42v23h98z" />
    <path fill={world.light} d="M377 148h9v-5h66v4h-57v4h-18zm106-15h68v-8h40v6h-32v7h-76zm-60 22h46v6h-46zm41 9h46v5h-46zm37 8h80v7h-80z" />
    <path fill={world.pine} opacity=".47" d="M517 144h64v5h-64zm-39 8h48v4h-48zm42 10h57v4h-57zm30 19h61v9h-61z" />
  </g>;
}

function SkyIslands({ world }: { world: World }) {
  return <>
    <path d="M0 140h198v-13h28v-11h24v9h29v12h34v13h60v-7h22v14h115v-9h35v-19h45v-17h50v88H0z" fill={world.cloud} />
    <path d="M0 169h202v-5h49v12h109v-6h57v11h75v-7h36v-11h51v-23h61v60H0z" fill={world.water} />
    <path fill={world.shade} d="M290 98h80v10h-9v10h-10v11h-15v16h-9v-14h-13v-10h-14v-10h-10zm226 33h89v13h-10v14h-15v12h-24v-10h-18v-9h-12v-8h-10z" />
    <path fill={world.rock} d="M290 98h41v18h-8v12h-8v-8h-12v-10h-13zm226 33h45v18h-12v8h-10v-7h-14v-9h-9z" />
    <path fill={world.grass} d="M288 95h82v10h-82zm15-7h50v9h-50zm213 41h90v10h-90zm8-5h46v8h-46z" />
    <path fill={world.light} d="M289 93h80v5h-80zm228 35h90v5h-90z" />
    <path fill="#6ee0fb" d="M307 93h13v55h-13zm236 35h16v58h-16z" />
    <path fill="#dffffb" d="M308 96h4v64h-4zm8 16h3v32h-3zm228 18h4v67h-4zm8-1h3v33h-3z" />
  </>;
}

/** Same scenery and palette in the theme picker and the active launch banner. */
export const Landscape = memo(function Landscape({ theme, miniature = false }: { theme: ThemeId; miniature?: boolean }) {
  const id = useId();
  const world = WORLDS[theme];
  const desert = theme === 'sand';
  const night = theme === 'night';
  const sky = theme === 'sky';
  const trees = sky ? [[297, 94, .42], [331, 90, .56], [346, 88, .38], [533, 125, .43], [575, 131, .68]]
    : [[379, 149, .47], [399, 146, .77], [528, 140, .85], [547, 143, 1.16], [574, 138, .8], [613, 154, 1.8], [588, 164, 1.2], [561, 191, .76]];
  return <svg className="landscape" viewBox={miniature ? '285 0 355 200' : '0 0 640 200'} preserveAspectRatio="xMaxYMid slice"
    aria-hidden="true" focusable="false" shapeRendering="crispEdges">
    <defs>
      <linearGradient id={id + 'sky'} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor={world.sky} /><stop offset=".72" stopColor={world.horizon} />
      </linearGradient>
      <g id={id + 'tree'}>
        {desert ? <>
          <path fill={world.pine} d="M-5 0v-18h-12v-23h7v15h5v-31H5v21h6v-11h7v19H5V0z" />
          <path fill={world.leaf} d="M-5-56h4V0h-4zm-12 16h3v21h-3zm28-6h3v16h-3z" />
          <path fill={world.flower} d="M-4-62h7v7h-7zm16 11h5v5h-5z" />
        </> : <>
          <path fill={world.deep} d="M-4 0v-29h8V0zm-20-13v-8h7v-7h6v-9h-7v-7h7v-9h-4v-7h7v-10h5v-10h6v10h5v10h7v7h-4v9h7v7h-7v9h6v7h7v8z" />
          <path fill={world.pine} d="M-24-14v-7h7v-7h6v-9h-7v-7h7v-9h-4v-7h7v-10h5v-10h6v10h5v10h5v5H4v11h8v6H0v9h10v9H-5v6z" />
          <path fill={world.leaf} d="M-3-80h6v15h-7v9h-11v-4h7v-10h5zM-18-44h7v-8h6v11h-13zm-6 22h8v-7h7v-6h8v10h-8v7h-15z" />
        </>}
      </g>
    </defs>
    <rect width="640" height="200" fill={`url(#${id}sky)`} />
    {night ? <path fill="#fff1d1" d={STARS} /> : <Clouds color={world.cloud} />}
    <circle cx="355" cy="65" r="40" fill={world.sun} opacity=".16" />
    <circle cx="355" cy="65" r="27" fill={world.sun} />
    {night && <path fill="#dbc5cd" d="M347 46h7v6h-7zm-8 13h6v8h-6zm23-9h8v4h-8z" />}
    {sky ? <SkyIslands world={world} /> : <><Highland world={world} desert={desert} /><Terrace world={world} /></>}
    {!night && <path stroke={world.deep} fill="none" strokeWidth="1.5" d="m380 47 4 3 4-3m6-10 4 3 4-3m7 17 3 2 3-2" />}
    {trees.map(([x, y, s]) => <use key={x} href={'#' + id + 'tree'} transform={`translate(${x} ${y}) scale(${s})`} />)}
    {sky ? <Airship /> : night ? <Observatory /> : desert ? <Citadel /> : <Cabin />}
    <path fill={world.pine} d="M0 78h74v27h38v9h58v6h42v14h19v9h21v8h17v10h19v11h20v9h31v7h29v12H0zm640 58h-23v13h-15v14h-22v9h-27v14h-26v7h-41v7h154z" />
    <path fill={world.deep} d="M0 99h128v20h41v16h20v6h27v10h17v9h21v7h19v11h16v9h30v6h17v7H0zm640 47h-15v17h-14v10h-24v9h-18v8h-32v10h103z" />
    {[[272, 179, .73], [246, 165, 1.1], [214, 150, 1.42], [306, 194, .53], [631, 178, 1.48]].map(([x, y, s]) =>
      <use key={x} href={'#' + id + 'tree'} transform={`translate(${x} ${y}) scale(${s})`} />)}
    <path fill={world.flower} d="M569 169h4v4h-4zm23-13h3v4h-3zm-67 25h4v4h-4zm-253-21h4v4h-4zm15 8h3v3h-3zm37 9h4v4h-4zm221 8h4v4h-4zm43-12h4v4h-4z" />
  </svg>;
});
