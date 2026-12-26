import { useId } from 'preact/hooks'

/** 十二月 B2 的一点钟方向。与底图共用 1600 × 900 坐标系，触点仍由月景处理。 */
export function ArcadiaTart() {
  const id = 'tart-' + useId()
  return <g data-plate-still="" transform="translate(1238 194)" aria-hidden="true" pointer-events="none"
    stroke="none" stroke-linecap="round" stroke-linejoin="round">
    <defs>
      <linearGradient id={`${id}-crust`} x2="100%" y2="15%">
        <stop stop-color="#bf7533" />
        <stop offset=".28" stop-color="#f3c682" />
        <stop offset=".57" stop-color="#dfa35d" />
        <stop offset=".89" stop-color="#c17a36" />
        <stop offset="1" stop-color="#a15926" />
      </linearGradient>
      <linearGradient id={`${id}-gold`} x2="25%" y2="100%">
        <stop stop-color="#ffedaf" />
        <stop offset=".54" stop-color="#eeb14b" />
        <stop offset="1" stop-color="#ffdb80" />
      </linearGradient>
      <linearGradient id={`${id}-bay`} x2="26%" y2="100%">
        <stop stop-color="#397698" />
        <stop offset=".52" stop-color="#54acbb" />
        <stop offset="1" stop-color="#b4e5ce" />
      </linearGradient>
      <radialGradient id={`${id}-sand`} cx="42%" cy="57%" r="62%">
        <stop stop-color="#fff0bf" />
        <stop offset=".72" stop-color="#ffdf94" />
        <stop offset="1" stop-color="#d99346" />
      </radialGradient>
      <linearGradient id={`${id}-silk`} x2="85%" y2="50%">
        <stop stop-color="#f7764e" />
        <stop offset=".45" stop-color="#d94230" />
        <stop offset="1" stop-color="#ab2b27" />
      </linearGradient>
    </defs>

    {/* 沿听筒、白糖和卷线的轮廓补瓷，避开上方金线与左下盘心。 */}
    <path fill="#f8f4e8" d="M-59 10Q-59 1-48-5Q-42-22-26-21Q-19-28-10-27
      Q-7-61 15-57Q36-54 38-22Q50-16 51-4Q60 6 55 22Q60 42 33 52
      Q10 62-13 57Q-22 56-28 45Q-39 39-47 27Q-60 22-59 10Z" />
    <path fill="#84502b" opacity=".19" d="M-37 35C-33 22 14 15 42 25
      C62 33 49 49 27 54Q-3 61-29 49Q-39 44-37 35Z" />

    {/* 起酥挞壳的凹槽向盘底收拢。 */}
    <path fill={`url(#${id}-crust)`} stroke="#995321" stroke-width="1.9"
      d="M-48 19L-38 40Q-36 44-31 44Q-27 48-22 47Q-17 51-12 50
        Q-6 53 0 51Q6 53 12 50Q18 51 23 47Q29 47 32 43Q37 43 39 38L48 18Z" />
    <path fill="#9e5427" opacity=".58" d="M-44 25L-32 43L-30 44L-38 26
      M-33 29L-23 47L-20 47L-27 29M-20 32L-13 50L-10 50L-14 32
      M-4 34L-1 51H2L3 34M12 34L10 50L13 49L19 32
      M26 31L21 47L24 46L32 28M38 26L30 43L33 42L44 24" />
    <path fill="none" stroke="#ffe4a1" stroke-width="2.6" opacity=".6"
      d="M-40 29L-35 39M-32 34L-26 44M-21 37L-17 46M-8 40L-6 48M7 41L6 47M22 38L19 45" />
    <path fill="#9a4e22" opacity=".29" d="M-44 26Q-7 48 44 25L40 32Q4 56-41 33Z" />
    <path fill={`url(#${id}-gold)`} stroke="#aa632b" stroke-width="1.8"
      d="M-49 14Q-51 9-45 7Q-45 2-37 1Q-34-4-27-3Q-22-8-14-6Q-7-10 0-7
        Q8-10 14-6Q23-8 28-4Q36-4 39 1Q46 1 46 7Q52 10 49 15Q53 20 47 23
        Q48 29 40 29Q38 35 31 34Q26 40 19 37Q13 42 7 39Q0 44-7 39
        Q-14 42-20 37Q-28 40-31 34Q-40 35-41 29Q-48 29-47 23Q-53 20-49 14Z" />
    <path fill="none" stroke="#fff0bb" stroke-width="2"
      d="M-46 13Q-45 10-42 10M-44 23Q-44 26-40 26M-36 30Q-34 32-31 31M-26 34L-23 35M-8 36Q-3 39 1 38" />

    {/* 海盐糖霜与弯月形的金砂糖海滩。 */}
    <ellipse cy="16" rx="42" ry="19" fill={`url(#${id}-bay)`} />
    <path fill={`url(#${id}-sand)`} d="M-35 26C-23 15-5 21 3 10Q11-1 23 .1
      A42 19 0 1 1-35 26Z" />
    <path fill="none" stroke="#fff9df" stroke-width="2.2"
      d="M-35 25C-25 15-5 21 3 10Q9 2 18 1M-36 13Q-31 11-26 13T-18 13M-15 6L-8 5" />
    <path fill="none" stroke="#d2f1df" stroke-width="1.2"
      d="M-36 17L-31 17M-23 8L-18 7M-2 5L1 4M-20 14L-14 14" />
    <path fill="#cb8a3b" opacity=".8"
      d="M-24 26l3-1 1 2-3 1ZM-14 23l2-1 1 1-2 1ZM-5 30l3-2 1 2-2 1ZM26 26l3-2 1 2-3 1Z" />
    <path fill="none" stroke="#fff5cc" stroke-width="1.4"
      d="M-23 24l1-.4M-16 27h.5M-9 25h.1M15 28l1-1M34 12l1 2M-18 31Q-11 34-2 33" />
    <ellipse cy="16" rx="42" ry="19" fill="none" stroke="#ad6627" stroke-width="1.55" />

    {/* 一月 F 的帆布躺椅和斜撑条纹伞。 */}
    <path fill="#a66831" opacity=".31" d="M-11 19Q2 12 26 14L37 20Q28 27 9 23Z" />
    <g stroke="#784427" stroke-width="1.6">
      <path fill="none" d="M8 17L25-11M9 6L19 17M19 20L36-10M22 8L32 20" />
      <path fill="#fff4cf" d="M23-10L36-9Q31 2 26 11L8 9Q18 5 23-10Z" />
      <path fill="#d9603e" stroke="none" d="M27-9L31-9L22 10L16 9Q24 2 27-9" />
      <path fill="none" d="M8 9L26 11M21-11L37-10M19 20L27 8" />
    </g>
    <g transform="translate(5 -47) rotate(10)">
      <path fill="#da9340" stroke="#7f4222" stroke-width="1.5" d="M-1.5 14H1.5V66Q0 68-1.5 66Z" />
      <path stroke="#ffe3a2" d="M-.5 25V63" />
      <path fill="#a33324" stroke="#7f3825" stroke-width="1.8"
        d="M-38 19Q-29 3 0 0Q26 1 38 19L37 24Q33 27 27 26Q20 31 11 28
          Q0 33-11 28Q-20 31-27 26Q-33 27-37 24Z" />
      <path fill={`url(#${id}-gold)`} stroke="#9b5223" stroke-width="1.35"
        d="M-38 19Q-29 3 0 0Q26 1 38 19L37 24Q33 27 27 26L27 21L11 23V28
          Q0 33-11 28L-11 23L-27 21V26Q-33 27-37 24Z" />
      <path fill={`url(#${id}-silk)`} stroke="#9a3922" stroke-width="1.25"
        d="M-27 21Q-21 6 0 0Q-9 9-11 23Q-19 21-27 21ZM11 23Q9 9 0 0Q20 4 27 21Q19 21 11 23Z" />
      <path fill="none" stroke="#98441f" stroke-width="1.3"
        d="M-38 19Q-33 18-27 21M-11 23Q0 21 11 23M27 21Q32 18 38 19" />
      <path fill="none" stroke="#fff3b3" stroke-width="1.8"
        d="M-31 14Q-25 7-15 6M-7 17Q-6 10-2 6M-8 25Q-1 24 6 25" />
      <path fill="none" stroke="#ffac70" stroke-width="1.6" d="M-22 18Q-19 11-12 8M15 9L19 13" />
      <circle r="2.5" fill="#ffd471" stroke="#8e4d25" stroke-width="1.35" />
    </g>
  </g>
}
