import { useState } from "react";
import type { ReactNode } from "react";
import {
  Brand,
  ConfirmProvider,
  IconButton,
  Menu,
  NavTab,
  NavTabs,
  SegLinks,
  SidebarFoot,
  SidebarItem,
  SidebarNav,
  SidebarToggle,
  SidebarTop,
  Spacer,
  ThemeMenu,
  ToastProvider,
  TopBar,
  TopSearch,
  TopStatus,
  useCommandPaletteHotkey,
  useTheme,
  useToast,
} from "../../src";
import type { AppShellProps, IconName, Tone } from "../../src";
import { GalleryPalette } from "./palette";
import { StyleMenu } from "./style";
import { useRoute } from "./router";
import { CatalogView } from "./views/Catalog";
import { EventsView } from "./views/Events";
import { PersonView } from "./views/Person";
import { RulesView } from "./views/Rules";
import { SettingsView } from "./views/Settings";
import { LabView } from "./views/Lab";
import { PipelinesView } from "./views/Pipelines";
import { TablesView } from "./views/Tables";

export const THEME_KEY = "workbench-gallery:theme";
/** ?crowded=1 (before the #): a crowded top bar. */
const CROWDED =
  new URLSearchParams(window.location.search).get("crowded") === "1";
/** Below this the top bar gives way to the narrow bar and its menu. */
const NARROW = "(max-width: 900px)";

/** The sample app's chrome, shared by its pages' shells. */
export type SampleShell = Pick<
  AppShellProps,
  | "topBar"
  | "narrow"
  | "narrowMenu"
  | "narrowBar"
  | "narrowNav"
  | "keepMenuOpenForLink"
>;

interface View {
  id: string;
  href: string;
  label: string;
  icon: IconName;
  count?: number;
  countTone?: Tone;
  countLabel?: string;
}

const VIEWS: readonly View[] = [
  { id: "events", href: "#/", label: "Events", icon: "activity" },
  {
    id: "rules",
    href: "#/rules",
    label: "Rules",
    icon: "list",
    count: 3,
    countTone: "warning",
    countLabel: "3 rules need review",
  },
  { id: "people", href: "#/people/u-alice", label: "People", icon: "users" },
  { id: "tables", href: "#/tables", label: "Tables", icon: "table" },
  { id: "components", href: "#/components", label: "Components", icon: "grid" },
  ...(CROWDED
    ? [
        {
          id: "settings",
          href: "#/settings",
          label: "Audit",
          icon: "shield-check" as const,
          count: 2,
          countTone: "danger" as const,
          countLabel: "2 denials to review",
        },
      ]
    : []),
];

export function App() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <Shell />
      </ConfirmProvider>
    </ToastProvider>
  );
}

function Shell() {
  const route = useRoute();
  const theme = useTheme(THEME_KEY);
  const toast = useToast();
  const [paletteOpen, setPaletteOpen] = useState(
    () => route.params.get("palette") === "1",
  );
  useCommandPaletteHotkey(() => setPaletteOpen((open) => !open));
  const view = route.path.split("/")[1] || "events";

  const space = (full: boolean) =>
    CROWDED ? (
      <SegLinks
        label="Space"
        size="sm"
        full={full}
        items={[
          { href: "#/", label: "Admin", current: true },
          { href: "#/people/u-alice", label: "My access", current: false },
        ]}
      />
    ) : null;
  const search = (
    <TopSearch
      onClick={() => setPaletteOpen(true)}
      placeholder="Search events, people, views…"
    />
  );
  const status = (
    <TopStatus
      tone="success"
      pulse
      label={
        CROWDED
          ? "r5 active · native on · LLM off · managed"
          : "Live · r5 active"
      }
      shortLabel="r5"
      detail="Revision r5 active since 09:12 · native rules on · LLM off"
    />
  );
  const theming = (
    <>
      <ThemeMenu mode={theme.mode} onChange={theme.setMode} />
      <StyleMenu />
    </>
  );
  const account = (
    <Menu
      label="Account"
      items={[
        {
          type: "heading",
          label: "Signed in as",
          sub: "alice.chen@example.com",
        },
        { type: "separator" },
        {
          id: "account",
          label: "Account settings",
          icon: "user",
          href: "#/settings",
        },
        {
          id: "shortcuts",
          label: "Keyboard shortcuts",
          icon: "command",
          hint: "?",
          onSelect: () =>
            toast("j / k move · ↵ open · / filter · Ctrl K search"),
        },
        { type: "separator" },
        {
          id: "signout",
          label: "Sign out",
          icon: "log-out",
          onSelect: () => toast("Signed out (demo)"),
        },
      ]}
      trigger={(props) => <IconButton {...props} icon="user" label="Account" />}
    />
  );

  const topBar: ReactNode = (
    <TopBar>
      <SidebarToggle />
      <Brand name="Workbench" href="#/" icon="shield" />
      {space(false)}
      <NavTabs>
        {VIEWS.map((v) => (
          <NavTab
            key={v.id}
            href={v.href}
            current={view === v.id}
            icon={v.icon}
            count={v.count}
            countTone={v.countTone}
            countLabel={v.countLabel}
          >
            {v.label}
          </NavTab>
        ))}
      </NavTabs>
      <Spacer />
      {search}
      {status}
      <IconButton
        icon="refresh"
        label="Refresh"
        onClick={() => toast("Refreshed")}
      />
      {theming}
      <IconButton
        href="#/settings"
        icon="gear"
        label="Settings"
        aria-current={view === "settings" ? "page" : undefined}
      />
      {account}
    </TopBar>
  );
  // On small screens: one bar (the brand's mark, the page, search, the
  // account) and a full-screen menu with the space switch, the tabs as
  // links, the status and theme, then the page's own sidebar.
  const current = VIEWS.find((v) => v.id === view);
  const shell: SampleShell = {
    topBar,
    narrow: NARROW,
    narrowMenu: "sheet",
    narrowBar: (
      <>
        <Brand name="Workbench" href="#/" icon="shield" />
        <b className="wb-truncate">
          {view === "settings" ? "Settings" : (current?.label ?? "Workbench")}
        </b>
        <Spacer />
        {search}
        {account}
      </>
    ),
    narrowNav: (
      <>
        {CROWDED ? <SidebarTop>{space(true)}</SidebarTop> : null}
        <SidebarNav label="Main">
          {VIEWS.map((v) => (
            <SidebarItem
              key={v.id}
              href={v.href}
              icon={v.icon}
              label={v.label}
              current={view === v.id}
              count={v.count}
              countTone={v.countTone}
            />
          ))}
          <SidebarItem
            href="#/settings"
            icon="gear"
            label="Settings"
            current={view === "settings"}
          />
        </SidebarNav>
        <SidebarFoot>
          {status}
          <Spacer />
          {theming}
        </SidebarFoot>
      </>
    ),
    // The space switch keeps the menu open on its way to the other space.
    keepMenuOpenForLink: (link) => !!link.closest(".wb-seg"),
  };

  let body: ReactNode;
  if (view === "settings") body = <SettingsView shell={shell} />;
  else if (view === "rules") body = <RulesView shell={shell} />;
  else if (view === "people") body = <PersonView shell={shell} />;
  else if (view === "components") body = <CatalogView shell={shell} />;
  else if (view === "tables") body = <TablesView shell={shell} />;
  else if (view === "lab") body = <LabView />;
  else if (view === "pipelines") body = <PipelinesView />;
  else body = <EventsView shell={shell} />;

  return (
    <>
      {body}
      {paletteOpen ? (
        <GalleryPalette
          onClose={() => setPaletteOpen(false)}
          mode={theme.mode}
          setMode={theme.setMode}
        />
      ) : null}
    </>
  );
}
