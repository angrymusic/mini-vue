import { effect, proxyRefs, type ShallowUnwrapRefs } from "./reactive-core";

// 스타일/속성 타입
export type StyleValue = Record<string, string | number>;
export type Props = Record<string, unknown> & {
  key?: any;
  class?: string;
  style?: StyleValue;
};

// 이벤트 인보커 저장용 (엘리먼트에 심볼 속성 사용)
const INVOKERS_KEY = Symbol("vei");

type Invoker = ((e: Event) => void) & { value: (e: Event) => void };

type ElWithInvokers = Element & {
  [INVOKERS_KEY]?: Record<string, Invoker | undefined>;
};

// --- VNode & 컴포넌트 타입 ---
export type VNode = {
  type: string | Component<any, any>;
  props: Props | null;
  children: string | VNode[] | null;
  key?: any;
  el?: Node | null;
  component?: ComponentInstance | null;
};

export type ComponentInstance = {
  vnode: VNode;
  isMounted: boolean;
  subTree: VNode | null;
  state: Record<string, unknown>;
  props: Props;
  update: (() => void) | null;
  el: Node | null;
};

// 제네릭 컴포넌트: P(props), S(setup 반환)
export type Component<P extends object = {}, S extends object = {}> = {
  setup?: (props: Readonly<P>) => S | void;
  render: (ctx: ShallowUnwrapRefs<P & S>) => VNode;
};

// --- h(): VNode 생성 ---
export function h(
  type: VNode["type"],
  props: Props | null = null,
  children?: string | VNode | VNode[] | null
): VNode {
  const key = props && "key" in props ? (props as any).key : undefined;
  const normChildren: string | VNode[] | null =
    children == null
      ? null
      : typeof children === "string"
      ? children
      : Array.isArray(children)
      ? children
      : [children];
  return {
    type,
    props,
    children: normChildren,
    key,
    el: null,
    component: null,
  };
}

// --- 렌더 진입점 ---
export function render(vnode: VNode, container: Element) {
  patch(null, vnode, container, null);
}

// --- 패치 (diff) ---
function patch(
  n1: VNode | null,
  n2: VNode,
  container: Element,
  anchor: Node | null
) {
  if (typeof n2.type === "string") {
    n1 ? patchElement(n1, n2, container) : mountElement(n2, container, anchor);
  } else {
    n1
      ? updateComponent(n1, n2, container, anchor)
      : mountComponent(n2, container, anchor);
  }
}

// --- Element 처리 ---
function mountElement(vnode: VNode, container: Element, anchor: Node | null) {
  const el = (vnode.el = document.createElement(vnode.type as string));
  patchProps(null, vnode.props, el as Element);
  mountChildren(vnode, el as Element);
  container.insertBefore(el as Node, anchor);
}

function patchElement(n1: VNode, n2: VNode, _container: Element) {
  const el = (n2.el = n1.el)! as Element;
  patchProps(n1.props, n2.props, el);
  patchChildren(n1, n2, el);
}

function mountChildren(vnode: VNode, el: Element) {
  const c = vnode.children;
  if (typeof c === "string") (el as HTMLElement).textContent = c;
  else if (Array.isArray(c))
    for (const child of c) patch(null, child, el, null);
}

function patchChildren(n1: VNode, n2: VNode, el: Element) {
  const c1 = n1.children,
    c2 = n2.children;
  if (typeof c2 === "string") {
    if (Array.isArray(c1)) for (const old of c1) unmount(old);
    (el as HTMLElement).textContent = c2;
    return;
  }
  if (Array.isArray(c2)) {
    if (typeof c1 === "string" || c1 == null) {
      (el as HTMLElement).textContent = "";
      for (const child of c2) patch(null, child, el, null);
    } else {
      const common = Math.min(c1.length, c2.length);
      for (let i = 0; i < common; i++) patch(c1[i], c2[i], el, null);
      if (c2.length > c1.length)
        for (let i = common; i < c2.length; i++) patch(null, c2[i], el, null);
      else if (c1.length > c2.length)
        for (let i = common; i < c1.length; i++) unmount(c1[i]);
    }
  } else {
    if (Array.isArray(c1)) for (const old of c1) unmount(old);
    else if (typeof c1 === "string") (el as HTMLElement).textContent = "";
  }
}

function unmount(vnode: VNode) {
  if (typeof vnode.type === "string") {
    const node = vnode.el as Node | null;
    node?.parentNode?.removeChild(node);
  } else if (vnode.component?.subTree) {
    unmount(vnode.component.subTree);
  }
}

// --- Props & 이벤트 패치 ---
const onRE = /^on[A-Z]/;

function patchProps(
  oldProps: Props | null,
  newProps: Props | null,
  el: Element
) {
  const prev = oldProps || {};
  const next = newProps || {};
  for (const key in next) {
    const prevVal = prev[key];
    const nextVal = next[key];
    if (prevVal !== nextVal) setProp(el, key, prevVal, nextVal);
  }
  for (const key in prev) {
    if (!(key in next)) setProp(el, key, (prev as any)[key], null);
  }
}

function setProp(el: Element, key: string, prevVal: unknown, nextVal: unknown) {
  if (key === "class") {
    (el as HTMLElement).className = (nextVal as string) ?? "";
    return;
  }
  if (key === "style") {
    const style = (el as HTMLElement).style;
    const prev = (prevVal as StyleValue) || {};
    const next = (nextVal as StyleValue) || {};
    for (const k in next) style.setProperty(k, String(next[k]));
    for (const k in prev) if (!(k in next)) style.removeProperty(k);
    return;
  }
  if (onRE.test(key)) {
    const name = key.slice(2).toLowerCase();
    const host = el as ElWithInvokers;
    const invokers = (host[INVOKERS_KEY] ||= {});
    let inv = invokers[key];
    if (nextVal) {
      if (!inv) {
        inv = ((e: Event) => (inv as Invoker).value(e)) as Invoker;
        inv.value = nextVal as (e: Event) => void;
        invokers[key] = inv;
        el.addEventListener(name, inv);
      } else {
        inv.value = nextVal as (e: Event) => void;
      }
    } else if (inv) {
      el.removeEventListener(name, inv);
      invokers[key] = undefined;
    }
    return;
  }
  if (key === "value" && "value" in (el as any)) {
    (el as any).value = nextVal ?? "";
    return;
  }
  if (key === "checked" && "checked" in (el as any)) {
    (el as any).checked = Boolean(nextVal);
    return;
  }
  if (nextVal == null || nextVal === false) el.removeAttribute(key);
  else el.setAttribute(key, String(nextVal));
}

// --- 컴포넌트 처리 ---
function mountComponent(vnode: VNode, container: Element, anchor: Node | null) {
  const comp = vnode.type as Component<any, any>;
  const instance: ComponentInstance = {
    vnode,
    isMounted: false,
    subTree: null,
    state: {},
    props: vnode.props || {},
    update: null,
    el: null,
  };
  vnode.component = instance;

  const setupState = comp.setup?.(instance.props as any);
  if (setupState && typeof setupState === "object")
    instance.state = setupState as Record<string, unknown>;

  const updateComponent = () => {
    const ctx = proxyRefs({
      ...instance.props,
      ...instance.state,
    }) as ShallowUnwrapRefs<Record<string, unknown>>;
    const nextTree = comp.render(ctx as any);
    if (!instance.isMounted) {
      patch(null, nextTree, container, anchor);
      instance.isMounted = true;
    } else {
      patch(instance.subTree!, nextTree, container, anchor);
    }
    instance.subTree = nextTree;
    vnode.el = instance.el = nextTree.el!;
  };

  instance.update = effect(updateComponent);
}

function updateComponent(
  n1: VNode,
  n2: VNode,
  _container: Element,
  _anchor: Node | null
) {
  const instance = (n2.component = n1.component)!;
  n2.el = n1.el;
  instance.vnode = n2;
  instance.props = n2.props || {};
  instance.update && instance.update();
}

// --- 앱 생성기 ---
export function createApp<P extends object = {}, S extends object = {}>(
  root: Component<P, S>
) {
  return {
    mount(selectorOrEl: string | Element) {
      const container =
        typeof selectorOrEl === "string"
          ? (document.querySelector(selectorOrEl) as Element)
          : selectorOrEl;
      const vnode = h(root as any, null, null);
      render(vnode, container);
    },
  };
}
