export interface EvalScore {
  cp?: number;
  mate?: number;
}

const rawWinningChances = (cp: number): number => {
  const MULTIPLIER = -0.00368208;
  return 2 / (1 + Math.exp(MULTIPLIER * cp)) - 1;
};

export const cpWinningChances = (cp: number): number =>
  rawWinningChances(Math.min(Math.max(-1000, cp), 1000));

const mateWinningChances = (mate: number): number => {
  const cp = (21 - Math.min(10, Math.abs(mate))) * 100;
  return rawWinningChances(cp * (mate > 0 ? 1 : -1));
};

export const evalWinningChances = (ev: EvalScore): number =>
  typeof ev.mate !== 'undefined' ? mateWinningChances(ev.mate) : cpWinningChances(ev.cp ?? 0);

export const povChances = (color: 'white' | 'black', ev: EvalScore): number => {
  const chances = evalWinningChances(ev);
  return color === 'white' ? chances : -chances;
};

export const povDiff = (
  color: 'white' | 'black',
  first: EvalScore,
  second: EvalScore,
): number => (povChances(color, first) - povChances(color, second)) / 2;
