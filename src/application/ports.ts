import type { DiffPayload } from "../domain/git";
import type { FileNode, Settings } from "../domain/types";

export interface FileSystemPort {
  readDir(path: string): Promise<FileNode[]>;
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<Uint8Array>;
  writeText(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  remove(path: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
}

export interface DialogPort {
  pickFolder(): Promise<string | null>;
  pickFile(): Promise<string | null>;
  saveFile(defaultPath?: string): Promise<string | null>;
  confirm(message: string, okLabel?: string): Promise<boolean>;
  error(message: string): Promise<void>;
  prompt(label: string, options?: { initialValue?: string; confirmLabel?: string }): Promise<string | null>;
  withBusy<T>(label: string, task: () => Promise<T>): Promise<T>;
}

export interface EditorPort {
  open(path: string, content: string): void;
  openImage(path: string, url: string, byteSize: number): void;
  openDiff(diff: DiffPayload): void;
  mountGroup(groupId: string, bodyEl: HTMLElement): void;
  unmountGroup(groupId: string): void;
  syncGroup(groupId: string, path: string | null, focused: boolean, forceFocus?: boolean): void;
  setActiveGroup(groupId: string): void;
  refreshPath(path: string): void;
  revealPosition(path: string, line: number, character: number): void;
  rename(oldPath: string, newPath: string): void;
  close(path: string): void;
  isEditable(path: string): boolean;
  getText(path: string): string;
  setText(path: string, content: string): void;
  configure(opts: { tabSize: number; wordWrap: boolean; dark?: boolean }): void;
  focus(): void;
  remeasure(): void;
}

export interface PtySessionInfo {
  id: number;
  os: "windows" | "macos" | "linux";
  shell: string;
  shellName: string;
  cwd: string;
}

export interface TerminalPort {
  readonly cwd: string;
  setCwd(path: string): void;
  spawn(cols: number, rows: number, cwd?: string): Promise<PtySessionInfo>;
  write(id: number, data: string): Promise<void>;
  resize(id: number, cols: number, rows: number): Promise<void>;
  kill(id: number): Promise<void>;
  killAll(): Promise<void>;
  onData(id: number, cb: (data: string) => void): () => void;
  onExit(id: number, cb: (code: number | null) => void): () => void;
}

export interface SettingsRepository {
  load(): Partial<Settings> | null;
  save(settings: Settings): void;
}