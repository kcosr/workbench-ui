import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { describe, expect, it } from "vitest";
import {
  AppShell,
  Button,
  Drawer,
  Input,
  Main,
  Menu,
  Modal,
  OverlayScope,
  topLayer,
  useFocusTrap,
  useLayer,
} from "../src";

const depth = (el: Element | null | undefined) =>
  (el as HTMLElement | null | undefined)?.style.getPropertyValue(
    "--wb-z-depth",
  );

/**
 * A custom layer with a portaled surface (non-blocking: a side panel). Its
 * content stays mounted while it is not `active`; `surface` swaps the
 * surface for a new element.
 */
function Panel({
  label,
  onClose,
  blocking = false,
  active = true,
  surface = "first",
  children,
}: {
  label: string;
  onClose: () => void;
  blocking?: boolean;
  active?: boolean;
  surface?: "first" | "second";
  children?: ReactNode;
}) {
  const first = useRef<HTMLDivElement | null>(null);
  const second = useRef<HTMLDivElement | null>(null);
  const ref = surface === "first" ? first : second;
  const layers = useLayer(active, onClose, blocking, ref);
  return createPortal(
    <OverlayScope layers={layers}>
      <div key={surface} ref={ref} role="region" aria-label={label}>
        {children}
      </div>
    </OverlayScope>,
    document.body,
  );
}

/**
 * A blocking layer with a focus trap that closes and reopens while its
 * content stays mounted, as a narrow-screen menu does.
 */
function Sheet({
  label,
  open,
  onClose,
  children,
}: {
  label: string;
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const layers = useLayer(open, onClose, true, ref);
  useFocusTrap(ref, open, { layers });
  return createPortal(
    <OverlayScope layers={layers}>
      <div ref={ref} role="region" aria-label={label}>
        <button>in {label}</button>
        {children}
      </div>
    </OverlayScope>,
    document.body,
  );
}

/**
 * A page whose drawer opens on its own (a list refetch settling) while the
 * "Copy the key now" modal may be open.
 */
let openDrawer: () => void = () => {};
let openPanel: () => void = () => {};
function Page() {
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [panel, setPanel] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);
  openDrawer = () => setDrawer(true);
  openPanel = () => setPanel(true);
  const close = (what: string, done: () => void) => () => {
    setClosed((c) => [...c, what]);
    done();
  };
  return (
    <AppShell
      drawer={
        drawer ? (
          <Drawer
            title="Key details"
            onClose={close("drawer", () => setDrawer(false))}
          >
            <button>Rotate</button>
          </Drawer>
        ) : null
      }
    >
      <Main label="Keys">
        <Button onClick={() => setModal(true)}>New key</Button>
        <output aria-label="closed">{closed.join(",")}</output>
      </Main>
      <Modal
        open={modal}
        onClose={close("modal", () => setModal(false))}
        title="Copy the key now"
        footer={<Button onClick={() => setModal(false)}>Done</Button>}
      >
        <Input aria-label="Key" readOnly value="example-key-value" />
      </Modal>
      {panel ? (
        <Panel
          label="Side panel"
          onClose={close("panel", () => setPanel(false))}
        />
      ) : null}
    </AppShell>
  );
}

const modalDialog = () =>
  screen.queryByRole("dialog", { name: "Copy the key now" });
const drawerPane = () =>
  screen.queryByRole("complementary", { name: "Key details" });
const closedLog = () => screen.getByRole("status", { name: "closed" });

describe("a layer opened while a blocking dialog is open", () => {
  it("goes beneath the dialog: a drawer in the stack, a surfaced panel in paint order", async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByRole("button", { name: "New key" }));
    act(() => openDrawer());
    act(() => openPanel());
    expect(topLayer()?.blocking).toBe(true);
    // Drawer 1, panel 2, the modal above both.
    expect(depth(screen.getByRole("region", { name: "Side panel" }))).toBe("2");
    expect(depth(modalDialog()?.parentElement)).toBe("3");
  });

  it("leaves focus trapped in the dialog and moves it into the drawer once the dialog closes", async () => {
    const user = userEvent.setup();
    render(<Page />);
    const newKey = screen.getByRole("button", { name: "New key" });
    await user.click(newKey);
    const key = screen.getByLabelText("Key");
    expect(key).toHaveFocus();
    act(() => openDrawer());
    expect(drawerPane()).toBeInTheDocument();
    expect(key).toHaveFocus();
    const dialog = modalDialog()!;
    for (let i = 0; i < 4; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(modalDialog()).toBeNull();
    expect(drawerPane()).toHaveFocus();
    // As if it had just opened: closing it returns focus to where the
    // dialog left it.
    await user.keyboard("{Escape}");
    expect(drawerPane()).toBeNull();
    await waitFor(() => expect(newKey).toHaveFocus());
  });

  it("Escape closes the dialog first, then the drawer", async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByRole("button", { name: "New key" }));
    act(() => openDrawer());
    await user.keyboard("{Escape}");
    expect(modalDialog()).toBeNull();
    expect(drawerPane()).toBeInTheDocument();
    expect(drawerPane()).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(drawerPane()).toBeNull();
    expect(closedLog()).toHaveTextContent(/^modal,drawer$/);
  });

  it("goes beneath a dialog opened from a dialog, which still sits above its parent", async () => {
    const user = userEvent.setup();
    let openDetails: () => void = () => {};
    function Nested() {
      const [inner, setInner] = useState(false);
      const [drawer, setDrawer] = useState(false);
      const [closed, setClosed] = useState<string[]>([]);
      openDetails = () => setDrawer(true);
      const log = (what: string) => setClosed((c) => [...c, what]);
      return (
        <AppShell
          drawer={
            drawer ? (
              <Drawer
                title="Key details"
                onClose={() => {
                  log("drawer");
                  setDrawer(false);
                }}
              />
            ) : null
          }
        >
          <Main label="Keys">
            <output aria-label="closed">{closed.join(",")}</output>
          </Main>
          <Modal open onClose={() => log("outer")} title="Outer">
            <Button onClick={() => setInner(true)}>Revoke</Button>
            <Modal
              open={inner}
              onClose={() => {
                log("inner");
                setInner(false);
              }}
              title="Inner"
            >
              body
            </Modal>
          </Modal>
        </AppShell>
      );
    }
    render(<Nested />);
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    const inner = screen.getByRole("dialog", { name: "Inner" });
    expect(inner.contains(document.activeElement)).toBe(true);
    act(() => openDetails());
    expect(inner.contains(document.activeElement)).toBe(true);
    const outer = screen.getByRole("dialog", { name: "Outer" });
    expect(depth(outer.parentElement)).toBe("2");
    expect(depth(inner.parentElement)).toBe("3");
    await user.keyboard("{Escape}");
    expect(closedLog()).toHaveTextContent(/^inner$/);
    expect(screen.queryByRole("dialog", { name: "Inner" })).toBeNull();
  });
});

describe("layers a blocking dialog opens stay above it", () => {
  it("a menu inside the dialog opens above it, takes focus and closes first", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host() {
      const [open, setOpen] = useState(true);
      return (
        <Modal
          open={open}
          onClose={() => {
            closed.push("modal");
            setOpen(false);
          }}
          title="Key"
        >
          <Menu
            label="Key actions"
            items={[{ id: "copy", label: "Copy" }]}
            trigger={(props) => <Button {...props}>Actions</Button>}
          />
        </Modal>
      );
    }
    render(<Host />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    const item = screen.getByRole("menuitem", { name: "Copy" });
    expect(item).toHaveFocus();
    const dialog = screen.getByRole("dialog", { name: "Key" });
    expect(Number(depth(screen.getByRole("menu")))).toBeGreaterThan(
      Number(depth(dialog.parentElement)),
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(closed).toEqual([]);
    expect(screen.getByRole("button", { name: "Actions" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["modal"]);
  });

  it("a non-blocking layer nested in the dialog stays above it", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host() {
      const [panel, setPanel] = useState(false);
      return (
        <Modal open onClose={() => closed.push("modal")} title="Key">
          <Button onClick={() => setPanel(true)}>Show usage</Button>
          {panel ? (
            <Panel
              label="Usage"
              onClose={() => {
                closed.push("panel");
                setPanel(false);
              }}
            />
          ) : null}
        </Modal>
      );
    }
    render(<Host />);
    await user.click(screen.getByRole("button", { name: "Show usage" }));
    const dialog = screen.getByRole("dialog", { name: "Key" });
    expect(depth(dialog.parentElement)).toBe("1");
    expect(depth(screen.getByRole("region", { name: "Usage" }))).toBe("2");
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["panel"]);
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["panel", "modal"]);
  });

  it("a dialog opened from a dialog sits above it and closes first", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host() {
      const [inner, setInner] = useState(false);
      return (
        <Modal open onClose={() => closed.push("outer")} title="Outer">
          <Button onClick={() => setInner(true)}>Revoke</Button>
          <Modal
            open={inner}
            onClose={() => {
              closed.push("inner");
              setInner(false);
            }}
            title="Inner"
          >
            body
          </Modal>
        </Modal>
      );
    }
    render(<Host />);
    const revoke = screen.getByRole("button", { name: "Revoke" });
    await user.click(revoke);
    expect(
      screen
        .getByRole("dialog", { name: "Inner" })
        .contains(document.activeElement),
    ).toBe(true);
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["inner"]);
    expect(revoke).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["inner", "outer"]);
  });
});

describe("a dialog opened over an open drawer", () => {
  it("sits above it, closes first and gives focus back inside the drawer", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host() {
      const [drawer, setDrawer] = useState(false);
      const [modal, setModal] = useState(false);
      return (
        <AppShell
          drawer={
            drawer ? (
              <Drawer
                title="Key details"
                onClose={() => {
                  closed.push("drawer");
                  setDrawer(false);
                }}
              >
                <Button onClick={() => setModal(true)}>Rotate</Button>
              </Drawer>
            ) : null
          }
        >
          <Main label="Keys">
            <Button onClick={() => setDrawer(true)}>Open key</Button>
          </Main>
          <Modal
            open={modal}
            onClose={() => {
              closed.push("modal");
              setModal(false);
            }}
            title="Rotate the key?"
          >
            body
          </Modal>
        </AppShell>
      );
    }
    render(<Host />);
    await user.click(screen.getByRole("button", { name: "Open key" }));
    expect(drawerPane()).toHaveFocus();
    const rotate = screen.getByRole("button", { name: "Rotate" });
    await user.click(rotate);
    const dialog = screen.getByRole("dialog", { name: "Rotate the key?" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(depth(dialog.parentElement)).toBe("2");
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["modal"]);
    expect(rotate).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(closed).toEqual(["modal", "drawer"]);
  });
});

/** Named layers that are open until closed; closing one logs its name. */
function useOpen(closed: string[]) {
  const [shut, setShut] = useState<readonly string[]>([]);
  return {
    on: (name: string) => !shut.includes(name),
    close: (name: string) => () => {
      closed.push(name);
      setShut((s) => [...s, name]);
    },
  };
}
const dialog = (name: string) => screen.getByRole("dialog", { name });
const modalRoot = (name: string) => dialog(name).parentElement;
const region = (name: string) => screen.getByRole("region", { name });
type User = ReturnType<typeof userEvent.setup>;
async function escape(user: User, n: number) {
  for (let i = 0; i < n; i++) await user.keyboard("{Escape}");
}
/** The focus trap of `el` is the active one: Tab stays inside it. */
async function tabStaysIn(user: User, el: HTMLElement) {
  for (let i = 0; i < 3; i++) {
    await user.tab();
    expect(el.contains(document.activeElement)).toBe(true);
  }
}

describe("layers that mount together while a dialog is open", () => {
  // Effects run children first: a nested layer registers before the layer
  // it is nested in.

  it("a dialog holding a non-blocking layer: both above the open dialog", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({ later }: { later: boolean }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          {on("A") ? (
            <Modal open onClose={close("A")} title="A">
              first
            </Modal>
          ) : null}
          {later && on("B") ? (
            <Modal open onClose={close("B")} title="B">
              {on("C") ? <Panel label="C" onClose={close("C")} /> : null}
            </Modal>
          ) : null}
        </>
      );
    }
    const view = render(<Host later={false} />);
    view.rerender(<Host later />);
    expect(depth(modalRoot("A"))).toBe("1");
    expect(depth(modalRoot("B"))).toBe("2");
    expect(depth(region("C"))).toBe("3");
    await tabStaysIn(user, dialog("B"));
    await escape(user, 3);
    expect(closed).toEqual(["C", "B", "A"]);
  });

  it("a dialog holding a drawer holding a non-blocking layer: all above the open dialog", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({ later }: { later: boolean }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          {on("A") ? (
            <Modal open onClose={close("A")} title="A">
              first
            </Modal>
          ) : null}
          {later && on("B") ? (
            <Modal open onClose={close("B")} title="B">
              {on("D") ? (
                <Drawer title="D" onClose={close("D")}>
                  {on("C") ? <Panel label="C" onClose={close("C")} /> : null}
                </Drawer>
              ) : null}
            </Modal>
          ) : null}
        </>
      );
    }
    const view = render(<Host later={false} />);
    view.rerender(<Host later />);
    // A 1, B 2, the drawer 3, its panel 4.
    expect(depth(modalRoot("A"))).toBe("1");
    expect(depth(modalRoot("B"))).toBe("2");
    expect(depth(region("C"))).toBe("4");
    expect(screen.getByRole("complementary", { name: "D" })).toHaveFocus();
    await tabStaysIn(user, dialog("B"));
    await escape(user, 4);
    expect(closed).toEqual(["C", "D", "B", "A"]);
  });

  it("a drawer holding a non-blocking layer: both beneath the open dialog", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({ later }: { later: boolean }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          {on("A") ? (
            <Modal open onClose={close("A")} title="A">
              first
            </Modal>
          ) : null}
          {later && on("D") ? (
            <Drawer title="D" onClose={close("D")}>
              {on("C") ? <Panel label="C" onClose={close("C")} /> : null}
            </Drawer>
          ) : null}
        </>
      );
    }
    const view = render(<Host later={false} />);
    view.rerender(<Host later />);
    // The drawer 1, its panel 2 (above the drawer, not left over the
    // dialog), the dialog 3.
    expect(depth(region("C"))).toBe("2");
    expect(depth(modalRoot("A"))).toBe("3");
    await tabStaysIn(user, dialog("A"));
    await escape(user, 1);
    expect(closed).toEqual(["A"]);
    expect(screen.getByRole("complementary", { name: "D" })).toHaveFocus();
    await escape(user, 2);
    expect(closed).toEqual(["A", "C", "D"]);
  });
});

describe("layers that register again while a dialog is open", () => {
  // The stack and the focus traps are registered separately; they must keep
  // naming the same dialog.

  it("a non-blocking layer holding a dialog, under a later dialog, stays put when it becomes blocking", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({ later, blocking }: { later: boolean; blocking: boolean }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          {on("P") ? (
            <Panel label="P" blocking={blocking} onClose={close("P")}>
              {on("C") ? (
                <Modal open onClose={close("C")} title="C">
                  <button>in C</button>
                </Modal>
              ) : null}
            </Panel>
          ) : null}
          {later && on("A") ? (
            <Modal open onClose={close("A")} title="A">
              <button>in A</button>
            </Modal>
          ) : null}
        </>
      );
    }
    const view = render(<Host later={false} blocking={false} />);
    view.rerender(<Host later blocking={false} />);
    view.rerender(<Host later blocking />);
    expect(depth(region("P"))).toBe("1");
    expect(depth(modalRoot("C"))).toBe("2");
    expect(depth(modalRoot("A"))).toBe("3");
    expect(dialog("A").contains(document.activeElement)).toBe(true);
    await tabStaysIn(user, dialog("A"));
    await escape(user, 3);
    expect(closed).toEqual(["A", "C", "P"]);
  });

  it("a dialog whose scope array is replaced moves above a later dialog, with focus and its trap", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({
      scope,
      later,
    }: {
      scope: readonly number[];
      later: boolean;
    }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          <OverlayScope layers={scope}>
            {on("C") ? (
              <Modal open onClose={close("C")} title="C">
                <button>in C</button>
              </Modal>
            ) : null}
          </OverlayScope>
          {later && on("A") ? (
            <Modal open onClose={close("A")} title="A">
              <button>in A</button>
            </Modal>
          ) : null}
        </>
      );
    }
    const scope: readonly number[] = [];
    const view = render(<Host scope={scope} later={false} />);
    view.rerender(<Host scope={scope} later />);
    expect(depth(modalRoot("C"))).toBe("1");
    expect(depth(modalRoot("A"))).toBe("2");
    expect(dialog("A").contains(document.activeElement)).toBe(true);
    // An equivalent array: C registers its layer and its trap again.
    view.rerender(<Host scope={[]} later />);
    expect(depth(modalRoot("A"))).toBe("1");
    expect(depth(modalRoot("C"))).toBe("2");
    expect(dialog("C").contains(document.activeElement)).toBe(true);
    await tabStaysIn(user, dialog("C"));
    await escape(user, 2);
    expect(closed).toEqual(["C", "A"]);
  });

  it("a non-blocking layer that closes and reopens around its open dialog leaves a later dialog on top", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({ later, active }: { later: boolean; active: boolean }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          {on("P") ? (
            <Panel label="P" active={active} onClose={close("P")}>
              {on("C") ? (
                <Modal open onClose={close("C")} title="C">
                  <button>in C</button>
                </Modal>
              ) : null}
            </Panel>
          ) : null}
          {later && on("A") ? (
            <Modal open onClose={close("A")} title="A">
              <button>in A</button>
            </Modal>
          ) : null}
        </>
      );
    }
    const view = render(<Host later={false} active />);
    view.rerender(<Host later active />);
    view.rerender(<Host later active={false} />);
    expect(depth(modalRoot("C"))).toBe("1");
    expect(depth(modalRoot("A"))).toBe("2");
    view.rerender(<Host later active />);
    expect(depth(region("P"))).toBe("1");
    expect(depth(modalRoot("C"))).toBe("2");
    expect(depth(modalRoot("A"))).toBe("3");
    expect(dialog("A").contains(document.activeElement)).toBe(true);
    await tabStaysIn(user, dialog("A"));
    await escape(user, 3);
    expect(closed).toEqual(["A", "C", "P"]);
  });

  it("a covered non-blocking layer whose surface changes stays beneath the dialog", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({ surface }: { surface: "first" | "second" }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          {on("A") ? (
            <Modal open onClose={close("A")} title="A">
              first
            </Modal>
          ) : null}
          {on("D") ? (
            <Panel label="D" surface={surface} onClose={close("D")} />
          ) : null}
        </>
      );
    }
    const view = render(<Host surface="first" />);
    expect(depth(region("D"))).toBe("1");
    expect(depth(modalRoot("A"))).toBe("2");
    const before = region("D");
    view.rerender(<Host surface="second" />);
    // The new surface element gets the layer's depth.
    expect(region("D")).not.toBe(before);
    expect(depth(region("D"))).toBe("1");
    expect(depth(modalRoot("A"))).toBe("2");
    await tabStaysIn(user, dialog("A"));
    await escape(user, 2);
    expect(closed).toEqual(["A", "D"]);
  });

  it("a blocking layer with a trap that closes and reopens over its covered panel comes back above the dialog", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    function Host({
      later,
      panel,
      open,
    }: {
      later: boolean;
      panel: boolean;
      open: boolean;
    }) {
      const { on, close } = useOpen(closed);
      return (
        <>
          {on("M") ? (
            <Sheet label="M" open={open} onClose={close("M")}>
              {panel && on("D") ? (
                <Panel label="D" onClose={close("D")} />
              ) : null}
            </Sheet>
          ) : null}
          {later && on("A") ? (
            <Modal open onClose={close("A")} title="A">
              <button>in A</button>
            </Modal>
          ) : null}
        </>
      );
    }
    const view = render(<Host later={false} panel={false} open />);
    view.rerender(<Host later panel={false} open />);
    // The panel opens inside M while A is over M: above M, beneath A.
    view.rerender(<Host later panel open />);
    expect(depth(region("M"))).toBe("1");
    expect(depth(region("D"))).toBe("2");
    expect(depth(modalRoot("A"))).toBe("3");
    view.rerender(<Host later panel open={false} />);
    expect(depth(region("D"))).toBe("1");
    expect(depth(modalRoot("A"))).toBe("2");
    // Reopened, M takes focus and its trap is the active one: M and its
    // panel are above A.
    view.rerender(<Host later panel open />);
    expect(depth(modalRoot("A"))).toBe("1");
    expect(depth(region("M"))).toBe("2");
    expect(depth(region("D"))).toBe("3");
    expect(region("M").contains(document.activeElement)).toBe(true);
    await tabStaysIn(user, region("M"));
    await escape(user, 3);
    expect(closed).toEqual(["D", "M", "A"]);
  });
});

describe("a drawer inside a layer that is not open", () => {
  // A layer provides its scope while inactive (a narrow-screen menu that is
  // closed): the drawer's chain names a layer that is not in the stack.
  function Host({
    closed,
    drawer,
    menu,
  }: {
    closed: string[];
    drawer: boolean;
    menu: boolean;
  }) {
    const { on, close } = useOpen(closed);
    return (
      <>
        {on("A") ? (
          <Modal open onClose={close("A")} title="A">
            <button>in A</button>
          </Modal>
        ) : null}
        {on("S") ? (
          <Panel label="S" blocking active={menu} onClose={close("S")}>
            {drawer && on("D") ? (
              <Drawer title="D" onClose={close("D")} />
            ) : null}
          </Panel>
        ) : null}
      </>
    );
  }

  it("goes beneath a dialog that is open", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    const view = render(<Host closed={closed} drawer={false} menu={false} />);
    view.rerender(<Host closed={closed} drawer menu={false} />);
    // The drawer 1, the dialog 2.
    expect(depth(modalRoot("A"))).toBe("2");
    expect(dialog("A").contains(document.activeElement)).toBe(true);
    await tabStaysIn(user, dialog("A"));
    await escape(user, 1);
    expect(closed).toEqual(["A"]);
    expect(screen.getByRole("complementary", { name: "D" })).toHaveFocus();
    await escape(user, 1);
    expect(closed).toEqual(["A", "D"]);
  });

  it("is above the dialog once that layer opens over it", async () => {
    const user = userEvent.setup();
    const closed: string[] = [];
    const view = render(<Host closed={closed} drawer={false} menu={false} />);
    view.rerender(<Host closed={closed} drawer menu={false} />);
    view.rerender(<Host closed={closed} drawer menu />);
    // The dialog 1, the layer 2, the drawer nested in it 3.
    expect(depth(modalRoot("A"))).toBe("1");
    expect(depth(region("S"))).toBe("2");
    await escape(user, 3);
    expect(closed).toEqual(["D", "S", "A"]);
  });
});
