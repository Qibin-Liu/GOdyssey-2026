// 从本次操作算起的毫秒数。动画与拟音都以同一个动作时点为准。
export const stageBeats = {
  arcadia: { knot: 60, rift: 1350 },
  typing: { keys: [60, 160, 260, 365, 470], return: 620 },
  cards: { land: 280 },
  lunar: { shutter: [50, 90], photo: 300, petal: 1300 },
  road: { dust: 100, leaf: 420, snow: 800 },
  lens: { clicks: [80, 215], flash: 620 },
  sail: { rope: 70, sails: [240, 440, 640], bow: 850 },
  towers: { lights: [0, 260, 520, 780, 1040], reply: 1340 },
  autumn: { floors: [0, 240, 480, 720] },
  duel: { draw: 300, clash: 1500, hold: 2050, drop: 2540, end: 3960 },
  radio: { dial: 30, lock: 280 },
  chimes: { tap: 45, light: 150, center: 480, fireworks: [540, 930], end: 1750 }
} as const
