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
export { PlaceIndex } from './places';
export { Thinker, SEARCH_RADIUS, LAYERS, LAYER_BUDGET_US, LAYER_STATS, L_CHOICE, L_PLAN, L_REFLECT, L_REFLEX, L_SOCIAL, FLEE_SECONDS, type ThinkOptions } from './think';
export { applyDragons, dragonAt, dragonStorm } from './events';
export { Reflexes } from './mind/reflex';
