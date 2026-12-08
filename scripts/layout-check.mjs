#!/usr/bin/env node
// Check DataTable width rules in Chromium against the gallery's layout lab
// (#/lab), the toolbar split, the crowded top bar on desktop and the
// top-bar sample (#/ with ?crowded=1) on touch phones, portrait and
// landscape. The gallery dev server must be running.
// Usage: node scripts/layout-check.mjs [baseUrl]
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:5190/";
const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
};

/**
 * The bar's controls (links, buttons and the status): whether each is inside
 * the viewport and on top at its centre, the pairs that overlap, and whether
 * a status short label stays inside its status.
 */
function barReport(selector) {
  const bar = document.querySelector(selector);
  if (!bar) return null;
  const items = [...bar.querySelectorAll("a, button, .wb-top-status")]
    .filter((el) => !el.parentElement.closest("a, button, .wb-top-status"))
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0);
  const name = (el) =>
    (el.getAttribute("aria-label") || el.textContent || el.className)
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 24);
  const controls = items.map(({ el, r }) => {
    const hit = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    return {
      name: name(el),
      inside:
        r.left >= -0.5 &&
        r.top >= -0.5 &&
        r.right <= window.innerWidth + 0.5 &&
        r.bottom <= window.innerHeight + 0.5,
      hits: !!hit && el.contains(hit),
    };
  });
  const overlaps = [];
  items.forEach((a, i) =>
    items.slice(i + 1).forEach((b) => {
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (x > 0.5 && y > 0.5) overlaps.push(`${name(a.el)} / ${name(b.el)}`);
    }),
  );
  const short = bar.querySelector(".wb-top-status-short");
  const shortBox = short?.getBoundingClientRect();
  const statusBox = short?.closest(".wb-top-status").getBoundingClientRect();
  return {
    controls,
    overlaps,
    shortInside:
      !shortBox ||
      shortBox.width === 0 ||
      (shortBox.left >= statusBox.left - 0.5 &&
        shortBox.right <= statusBox.right + 0.5 &&
        (short.scrollWidth <= short.clientWidth + 1 ||
          getComputedStyle(short).overflowX === "hidden")),
  };
}

/** The top bar's current tab and More: shown whole inside the bar, on top. */
function navReport() {
  const bar = document.querySelector(".wb-topbar");
  const nav = bar.querySelector(".wb-nav");
  const barBox = bar.getBoundingClientRect();
  const whole = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      r.left + r.width / 2,
      r.top + r.height / 2,
    );
    return (
      r.width > 0 &&
      r.left >= barBox.left - 0.5 &&
      r.right <= barBox.right + 0.5 &&
      el.scrollWidth <= el.clientWidth + 1 &&
      !!hit &&
      el.contains(hit)
    );
  };
  return {
    more: nav.hasAttribute("data-wb-more"),
    current: whole(nav.querySelector('[aria-current="page"]')),
    moreShown: whole(
      nav.hasAttribute("data-wb-more")
        ? nav.querySelector(".wb-nav-more-btn")
        : null,
    ),
  };
}

/** The narrow bar's title once it reads `text` (or what it reads after 5s). */
async function barTitle(page, text) {
  await page
    .waitForFunction(
      (t) => document.querySelector(".wb-narrow-bar b")?.textContent === t,
      text,
      { timeout: 5000 },
    )
    .catch(() => {});
  return page.locator(".wb-narrow-bar b").textContent();
}

const describeBar = (r) =>
  [
    ...r.controls
      .filter((c) => !c.inside || !c.hits)
      .map(
        (c) =>
          `${c.name}: ${c.inside ? "" : "outside "}${c.hits ? "" : "covered"}`,
      ),
    ...r.overlaps.map((o) => `overlap ${o}`),
    ...(r.shortInside ? [] : ["status label outside its status"]),
  ].join("; ") || "ok";
const barOk = (r) =>
  !!r &&
  r.controls.length > 0 &&
  r.controls.every((c) => c.inside && c.hits) &&
  r.overlaps.length === 0 &&
  r.shortInside;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 900 },
  });
  await page.goto(new URL("?theme=light#/lab", base).href);
  await page.waitForSelector("[data-case] table");
  await page.evaluate(() => document.fonts.ready);
  // Column widths at 1000px, and each column's minimum (the widths when
  // the table is squeezed to 1px): growing columns share what is above
  // their minimums by weight.
  const widths = await page.evaluate(() => {
    const measure = (c) => {
      const cols = {};
      for (const th of c.querySelectorAll("thead th"))
        cols[th.textContent.trim()] = th.getBoundingClientRect().width;
      return cols;
    };
    const out = {};
    for (const c of document.querySelectorAll("[data-case]")) {
      const table = c.querySelector("table");
      const cols = measure(c);
      table.style.width = "1px";
      const min = measure(c);
      table.style.width = "";
      out[c.dataset.case] = { cols, min };
    }
    return out;
  });
  const share = (w, col) => w.cols[col] - w.min[col];

  // weights: Name (grow 2) gets twice Desc's (grow 1) share of the spare
  // width, although Desc's text is thousands of pixels long.
  {
    const w = widths.weights;
    const ratio = share(w, "Name") / share(w, "Desc");
    check(
      Math.abs(ratio - 2) < 0.2,
      `weights: name/desc share ratio ${ratio.toFixed(2)} ≈ 2 (name ${w.cols.Name.toFixed(0)}, desc ${w.cols.Desc.toFixed(0)})`,
    );
  }
  // grow 0: the truncating column stays at its minimum
  {
    const w = widths.grow0;
    check(
      Math.abs(share(w, "Desc")) < 2,
      `grow0: desc ${w.cols.Desc.toFixed(0)} = its minimum ${w.min.Desc.toFixed(0)}`,
    );
  }
  // unequal weights 3:1 on wrapping columns; the fixed width is kept
  {
    const w = widths.unequal;
    const ratio = share(w, "A") / share(w, "B");
    check(
      Math.abs(ratio - 3) < 0.3,
      `unequal: A/B share ratio ${ratio.toFixed(2)} ≈ 3 (A ${w.cols.A.toFixed(0)}, B ${w.cols.B.toFixed(0)})`,
    );
    check(
      Math.abs(w.cols.W - 120) < 1.5,
      `unequal: fixed W ${w.cols.W.toFixed(0)} = 120`,
    );
  }

  // fill="end": hugging columns keep their content width and the filler
  // takes the rest; the ring's right edge is on the last real column
  {
    const fill = await page.evaluate(() => {
      const c = document.querySelector('[data-case="fillEnd"]');
      const ths = [...c.querySelectorAll("thead th")];
      const filler = c.querySelector("thead th.wb-cell-filler");
      const table = c.querySelector("table").getBoundingClientRect().width;
      const row = c.querySelector("tr.is-cursor");
      const cells = [...row.children];
      const ring = (el) => {
        const s = getComputedStyle(el);
        return {
          r: s.getPropertyValue("--wb-ring-r").trim(),
          shadow: s.boxShadow,
        };
      };
      const idCap = c.querySelector("td .wb-cell-hug");
      return {
        table,
        filler: filler.getBoundingClientRect().width,
        real: ths
          .filter((t) => t !== filler)
          .reduce((a, t) => a + t.getBoundingClientRect().width, 0),
        lastReal: ring(cells[cells.length - 2]),
        fillerCell: ring(cells[cells.length - 1]),
        fillerHidden: filler.getAttribute("aria-hidden"),
        idTitle: idCap.closest("td").title,
        idCapped: idCap.scrollWidth > idCap.clientWidth + 0.5,
      };
    });
    check(
      fill.filler > fill.table * 0.5 && fill.real < fill.table * 0.5,
      `fillEnd: real columns ${fill.real.toFixed(0)}px, filler ${fill.filler.toFixed(0)}px of ${fill.table.toFixed(0)}px`,
    );
    check(
      fill.lastReal.r === "1.5px" && fill.fillerCell.shadow === "none",
      `fillEnd: ring right edge on the last real column (--wb-ring-r ${fill.lastReal.r || "unset"}), none on the filler`,
    );
    check(
      fill.fillerHidden === "true" &&
        fill.idCapped &&
        fill.idTitle.includes("3f9d2c1e"),
      "fillEnd: filler aria-hidden; hugged ID capped with its full value as title",
    );
    const spread = widths.fillSpread.cols;
    check(
      spread.Name > widths.fillEnd.cols.Name * 3,
      `fillSpread: the name grows by default (${spread.Name.toFixed(0)}px vs ${widths.fillEnd.cols.Name.toFixed(0)}px hugged)`,
    );
  }

  // fill="end" with a growing column: the filler takes nothing (no padding
  // either), in a card and in compact density
  for (const v of ["card", "compact"]) {
    const w = await page.evaluate((v) => {
      const c = document.querySelector(`[data-case="fillGrow-${v}"]`);
      return [...c.querySelectorAll(".wb-cell-filler")].map(
        (el) => el.getBoundingClientRect().width,
      );
    }, v);
    check(
      w.length > 0 && w.every((x) => x < 0.5),
      `fillGrow-${v}: filler cells ${w.map((x) => x.toFixed(1)).join("/")}px wide`,
    );
  }

  // Audit: hug columns shrink with an ellipsis in a narrow pane (no
  // overflow), and show full values packed left in a wide one
  {
    const audit = await page.evaluate(() => {
      const measure = (id) => {
        const host = document.querySelector(`[data-case="${id}"]`);
        const table = host.querySelector("table");
        const list = table.parentElement;
        const row = table.querySelector('tr[data-wb-row="a1"]');
        const hugs = [...row.querySelectorAll(".wb-cell-hug")].map((h) => {
          const inner = h.firstElementChild;
          const cell = h.closest("td, th");
          return {
            clipped: inner.scrollWidth > inner.clientWidth + 0.5,
            width: h.getBoundingClientRect().width,
            min: parseFloat(getComputedStyle(h).minWidth) || 0,
            title: cell.title,
            text: inner.textContent,
          };
        });
        return {
          tight: table.hasAttribute("data-wb-tight"),
          overflow:
            table.getBoundingClientRect().right >
            list.getBoundingClientRect().right + 10.5,
          hugs,
          filler:
            table
              .querySelector("thead .wb-cell-filler")
              ?.getBoundingClientRect().width ?? 0,
        };
      };
      return { narrow: measure("auditNarrow"), wide: measure("auditWide") };
    });
    const n = audit.narrow;
    check(n.tight && !n.overflow, `auditNarrow (main 560): tight, no overflow`);
    check(
      n.hugs.some((h) => h.clipped) &&
        n.hugs.every((h) => h.width >= h.min - 0.5 && h.title === h.text),
      `auditNarrow: hug values shrink with an ellipsis (${n.hugs.map((h) => h.width.toFixed(0)).join("/")}px, min ${n.hugs.map((h) => h.min.toFixed(0)).join("/")}px), full value as title`,
    );
    const w = audit.wide;
    check(
      !w.tight &&
        !w.overflow &&
        w.hugs.every((h) => !h.clipped) &&
        w.filler > 300,
      `auditWide (main 1392): full values, packed left (filler ${w.filler.toFixed(0)}px)`,
    );
  }

  // Visually hidden text after clipped text doesn't widen the scroll area
  {
    const sr = await page.evaluate(() => {
      const host = document.querySelector('[data-case="srOnly"]');
      return {
        scroll: host.scrollWidth,
        client: host.clientWidth,
        tight: host.querySelector("table").hasAttribute("data-wb-tight"),
      };
    });
    check(
      sr.scroll <= sr.client,
      `srOnly: hidden suffixes stay inside the pane (scroll ${sr.scroll}px, client ${sr.client}px, tight ${sr.tight})`,
    );
  }

  // relative weights: 0.2:0.1 is laid out exactly like 2:1
  {
    const a = widths.weights.cols;
    const b = widths.fractional.cols;
    check(
      Math.abs(a.Name - b.Name) < 1 && Math.abs(a.Desc - b.Desc) < 1,
      `fractional: 0.2:0.1 matches 2:1 (name ${b.Name.toFixed(0)}/${a.Name.toFixed(0)}, desc ${b.Desc.toFixed(0)}/${a.Desc.toFixed(0)})`,
    );
  }
  // a wrapping column with grow 0 takes no spare width
  {
    const w = widths.wrap0;
    check(
      Math.abs(share(w, "Desc")) < 2,
      `wrap0: desc ${w.cols.Desc.toFixed(0)} = its minimum ${w.min.Desc.toFixed(0)}`,
    );
  }
  // maxWidth: one-line cells end in an ellipsis at the cap; wrapping cells
  // wrap within it
  {
    const caps = await page.evaluate(() => {
      const c = document.querySelector('[data-case="caps"]');
      const cap = c.querySelector(".wb-cell-cap");
      const flow = c.querySelector(".wb-cell-flow");
      const line = parseFloat(getComputedStyle(flow).lineHeight);
      return {
        capWidth: cap.getBoundingClientRect().width,
        capCh: parseFloat(getComputedStyle(cap).maxWidth),
        capClipped: cap.scrollWidth > cap.clientWidth,
        capEllipsis: getComputedStyle(cap).textOverflow,
        flowWidth: flow.getBoundingClientRect().width,
        flowLines: Math.round(flow.getBoundingClientRect().height / line),
      };
    });
    check(
      caps.capClipped &&
        caps.capEllipsis === "ellipsis" &&
        caps.capWidth <= caps.capCh + 0.5,
      `caps: one-line cap ${caps.capWidth.toFixed(0)}px ≤ ${caps.capCh.toFixed(0)}px with an ellipsis`,
    );
    check(
      caps.flowWidth <= 200.5 && caps.flowLines > 1,
      `caps: wrapping cell ${caps.flowWidth.toFixed(0)}px ≤ 200px over ${caps.flowLines} lines`,
    );
  }

  // Crowded toolbars (#/lab) at main 552 / 1012 / 1400: one line when it
  // fits; otherwise first control + primary on line 1 and the rest on line
  // 2 (never a third line, never the primary alone).
  {
    const bars = await page.evaluate(() =>
      [...document.querySelectorAll("[data-toolbar]")].map((host) => {
        const row = host.querySelector(".wb-toolbar-row");
        const items = [...row.children]
          .map((el) => ({ el, r: el.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && r.height > 0);
        // group items into lines by vertical overlap
        const lines = [];
        for (const it of items.sort((a, b) => a.r.top - b.r.top)) {
          const line = lines.find(
            (l) => it.r.top < l.bottom - 1 && it.r.bottom > l.top + 1,
          );
          if (line) {
            line.items.push(it.el);
            line.top = Math.min(line.top, it.r.top);
            line.bottom = Math.max(line.bottom, it.r.bottom);
          } else
            lines.push({ top: it.r.top, bottom: it.r.bottom, items: [it.el] });
        }
        const primary = row.querySelector(".wb-toolbar-primary");
        const pLine = lines.find((l) => l.items.includes(primary));
        const overflow = row.scrollWidth > row.clientWidth + 1;
        return {
          id: host.dataset.toolbar,
          width: Number(host.dataset.width),
          lines: lines.length,
          split: row.hasAttribute("data-wb-split"),
          primaryAlone: pLine.items.length === 1,
          firstWithPrimary: pLine.items.includes(row.firstElementChild),
          overflow,
        };
      }),
    );
    for (const b of bars) {
      const ok =
        !b.overflow &&
        (b.lines === 1
          ? !b.split
          : b.lines === 2 && b.split && b.firstWithPrimary && !b.primaryAlone);
      check(
        ok,
        `toolbar ${b.id} at main ${b.width}: ${b.lines} line(s)${b.split ? ", split" : ""}${b.lines > 1 ? `, first control + primary together: ${b.firstWithPrimary}` : ""}`,
      );
    }
    const wide = bars.filter((b) => b.width === 1400);
    check(
      wide.every((b) => b.lines === 1),
      "toolbars at main 1400 stay on one line",
    );
  }

  // Toolbar split: in a narrow main pane (drawer open at 1024 and 960, above
  // the sample's narrow layout), the first control and the primary action
  // share the first line.
  for (const width of [1024, 960]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto(new URL("?theme=light#/tables?item=g-105", base).href);
    await page.waitForSelector(".wb-toolbar-primary");
    const rows = await page.evaluate(() => {
      const row = document.querySelector(".wb-toolbar-row--split");
      const first = row.firstElementChild.getBoundingClientRect();
      const primary = row
        .querySelector(".wb-toolbar-primary")
        .getBoundingClientRect();
      return {
        main: document.querySelector(".wb-main").getBoundingClientRect().width,
        sameLine: Math.abs(first.top - primary.top) < 4,
        lines: new Set(
          [...row.children].map((c) =>
            Math.round(c.getBoundingClientRect().top),
          ),
        ).size,
      };
    });
    check(
      rows.sameLine && rows.lines === 2,
      `toolbar at ${width}px (main ${rows.main.toFixed(0)}): first control + primary on line 1, ${rows.lines} lines`,
    );
  }

  // Crowded top bar on desktop: once tabs move into More, the current tab
  // and More stay whole and tappable, nothing overlaps, and a collapsed
  // sidebar leaves no rail beside the top bar's toggle.
  for (const width of [920, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await page.goto(new URL("?crowded=1&theme=light#/", base).href);
    await page.waitForSelector(".wb-topbar");
    await page.evaluate(() => document.fonts.ready);
    const bar = await page.evaluate(barReport, ".wb-topbar");
    check(
      barOk(bar),
      `desktop ${width}: top bar controls inside, on top, apart (${describeBar(bar)})`,
    );
    const nav = await page.evaluate(navReport);
    check(
      nav.current && (width === 1280 || (nav.more && nav.moreShown)),
      `desktop ${width}: current tab whole${nav.more ? ", More whole" : ""} (More shown: ${nav.more})`,
    );
    if (width === 1280) {
      // Squeeze the bar: tabs go into More, but the current tab and More
      // keep their size while other items give way or run past the end.
      await page.evaluate(() => {
        document.querySelector(".wb-topbar").style.maxWidth = "560px";
      });
      await page.waitForFunction(() =>
        document.querySelector(".wb-nav")?.hasAttribute("data-wb-more"),
      );
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => r())),
      );
      const squeezed = await page.evaluate(navReport);
      const report = await page.evaluate(barReport, ".wb-topbar");
      check(
        squeezed.more &&
          squeezed.current &&
          squeezed.moreShown &&
          report.overlaps.length === 0 &&
          report.shortInside,
        `desktop bar squeezed to 560px: current tab and More whole, no overlap, status label inside (${describeBar(report)})`,
      );
      await page.evaluate(() => {
        document.querySelector(".wb-topbar").style.maxWidth = "";
      });
      await page.getByRole("button", { name: "Hide sidebar" }).click();
      const collapsed = await page.evaluate(() => ({
        rail: document.querySelectorAll(".wb-sidebar-rail").length,
        mainLeft: document.querySelector(".wb-app-main").getBoundingClientRect()
          .left,
        focused: document.activeElement?.getAttribute("aria-label"),
      }));
      check(
        collapsed.rail === 0 &&
          collapsed.mainLeft === 0 &&
          collapsed.focused === "Show sidebar",
        `desktop: collapsed beside the top-bar toggle, no rail (main at ${collapsed.mainLeft}px, focus on ${collapsed.focused})`,
      );
    }
    await page.close();
  }

  // Phones: the top-bar sample in the narrow layout below 900px (one bar, a
  // full-screen menu, drawers over the page) and its top bar above, on a
  // touch screen.
  for (const viewport of [
    { width: 360, height: 740 },
    { width: 412, height: 915 },
    { width: 480, height: 1040 },
    { width: 740, height: 360 },
    { width: 915, height: 412 },
  ]) {
    const size = `${viewport.width}x${viewport.height}`;
    const narrow = viewport.width <= 900;
    const context = await browser.newContext({
      viewport,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const open = async (hash) => {
      await page.goto(new URL(`?crowded=1&theme=light${hash}`, base).href);
      await page.waitForSelector(".wb-app");
      await page.evaluate(() => document.fonts.ready);
    };
    await open("#/");
    const rowActions = await page.evaluate(() =>
      [...document.querySelectorAll(".wb-row-actions")].map(
        (el) => getComputedStyle(el).opacity,
      ),
    );
    check(
      rowActions.length > 0 && rowActions.every((o) => o === "1"),
      `${size}: row actions visible without hover (${rowActions.length})`,
    );
    const barSelector = narrow ? ".wb-narrow-bar" : ".wb-topbar";
    const bars = await page.evaluate(() => ({
      top: document.querySelectorAll(".wb-topbar").length,
      narrow: document.querySelectorAll(".wb-narrow-bar").length,
    }));
    check(
      narrow
        ? bars.top === 0 && bars.narrow === 1
        : bars.top === 1 && bars.narrow === 0,
      `${size}: one bar (${narrow ? "narrow bar" : "top bar"})`,
    );
    const bar = await page.evaluate(barReport, barSelector);
    check(
      barOk(bar),
      `${size}: bar controls inside, on top, apart (${bar?.controls.length} controls; ${describeBar(bar)})`,
    );

    if (narrow) {
      // The menu: the app's navigation, then the page's filters, in one
      // full-screen scroll container; links close it, the space switch keeps
      // it open.
      const menuButton = page.getByRole("button", { name: "Menu" });
      const pane = page.locator(".wb-sidebar-pane");
      await menuButton.tap();
      await page.waitForSelector(".wb-sidebar-pane:not([hidden])");
      await pane.evaluate((el) =>
        Promise.all(el.getAnimations().map((a) => a.finished)),
      );
      const menu = await page.evaluate(() => {
        const pane = document
          .querySelector(".wb-sidebar-pane")
          .getBoundingClientRect();
        const scroller = document.querySelector(
          ".wb-sidebar-pane > .wb-narrow-menu",
        );
        return {
          fills:
            pane.left === 0 &&
            pane.top === 0 &&
            pane.width === window.innerWidth &&
            pane.height === window.innerHeight,
          order: [...scroller.children].map(
            (c) => c.getAttribute("aria-label") ?? c.className,
          ),
          overflowX: scroller.scrollWidth - scroller.clientWidth,
          inert: document.querySelector(".wb-app-main").hasAttribute("inert"),
        };
      });
      check(
        menu.fills &&
          menu.inert &&
          menu.overflowX <= 0 &&
          menu.order.length === 2 &&
          menu.order[0].includes("wb-narrow-nav") &&
          menu.order[1] === "Event filters",
        `${size}: Menu opens a full-screen menu over the inert page: ${menu.order.join(" then ")}`,
      );
      // In the same shell: a link to the page shown closes the menu and
      // returns focus to Menu; a filter link in the page's part closes it.
      await pane.getByRole("link", { name: /^Events/ }).tap();
      await page.waitForSelector(".wb-sidebar-pane[hidden]", {
        state: "attached",
      });
      const menuFocused = await menuButton.evaluate(
        (el) => el === document.activeElement,
      );
      await menuButton.tap();
      await pane.getByRole("link", { name: /^Blocks/ }).tap();
      await page.waitForURL(/#\/\?status=deny$/);
      await page.waitForSelector(".wb-sidebar-pane[hidden]", {
        state: "attached",
      });
      check(
        menuFocused,
        `${size}: links in the menu's navigation and filters close it (focus back on Menu: ${menuFocused})`,
      );
      await menuButton.tap();
      await pane.getByRole("link", { name: /^Rules/ }).tap();
      await page.waitForURL(/#\/rules$/);
      await page.waitForSelector(".wb-sidebar-pane[hidden]", {
        state: "attached",
      });
      const title = await barTitle(page, "Rules");
      check(
        title === "Rules",
        `${size}: a section link navigates and closes the menu (bar title ${title})`,
      );
      await menuButton.tap();
      await pane.getByRole("link", { name: "My access" }).tap();
      await page.waitForURL(/#\/people\/u-alice$/);
      const person = await barTitle(page, "People");
      await menuButton.tap();
      await page.getByRole("button", { name: "Close menu" }).tap();
      await page.waitForSelector(".wb-sidebar-pane[hidden]", {
        state: "attached",
      });
      check(
        person === "People",
        `${size}: the space switch navigates (bar title ${person}); Close menu closes the menu on a page without a sidebar`,
      );
    } else {
      // Above the narrow query the top bar keeps tabs; More lists the rest.
      const nav = await page.evaluate(navReport);
      check(
        nav.current && (!nav.more || nav.moreShown),
        `${size}: current tab${nav.more ? " and More" : ""} whole`,
      );
      if (nav.more) {
        await page.locator(".wb-nav-more-btn").tap();
        const item = page.getByRole("menuitem").first();
        const href = await item.getAttribute("href");
        await item.tap();
        await page.waitForURL((url) => url.hash === href);
        check(
          true,
          `${size}: More lists the hidden tabs; one navigates to ${href}`,
        );
      }
    }

    // The drawer: over the whole viewport and the inert page while narrow,
    // a column beside the page above; its close button closes it.
    await open("#/");
    await page.locator('[data-wb-row="ev-4819"] .wb-row-link').tap();
    await page.waitForSelector(".wb-app-drawer .wb-drawer");
    const drawer = await page.evaluate(() => {
      const r = document
        .querySelector(".wb-app-drawer")
        .getBoundingClientRect();
      const close = document
        .querySelector(".wb-drawer-close")
        .getBoundingClientRect();
      const hit = document.elementFromPoint(
        close.left + close.width / 2,
        close.top + close.height / 2,
      );
      return {
        fills:
          r.left === 0 &&
          r.top === 0 &&
          r.width === window.innerWidth &&
          r.height === window.innerHeight,
        inside: r.right <= window.innerWidth + 0.5 && r.left >= 0,
        inert: document.querySelector(".wb-app-main").hasAttribute("inert"),
        closeOnTop: !!hit && !!hit.closest(".wb-drawer-close"),
      };
    });
    check(
      narrow
        ? drawer.fills && drawer.inert && drawer.closeOnTop
        : drawer.inside && !drawer.inert && drawer.closeOnTop,
      `${size}: the drawer ${narrow ? "fills the viewport over the inert page" : "sits beside the page"}`,
    );
    await page.getByRole("button", { name: "Close", exact: true }).tap();
    await page.waitForSelector(".wb-app-drawer", { state: "detached" });
    const after = await page.evaluate(() =>
      document.querySelector(".wb-app-main").hasAttribute("inert"),
    );
    check(
      !after,
      `${size}: Close closes the drawer and the page is live again`,
    );

    // Settings rows fit their cards.
    await open("#/settings");
    await page.waitForSelector(".wb-settings-row");
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll(".wb-settings-row")].map((row) => {
        const card = row.closest(".wb-card");
        const box = card.getBoundingClientRect();
        const right =
          box.right - parseFloat(getComputedStyle(card).paddingRight);
        const edges = [...row.querySelectorAll("*")]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0)
          .map((r) => r.right);
        return Math.max(...edges) - right;
      }),
    );
    check(
      rows.length > 0 && rows.every((over) => over <= 0.5),
      `${size}: ${rows.length} settings rows inside their cards (worst ${Math.max(...rows).toFixed(1)}px)`,
    );
    check(
      errors.length === 0,
      `${size}: no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`,
    );
    await context.close();
  }
} finally {
  await browser.close();
}
if (failures.length) {
  console.error(`${failures.length} layout check(s) failed`);
  process.exit(1);
}
