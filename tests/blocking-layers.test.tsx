import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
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
  useLayer,
} from "../src";

const depth = (el: Element | null | undefined) =>
  (el as HTMLElement | null | undefined)?.style.getPropertyValue(
    "--wb-z-depth",
  );

/** A non-blocking layer with a portaled surface, as a custom side panel. */
function Panel({ label, onClose }: { label: string; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const layers = useLayer(true, onClose, false, ref);
  return createPortal(
    <OverlayScope layers={layers}>
      <div ref={ref} role="region" aria-label={label} />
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
