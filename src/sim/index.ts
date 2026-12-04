/** The simulation core: pure (no three.js, no DOM), so it runs in workers, in Node and in tests. */
export * from './time';
export * from './needs';
export * from './state';
export * from './intents';
export * from './genesis';
export * from './pool';
export * from './sim';
export * from './hash';
export { commit, emptyStats, passTime, PLAN_UNITS, REFLECT_UNITS, type CommitStats } from './commit';
export * from './plants';
export * from './species';
export { activeAt, CHASE, FEED } from './beasts';
export { aliveAt, CAUSES, COARSE, DEAD, emptyFaunaStats, FEMALE, faunaCensus, GRAZING, HUNGER, HUNTED, inDen, MALE, MISHAP, MODES, OLD_AGE, P_DEN, P_FEED, P_FOOD, P_HUNT, P_SAFE, P_SCAVENGE, P_SEEK, P_STAY, P_WANDER, PURPOSES, RESTING, RUNNING, UNPLACED, WALKING, type FaunaCensus, type FaunaStats } from './fauna';
export { PlaceIndex } from './places';
export { Thinker, SEARCH_RADIUS, LAYERS, LAYER_BUDGET_US, LAYER_STATS, L_CHOICE, L_PLAN, L_REFLECT, L_REFLEX, L_SOCIAL, FLEE_SECONDS, type ThinkOptions } from './think';
export { applyDragons, dragonAt, dragonStorm } from './events';
export { Reflexes } from './mind/reflex';
