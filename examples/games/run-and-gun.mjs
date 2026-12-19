// Run and Gun Demo: Shooter Demo's gun and range with a character to run about. A stick under
// the other thumb (the Remote's `stickHand: 'other'`) runs, the phone aims and fires. Its rules
// live with the gun's, in shooter.mjs; this module is that game started as its second variant.
import * as shooter from './shooter.mjs';

export const definition = shooter.runDefinition;
export const HOLD_HINT = shooter.RUN_HINT;
/** The numbers of the game: the range's, with what this game changes laid over them. */
export const RULES = Object.freeze({...shooter.RULES, ...shooter.RUN_RULES});
export const create = (players, seed, options = {}) => shooter.create(players, seed, {...options, variant: 'run'});
export const {step, event, view, connect} = shooter;
export const render = (ctx, state, options = {}) => shooter.render(ctx, state, {...options, variant: 'run'});
