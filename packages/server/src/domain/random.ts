import { randomBytes, randomInt } from 'node:crypto';
import type { RandomSource } from './types.js';
export const secureRandom: RandomSource = {
  int: (max) => randomInt(max),
  id: () => randomBytes(16).toString('hex'),
};
export const secureToken = () => randomBytes(32).toString('hex');
