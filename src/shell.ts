import type { Signal } from './core/signals';

export interface UiSettings {
  mode: 'strip' | 'office';
  size: { width: number; height: number };
  privateNames: boolean;
  setupDone: boolean;
  pinned: string[];
  hidden: string[];
  muted: string[];
  /** Folder details of pinned and hidden projects, so they survive a restart. */
  known: { key: string; name: string; parent: string }[];
}

export const DEFAULTS: UiSettings = { mode: 'strip', size: { width: 480, height: 360 }, privateNames: false, setupDone: false, pinned: [], hidden: [], muted: [], known: [] };

export type MenuItem = 'switch' | 'private' | 'setup';

/** Everything the interface needs from the desktop. The browser version is for development only. */
export interface Shell {
  desktop: boolean;
  load(): Promise<UiSettings>;
  save(settings: UiSettings): Promise<void>;
  snippet(): Promise<string>;
  notify(title: string, body: string): Promise<void>;
  resize(width: number, height: number, resizable: boolean): Promise<void>;
  hide(): Promise<void>;
  listen(onSignal: (signal: Signal) => void, onMenu: (item: MenuItem) => void): Promise<void>;
}

async function desktopShell(): Promise<Shell> {
  const [{ invoke }, { listen }] = await Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')]);
  return {
    desktop: true,
    load: async () => ({ ...DEFAULTS, ...(await invoke<Partial<UiSettings> | null>('load_ui')) }),
    save: (ui) => invoke('save_ui', { ui }),
    snippet: () => invoke('snippet'),
    notify: (title, body) => invoke('notify', { title, body }),
    resize: (width, height, resizable) => invoke('resize', { width, height, resizable }),
    hide: () => invoke('hide'),
    async listen(onSignal, onMenu) {
      await listen<Signal>('signal', (event) => onSignal(event.payload));
      await listen<MenuItem>('menu', (event) => onMenu(event.payload));
      for (const signal of await invoke<Signal[]>('ready')) onSignal(signal);
    },
  };
}

function browserShell(): Shell {
  return {
    desktop: false,
    load: async () => ({ ...DEFAULTS, ...JSON.parse(localStorage.getItem('ui') ?? '{}') }),
    save: async (ui) => localStorage.setItem('ui', JSON.stringify(ui)),
    snippet: async () => '{ "hooks": "The desktop app shows the real snippet here." }',
    notify: async (title, body) => console.log('notification', title, body),
    resize: async () => {},
    hide: async () => {},
    listen: async () => {},
  };
}

export const openShell = (): Promise<Shell> => ('__TAURI_INTERNALS__' in window ? desktopShell() : Promise.resolve(browserShell()));
