// --- 타입 유틸 ---
export const REF_BRAND: unique symbol = Symbol('refBrand');

export type Ref<T> = { value: T; [REF_BRAND]?: true };
export type ComputedRef<T> = Readonly<Ref<T>>;
export type UnwrapRef<T> = T extends Ref<infer V> ? V : T;
export type ShallowUnwrapRefs<T extends object> = { [K in keyof T]: UnwrapRef<T[K]> };

// --- Effect / Dep graph ---

type EffectFn = (() => any) & {
  deps?: Array<Set<EffectFn>>;
  active?: boolean;
  scheduler?: () => void;
};

let activeEffect: EffectFn | null = null;
const effectStack: EffectFn[] = [];
const targetMap = new WeakMap<object, Map<PropertyKey, Set<EffectFn>>>();

function track(target: object, key: PropertyKey) {
  if (!activeEffect) return;
  let depsMap = targetMap.get(target);
  if (!depsMap) targetMap.set(target, (depsMap = new Map()));
  let dep = depsMap.get(key);
  if (!dep) depsMap.set(key, (dep = new Set()));
  if (!dep.has(activeEffect)) {
    dep.add(activeEffect);
    (activeEffect.deps ||= []).push(dep);
  }
}

function trigger(target: object, key: PropertyKey) {
  const depsMap = targetMap.get(target);
  if (!depsMap) return;
  const dep = depsMap.get(key);
  if (!dep) return;
  const effects = new Set(dep);
  for (const e of effects) {
    if (e === activeEffect) continue;
    e.scheduler ? e.scheduler() : queueJob(e);
  }
}

function cleanup(effect: EffectFn) {
  const deps = effect.deps;
  if (!deps) return;
  for (const dep of deps) dep.delete(effect);
  deps.length = 0;
}

export function effect(fn: () => any, options?: { scheduler?: () => void; lazy?: boolean }) {
  const runner: EffectFn = function () {
    cleanup(runner);
    try {
      activeEffect = runner;
      effectStack.push(runner);
      return fn();
    } finally {
      effectStack.pop();
      activeEffect = effectStack[effectStack.length - 1] || null;
    }
  } as EffectFn;

  runner.active = true;
  runner.scheduler = options?.scheduler;
  if (!options?.lazy) runner();
  return runner;
}

// --- 마이크로태스크 배치 ---

const jobQueue = new Set<() => any>();
let isFlushing = false;

function queueJob(job: () => any) {
  jobQueue.add(job);
  if (!isFlushing) {
    isFlushing = true;
    Promise.resolve().then(flushJobs);
  }
}

function flushJobs() {
  try { for (const job of jobQueue) job(); }
  finally { jobQueue.clear(); isFlushing = false; }
}

// --- reactive ---

const reactiveCache = new WeakMap<object, any>();

export function reactive<T extends object>(target: T): T {
  if (reactiveCache.has(target)) return reactiveCache.get(target);
  const proxy = new Proxy(target, {
    get(t, key, recv) {
      const res = Reflect.get(t, key, recv);
      track(t, key);
      return isObject(res) ? reactive(res) : res;
    },
    set(t, key, val, recv) {
      const oldVal = (t as any)[key];
      const ok = Reflect.set(t, key, val, recv);
      if (ok && !Object.is(oldVal, val)) trigger(t, key);
      return ok;
    }
  });
  reactiveCache.set(target, proxy);
  return proxy;
}

function isObject(val: unknown): val is object {
  return val !== null && typeof val === 'object';
}

// --- ref ---

class RefImpl<T> implements Ref<T> {
  [REF_BRAND] = true as const;
  private _value: T;
  public dep?: Set<EffectFn>;
  constructor(v: T) { this._value = v; }
  get value(): T { trackRefValue(this); return this._value; }
  set value(next: T) { if (!Object.is(this._value, next)) { this._value = next; triggerRefValue(this); } }
}

function trackRefValue(ref: RefImpl<any>) {
  if (!activeEffect) return;
  (ref.dep ||= new Set()).add(activeEffect);
  (activeEffect.deps ||= []).push(ref.dep);
}

function triggerRefValue(ref: RefImpl<any>) {
  const dep = ref.dep; if (!dep) return;
  const effects = new Set(dep);
  for (const e of effects) e.scheduler ? e.scheduler() : queueJob(e);
}

export function ref<T>(v: T): Ref<T> { return new RefImpl<T>(v); }

export function isRef(r: unknown): r is Ref<unknown> {
  return typeof r === 'object' && r !== null && (REF_BRAND in (r as any));
}

export function unref<T>(r: T | Ref<T>): T { return isRef(r) ? (r as any).value : (r as any); }

export function proxyRefs<T extends object>(obj: T): ShallowUnwrapRefs<T> {
  return new Proxy(obj as any, {
    get(t, k, rcv) { return unref(Reflect.get(t, k, rcv)); },
    set(t, k, v, rcv) {
      const old = Reflect.get(t, k, rcv);
      if (isRef(old) && !isRef(v)) { (old as any).value = v; return true; }
      return Reflect.set(t, k, v, rcv);
    }
  }) as any;
}

// --- computed ---

export function computed<T>(getter: () => T): ComputedRef<T> {
  let cached!: T;
  let dirty = true;
  const holder: any = {};
  (holder as any)[REF_BRAND] = true; // ref 브랜드 → proxyRefs/unref 대상

  const runner = effect(getter, { lazy: true, scheduler: () => { if (!dirty) { dirty = true; trigger(holder, 'value'); } } });

  Object.defineProperty(holder, 'value', {
    get() {
      if (dirty) { cached = runner(); dirty = false; }
      track(holder, 'value');
      return cached;
    }
  });

  return holder as ComputedRef<T>;
}

// --- watch ---

type WatchSource<T> = (() => T) | object;

export function watch<T>(
  source: WatchSource<T>,
  cb: (newVal: T, oldVal: T, onCleanup: (fn: () => void) => void) => void,
  options?: { immediate?: boolean; flush?: 'pre' | 'post' | 'sync' }
) {
  const getter: () => T = typeof source === 'function' ? (source as any) : () => traverse(source as object) as any;
  let oldVal!: T;
  let cleanup: (() => void) | undefined;
  const onCleanup = (fn: () => void) => (cleanup = fn);

  const job = () => { const newVal = runner(); if (!Object.is(newVal, oldVal)) { cleanup?.(); cb(newVal, oldVal, onCleanup); oldVal = newVal; } };
  const scheduler = options?.flush === 'sync' ? job : options?.flush === 'pre' ? () => queuePreJob(job) : () => queueJob(job);
  const runner = effect(getter, { lazy: true, scheduler });

  if (options?.immediate) job(); else oldVal = runner();
}

const preQueue = new Set<() => void>();
let preFlushing = false;
function queuePreJob(job: () => void) {
  preQueue.add(job);
  if (!preFlushing) { preFlushing = true; Promise.resolve().then(() => { for (const j of preQueue) j(); preQueue.clear(); preFlushing = false; }); }
}

function traverse(value: any, seen = new Set<any>()) {
  if (!isObject(value) || seen.has(value)) return value;
  seen.add(value);
  for (const k in value) traverse((value as any)[k], seen);
  return value;
}