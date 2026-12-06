import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { PtySessionInfo, TerminalPort } from "../application/ports";

interface RustPtySpawnInfo {
  id: number;
  os: "windows" | "macos" | "linux";
  shell: string;
  shell_name: string;
  cwd: string;
}

interface PtyDataPayload {
  id: number;
  data: string;
}

interface PtyExitPayload {
  id: number;
  code: number | null;
}

export class NativeTerminal implements TerminalPort {
  cwd = "";
  private dataListeners = new Map<number, (data: string) => void>();
  private exitListeners = new Map<number, (code: number | null) => void>();
  private pendingData = new Map<number, string[]>();
  private pendingExit = new Map<number, number | null>();
  private writeQueues = new Map<number, Promise<void>>();
  private ready: Promise<void>;

  constructor() {
    this.ready = Promise.all([
      listen<PtyDataPayload>("pty:data", (ev) => {
        const { id, data } = ev.payload;
        const cb = this.dataListeners.get(id);
        if (cb) {
          cb(data);
        } else {
          // Búfer temporal por si llegan bytes iniciales antes de registrar onData(id)
          let buf = this.pendingData.get(id);
          if (!buf) {
            buf = [];
            this.pendingData.set(id, buf);
          }
          if (buf.length < 256) buf.push(data);
        }
      }),
      listen<PtyExitPayload>("pty:exit", (ev) => {
        const { id, code } = ev.payload;
        this.writeQueues.delete(id);
        const cb = this.exitListeners.get(id);
        if (cb) {
          cb(code ?? null);
        } else {
          this.pendingExit.set(id, code ?? null);
        }
      }),
    ])
      .then(() => {})
      .catch(() => {});
  }

  setCwd(path: string): void {
    this.cwd = path;
  }

  async spawn(cols: number, rows: number, cwd?: string): Promise<PtySessionInfo> {
    await this.ready;
    const targetCwd = cwd ?? (this.cwd || null);
    const info = await invoke<RustPtySpawnInfo>("pty_spawn", {
      cwd: targetCwd,
      cols: Math.max(2, Math.round(cols)),
      rows: Math.max(1, Math.round(rows)),
    });
    if (!this.cwd) {
      this.cwd = info.cwd;
    }
    return {
      id: info.id,
      os: info.os,
      shell: info.shell,
      shellName: info.shell_name,
      cwd: info.cwd,
    };
  }

  write(id: number, data: string): Promise<void> {
    if (!data) return Promise.resolve();
    // Cola FIFO por sesión para garantizar que el orden de teclas nunca se invierta por IPC asíncrono
    const prev = this.writeQueues.get(id) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => invoke<void>("pty_write", { id, data }));
    this.writeQueues.set(id, next);
    return next;
  }

  async resize(id: number, cols: number, rows: number): Promise<void> {
    await invoke("pty_resize", {
      id,
      cols: Math.max(2, Math.round(cols)),
      rows: Math.max(1, Math.round(rows)),
    });
  }

  async kill(id: number): Promise<void> {
    this.dataListeners.delete(id);
    this.exitListeners.delete(id);
    this.pendingData.delete(id);
    this.pendingExit.delete(id);
    this.writeQueues.delete(id);
    await invoke("pty_kill", { id });
  }

  async killAll(): Promise<void> {
    this.dataListeners.clear();
    this.exitListeners.clear();
    this.pendingData.clear();
    this.pendingExit.clear();
    this.writeQueues.clear();
    await invoke("pty_kill_all");
  }

  onData(id: number, cb: (data: string) => void): () => void {
    this.dataListeners.set(id, cb);
    const buffered = this.pendingData.get(id);
    if (buffered) {
      this.pendingData.delete(id);
      for (const chunk of buffered) cb(chunk);
    }
    return () => {
      if (this.dataListeners.get(id) === cb) {
        this.dataListeners.delete(id);
      }
    };
  }

  onExit(id: number, cb: (code: number | null) => void): () => void {
    this.exitListeners.set(id, cb);
    if (this.pendingExit.has(id)) {
      const code = this.pendingExit.get(id) ?? null;
      this.pendingExit.delete(id);
      cb(code);
    }
    return () => {
      if (this.exitListeners.get(id) === cb) {
        this.exitListeners.delete(id);
      }
    };
  }
}
