import { seasonFor } from './imprint.ts'

const motifs = {
  spring: 'M-4-5Q3-6 0 5Q-4 5-5 2Q-6-2-4-5M0 4Q1-4 5-4Q8 3 0 4',
  summer: 'M0-6Q.6-.7 6 0Q.7.6 0 6Q-.7.6-6 0Q-.6-.7 0-6',
  autumn: 'M-7 0Q-1-6 6 0Q-1 6-7 0M-6 0L9 .8L6 0Z',
  winter: 'M0-5L1-1.7 4.3-2.5 2 0 4.3 2.5 1 1.7 0 5-1 1.7-4.3 2.5-2 0-4.3-2.5-1-1.7Z'
}

// 取年份确定色调与散点，不使用随机数。翻月或悬停时保持同一片天空。
export function YearWeather({ year }: { year: string }) {
  const season = seasonFor(year)
  const seed = Number(year)
  return <div class="year-weather" data-season={season} aria-hidden="true">
    {[0, 1].map(layer => <svg key={layer} viewBox="0 0 900 640" preserveAspectRatio="xMidYMid slice">
      {Array.from({ length: 21 }, (_, i) => {
        const j = i * 2 + layer + 1
        const x = (j * j * 13 + seed * 37 + j * 73) % 897
        const y = (j * 59 + seed * 7 + 140 * Math.sin(j * .4) + 640) % 634
        const scale = layer ? .27 + .16 * (i % 5) : .22 + .11 * (i % 3)
        const angle = (i * 113 + seed * 17) % 180
        return <path key={j} d={motifs[season]} transform={'translate(' + x + ' ' + Math.round(y) + ') rotate(' + angle + ') scale(' + scale + ')'}
          opacity={.22 + (j % 6) * .1} />
      })}
    </svg>)}
  </div>
}
