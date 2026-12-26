import { stageBeats } from './stage-beats.ts'
import { at, Falloff, type Take } from './scene-details.tsx'

const cardInk = ['#ff982e', '#73d8a1', '#9ce8ff', '#fff1ae', '#edb9ff']
const roadFork = 'M1630 1388C1683 1294 1746 1258 1714 1160S1598 1101 1524 1052'
const summitRoad = 'M1630 1388C1741 1233 1778 1137 1910 1162S2085 1150 2086 1087C2087 1031 2199 1061 2233 995S2195 873 2115 879S1931 853 1986 783C2039 715 2166 675 2179 511S2113 293 2000 196'

export function CardTrick({ uid, replay, card }: Take & { card: number }) {
  const when = stageBeats.cards.land
  const fire = card === 0
  const route = fire ? roadFork : summitRoad
  return <>
    <defs>
      <Falloff id={uid + 'foil'} color={cardInk[card]} />
      {fire && <linearGradient id={uid + 'fire'} x1="0" y1="0" x2=".28" y2="1">
        <stop stop-color="#e21e07" stop-opacity=".41"/><stop offset=".44" stop-color="#ff611b" />
        <stop offset=".82" stop-color="#ffb229"/><stop offset="1" stop-color="#ffdc67" stop-opacity=".19"/>
      </linearGradient>}
    </defs>
    <g key={replay} data-action="play-card" data-card={card}>
      {fire && <g>
        <ellipse class="card-bloom" cx="196" cy="1303" rx="147" ry="239" fill={'url(#' + uid + 'foil)'} />
        {[[125,1322,.74],[224,1273,.77],[170,1255,1.25],[247,1346,.59]].map(([x,y,s],i) =>
          <g key={x} transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}>
            <g class="card-flame" style={at(when+i*92)}>
              <path fill={'url(#' + uid + 'fire)'} d="M0 22C-61-35 2-79-22-124Q13-109 3-79C33-108 24-141 18-159Q51-125 35-65L52-73Q59-10 0 22Z"/>
              <path fill="#fff6ac" d="M3 5Q-20-22 2-56Q21-33 17-82Q39-25 3 5Z"/>
              <path fill="#f65817" d="M-12-144Q-25-160-16-182Q-3-160-12-144ZM43-120Q35-142 51-148Z"/>
            </g>
          </g>)}
        <path class="card-slash" style={at(when)} d="M139 1300Q164 1303 187 1271L242 1278L253 1344Q254 1393 225 1414Q172 1392 155 1353Z"
          pathLength="1" stroke="#ffda65" stroke-width="8" fill="none"/>
      </g>}
      {card === 1 && <g>
        <path class="card-slash" pathLength="1" style={at(when-92)} d="M455 1404C228 1516 272 1197 444 1255C489 1266 447 1126 272 1168"
          fill="none" stroke="#bdffdc" stroke-width="7" />
        {[[334,1279],[353,1321],[379,1368]].map(([x,y],i) =>
          <g key={x} transform={'translate(' + x + ' ' + y + ') rotate(' + (38+i*4) + ')'}>
            <g class="card-dagger" style={at(when+110*i)}>
              <path fill="#dfebf0" stroke="#193931" stroke-width="4" d="M-7-23L-11-82 0-116 11-81 7-23Z"/>
              <path fill="#739492" d="M0-108L8-81 5-23H0Z"/>
              <path stroke="#dfc186" stroke-width="8" d="M0 0V-25M-18-26H18"/>
              <path d="M-2-6L2-2 0 81Z" fill="#c3ffcb"/>
            </g>
          </g>)}
      </g>}
      {card === 2 && <g>
        <ellipse class="card-bloom" cx="593" cy="1277" rx="160" ry="209" fill={'url(#' + uid + 'foil)'}/>
        {['M592 1276L629 1213 617 1181 644 1160 638 1132 673 1105','M592 1276L547 1261 531 1211 493 1197 468 1152',
          'M592 1276L588 1318 544 1352 544 1385 482 1440','M592 1276L660 1289 645 1338 702 1356'].map((d,i) =>
          <g key={d} class="card-arc" style={at(when + i*65)} stroke-linejoin="round" fill="none">
            <path d={d} stroke="#6aabff" stroke-width="15" opacity=".65" />
            <path d={d} stroke="#fff" stroke-width="4" />
          </g>)}
      </g>}
      {card === 3 && <g transform="translate(-14 75)">
        <path class="card-slash" style={at(when)} pathLength="1" fill="none" stroke="#e9faff" stroke-width="10"
          d="M745 1236L895 1078 883 1131 785 1262"/>
        <g transform="translate(881 1093)"><g class="card-cross" style={at(when+288)}>
          <ellipse rx="108" ry="115" fill={'url(#' + uid + 'foil)'} />
          <path d="M-9-6L-86-112-1-19 65-139 9-8 124 42 11 7 43 99-5 12-130 79Z" fill="#fff"/>
        </g></g>
        <path class="card-orbit" style={at(when+60)} d="M782 1183C562 990 1120 1443 828 1226" pathLength="1"
          fill="none" stroke="#ffe2a7" stroke-width="4" />
      </g>}
      {card === 4 && <g>
        <path class="card-slash" style={at(when-90)} pathLength="1" stroke="#ffe2cf" stroke-width="10"
          fill="none" d="M842 1376L921 1353 978 1306 1036 1283 1094 1277" />
        <path class="card-slash" style={at(when+180)} pathLength="1" stroke="#823f89" stroke-width="8"
          fill="none" d="M1093 1277Q1180 1241 1232 1304T1412 1333Q1448 1310 1528 1366"/>
        <path class="card-arc" style={at(when+665)} fill="#a85791" d="M1465 1376L1549 1357 1501 1320 1566 1357 1534 1407 1543 1371Z"/>
      </g>}
      <g fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path class="card-road" d={route} style={at(when+490, fire ? 620 : 1540)} pathLength="1" stroke="#a92919" stroke-width="14" />
        <path class="card-run" d={route} style={at(when+484, fire ? 655 : 1575)} pathLength="1" stroke="#ffcf79" stroke-width="9"/>
      </g>
      {fire
        ? <g class="card-bonfire" style={at(when+1050)}>
            <path d="M1461 1009C1398 994 1457 940 1435 923Q1468 938 1458 952Q1482 918 1467 878Q1534 970 1461 1009Z" fill="#fc7925"/>
            <path d="M1460 1007Q1430 989 1462 950Q1464 975 1474 956Q1491 986 1460 1007Z" fill="#fff1ac"/>
          </g>
        : [[2004,1091],[2167,959],[2056,793]].map(([x,y],i) =>
          <g key={x} transform={'translate(' + x + ' ' + y + ')'}>
            <path class="card-arc" style={at(when+900+i*180)} fill="#ff6243" d="M-29-5L-8 3Q-14 13-29-5ZM29-5L8 3Q14 13 29-5Z" />
          </g>)}
    </g>
  </>
}

function Wheel({ x, y, rx, ry }: {x: number, y: number, rx: number, ry: number}) {
  return <g transform={'translate(' + x + ' ' + y + ') rotate(3) scale(' + rx/100 + ' ' + ry/100 + ')'}>
    <g class="road-spokes">
      <circle r="100" fill="#141523" />
      {[0,72,144,216,288].map(a => <g key={a} transform={'rotate(' + a + ')'}>
        <polygon points="-20,-91 9,-99 15,-13 0,-3 -10,-37" fill="#454448"/>
        <polygon points="-3,-87 8,-95 11,-23 5,-27" fill="#989293"/>
      </g>)}
      <circle r="17" fill="#23242f" stroke="#6d6a5d" stroke-width="6" />
    </g>
  </g>
}

export function SnowDrift({ uid, replay }: Take) {
  const b = stageBeats.road
  return <>
    <defs>
      <Falloff id={uid + 'dust'} color="#dcc5a2" />
      <Falloff id={uid + 'snow'} color="#fff8cd" />
      <clipPath id={uid + 'wing'}>
        <polygon points="1828,502 1946,267 2006,232 2102,321 2075,368"/>
        <polygon points="1653,621 1793,404 1918,283 1778,546"/>
      </clipPath>
      <clipPath id={uid + 'ridge'}>
        <polygon points="597,487 850,368 1062,239 1170,224 1516,426 1703,494 1589,510 1475,451 1402,481 1228,439 1050,501 1011,487 947,526 868,446 755,469 639,503"/>
      </clipPath>
    </defs>
    <g key={replay} data-action="corner">
      <Wheel x={1823} y={966} rx={34} ry={151} />
      <Wheel x={1507} y={968} rx={20} ry={90} />
      <g clip-path={'url(#' + uid + 'wing)'}>
        <g class="road-chrome" style={at(b.dust)}>
          <polygon points="1217,626 1481,192 1628,218 1363,677" fill="#bbf0ff" opacity=".57"/>
          <polygon points="1412,649 1699,200 1734,227 1450,653" fill="#fff" opacity=".68"/>
        </g>
      </g>
      <g stroke-linecap="round" fill="none">
        <path class="road-rush" style={at(b.dust)} stroke="#c9af8d" pathLength="1" stroke-width="11"
          d="M890 1015C1288 1034 1615 1156 2346 1453" />
        <path class="road-rush" style={at(b.dust+130)} stroke="#ffeecc" pathLength="1" stroke-width="5"
          d="M852 1014C1154 1021 1418 1186 1755 1453" />
      </g>
      {[[1902,1216,1],[1570,1118,.53],[1960,1210,1.22],[1824,1218,.77]].map(([x,y,s],i) =>
        <g key={x} transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}>
          <g class="road-plume" style={at(b.dust + 96*i)}>
            <ellipse rx="211" ry="76" fill={'url(#' + uid + 'dust)'} />
            <ellipse cx="134" cy="-55" rx="166" ry="109" fill={'url(#' + uid + 'dust)'} opacity=".7"/>
          </g>
        </g>)}
      {Array.from({length:13},(_,i) =>
        <g key={i} transform={'translate(' + (1850+i*17) + ' 1227) rotate(' + (i*23%51-26) + ')'}>
          <polygon class="road-grit" style={at(b.dust + i*39, 485+i*15)} points="-10,0 7,-5 16,0 -5,6"
            fill={i%3 === 0 ? '#352e29' : '#e9cf9f'}/>
        </g>)}
      {[[1823,1197,.91],[1501,1087,.59],[1924,1182,1.27],[1625,1156,.83],[1568,1199,1.47]].map(([x,y,s],i) =>
        <g key={x} transform={'translate(' + x + ' ' + y + ') scale(' + s + ')'}>
          <g class={i%2 ? 'road-leaf road-far' : 'road-leaf'} style={at(b.leaf + 127*i, 880+i*111)}>
            <g class="road-maple" style={at(b.leaf+127*i)}>
              <polygon points="0,0 -25,16 -17,2 -64,-10 -48,-14 -69,-27 -18,-18 -32,-71 -12,-49 0,-96 12,-45 35,-59 20,-15 78,-32 55,-12 70,-9 26,3 36,20"
                fill={i%2 ? '#94b135' : '#749b32'} stroke="#475d24" stroke-width="2" />
              <polygon points="0,0 1,-86 13,-43 35,-59 19,-13 69,-30 52,-10 33,-4" fill="#bad347" />
              <polyline points="-10,42 -2,24 0,1 -2,-58" fill="none" stroke="#75802c" stroke-width="4" />
              <polyline points="-53,-19 0,0 49,-15" fill="none" stroke="#596924" stroke-width="2"/>
            </g>
          </g>
        </g>)}
      <g clip-path={'url(#' + uid + 'ridge)'}>
        <polygon class="road-sun" style={at(b.snow)} points="191,523 534,128 914,122 572,568" fill="#fffde2" />
      </g>
      <g class="road-glare" style={at(b.snow + 280)}>
        <ellipse class="stage-fx-m05-peak" cx="1138" cy="251" rx="287" ry="132" fill={'url(#' + uid + 'snow)'} />
        <polygon points="853,234 1148,227 1187,224 1417,236 1161,244" fill="#fffbdb"/>
      </g>
    </g>
  </>
}

// 三片帆各自使用原图上的桁杆、帆脚和经线。只沿帆面改变受光和褶皱，索具留在前方。
const sails = [
  ['M1569 415L1801 485Q1794 559 1742 618L1731 657Q1632 634 1491 679Q1598 526 1569 415Z',
    'M1630 442Q1678 558 1599 643', 'M1662 450Q1724 598 1635 644M1604 427Q1656 558 1555 654'],
  ['M1847 355L2097 440Q2071 510 2091 661Q1969 554 1764 620Q1885 501 1847 355Z',
    'M1943 396Q2003 528 1924 586', 'M1971 402Q2045 510 1988 586M1899 375Q1948 533 1849 598'],
  ['M1747 648L2088 727L2084 816Q2045 858 2035 890Q1917 854 1761 913Q1820 806 1747 648Z',
    'M1899 688Q1975 810 1892 871', 'M1948 697Q2023 791 1957 870M1838 680Q1904 807 1817 885']
] as const

// 迎风边的两个端点系在桁架上，风压改变中段曲率。三个帆脚各有自己的张力。
const luffs = [
  ['M1569 415Q1598 526 1491 679Q1598 526 1569 415Z', 'M1569 415Q1556 529 1491 679Q1598 526 1569 415Z'],
  ['M1847 355Q1885 501 1764 620Q1885 501 1847 355Z', 'M1847 355Q1827 499 1764 620Q1885 501 1847 355Z'],
  ['M1747 648Q1820 806 1761 913Q1820 806 1747 648Z', 'M1747 648Q1756 808 1761 913Q1820 806 1747 648Z']
]

export function FullSail({ uid, replay }: Take) {
  const b = stageBeats.sail
  return <>
    <defs>
      {sails.map(([d], i) => <clipPath key={i} id={uid + 'canvas' + i}><path d={d} /></clipPath>)}
      <linearGradient id={uid + 'linen'}>
        <stop stop-color="#6e4524" stop-opacity="0"/>
        <stop offset=".25" stop-color="#6e4524" stop-opacity=".56"/>
        <stop offset=".55" stop-color="#fffdeb" stop-opacity=".82"/>
        <stop offset="1" stop-color="#fffdeb" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id={uid + 'foam'} x1=".1" y1="0" x2=".3" y2="1">
        <stop stop-color="#fffbe1"/>
        <stop offset=".6" stop-color="#dcf1e9" />
        <stop offset="1" stop-color="#77bebe" stop-opacity=".3"/>
      </linearGradient>
      <pattern id={uid + 'flecks'} width="41" height="23" patternUnits="userSpaceOnUse">
        <path d="M5 14L9 8 13 11 9 17ZM16 20L27 16 21 22ZM24 1L31 4 28 7ZM27 12L34 6 35 12ZM13 3L17 2 15 7Z" fill="#fdfaea"/>
      </pattern>
      <clipPath id={uid + 'black'}>
        <path d="M1734 101Q1688 115 1655 111T1553 128L1588 168 1544 225C1607 195 1564 247 1669 204L1715 212Z"/>
      </clipPath>
    </defs>
    <g key={replay} data-action="haul">
      <g fill="none" stroke-linecap="round">
        <path class="ship-haul" style={at(b.rope)} d="M1430 1013Q1525 877 1703 427L1854 350 2001 179"
          stroke-width="5" stroke="#fff8d0" pathLength="1"/>
        <path class="ship-haul" style={at(b.rope+85)} d="M1449 1037Q1663 660 1732 225L2019 416"
          stroke-width="3" stroke="#ecd8a7" pathLength="1"/>
      </g>
      {luffs.map(([slack,full],i) => <path key={slack} class="ship-luff" d={slack}
        style={{
          '--slack': `path("${slack}")`,
          '--full': `path("${full}")`,
          animationDelay: b.sails[i] + 'ms'
        } as Record<string, string>}
        fill="#f4deb4" stroke="#282321" stroke-width="4" />)}
      {sails.map(([,seam,folds], i) =>
        <g key={seam} clip-path={'url(#' + uid + 'canvas' + i + ')'} data-sail={i}>
          <g class="ship-billow" style={at(b.sails[i])}>
            <path d={seam} fill="none" stroke={'url(#' + uid + 'linen)'} stroke-width="202" />
            <path d={folds} fill="none" stroke="#fff4c1" stroke-width="32" opacity=".41"/>
            <path d={folds} fill="none" stroke="#493e2a" stroke-width="3" opacity=".76"/>
          </g>
          <path class="stage-fx-m07-sail" d={seam} fill="none" pathLength="1" stroke="#fffce4"
            stroke-width="12" stroke-linecap="round" style={at(b.sails[i])}/>
        </g>)}
      <g clip-path={'url(#' + uid + 'black)'}>
        <path class="ship-flag" style={at(b.sails[2]+55)} fill="#80b9c3" d="M1701 84Q1801 158 1730 237H1792Q1864 190 1792 84Z"/>
      </g>
      <g fill="#fffbe6">
        {[-1,1].map((dir,i) =>
          <g key={dir} transform={i ? 'translate(2023 1248)' : 'translate(2033 1253) scale(-1.15 .8)'}>
          <g class="ship-break" style={at(b.bow+i*117)}>
            <path fill="#428893" opacity=".67" d="M0 0Q36-98 184-124L107-82Q157-115 208-89Q170-100 137-66L236-71Q208-50 263-25L179-42Q140-58 99-12L63-24Z"/>
            <path fill={'url(#' + uid + 'foam)'} d="M0 0Q53-37 54-85L62-62Q89-144 232-166Q138-128 121-98L154-112 125-73Q196-106 240-76L204-84 214-62Q182-81 111-49L143-45 100-34 91-13 67-29Z"/>
            <path fill={'url(#' + uid + 'flecks)'} d="M21-13Q44-107 97-154L91-118 121-145Q184-203 211-171L262-172Q172-149 144-104Q213-150 278-81L222-93 254-42Q134-75 121-21Z"/>
            <path d="M29-28Q77-79 93-144L90-96 119-135Q97-94 29-28ZM153-147L186-166 161-151ZM25-18Q99-95 150-122L99-80 63-43ZM127-61Q161-86 211-74L163-72 148-62Z"/>
            <path d="M21 0Q88-19 117-5L99-16 148-13Q179-48 256-21Q182-55 145-21L160-40 114-23Z"/>
          </g>
          {Array.from({length:10},(_,j) =>
            <g key={j} transform={'translate(' + (j*12) + ' 0) rotate(' + (j*17%48-24) + ')'}>
              <path class="ship-spume" style={at(b.bow+i*55+j*27, 680+(j%3)*155)}
                d="M0 2Q-12-10 4-27Q9-9 0 2ZM13-8L19-19 16-4Z" />
            </g>)}
        </g>)}
        <path class="stage-fx-m07-wake" style={at(b.bow+94)} pathLength="1"
          d="M1911 1204Q1731 1273 1579 1222T1347 1204Q1222 1232 1012 1198L868 1224"
          fill="none" stroke="#fffbe6" stroke-width="11" stroke-linecap="round" />
      </g>
    </g>
  </>
}

// 每座小屋的门、塔身和天线分开。接力光从上一座的天线飞到下一座天线尖端。
export const FIVE_TOWERS_BEACONS = [
  { key:'red', x:1445, y:853, color:'#ff5446', roof:'M1309 911C1309 870 1476 862 1482 907S1312 963 1309 911Z', door:'M1411 1091V1054Q1425 1024 1439 1055V1082Z', relay:'M1445 853Q1127 550 1407 297' },
  { key:'yellow', x:1407, y:297, color:'#ffbb37', roof:'M1389 386C1360 310 1489 288 1460 386Q1425 409 1389 386Z', door:'M1441 566V541Q1452 517 1462 538V562Z', relay:'M1407 297Q1636 47 1908 180' },
  { key:'black', x:1908, y:180, color:'#4e6386', roof:'M1823 278C1834 243 1869 284 1851 302Q1822 316 1823 278Z', door:'M1824 373V350Q1834 331 1844 351V378Z', relay:'M1908 180Q2132 485 1833 605' },
  { key:'green', x:1833, y:605, color:'#5ca447', roof:'M1748 679C1773 598 1893 628 1870 712Q1813 760 1748 679Z', door:'M1832 835V810Q1841 786 1853 805V835Z', relay:'M1833 605Q2152 531 2237 839' },
  { key:'blue', x:2237, y:839, color:'#1783d0', roof:'M2123 901C2123 867 2260 866 2266 901S2123 943 2123 901Z', door:'M2135 1057V1030Q2144 1005 2161 1029V1065Z', relay:'M2237 839Q1979 719 1913 989' }
] as const

export function TowerRelay({ uid, replay }: Take) {
  const b = stageBeats.towers
  return <>
    <defs>
      <Falloff id={uid + 'tower'} color="#ffef92" />
      <linearGradient id={uid + 'sunny'} x2=".18" y2="1">
        <stop stop-color="#fffef9"/><stop offset="1" stop-color="#ffec7d" stop-opacity=".6"/>
      </linearGradient>
    </defs>
    <g key={replay} data-action="relay">
      {FIVE_TOWERS_BEACONS.map(({x,y,key,roof,door,color,relay}, i) => {
        const when = b.lights[i]
        const span = (b.lights[i+1] ?? b.reply) - when
        return <g data-tower={key} key={key}>
          <g class="tower-light" style={at(when)}>
            <path d={roof} fill={'url(#' + uid + 'sunny)'}/>
            <path d={door} fill="#fff5b2"/>
            <ellipse cx={x} cy={y+37} rx="144" ry="145" fill={'url(#' + uid + 'tower)'} />
            <g transform={'translate(' + x + ' ' + y + ')'}>
              <g class="tower-bulb" style={at(when)}>
                <path d="M-15 4V-14C-15-34 15-34 15-14V4Z" fill="#fff9aa" stroke={color} stroke-width="5"/>
                <path d="M-16 3H16L19 10H-19Z" fill={color} stroke="#493e33" stroke-width="3"/>
                <path d="M-11-10H12M-11-3H12" stroke={color} opacity=".42" stroke-width="2"/>
                <path d="M-8-12Q-8-22 1-22" stroke="#fff" fill="none" stroke-width="5" stroke-linecap="round" />
                <path class="tower-rays" style={at(when)} d="M-25-12L-65-25 -47-14 -65-8ZM25-12L65-25 47-14 65-8Z" fill="#fff9b3"/>
              </g>
            </g>
          </g>
          <g fill="none" stroke-linecap="round">
            <path class="tower-line" style={at(when,span)} d={relay} pathLength="1" stroke={color} stroke-width="10" />
            <path class="tower-call" style={at(when,span)} d={relay} pathLength="1" stroke="#fffce6" stroke-width="9"/>
          </g>
        </g>
      })}
      <g class="tower-reply" style={at(b.reply)}>
        {/* 对岸同伴小臂绕肘关节挥动，后面仍是赭色石壁。 */}
        <path d="M1883 1036L1898 1036L1909 1059L1881 1055Z" fill="#ec9861"/>
        <g transform="translate(1905 1051)">
          <g class="tower-wave" style={at(b.reply)}>
            <path d="M5-2L-6-12-12-6 1 5Z" fill="#dbbc56" stroke="#5e3423" stroke-width="2.8"/>
            <path d="M-11-5L-19-10-20-16-15-19-11-16-9-18-6-12Z" fill="#ffe4ad" stroke="#5e3423" stroke-width="2.4"/>
          </g>
        </g>
        <path d="M1897 996Q1850 991 1848 960Q1845 911 1941 910Q2014 911 2011 945Q2015 984 1932 987L1915 1006 1913 990Z"
          fill="#fffde7" stroke="#643c2a" stroke-width="4" />
        <text x="1931" y="964" text-anchor="middle" fill="#68381c" font-weight="800" font-size="40">收到!</text>
      </g>
    </g>
  </>
}

export const AUTUMN_RISE_WINDOWS = [
  { tier: 1, rects: [[2068,884,44,90,-6],[2228,872,49,102,2]] },
  { tier: 2, rects: [[1984,741,39,85,-12],[2227,696,50,102,1]] },
  { tier: 3, rects: [[2068,566,43,89,-17],[2333,538,51,94,2]] },
  { tier: 4, rects: [[2228,367,50,85,5]] }
] as const

export const AUTUMN_RISE_LEAVES = [
  'M0 10Q-8-17-46-17Q-41-40-26-43L-24-39Q-18-45-6-45L0-18 3-45Q16-44 23-40L31-41Q42-32 45-16Q17-15 0 10Z',
  'M0 11Q-19-7-42-4Q-46-26-36-37L-27-35Q-22-42-16-39L0-17 3-48 17-45 19-40Q34-39 39-23Q6-16 0 11Z',
  'M0 10Q-14-13-31-23Q-30-35-5-45L0-28 10-49Q39-42 44-28Q14-28 0 10Z'
] as const

export function StreetLift({ uid, replay }: Take) {
  const b = stageBeats.autumn
  return <>
    <defs>
      <Falloff id={uid + 'hall'} color="#fe4622"/>
      <linearGradient id={uid + 'window'} x1="0" y1="0" x2=".22" y2="1">
        <stop stop-color="#761628" stop-opacity=".3"/>
        <stop offset=".6" stop-color="#ff5a23"/><stop offset="1" stop-color="#ffd572" />
      </linearGradient>
      <linearGradient id={uid + 'leaf'}>
        <stop stop-color="#b48536"/><stop offset=".3" stop-color="#ffe078"/>
        <stop offset=".68" stop-color="#d6922b"/><stop offset="1" stop-color="#ffeb93" />
      </linearGradient>
    </defs>
    <g key={replay} data-action="reverse">
      {AUTUMN_RISE_WINDOWS.map(({tier,rects},i) =>
        <g key={tier} data-tier={tier}>
          {rects.map(([x,y,w,h,a]) =>
            <g key={x} transform={'translate(' + x + ' ' + y + ') skewY(' + a + ')'}>
              <g class="autumn-light" style={at(b.floors[i])}>
                <ellipse cx={w/2} cy={h*.76} rx="108" ry="120" fill={'url(#' + uid + 'hall)'}/>
                <rect width={w} height={h} fill={'url(#' + uid + 'window)'} opacity=".89"/>
                <path d={'M0 0L' + w*.34 + ' ' + h*.3 + 'V' + h*.83 + 'L0 ' + h} fill="#68132a" opacity=".5" />
                {[.11,.22,.33].map(k =>
                  <path key={k} d={'M0 ' + k*h + 'H' + w*(1-k) + 'V' + h} stroke="#6d1222" fill="none" stroke-width="2.8"/>
                )}
                <path d={'M0 ' + h + 'l-59 7 34 7 ' + (w+32) + ' -10Z'} fill="#ff7441" opacity=".72"/>
              </g>
            </g>)}
        </g>)}
      <g fill="none" stroke-linecap="round">
        <path class="autumn-bend" style={at(b.floors[1])} pathLength="1" stroke="#ffce6c" stroke-width="6"
          d="M798 1079Q1164 1154 1389 1149T1553 1046V42"/>
        <path class="autumn-sky" style={at(b.floors[3])} pathLength="1" stroke="#ffb873" stroke-width="4"
          d="M1760 1161V311L1834 250V1167" />
      </g>
      {Array.from({length:13},(_,i) => {
        const s = [.64,.86,.41,1.2,.68][i%5]
        const start = i*99
        return <g key={i} transform={'translate(' + (963 + i*211%309) + ' ' + (1098 + (i*47%118)) + ')'}>
          <g class={i%2 ? 'autumn-swirl' : 'autumn-swirl autumn-lift'} style={at(start, 2260 + i%4*195)}>
            <g transform={'scale(' + s + ') rotate(' + i*74 + ')'}>
              <g class="autumn-fan" style={at(start,610+i%3*200)}>
                <path d={AUTUMN_RISE_LEAVES[i%3]} fill={'url(#' + uid + 'leaf)'} stroke="#ffe8a2" stroke-width="2"/>
                <path d="M0 8Q-7-14-24-28M1 6Q-3-10-9-30M0 6Q9-17 25-29M1 3L9-34M3-1L18-30M-1 0L-17-33" stroke="#845219" stroke-width="1.45" opacity=".75" fill="none" />
                <path d="M0 6Q1 26 17 41" stroke="#eaba69" stroke-width="3" fill="none" />
              </g>
            </g>
          </g>
        </g>
      })}
    </g>
  </>
}
