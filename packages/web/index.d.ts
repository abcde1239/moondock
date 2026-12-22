/** MoonDock Web SDK. Geometry is in pixels; split ratios use first-child basis points. */
export type Dispatch = (request: string) => string;
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type Theme = 'dark' | 'light';
export type Edge = 'left' | 'right' | 'top' | 'bottom';
export interface Size { width: number; height: number }
export interface Rect extends Size { x: number; y: number }
export interface FloatRect extends Rect { mode: 'float' }
export interface Tab extends Size { id: string; closed: boolean }
export interface Group { type: 'group'; id: string; tabs: Tab[]; active: string | null }
export interface Split {
  type: 'split'; id: string; axis: 'horizontal' | 'vertical'; ratio: number;
  first: Group | Split; second: Group | Split;
}
export interface WorkspaceLayout { schema: 1; root: Group | Split | null }
export interface PanelPermissions {
  closable?: boolean; movable?: boolean; splittable?: boolean; pinned?: boolean;
  groupMovable?: boolean; acceptsDrop?: boolean; zones?: (Edge | 'center')[]; blockedTargets?: string[];
}
export type Sizing = Partial<Record<`${'max' | 'preferred' | 'fixed'}${'Width' | 'Height'}`, number>>;
export interface Policies {
  locked: string[]; dividerLocks: string[]; priorities: Record<string, number>;
  sizing: Record<string, Sizing>; permissions: Record<string, PanelPermissions>;
}
export interface PanelRecord { component: string; title: string; data: JsonValue }
export interface DockDocument {
  version: 1; layout: WorkspaceLayout; panels: Record<string, PanelRecord>;
  floating: Record<string, FloatRect>; policies: Policies; preferences: { theme: Theme; divider: number };
}
interface Projection {
  groups: Record<string, Rect>; dividers: Record<string, Rect>; hidden: string[];
  minimum: Size; required: Size; restoration: Record<string, Size>;
}
export interface LayoutView extends Projection, Size {}

export interface PanelOptions extends Partial<Size> {
  id: string; component: string; title?: string; data?: JsonValue;
}
export interface AddPanelOptions extends PanelOptions { group?: string }
interface Source { sourceKind: 'tab' | 'group'; id: string }
type Insert = { placement: 'insert'; target: string; index: number };
type Destination = Insert | { placement: 'root'; zone: Edge; ratio: number }
  | { placement: 'node'; target: string; zone: Edge; ratio: number }
  | { placement: 'pointer'; x: number; y: number; anchor?: string };
export type DockTo = { type: 'dockTo' } & Source & Destination;
export type FloatDrop = { type: 'floatDrop' } & Source & (Insert
  | { placement: 'detach'; rect: FloatRect }
  | { placement: 'floatEdge'; target: string; zone: Edge });
export type PreviewCommand = DockTo | FloatDrop;
interface SplitFields { target: string; zone: Edge; splitId: string; groupId: string }
type Edit =
  | { type: 'activate' | 'close' | 'reopen' | 'remove' | 'equalizeSubtree'; id: string }
  | { type: 'closeMany'; ids: string[] }
  | { type: 'reorder'; id: string; index: number }
  | { type: 'move'; id: string; target: string; index: number }
  | ({ type: 'splitTab'; id: string; ratio: number } & SplitFields)
  | { type: 'merge'; source: string; target: string }
  | { type: 'swap'; first: string; second: string }
  | ({ type: 'minimum'; id: string } & Size)
  | { type: 'ratio'; id: string; ratio: number }
  | { type: 'drag'; id: string; delta: number }
  | { type: 'equalize' };
export type Command = Edit | PreviewCommand
  | ({ type: 'add' } & AddPanelOptions)
  | ({ type: 'splitGroup'; ratio?: number } & SplitFields & PanelOptions)
  | { type: 'float'; id: string; rect: Rect | null }
  | { type: 'theme'; value: Theme }
  | { type: 'policies'; value: Partial<Policies> };

export interface PanelMoved {
  type: 'panelMoved'; id: string; source: string; target: string;
  /** Physical slots including closed tabs. fromIndex/index are legacy aliases. */
  fromSlot: number; slot: number; fromIndex: number; index: number;
  /** Positions among open tabs only. A closed tab has no open position. */
  fromOpenIndex: number | null; openIndex: number | null;
}
type ResizeEvent = { type: 'resized' } & (
  | { kind: 'split'; id: string; previous: number; next: number }
  | { kind: 'viewport'; previous: Readonly<Size>; next: Readonly<Size> }
  | { kind: 'group' | 'tab' | 'overlay'; id: string; previous: Readonly<Size>; next: Readonly<Size> });
export type DockEvent = Readonly<{ action: Command['type'] | 'batch' | 'restore' | 'resize' | 'undo' | 'redo' } & (
  | PanelMoved | ResizeEvent
  | { type: 'panelAdded' | 'panelRemoved' | 'panelClosed' | 'panelReopened'; id: string; group: string }
  | { type: 'panelActivated'; id: string; group: string; previous: string | null }
  | { type: 'visibilityChanged'; id: string; group: string; visible: boolean }
  | { type: 'groupCreated' | 'groupRemoved' | 'floatingChanged' | 'policyChanged'; id: string }
  | { type: 'themeChanged'; theme: Theme }
  | { type: 'policiesChanged' | 'layoutChanged' | 'transactionCommitted' })>;

export type DockErrorCode = 'ENGINE' | 'INVALID' | 'SAVE' | 'BUSY' | 'DISPOSED';
export class DockError extends Error {
  readonly code: DockErrorCode;
  readonly reason?: 'POLICY';
  constructor(code: DockErrorCode, message: string, cause?: unknown, reason?: 'POLICY');
}
// Resolve browser element types only when the consumer includes the DOM library.
type ElementFor<K extends string> = typeof globalThis extends Record<K, { prototype: infer E }> ? E : never;
export interface PanelContext extends PanelRecord { id: string }
export interface PanelFrame { id: string; group: string; rect: Rect; floating: boolean }
export interface PanelInstance {
  update?(frame: PanelFrame): void;
  visibilityChanged?(visible: boolean): void;
  save?(): JsonValue;
  dispose?(): void;
}
export interface PanelDefinition {
  singleton?: boolean;
  mount(node: ElementFor<'HTMLDivElement'>, context: PanelContext): PanelInstance | void;
}
export interface Dock {
  registerPanel(component: string, definition: PanelDefinition): void;
  addPanel(options: AddPanelOptions): boolean;
  execute(command: Command): boolean;
  /** Commit all commands together or throw without changing the document. */
  batch(commands: readonly Command[]): boolean;
  preview(command: PreviewCommand): Rect | null;
  groupOf(id: string): string | null;
  layout(): LayoutView;
  /** Captures live component data. Do not call synchronously from a listener. */
  snapshot(): DockDocument;
  restore(document: DockDocument): boolean;
  resize(width: number, height: number): boolean;
  undo(): boolean;
  redo(): boolean;
  subscribe(callback: (event: DockEvent) => void): () => boolean;
  dispose(): void;
}
export interface WorkspaceOptions {
  dispatch: Dispatch; width?: number; height?: number; divider?: number;
  historyLimit?: number; theme?: Theme; onError?: (error: unknown) => void;
}
export interface DockOptions extends Omit<WorkspaceOptions, 'width' | 'height'> {
  container: ElementFor<'HTMLElement'>; emptyText?: string;
  renderTab?: (button: ElementFor<'HTMLButtonElement'>, context: PanelContext) => void;
}
export function createWorkspace(options: WorkspaceOptions): Dock;
export function createDock(options: DockOptions): Dock;

/** Low-level host: consumes bridge actions, not SDK panel definitions. */
export interface HostOptions extends Size, Partial<Omit<Policies, 'permissions'>> {
  dispatch: Dispatch; workspace: WorkspaceLayout; divider?: number; previous?: string[];
  permissions?: Policies['permissions']; manual?: string[]; floating?: string[];
  mount(id: string, savedData: unknown): {
    update(frame: { id: string; group: string; rect: Rect | null }): void;
    dispose(): void; visibilityChanged?(visible: boolean): void; save?(): unknown;
  };
  onError?: (error: unknown, id: string) => void;
}
export type HostAction = Edit | DockTo | { type: 'solve' }
  | ({ type: 'add'; id: string; group: string } & Size)
  | ({ type: 'splitGroup'; id: string; ratio: number } & Size & SplitFields)
  | ({ type: 'previewTo' } & Source & Destination)
  | { type: 'dock' | 'preview'; id: string; x: number; y: number };
export interface HostView extends Projection { workspace: WorkspaceLayout; preview?: Rect; zone?: Edge | 'center' }
export interface HostFailure { error: string; reason?: 'POLICY' }
export interface TransferReceipt { undo(): void; redo(): void }
export interface Host {
  run(action: HostAction): HostView | HostFailure;
  resize(width: number, height: number): HostView | HostFailure;
  snapshot(): HostView;
  refresh(id: string): void;
  transferTo(destination: Host, id: string, group: string, index?: number): TransferReceipt | HostFailure;
  dispose(): void;
}
export function createHost(options: HostOptions): Host;
