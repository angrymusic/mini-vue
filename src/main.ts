import { reactive, ref, computed, type ComputedRef } from "./reactive-core";
import { h, createApp, type Component, type VNode } from "./mini-vue";

// 공통 UI
const Box = (children: VNode[] | string, extra?: Record<string, unknown>) =>
  h(
    "div",
    {
      class: "box",
      style: {
        padding: "12px",
        border: "1px solid #ddd",
        borderRadius: "12px",
        marginBottom: "12px",
        ...(extra?.style as any),
      },
    },
    children
  );

// 문자열을 VNode로 정규화하여 children 타입 충돌 제거
const Row = (children: Array<VNode | string>): VNode =>
  h(
    "div",
    { style: { display: "flex", gap: "8px" } },
    children.map((c) => (typeof c === "string" ? h("span", null, c) : c))
  );

const Button = (label: string, onClick: (e: Event) => void) =>
  h(
    "button",
    {
      onClick,
      style: {
        padding: "6px 10px",
        borderRadius: "8px",
        border: "1px solid #ccc",
        cursor: "pointer",
      },
    },
    label
  );

// --- Counter ---

type CounterState = {
  state: { count: number };
  double: ComputedRef<number>;
  inc: () => void;
  dec: () => void;
};

const Counter: Component<{}, CounterState> = {
  setup() {
    const state = reactive({ count: 0 });
    const double = computed(() => state.count * 2);
    const inc = () => {
      state.count++;
    };
    const dec = () => {
      state.count--;
    };
    const ret: CounterState = { state, double, inc, dec };
    return ret;
  },
  render(ctx) {
    // ctx.double, ctx.state.count 는 언랩/추론됨
    return Box([
      h("h2", null, "Counter"),
      h("p", null, `count = ${ctx.state.count} / double = ${ctx.double}`),
      Row([Button("+1", ctx.inc), Button("-1", ctx.dec)]),
    ]);
  },
};

// --- TodoList ---

interface Todo {
  id: number;
  text: string;
}

type TodoState = {
  input: ReturnType<typeof ref<string>>; // ref<string>
  todos: ReturnType<typeof reactive<Todo[]>>; // Todo[] (Proxy)
  add: () => void;
  remove: (idx: number) => void;
};

const TodoList: Component<{}, TodoState> = {
  setup() {
    const input = ref("");
    const todos = reactive<Todo[]>([]);
    let id = 0;

    const add = () => {
      const v = input.value.trim();
      if (!v) return;
      todos.push({ id: id++, text: v });
      input.value = "";
    };
    const remove = (idx: number) => {
      todos.splice(idx, 1);
    };

    return { input, todos, add, remove };
  },
  render(ctx) {
    // ctx.input 은 string 으로 언랩되어 세터 쓰기 가능 (proxyRefs)
    return Box([
      h("h2", null, "Todos"),
      Row([
        h("input", {
          value: ctx.input,
          onInput: (e: Event) =>
            (ctx.input = (e.target as HTMLInputElement).value),
          placeholder: "할 일을 입력...",
        }),
        Button("추가", ctx.add),
      ]),
      h(
        "ul",
        { style: { paddingLeft: "18px" } },
        ctx.todos.map((t: Todo, i: number) =>
          h(
            "li",
            {
              style: {
                margin: "4px 0",
                display: "flex",
                gap: "8px",
                alignItems: "center",
              },
            },
            [h("span", null, t.text), Button("삭제", () => ctx.remove(i))]
          )
        )
      ),
    ]);
  },
};

// --- Root ---
const App: Component = {
  render() {
    return h(
      "div",
      {
        style: {
          fontFamily: "system-ui, sans-serif",
          maxWidth: "720px",
          margin: "40px auto",
        },
      },
      [
        h("h1", null, "Mini Vue: Reactivity + Renderer"),
        h(
          "p",
          { style: { color: "#666", marginBottom: "16px" } },
          "Typed inference 데모"
        ),
        h("div", { style: { display: "grid", gap: "12px" } }, [
          h(Counter, null, null),
          h(TodoList, null, null),
        ]),
      ]
    );
  },
};

createApp(App).mount("#app");
