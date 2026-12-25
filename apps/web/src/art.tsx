import { useId } from 'react'
import type { Level } from './curriculum-model'

const icons = {
  home: 'M3 11 12 4l9 7v9h-6v-6H9v6H3Z',
  line: 'M8 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M21 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7',
  cards: 'M4 10a8 8 0 1 1 1 7M4 4v6h6M12 8v5l3 2',
  paper: 'M6 3h12v18H6ZM9 8h6M9 13l2 2 4-4',
  book: 'M5 3h14v18H5ZM9 3v18M12 8h4',
  me: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  flame: 'M12 3q1 4 4 7a6 6 0 1 1-10 3q0-3 2-4 1 2 2 2 1-4 2-8Z',
  speaker: 'M4 9.500h4l5-4v13l-5-4H4ZM16.500 9q2 3 0 6M19 6.500q4 5.500 0 11',
  bolt: 'M13 3 5 14h6l-1 7 8-11h-6Z',
  check: 'M4.500 12.500l5 5 10-11',
  search: 'M17 10.500a6.500 6.500 0 1 1-13 0 6.500 6.500 0 1 1 13 0M15.500 15.500 21 21',
  menu: 'M4 6h16M4 12h16M4 18h16',
  play: 'M8 5v14l11-7Z',
  pause: 'M8.500 5v14M15.500 5v14',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400',
  moon: 'M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10Z',
}
export type IconName = keyof typeof icons

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={icons[name]} /></svg>
}

/** Each line has its own train: a one-car local, a commuter, a long-nosed express. Drawn 430 wide and 204 high. */
function Cars({ level }: { level: Level }) {
  if (level === 'N3') return <>
    <path d="M0 178q2-22 44-42Q142 86 206 30 238 0 292 0h138v188H10Q0 188 0 178Z" fill="var(--car)" />
    <path d="M18 150Q120 134 176 128h254v20H150Q80 150 6 166q2-8 12-16Z" fill="var(--route)" />
    <path d="M160 74q28-26 52-44 14-10 30-12v56Z" fill="var(--pane)" />
    <g fill="var(--lit)" stroke="var(--trim)" strokeWidth="3">
      <rect x="262" y="30" width="38" height="146" rx="8" />
      <path d="M314 46h26v32h-26zM350 46h26v32h-26zM386 46h26v32h-26z" />
    </g>
    <path d="M30 158q16-8 30-8" stroke="#ffe9a3" strokeWidth="8" strokeLinecap="round" fill="none" />
    <path d="M20 188h410v16H34Q22 204 20 188Z" fill="var(--roof)" />
  </>
  if (level === 'N4') return <>
    <path d="M0 188V34Q0 0 34 0h380q16 0 16 16v172Z" fill="var(--car)" />
    <path d="M0 188V34Q0 0 34 0h26v188Z" fill="var(--car2)" />
    <path d="M0 116h430v26H0z" fill="var(--route)" />
    <path d="M10 34q0-16 16-16h22v66H10Z" fill="var(--pane)" />
    <g fill="var(--lit)" stroke="var(--trim)" strokeWidth="3">
      <rect x="76" y="26" width="58" height="62" rx="8" /><rect x="148" y="18" width="34" height="164" rx="5" />
      <rect x="185" y="18" width="34" height="164" rx="5" /><rect x="233" y="26" width="58" height="62" rx="8" />
      <rect x="305" y="18" width="34" height="164" rx="5" /><rect x="342" y="18" width="34" height="164" rx="5" />
      <rect x="390" y="26" width="28" height="62" rx="8" />
    </g>
    <circle cx="16" cy="160" r="8" fill="#ffe9a3" /><path d="M20 188h404v16H20z" fill="var(--roof)" />
  </>
  return <>
    <path d="M0 188V84Q0 0 84 0h262q84 0 84 84v104Z" fill="var(--car)" />
    <path d="M0 116h430v72H0z" fill="var(--route)" /><path d="M0 110h430v8H0z" fill="var(--trim)" />
    <path d="M12 90q0-60 50-70v70ZM418 90q0-60-50-70v70Z" fill="var(--pane)" />
    <g fill="var(--lit)" stroke="var(--trim)" strokeWidth="3">
      <rect x="82" y="24" width="50" height="158" rx="10" /><rect x="298" y="24" width="50" height="158" rx="10" />
      <rect x="152" y="30" width="56" height="60" rx="16" /><rect x="222" y="30" width="56" height="60" rx="16" />
    </g>
    <circle cx="24" cy="146" r="12" fill="#ffe9a3" /><circle cx="406" cy="146" r="12" fill="#ffe9a3" />
    <path d="M22 188h386v16H22z" fill="var(--roof)" />
  </>
}

export function Train({ level }: { level: Level }) {
  return <svg className="train-mark" data-level={level} viewBox="-4 -4 438 212" aria-hidden="true"><Cars level={level} /></svg>
}

function CatShape() {
  return <>
    <path d="M0 62q-6-40 18-44l2-14 9 9h10l9-9 2 16q14 20 6 42Z" fill="#e58a35" />
    <path d="M52 58q26 4 20-22" fill="none" stroke="#e58a35" strokeWidth="9" strokeLinecap="round" />
    <path d="M27 23v4M41 23v4M31 32q3 3 6 0" stroke="#2c211a" strokeWidth="2.500" fill="none" strokeLinecap="round" />
    <path d="M12 38h12M10 46h12" stroke="#b9601a" strokeWidth="3" />
  </>
}

export function Cat() {
  return <svg className="cat" viewBox="-4 0 84 64" aria-hidden="true"><CatShape /></svg>
}

export function Station({ level }: { level: Level }) {
  return <svg className="station" data-level={level} viewBox="0 0 1200 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><linearGradient id="station-sky" x2="0" y2="1"><stop stopColor="var(--sky1)" /><stop offset="1" stopColor="var(--sky2)" /></linearGradient></defs>
    <path fill="url(#station-sky)" d="M0 0h1200v520H0z" /><circle cx="930" cy="128" r="46" fill="var(--orb)" />
    <path d="M560 300Q690 250 760 130q22-20 60 0Q900 250 1060 300Z" fill="var(--far)" />
    <path d="M728 180q24-34 32-50 22-20 60 0 12 22 34 52l-24-10-16 18-20-20-22 18-18-18Z" fill="var(--snow)" />
    <path d="M0 300q160-80 330-30t330 0 300-10 240 10v140H0Z" fill="var(--hill)" />
    <path d="M0 335q200-60 420-10t420-10 360 10v90H0Z" fill="var(--hill2)" />
    <path d="M640 330l34-24 34 24v32h-68zM716 338l24-18 24 18v24h-48z" fill="var(--roof)" />
    <path d="M656 336h12v12h-12zM680 336h12v12h-12zM734 342h12v10h-12z" fill="var(--lit)" />
    <g className="train"><g transform="translate(770 232)"><Cars level={level} /></g></g>
    <path d="M0 430h1200v90H0z" fill="var(--plat)" /><path d="M0 430h1200v7H0z" fill="var(--plat2)" />
    <path d="M0 446h1200v13H0z" fill="#e9b72f" /><path d="M0 452.500h1200" stroke="#a87a17" strokeWidth="5" strokeDasharray="4 8" />
    <path d="M0 0h1200v52H0z" fill="var(--roof)" /><path d="M0 52h1200v8H0z" fill="var(--beam)" />
    <g transform="translate(690 372)"><CatShape /></g>
  </svg>
}

const fuji = <><path d="M560 300Q690 250 760 130q22-20 60 0Q900 250 1060 300Z" fill="var(--far)" />
  <path d="M728 180q24-34 32-50 22-20 60 0 12 22 34 52l-24-10-16 18-20-20-22 18-18-18Z" fill="var(--snow)" /></>

function Sky({ id }: { id: string }) {
  return <><defs><linearGradient id={id} x2="0" y2="1"><stop stopColor="var(--sky1)" /><stop offset="1" stopColor="var(--sky2)" /></linearGradient></defs>
    <path fill={`url(#${id})`} d="M0 0h1200v520H0z" /></>
}

/** A stretch of open track. The mini test runs its train along it. */
export function Track() {
  return <svg viewBox="0 0 1200 150" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><Sky id="track-sky" />
    <g transform="translate(120 -82) scale(.7)">{fuji}</g><circle cx="960" cy="42" r="20" fill="var(--orb)" />
    <path d="M0 104q160-56 330-20t330 0 300-10 240 10v80H0Z" fill="var(--hill)" /><path d="M0 116q200-30 420-6t420-6 360 6v50H0Z" fill="var(--hill2)" />
    <path d="M0 122h1200v28H0z" fill="var(--plat)" /><path d="M0 122h1200" stroke="var(--roof)" strokeWidth="4" /></svg>
}

/** The train that carries today's cards, beside the departure board. */
export function Departure({ level }: { level: Level }) {
  return <svg data-level={level} viewBox="640 60 420 340" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><Sky id="departure-sky" />
    <circle cx="1000" cy="142" r="26" fill="var(--orb)" />{fuji}
    <path d="M0 300q160-80 330-30t330 0 300-10 240 10v140H0Z" fill="var(--hill)" /><path d="M0 335q200-60 420-10t420-10 360 10v90H0Z" fill="var(--hill2)" />
    <g className="train"><g transform="translate(800 196) scale(.72)"><Cars level={level} /></g></g>
    <path d="M0 338h1200v90H0z" fill="var(--plat)" /><path d="M0 338h1200v5H0z" fill="var(--plat2)" /><path d="M0 348h1200v8H0z" fill="#e9b72f" />
    <g transform="translate(700 282)"><CatShape /></g></svg>
}

/** The ink stamp a station gives. Its edges wobble a little, like a real one. */
export function Stamp({ n, level, title, ja, date }: { n: number; level: Level; title: string; ja: string; date?: Date }) {
  const id = useId()
  const day = date && date.getTime() > 1 ? ' · ' + date.toLocaleDateString('vi', { day: '2-digit', month: '2-digit', year: 'numeric' }) : ''
  return <svg className="stamp" data-level={level} viewBox="0 0 200 200" role="img" aria-label={`Dấu ga bài ${n}${day}`}>
    <defs><path id={id + 'top'} d="M21 100a79 79 0 0 1 158 0" /><path id={id + 'low'} d="M14 100a86 86 0 0 0 172 0" />
      <filter id={id + 'ink'}><feTurbulence baseFrequency=".09" numOctaves="3" seed={n} /><feDisplacementMap in="SourceGraphic" scale="2.6" /></filter></defs>
    <g filter={`url(#${id}ink)`} fill="none" stroke="currentColor"><circle cx="100" cy="100" r="95" strokeWidth="5" /><circle cx="100" cy="100" r="70" strokeWidth="2.5" />
      <path d="M62 92q18-10 28-34 10-9 20 0 10 24 28 34" strokeWidth="3.5" /><path d="M84 71l8-6 8 7 8-7 8 6" strokeWidth="2.5" />
      <path d="M36 92h128M36 126h128" strokeWidth="3" />
      <path d="M58 160v-18q0-10 10-10h64q10 0 10 10v18ZM58 149h84M68 137h13v8H68zM87 137h26v8H87zM119 137h13v8h-13z" strokeWidth="2.5" /></g>
    <g fill="currentColor" textAnchor="middle" fontWeight="800">
      <text x="100" y="117" fontSize={ja.length > 9 ? 13 : ja.length > 6 ? 17 : 22} lang="ja">{ja}</text>
      <text fontSize={title.length > 22 ? 11 : 13} letterSpacing=".6"><textPath href={`#${id}top`} startOffset="50%">{title}</textPath></text>
      <text fontSize="13"><textPath href={`#${id}low`} startOffset="50%">{level} · bài {n}{day}</textPath></text></g></svg>
}

export function Hanko() {
  return <svg className="hanko" viewBox="0 0 150 190" aria-hidden="true">
    <path d="M58 20q17-20 34 0 8 14-2 40l-4 52H64l-4-52q-10-26-2-40Z" fill="#b98452" /><path d="M78 12q12 4 12 20l-8 78h-6Z" fill="#8d5f38" opacity=".55" />
    <rect x="18" y="110" width="114" height="34" rx="9" fill="#8d5f38" /><rect x="18" y="110" width="114" height="11" rx="5" fill="#b98452" />
    <rect x="24" y="144" width="102" height="13" fill="#4b3f36" /></svg>
}
