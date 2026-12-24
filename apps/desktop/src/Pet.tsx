import { useId, type ReactElement } from 'react'
import { Sprout } from 'lucide-react'

export const colors = {
  Lilac: '#c6b3fb',
  Mint: '#99dfc5',
  Apricot: '#ffbb92',
  Sky: '#a5d4fa',
  Rose: '#f7adca',
}
export type Pose =
  | 'neutral'
  | 'attentive'
  | 'working'
  | 'waiting'
  | 'question'
  | 'success'
  | 'error'
  | 'sleeping'
export interface PetRenderer {
  (props: { color: string; pose: Pose }): ReactElement
}

export const VectorPet: PetRenderer = ({ color, pose }) => {
  const uid = useId().replaceAll(':', '')
  const happy = pose === 'success'
  const closed = pose === 'sleeping'
  const worried = pose === 'error'
  const looking = pose === 'attentive' || pose === 'question'
  const prop = {
    sleeping: 'z',
    question: '?',
    error: '!',
    success: '✦',
    attentive: '',
    neutral: '',
    waiting: '…',
    working: '',
  }[pose]
  return (
    <svg className={'pet ' + pose} viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <radialGradient id={uid} cx=".38" cy=".28" r=".74">
          <stop stopColor="white" />
          <stop offset=".32" stopColor={color} stopOpacity=".55" />
          <stop offset=".82" stopColor={color} />
          <stop offset="1" stopColor={color} />
        </radialGradient>
      </defs>
      <ellipse cx="120" cy="217" rx="85" ry="10" fill="#264932" opacity=".15" />
      <g
        className="body"
        fill={color}
        stroke="#362c49"
        strokeWidth="4"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <g className="sprig">
          <path d="M119 70 Q123 45 112 33" fill="none" />
          <path d="M117 48Q82 52 79 19Q115 16 117 48Z" fill="#93d99a" />
          <path d="M118 48Q122 10 165 15Q165 50 118 48Z" fill="#5ac18b" />
          <path d="M120 46L141 31" fill="none" strokeWidth="3" />
        </g>
        <path d="M52 193Q38 218 66 219Q91 220 91 194M185 191Q206 216 176 219Q151 222 149 197" />
        <path
          d="M120 58C63 58 39 106 31 149C22 196 63 209 119 209C177 209 218 196 208 148C199 105 174 58 120 58Z"
          fill="white"
        />
        <path
          d="M120 58C63 58 39 106 31 149C22 196 63 209 119 209C177 209 218 196 208 148C199 105 174 58 120 58Z"
          fill={'url(#' + uid + ')'}
        />
        <path d="M70 91Q77 81 91 78" fill="none" stroke="white" strokeWidth="7" opacity=".84" />
        <ellipse cx="69" cy="152" rx="13" ry="7" fill="#ff9fae" stroke="none" />
        <ellipse cx="171" cy="152" rx="13" ry="7" fill="#ff9fae" stroke="none" />
        <g transform={looking ? 'translate(3 -6)' : pose === 'working' ? 'translate(0 7)' : ''}>
          {[84, 156].map((x) => (
            <g key={x} transform={'translate(' + x + ' 134)'}>
              {closed || happy ? (
                <path d={closed ? 'M-9 1Q0 10 9 1' : 'M-9 4Q0 -10 9 4'} fill="none" />
              ) : (
                <g className="eye" fill="#342b47" stroke="none">
                  <ellipse rx="8.8" ry={looking ? 14 : 12} />
                  <circle cx="-2.5" cy="-5" r="3.2" fill="white" />
                </g>
              )}
            </g>
          ))}
          {worried && <path d="M73 118L85 113M155 113L167 118" />}
          {looking || closed ? (
            <ellipse cx="120" cy="149" rx="4" ry="5" fill="#362c49" />
          ) : (
            <path d={worried ? 'M111 152 Q120 141 129 152' : 'M108 145 Q120 161 132 145'} fill="none" />
          )}
        </g>
        {pose === 'working' && (
          <path d="M90 172H151V205H90Z M99 181H137M99 190H130" strokeWidth="3" fill="#fffdf4" />
        )}
        <path d="M36 157C22 164 20 192 39 192Q54 192 57 173" />
        <path
          d={
            happy || pose === 'question'
              ? 'M204 158Q225 130.229 148Q234 167 206 183'
              : 'M204 157C218 164 220 192 201 192Q186 192 183 173'
          }
        />
      </g>
      <text x="195" y="76" fontSize="40" fontWeight="900" fill="#362c49">
        {prop}
      </text>
    </svg>
  )
}

export function Scene({
  color,
  pose,
  plain,
  hidden,
  render: Render = VectorPet,
}: {
  color: string
  pose: Pose
  plain: boolean
  hidden: boolean
  render?: PetRenderer
}) {
  return (
    <div className="scene" aria-hidden="true">
      <svg viewBox="0 0 420 480" preserveAspectRatio="xMidYMax slice">
        <circle cx="304" cy="134" r="52" fill="#fff1b2" />
        <g fill="#fff" opacity=".89">
          <path d="M-20 131Q-9 108 13 112C14 75 70 71 75 106Q105 99 110 124Q140 124 145 140H-20Z" />
          <path d="M279 174Q282 158 313 156Q324 124 357 139C363 97 429 98 433 152L440 174Z" />
        </g>
        <path d="M0 301Q70 216 190 293Q304 203 420 254V480H0" fill="#a5d9c1" />
        <path d="M0 260Q160 288 261 358L420 306V480H0" fill="#85c6aa" />
        <path d="M0 357Q130 320.222 334Q333 332 420 272V480H0" fill="#b4df91" />
        <path d="M0 365Q160 329 420 401V480H0" fill="#d7ec9d" />
        <path d="M0 425Q100 465 270 415T420 380V480H0" fill="#9bd79c" />
        {[
          [52, 339],
          [99, 414],
          [352, 370],
          [301, 440],
          [382, 302],
          [28, 447],
          [146, 382],
        ].map(([x, y], i) => (
          <g
            key={x}
            transform={'translate(' + x + ' ' + y + ') scale(' + (i % 3 === 0 ? 0.88 : 1.2) + ')'}
          >
            <path d="M0 12V1M0 10L-6 7" stroke="#48906a" strokeWidth="3" strokeLinecap="round" />
            {[0, 72, 144, 216, 288].map((a) => (
              <ellipse
                key={a}
                transform={'rotate(' + a + ')'}
                cy="-5"
                rx="4"
                ry="5"
                fill={i % 3 === 0 ? '#fff0a2' : 'white'}
              />
            ))}
            <circle r="3.5" fill="#f5b33f" />
          </g>
        ))}
        <path
          d="M51 385l-6 -6m9 5l4 -9m230 12l5 -7m-6 7l-5 -6M373 430l-6 -8m9 8l5 -9M140 446l5 -9m-9 9l-6 -5"
          stroke="#5dab78"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          d="M88 207l4 12 10 4-10 4-4 12-4-12-10-4 10-4ZM315 230l3 9 8 3-8 3-3 9-3-9-8-3 8-3ZM138 125l3 8 7 3-7 3-3 8-3-8-7-3 7-3Z"
          fill="#fff"
        />
      </svg>
      {!hidden && (
        <div className="inhabitant">
          {plain ? <Sprout className="plain" /> : <Render color={color} pose={pose} />}
        </div>
      )}
    </div>
  )
}
