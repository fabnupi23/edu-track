/** 0 and up to four more round steps covering `max`. */
export function niceTicks(max: number): number[] {
  const rough = max / 4;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? magnitude * 10;
  const ticks = [];
  for (let t = 0; t <= max + step - 1e-9; t += Math.max(1, step)) ticks.push(t);
  return ticks;
}
