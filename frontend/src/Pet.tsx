import { useId, type ReactElement } from 'react'
import type { Job } from '@pikachu/contracts'
import {
  Mic,
  Pause,
  Brain,
  Bell,
  Pencil,
  Check,
  CircleAlert,
  Ellipsis,
  Sparkles,
  Moon,
  Sprout,
  Star,
} from 'lucide-react'
import type { Pet, Starter } from './pack'
import { Forest } from './Forest'

declare const __PET_PACK__: Pet[]
export const pack = __PET_PACK__
export const pebble = pack[0]!
export const colors = {
  Moss: '#ace58a',
  Mint: '#75e3cf',
  Sky: '#93dafa',
  Lilac: '#c1afff',
  Rose: '#ffa6bd',
}
const badges = {
  listening: Mic,
  thinking: Brain,
  'tracking-paused': Pause,
  neutral: Star,
  attentive: Sparkles,
  working: Pencil,
  waiting: Ellipsis,
  question: Bell,
  success: Check,
  error: CircleAlert,
  sleeping: Moon,
}
export type Pose = keyof typeof badges
export type Signal = 'listening' | 'thinking' | 'tracking-paused' | 'error' | undefined
const states: Record<Pose, string> = {
  neutral: 'idle',
  attentive: 'active',
  working: 'working',
  thinking: 'thinking',
  sleeping: 'sleeping',
  listening: 'listening',
  success: 'task-completed',
  question: 'notification',
  waiting: 'notification',
  error: 'error',
  'tracking-paused': 'tracking-paused',
}

export function companionPose(
  jobs: Job['state'][],
  signal: Signal,
  launcher: boolean,
  completed: boolean,
): Pose {
  if (signal) return signal
  if (jobs.includes('failed')) return 'error'
  if (jobs.includes('needs_input')) return 'question'
  if (jobs.includes('running')) return 'working'
  if (jobs.includes('partial')) return 'waiting'
  if (jobs.length && jobs.every((state) => state === 'paused')) return 'sleeping'
  if (jobs.length) return 'attentive'
  if (completed) return 'success'
  return launcher ? 'attentive' : 'neutral'
}

export const poseLabel: Record<Pose, string> = {
  neutral: 'Idle',
  attentive: 'Active',
  working: 'Working',
  thinking: 'Processing',
  sleeping: 'Task paused',
  listening: 'Listening',
  success: 'Task completed',
  question: 'Needs input',
  waiting: 'Needs attention',
  error: 'Check status',
  'tracking-paused': 'Tracking paused',
}

const accents: Record<Pose, string> = {
  neutral: '#a1ecd6',
  attentive: '#8ce8be',
  working: '#91d4ff',
  thinking: '#cfbaff',
  sleeping: '#b3c1eb',
  listening: '#50efd0',
  success: '#a2f396',
  question: '#ffe198',
  waiting: '#ffe198',
  error: '#ff8793',
  'tracking-paused': '#ffc460',
}

export function PlainPet({ pose }: { pose: Pose }) {
  const Icon = pose === 'neutral' ? Sprout : badges[pose]
  return <Icon className="plain" style={{ background: accents[pose] }} data-state={states[pose]} />
}

interface Appearance {
  color: string
  pose: Pose
  glasses?: boolean
  flower?: boolean
}
export interface PetRenderer {
  (props: Appearance & { kind?: Starter }): ReactElement
}
const shells = {
  pebble:
    'M25 155 Q27 119 51 86 Q69 56 110 54 Q158 50 182 82 Q208 114 215 157 C222 207 179 215 120 214 C61 216 20 205 25 155Z',
  spark:
    'M101 47 Q119 13 139 48 L159 86 202 92 Q239 97 213 126 L183 157 190 201 Q195 234 162 217 L120 196 78 217 Q45 234 50 201 L57 157 27 126 Q1 97 38 92 L81 86Z',
  ember:
    'M121 215 C40 215 10 151 52 89 Q55 107 67 108 C59 62 122 60 109 13 C153 25 173 75 167 99 Q180 94 184 66 C247 147 201 215 121 215Z',
  cloud:
    'M65 210 C4 210 2 135 40 127 C27 98 56 75 78 82 C95 34 172 44 173 93 C198 85 217 111 204 136 C250 160 207 228 156 207 Q117 226 65 210Z',
  byte: 'M34 111 Q34 67 75 67 H165 Q206 67 206 111 V170 Q206 211 164 211 H76 Q34 211 34 170Z',
}
function Face({ pose, glasses, screen }: { pose: Pose; glasses: boolean; screen: boolean }) {
  const ink = screen ? '#ccfff6' : '#15252b'
  const up = pose === 'attentive' || pose === 'question' || pose === 'listening'
  const closed = pose === 'sleeping' || pose === 'success'
  const smile = pose === 'success'
  return (
    <g
      transform={
        up
          ? 'translate(3 -6)'
          : pose === 'working'
            ? 'translate(-5 5)'
            : pose === 'waiting'
              ? 'translate(6 0)'
              : ''
      }
    >
      {[79, 161].map((x) => (
        <g key={x} transform={'translate(' + x + ' 144)'}>
          <ellipse cx={x < 100 ? -11 : 11} cy="17" rx="12" ry="6" fill="#ff9692" opacity=".83" />
          {closed ? (
            <path
              d={smile ? 'M-10 2Q0 -13 10 2' : 'M-10 0Q0 10 10 0'}
              stroke={ink}
              strokeWidth="5"
              strokeLinecap="round"
              fill="none"
            />
          ) : (
            <>
              <ellipse rx={up ? 12 : 10.5} ry={up ? 16 : 13.5} fill={ink} />
              <circle cx="-3" cy="-5" r="4" fill={screen ? '#41616a' : 'white'} />
              <circle cx="4" cy="5" r="2" fill="#fff" opacity=".7" />
            </>
          )}
          {pose === 'error' && (
            <path
              d={x < 100 ? 'M-12 -14L5 -22' : 'M-5 -22L12 -14'}
              stroke={ink}
              strokeWidth="4"
              strokeLinecap="round"
            />
          )}
        </g>
      ))}
      {up || pose === 'sleeping' ? (
        <ellipse cx="120" cy="158" rx="5" ry="6" fill={ink} />
      ) : (
        <path
          d={
            pose === 'error'
              ? 'M111 161Q120 151 129 161'
              : smile
                ? 'M108 154H132Q120 178 108 154Z'
                : pose === 'waiting'
                  ? 'M115 158H125'
                  : 'M111 155Q120 166 129 155'
          }
          stroke={ink}
          strokeLinecap="round"
          strokeWidth="4"
          fill={smile ? ink : 'none'}
        />
      )}
      {glasses && (
        <g stroke={screen ? '#efffff' : '#243045'} fill="none" strokeWidth="5">
          <circle cx="79" cy="143" r="27" />
          <circle cx="161" cy="143" r="27" />
          <path d="M106 142Q120 132 134 142M52 138L40 133M188 138L200 133" />
        </g>
      )}
    </g>
  )
}
export const VectorPet: PetRenderer = ({
  kind = 'pebble',
  pose,
  color,
  glasses = false,
  flower,
}) => {
  const id = useId()
  const fill = (key: string) => 'url(#' + id + key + ')'
  const stone = kind === 'pebble'
  const byte = kind === 'byte'
  const tilt = pose === 'question' ? 9 : pose === 'sleeping' ? -5 : 0
  const Badge = badges[pose]
  return (
    <svg
      data-state={states[pose]}
      viewBox="0 0 240 240"
      className={'pet ' + pose}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id={id + 'body'} cx=".38" cy=".33" r=".72">
          <stop stopColor={stone ? '#fff9d9' : 'white'} />
          <stop offset=".52" stopColor={stone ? '#c5ceb3' : color} />
          <stop offset=".8" stopColor={stone ? '#89a59c' : color} />
          <stop offset="1" stopColor={stone ? '#344f59' : '#434267'} />
        </radialGradient>
        <linearGradient id={id + 'moss'} x2=".2" y2="1">
          <stop stopColor="#f8ffaf" />
          <stop offset=".35" stopColor={color} />
          <stop offset="1" stopColor="#307159" />
        </linearGradient>
        <linearGradient id={id + 'rim'} x2=".3" y2="1">
          <stop stopColor="#fffde4" />
          <stop offset="1" stopColor="#579794" />
        </linearGradient>
      </defs>
      {[78, 163].map((x) => (
        <ellipse key={x} cx={x} cy="211" rx="20" ry="13" fill={fill('body')} />
      ))}
      <g transform={'rotate(' + tilt + ' 120 152)'}>
        {byte && (
          <g fill={color} stroke={color} strokeWidth="7">
            <path d="M120 69V38" />
            <circle cx="120" cy="35" r="11" />
            <rect x="19" y="117" width="201" height="43" rx="16" />
          </g>
        )}
        <path d={shells[kind]} fill={fill('body')} stroke={fill('rim')} strokeWidth="2" />
        {stone && (
          <>
            <path
              d="M39 108Q52 72 78 68Q108 36 152 62Q184 65 194 107Q182 101 171 108Q159 110 152 99Q137 95 125 106Q110 122 99 105Q88 100 79 109Q70 117 60 106Q53 102 39 108"
              fill="#264e40"
              opacity=".27"
            />
            <path
              d="M38 101Q36 88 50 80Q48 65 69 63Q72 48 98 51Q118 35 143 51Q162 46 171 63Q185 63 187 81Q203 89 194 102Q181 94 172 101Q160 105 153 93Q137 90 124 101Q109 116 99 98Q87 93 77 103Q68 111 60 100Q52 96 38 101"
              fill={fill('moss')}
              stroke={color}
              strokeWidth="2"
            />
            <path d="M118 65Q116 38 126 30" stroke="#3f8051" strokeWidth="6" fill="none" />
            <path
              d="M116 43Q83 47 78 16Q114 12 116 43M121 38Q127 3 163 10Q160 42 121 38"
              fill={fill('moss')}
              stroke={color}
              strokeWidth="2"
            />
            <path
              d="M52 83Q59 72 70 74M83 64Q87 59 96 60M135 63L139 60M146 71L149 67"
              stroke="#f6ffb0"
              strokeOpacity=".65"
              strokeLinecap="round"
              strokeWidth="5"
              fill="none"
            />
            {[
              [46, 131, 4],
              [51, 121, 2],
              [186, 117, 3],
              [193, 126, 2],
              [88, 188, 3],
              [96, 183, 2],
              [156, 186, 3],
              [162, 181, 1.8],
            ].map(([x, y, r]) => (
              <circle key={x} cx={x} cy={y} r={r} fill="#465954" opacity=".32" />
            ))}
          </>
        )}
        {byte && (
          <rect
            x="44"
            y="98"
            width="152"
            height="86"
            rx="36"
            fill="#202640"
            stroke="#7c81ad"
            strokeWidth="3"
          />
        )}
        {kind === 'ember' && <path d="M95 91Q137 66 124 43Q167 82 142 100" fill="#fff0a3" />}
        {kind === 'cloud' && (
          <path
            d="M96 82Q114 57 142 74"
            stroke="white"
            strokeWidth="10"
            strokeLinecap="round"
            fill="none"
          />
        )}
        {kind === 'spark' && (
          <path d="M102 74L117 49" stroke="#fffbd3" strokeWidth="10" strokeLinecap="round" />
        )}
        <Face pose={pose} glasses={glasses} screen={byte} />
        {flower && (
          <g transform="translate(69 84)">
            {[0, 72, 144, 216, 288].map((a) => (
              <ellipse
                key={a}
                cy="-12"
                rx="8"
                ry="11"
                fill="#fff4f7"
                transform={'rotate(' + a + ')'}
              />
            ))}
            <circle r="8" fill="#ffbd45" />
          </g>
        )}
      </g>
      {[-1, 1].map((side) => {
        const raised = pose === 'success' || (pose === 'attentive' && side === 1)
        const x = 120 + side * (pose === 'working' ? 26 : raised ? 97 : 71)
        return (
          <ellipse
            key={side}
            transform={
              'translate(' +
              x +
              ' ' +
              (raised ? 143 : 183) +
              ') rotate(' +
              side * (raised ? -28 : 32) +
              ')'
            }
            rx="13"
            ry="18"
            fill={fill('body')}
            stroke="#263544"
            strokeOpacity=".18"
            strokeWidth="2"
          />
        )
      })}
      {pose !== 'neutral' && (
        <g transform="translate(36 43)">
          <circle r="32" fill="#112633" />
          <circle r="28" fill={accents[pose]} />
          <Badge x="-17" y="-17" width="34" height="34" stroke="#112633" strokeWidth="2.6" />
        </g>
      )}
    </svg>
  )
}
export function PetView({ pet, ...appearance }: Appearance & { pet: Pet }) {
  if (!('src' in pet)) return <VectorPet {...appearance} kind={pet.id} />
  const Badge = badges[appearance.pose]
  return (
    <span
      data-state={states[appearance.pose]}
      className={'image-pet ' + appearance.pose}
      aria-hidden="true"
    >
      <img className="pet" src={pet.src} alt="" draggable="false" />
      <span className="badge" style={{ background: accents[appearance.pose] }}>
        <Badge />
      </span>
    </span>
  )
}
export function Scene({
  plain,
  hidden,
  ...props
}: Appearance & { pet: Pet; plain: boolean; hidden: boolean }) {
  return (
    <div className="scene" aria-hidden="true">
      <Forest />
      {!hidden && (
        <div className="hero">
          {plain ? <PlainPet pose={props.pose} /> : <PetView {...props} />}
        </div>
      )}
    </div>
  )
}

// A wide, static landscape for the launcher. The pet itself uses the floating renderer.
export function Glade({
  name,
  hidden,
  plain,
  ...appearance
}: Appearance & {
  name: string
  hidden: boolean
  plain: boolean
  pet: Pet
}) {
  const { pose } = appearance
  return (
    <div className="glade">
      <svg className="hills" viewBox="0 0 520 154" preserveAspectRatio="none" aria-hidden="true">
        {Array.from({ length: 32 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 67 + 18) % 520}
            cy={(i * 37 + 8) % 96}
            r={i % 4 ? 0.85 : 1.55}
            fill="#eefdd5"
            opacity={i % 3 ? 0.5 : 0.95}
          />
        ))}
        <path d="M281 20a14 14 0 1 0 16 21Q277 43 281 20" fill="#fff9cc" />
        <path fill="#47727a" d="M140 154L266 81l33 12 49-31 30 26 31-11 28 9 83-45v113Z" />
        <path fill="#23505a" d="M84 154L239 109l34-8 37 5 27-13 85 21 98-40v80Z" />
        {[0, 1].map((layer) => (
          <g key={layer} fill={layer ? '#102e38' : '#173e48'}>
            {Array.from({ length: 28 }, (_, i) => {
              const x = i * 20 + 7 * layer
              const scale = (x < 210 ? 0.2 : x > 430 ? 0.9 : 0.47) + ((i * 17) % 7) / 16
              return (
                <path
                  key={i}
                  transform={'translate(' + x + ' ' + (146 + layer * 20) + ') scale(' + scale + ')'}
                  d="M0-78L-11-52H-6L-16-32H-9L-21-9H-3V4H3V-9H21L9-32H16L6-52H11Z"
                />
              )
            })}
          </g>
        ))}
        <path fill="#102e38" d="M0 113 Q84 110 193 136 T385 127 T520 117V154H0Z" />
        <ellipse cx="370" cy="135" rx="61" ry="6" fill="#568e77" />
        <ellipse cx="370" cy="134" rx="43" ry="4" fill="#1a4545" />
      </svg>
      {!hidden && (
        <div className="glade-pet">
          {plain ? <PlainPet pose={pose} /> : <PetView {...appearance} />}
        </div>
      )}
      <div className="identity">
        <h1>{name}</h1>
        <span role="status" style={{ color: accents[pose] }}>
          <i className="dot" />
          {pose === 'tracking-paused' ? 'Paused at last check' : poseLabel[pose]}
        </span>
      </div>
    </div>
  )
}
