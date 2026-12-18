type WorkshopHostRow = import("./install-model.js").Row;

interface WorkshopJQueryCollection<ElementType extends Element = HTMLElement> {
  readonly 0: ElementType;
  readonly length: number;
  remove(): this;
  css(properties: Partial<{ [Key in keyof CSSStyleDeclaration]: string | number }>): this;
  append(...children: WorkshopJQueryCollection<Element>[]): this;
  appendTo(target: Element): this;
  on(event: "click" | "mouseenter" | "mouseleave" | "focus" | "blur", handler: (event: Event) => void): this;
  text(value: string): this;
  attr(name: "src" | "referrerpolicy" | "aria-label" | "title" | "type", value: string): this;
  val(): string | number | string[] | undefined;
  val(value: string): this;
}

interface WorkshopJQuery {
  (selector: "<iframe frameborder='0'>"): WorkshopJQueryCollection<HTMLIFrameElement>;
  (selector: string): WorkshopJQueryCollection;
  (ready: () => void): void;
}

interface Window {
  $?: WorkshopJQuery;
  __TAURI__?: {
    core?: {
      invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
    };
  };
  __TAURI_INTERNALS__?: {
    invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
  };
  __TAURITAVERN__?: unknown;
  __TAURITAVERN_HOST__?: unknown;
  __TAURITAVERN_MOBILE_WINDOW_OPEN_COMPAT__?: boolean;
}

declare const $: WorkshopJQuery | undefined;
declare const SillyTavern: {
  getCurrentCharacterName?: () => string | null | undefined;
  getContext?: () => {
    characterId?: number | string;
    name2?: string | null;
    characters?: {
      name?: string;
      avatar?: string;
      shallow?: unknown;
      json_data?: unknown;
      data?: { extensions?: { regex_scripts?: unknown } };
    }[];
    chatMetadata?: { world_info?: unknown };
    loadWorldInfo?: (name: string) => Promise<unknown>;
    saveWorldInfo?: (name: string, data: unknown, immediately?: boolean) => Promise<unknown>;
  };
};
declare const getCurrentCharacterName: (() => string | null | undefined) | undefined;
declare function getScriptId(): string;
declare function getVariables(
  options: { type: "script"; script_id: string } | { type: "character" },
): Record<string, unknown>;
declare function updateVariablesWith(
  updater: (variables: Record<string, unknown>) => Record<string, unknown>,
  options: { type: "script"; script_id: string } | { type: "character" },
): Record<string, unknown> | Promise<Record<string, unknown> | undefined>;
declare function getCharWorldbookNames(scope: "current"): { primary: string | null; additional: string[] };
declare const getChatWorldbookName: ((scope: "current") => string | null | undefined) | undefined;
declare function getWorldbookNames(): string[];
declare function getWorldbook(name: string): Promise<WorkshopHostRow[]>;
declare function createWorldbook(name: string, entries: WorkshopHostRow[]): Promise<void>;
declare function rebindCharWorldbooks(
  scope: "current",
  bindings: { primary: string | null; additional: string[] },
): Promise<void>;
declare function updateWorldbookWith(
  name: string,
  updater: (entries: WorkshopHostRow[]) => WorkshopHostRow[],
): Promise<WorkshopHostRow[]>;
declare const getTavernHelperVersion: (() => string) | undefined;
declare function getTavernRegexes(options: { type: "character"; enable_state: "all" }): WorkshopHostRow[];
declare function updateTavernRegexesWith(
  updater: (regexes: WorkshopHostRow[]) => WorkshopHostRow[],
  options: { type: "character" },
): Promise<WorkshopHostRow[]>;
declare const getButtonEvent: ((buttonName: string) => string) | undefined;
declare const eventOn: ((eventName: string, listener: () => void) => void) | undefined;
declare const getScriptButtons: (() => { name: string; visible: boolean }[]) | undefined;
declare const replaceScriptButtons: ((buttons: { name: string; visible: boolean }[]) => void) | undefined;

declare const __CW_CLIENT_VERSION__: string;
declare const __CW_CLIENT_BUILD_TOKEN__: string;
declare const __CW_CLIENT_BUILT_AT__: string;
declare const __CW_DEFAULT_ORIGIN__: string;
