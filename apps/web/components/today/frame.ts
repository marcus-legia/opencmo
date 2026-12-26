/**
 * The feed frame's columns (ShellV2's `cols` row): Context on the left, the page in the middle, the chat on the right.
 * From 901 px they sit side by side, each scrolling on its own at the widths their sashes set (`--td-col-left`,
 * `--td-col-chat`, components/today/columns.ts), the middle keeping at least 420 px. Below that they stack, the page
 * first; on a phone Context becomes a sheet the top bar opens (the frame's `data-context`).
 */
export const FRAME_ROW = "flex min-h-[calc(100vh-48px)] flex-wrap min-[901px]:min-h-0 min-[901px]:flex-1 min-[901px]:flex-nowrap";

/**
 * The frame around that row, exactly one window tall from 901 px. The row takes what the bars above it leave, so the
 * demo and out-of-credits bar never pushes the page past the window.
 */
export const FRAME_WINDOW = "min-[901px]:flex min-[901px]:h-screen min-[901px]:flex-col [&>header]:flex-none";

/** The page's column. Also the box a view scrolls in; on a phone the window scrolls instead. */
export const MID_COLUMN =
  "flex min-w-0 flex-[999_1_520px] flex-col max-[900px]:order-1 min-[901px]:relative min-[901px]:min-h-0 min-[901px]:min-w-[420px] min-[901px]:flex-[1_1_0]";

export const VIEW_COLUMN = `${MID_COLUMN} overflow-auto max-sm:overflow-visible max-sm:overflow-x-clip`;

export const LEFT_COLUMN = [
  "flex-[1_1_260px] max-w-[288px] border-r bg-card p-3",
  "max-[900px]:order-2 max-[900px]:max-w-none max-[900px]:border-0 max-[900px]:border-t",
  "min-[901px]:relative min-[901px]:min-w-[200px] min-[901px]:max-w-none min-[901px]:flex-[0_1_var(--td-col-left,288px)] min-[901px]:overflow-auto",
  "max-sm:hidden max-sm:group-data-[context=open]/frame:fixed max-sm:group-data-[context=open]/frame:inset-x-0 max-sm:group-data-[context=open]/frame:bottom-0 max-sm:group-data-[context=open]/frame:z-46 max-sm:group-data-[context=open]/frame:block",
  "max-sm:max-h-[85vh] max-sm:overflow-auto max-sm:rounded-t-[14px] max-sm:border max-sm:px-3 max-sm:pt-3.5 max-sm:pb-[calc(14px+env(safe-area-inset-bottom))] max-sm:shadow-[0_-12px_32px_rgba(0,0,0,.2)]",
].join(" ");

/** The quiet word at the end of a sidebar row. On the current page's tinted row it takes the row's colour: grey is too faint there. */
export const SIDE_HINT = "ml-auto min-w-0 truncate text-xs font-normal text-subtle group-has-[[data-active=true]]/menu-item:text-primary-text";

export const CHAT_COLUMN = [
  "relative flex min-h-0 max-w-[380px] flex-[1_1_320px] flex-col border-l bg-card",
  "max-[900px]:order-3 max-[900px]:max-w-none max-[900px]:border-0 max-[900px]:border-t",
  "min-[901px]:min-w-[280px] min-[901px]:max-w-none min-[901px]:flex-[0_1_var(--td-col-chat,380px)] min-[901px]:overflow-auto",
  "min-[901px]:data-[folded]:min-w-14 min-[901px]:data-[folded]:flex-[0_0_56px] min-[901px]:data-[folded]:overflow-hidden",
].join(" ");

/** The chat everywhere else: a drawer over the page's right side, opened from the top bar. */
export const CHAT_DRAWER =
  "fixed top-12 right-0 bottom-0 z-45 hidden min-h-0 w-[min(380px,100vw)] flex-col border-l bg-card shadow-[-12px_0_32px_rgba(0,0,0,.18)] group-data-[chat=open]/frame:flex";

/** The editor's Assistant, its right column. */
export const ASSISTANT_COLUMN = "flex flex-[0_0_340px] flex-col border-l bg-card";

/**
 * The type the older screens (Settings, Brain, Library panes, Studio's drawer) were drawn with: 13 px text, semibold
 * headings and a visible focus ring. `:where` keeps these below any class the screen sets itself.
 */
export const SCREEN_HOST =
  "text-[13px] leading-[1.45] text-foreground [:where(&)_:is(h1,h2,h3)]:font-semibold [:where(&)_:focus-visible]:outline-2 [:where(&)_:focus-visible]:outline-offset-2 [:where(&)_:focus-visible]:outline-primary";

/** A screen with no canvas layout of its own, centred in the view; one that pads its own column (`@container/uip`) is left alone. */
export const LEGACY_COLUMN = `${SCREEN_HOST} mx-auto max-w-[1320px] px-6 pt-[22px] pb-10 has-[>[class*='@container/uip']]:p-0`;
