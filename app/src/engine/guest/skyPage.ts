import { computed, shallowRef, type ComputedRef, type ShallowRef } from '@vue/reactivity';
import type { SkyReading } from '../../blocks/skyClock.ts';
import { evaluate, type Env } from '../../logic/evaluate.ts';
import type { Expr } from '../../template/ast.ts';
import { SKY } from '../../template/skyBindings.ts';

type Slot = { locals: Env['locals']; env: ShallowRef<Env>; value: ComputedRef<unknown> };
type Entries = Map<Expr, Map<string, Slot>>;

function sameLocals(a: Env['locals'], b: Env['locals']) {
  return a === b || Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => Object.hasOwn(b, k) && Object.is(a[k], b[k]));
}

/** Retain expression computations for the currently expanded instances of a dynamic page. */
export function skyPage(sky: ShallowRef<SkyReading>) {
  let previous: Entries = new Map();
  let current: Entries = new Map();
  return {
    start() { current = new Map(); },
    finish() { previous = current; },
    evaluate(expr: Expr, env: Env, scope: string) {
      let instances = current.get(expr);
      if (!instances) current.set(expr, instances = new Map());
      let slot = instances.get(scope) ?? previous.get(expr)?.get(scope);
      if (!slot) {
        const source = shallowRef(env);
        slot = {
          locals: env.locals,
          env: source,
          value: computed(() => evaluate(expr, {
            ...source.value,
            system: { get [SKY]() { return sky.value; } },
          })),
        };
      } else if (!sameLocals(slot.locals, env.locals)) {
        slot.locals = env.locals;
        slot.env.value = env;
      }
      instances.set(scope, slot);
      return slot.value.value;
    },
  };
}
