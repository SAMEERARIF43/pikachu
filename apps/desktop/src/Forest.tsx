import { memo, useId } from 'react'

// A single viewBox keeps the horizon and landing spot aligned at every size.
export const Forest = memo(function Forest() {
  const id = useId()
  const fill = (key: string) => 'url(#' + id + key + ')'
  return (
    <svg className="forest" viewBox="0 0 400 560" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id + 'sky'} x2=".1" y2="1">
          <stop stopColor="#161d3b" />
          <stop offset=".34" stopColor="#334577" />
          <stop offset=".63" stopColor="#78c4c0" />
          <stop offset="1" stopColor="#204258" />
        </linearGradient>
        <radialGradient id={id + 'glow'}>
          <stop stopColor="#e1ffd8" stopOpacity=".6" />
          <stop offset="1" stopColor="#91f6e7" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + 'ground'} x2="0" y2="1">
          <stop stopColor="#81ad82" />
          <stop offset=".25" stopColor="#386356" />
          <stop offset="1" stopColor="#0e1c2a" />
        </linearGradient>
        <linearGradient id={id + 'fade'} x2="0" y2="1">
          <stop stopColor="#111c30" stopOpacity="0" />
          <stop offset="1" stopColor="#0a1425" />
        </linearGradient>
      </defs>
      <rect width="400" height="560" fill={fill('sky')} />
      <ellipse cx="197" cy="285" rx="233" ry="214" fill={fill('glow')} />
      <circle cx="289" cy="87" r="81" fill={fill('glow')} opacity=".65" />
      <path d="M296 60A27 27 0 1 0 317 97A26 26 0 0 1 296 60" fill="#fff6cd" />
      {Array.from({ length: 63 }, (_, i) => (
        <circle
          key={i}
          cx={(i * 127 + 32) % 400}
          cy={(i * i * 41 + 16) % 259}
          r={i % 3 === 0 ? 1.35 : 0.75}
          fill="white"
          opacity={0.3 + (i % 7) / 12}
        />
      ))}
      <path
        d="M0 209L33 228 84 203 146 264 172 252 265 275 342 206 400 230V398H0Z"
        fill="#425886"
        opacity=".62"
      />
      <path d="M0 200Q68 286 183 304T400 213V433H0Z" fill="#385673" />
      {[0, 1, 2].map((layer) => (
        <g key={layer} fill={['#304e67', '#1f3d52', '#11293a'][layer]}>
          {Array.from({ length: 14 }, (_, i) => {
            const x = i * 31 + ((layer * 12) % 27)
            const h = 36 + Math.abs(x - 200) * (0.48 + 0.24 * layer) + ((i * 93 + layer * 7) % 65)
            return (
              <path
                key={i}
                transform={'translate(' + x + ' ' + (363 + layer * 35) + ') scale(' + h / 170 + ')'}
                d="M0 -170L-17 -120 -9 -123 -27 -85 -16 -88 -39 -47 -25 -52 -47 0H47L25 -52 39 -47 16 -88 27 -85 9 -123 17 -120Z"
              />
            )
          })}
          <rect y={361 + layer * 35} width="400" height="145" />
        </g>
      ))}
      <ellipse cx="200" cy="371" rx="203" ry="105" fill={fill('glow')} />
      <path d="M-30 483 Q16 390 202 391 T430 483V560H-30" fill={fill('ground')} />
      <ellipse cx="200" cy="418" rx="107" ry="13" fill="#142d36" opacity=".67" />
      {Array.from({ length: 31 }, (_, i) => (
        <path
          key={i}
          d="M0 0l-4 -9 6 6 4 -8 -2 10Z"
          transform={'translate(' + ((i * 79) % 400) + ' ' + (433 + ((i * 41) % 74)) + ')'}
          fill={i % 2 ? '#659577' : '#a0ce83'}
          opacity=".67"
        />
      ))}
      {[0, 1].map((side) => (
        <g key={side} transform={side ? 'translate(400 18) scale(-1 1)' : ''}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <path
              key={i}
              transform={
                'translate(' +
                (i * 20 - 9) +
                ' ' +
                (468 + i * 13) +
                ') rotate(' +
                (((i * 49) % 90) - 40) +
                ')'
              }
              d="M0 55Q-45 -21 -6 -83Q32 -26 0 55"
              fill={i % 2 ? '#1f4949' : '#102f3c'}
            />
          ))}
          <g transform={'translate(68 453) scale(' + (side ? 0.65 : 1) + ')'}>
            <path d="M0 13L-1 -11" stroke="#fce5b7" strokeWidth="8" />
            <path d="M-20 -6C-19 -30 15 -33 20 -10Q6 -2 -20 -6" fill="#ff977f" />
            <circle r="3" cx="-7" cy="-16" fill="#ffead4" />
            <circle r="2" cx="7" cy="-12" fill="#ffead4" />
          </g>
        </g>
      ))}
      <rect y="411" height="149" width="400" fill={fill('fade')} />
      {[
        [63, 103],
        [188, 57],
        [345, 229],
        [102, 173],
        [46, 296],
        [322, 336],
        [79, 354],
        [359, 414],
        [309, 458],
        [144, 476],
      ].map(([x, y], i) => (
        <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
          <circle r="19" fill={fill('glow')} />
          <path d="M0 -8Q1 0 6 0Q1 0 0 8Q-1 0 -6 0Q-1 0 0 -8" fill="#fff7b3" />
        </g>
      ))}
    </svg>
  )
})
