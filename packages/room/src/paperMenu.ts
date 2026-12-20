/**
 * The room's one paper menu: the How it's built drawer's paper (the request
 * slip's cream, a fine dot, a tan band along the top), with a title row, an
 * optional close and a one-line note. Manage stickies and Recently deleted use it,
 * so every menu in the top bar is the same sheet.
 */

export const PAPER_MENU_CSS = `
.paper-menu {
  border-radius: 2px; overflow: hidden; color: var(--color-ink);
  background-color: var(--color-paper);
  background-image: linear-gradient(to bottom, #efe6cf 0, #efe6cf 14px, transparent 14px), radial-gradient(rgba(0,0,0,.035) 1px, transparent 1px);
  background-size: 100% 100%, 4px 4px;
  box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 6px 14px -6px rgba(0,0,0,.25);
}
.paper-menu ::selection { background: rgba(43,74,139,.2); }
.paper-menu-head { padding: 20px 14px 8px 16px; border-bottom: 1px solid rgba(0,0,0,.08); }
.paper-menu-row { display: flex; align-items: center; gap: 8px; }
.paper-menu-title { margin: 0; font-size: 13px; font-weight: 600; line-height: 1.3; color: var(--color-ink); }
.paper-menu-close { margin-left: auto; margin-right: -6px; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 4px; color: var(--color-ink-muted); }
.paper-menu-close:hover { background: rgba(43,74,139,.08); color: var(--color-ink-blue); }
.paper-menu-close:focus-visible { outline: 2px solid var(--color-ink-blue); outline-offset: 1px; }
.paper-menu-sub { margin: 2px 0 0; font-size: 12px; line-height: 1.4; color: var(--color-ink-muted); text-wrap: pretty; }
`;
