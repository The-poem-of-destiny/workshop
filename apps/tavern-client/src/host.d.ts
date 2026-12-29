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
  attr(name: "src" | "referrerpolicy" | "aria-label" | "title" | "type" | "allow", value: string): this;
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
    accountStorage?: Pick<Storage, "getItem" | "setItem">;
    characterId?: number | string;
    name2?: string | null;
    characters?: {
      name?: string;
      avatar?: string;
      shallow?: unknown;
      json_data?: unknown;
      data?: {
        system_prompt?: unknown;
        post_history_instructions?: unknown;
        extensions?: { regex_scripts?: unknown; tavern_helper?: unknown };
      };
    }[];
    chatMetadata?: { world_info?: unknown };
    writeExtensionFieldBulk?: (avatars: [string], key: "regex_scripts", rows: WorkshopHostRow[]) => Promise<unknown>;
    getOneCharacter?: (avatar: string) => Promise<void>;
    getRequestHeaders?: () => HeadersInit;
    loadWorldInfo?: (name: string) => Promise<unknown>;
    saveWorldInfo?: (name: string, data: unknown, immediately?: boolean) => Promise<unknown>;
    reloadWorldInfoEditor?: (name: string) => void;
  };
};
declare const getCurrentCharacterName: (() => string | null | undefined) | undefined;
declare const getScriptTrees: ((option: { type: "character" }) => unknown[]) | undefined;
declare const replaceVariables:
  | ((variables: Record<string, unknown>, option: { type: "character" }) => void)
  | undefined;
declare function getScriptId(): string;
declare function getVariables(
  options: { type: "script"; script_id: string } | { type: "character" },
): Record<string, unknown>;
declare function getCharWorldbookNames(scope: "current"): { primary: string | null; additional: string[] };
declare const getChatWorldbookName: ((scope: "current") => string | null | undefined) | undefined;
declare const getGlobalWorldbookNames: (() => string[]) | undefined;
declare function getWorldbookNames(): string[];
declare function getWorldbook(name: string): Promise<WorkshopHostRow[]>;
declare function createWorldbook(name: string, entries: WorkshopHostRow[]): Promise<undefined | boolean>;
declare function updateWorldbookWith(
  name: string,
  updater: (entries: WorkshopHostRow[]) => WorkshopHostRow[],
): Promise<WorkshopHostRow[]>;
declare const getTavernHelperVersion: (() => string) | undefined;
declare const isCharacterTavernRegexesEnabled: (() => boolean) | undefined;
declare function getTavernRegexes(options: { type: "character" | "global"; enable_state: "all" }): WorkshopHostRow[];
declare function updateTavernRegexesWith(
  updater: (regexes: WorkshopHostRow[]) => WorkshopHostRow[],
  options: { type: "character" },
): Promise<WorkshopHostRow[]>;
declare const getButtonEvent: ((buttonName: string) => string) | undefined;
declare const eventOn: ((eventName: string, listener: () => void) => void) | undefined;
declare const getScriptButtons: (() => { name: string; visible: boolean }[]) | undefined;

declare const __CW_CLIENT_VERSION__: string;
declare const __CW_CLIENT_BUILD_TOKEN__: string;
declare const __CW_CLIENT_BUILT_AT__: string;
declare const __CW_DEFAULT_ORIGIN__: string;
declare const __CW_CLIENT_CHANNEL__: string;
