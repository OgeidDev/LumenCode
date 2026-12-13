import "@xterm/xterm/css/xterm.css";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { invoke } from "@tauri-apps/api/core";
import type { AppState, PanelView, Settings } from "../../domain/types";
import { normalizeFontFamily } from "../../domain/font";
import type { AppStore } from "../../application/reducer";
import type { TerminalPort } from "../../application/ports";
import { findTheme } from "../../infraestructure/themeRepository";
import { lspClient } from "../../infraestructure/lspClient";
import { animateCaelestiaIn, animateLayoutWithPanel } from "../animate";
import { showContextMenu } from "../contextMenu";
import { cx, h } from "../dom";
import type { LumenDiagnostic } from "./errorLens";

const VIEWS: { id: PanelView; label: string }[] = [
    { id: "problems", label: "Problems" },
    { id: "output", label: "Output" },
    { id: "debug", label: "Debug Console" },
    { id: "terminal", label: "Terminal" },
];

const IS_MAC = typeof navigator !== "undefined" && /mac/i.test(navigator.userAgent);

function buildXtermTheme(settings: Settings): ITheme {
    const t = findTheme(settings.theme);
    const fg = t.colors["--fg"] ?? (t.dark ? "#E2E8F0" : "#3E4A5B");
    const bg = t.colors["--bg"] ?? (t.dark ? "#1A1F2B" : "#F0F4F8");
    const accent = t.colors["--accent"] ?? (t.dark ? "#7AA2F7" : "#5D9CEC");

    if (t.dark) {
        return {
            background: "rgba(0, 0, 0, 0)",
            foreground: fg,
            cursor: accent,
            cursorAccent: bg,
            selectionBackground: "rgba(122, 162, 247, 0.30)",
            black: "#1D2230",
            red: "#F7768E",
            green: "#9ECE6A",
            yellow: "#E0AF68",
            blue: "#7AA2F7",
            magenta: "#BB9AF7",
            cyan: "#7DCFFF",
            white: "#C0CAF5",
            brightBlack: "#565F89",
            brightRed: "#FF899D",
            brightGreen: "#B9F27C",
            brightYellow: "#FFBA7A",
            brightBlue: "#8DB6FF",
            brightMagenta: "#D2B3FF",
            brightCyan: "#A4DAFF",
            brightWhite: "#EEF2FF",
        };
    }

    return {
        background: "rgba(0, 0, 0, 0)",
        foreground: fg,
        cursor: accent,
        cursorAccent: bg,
        selectionBackground: "rgba(93, 156, 236, 0.24)",
        black: "#3E4A5B",
        red: "#D95360",
        green: "#2E9E6B",
        yellow: "#B87A14",
        blue: "#3B7DD8",
        magenta: "#7A63C9",
        cyan: "#1F8A9C",
        white: "#CBD5E1",
        brightBlack: "#8C9BAE",
        brightRed: "#E06C75",
        brightGreen: "#38B27A",
        brightYellow: "#D99B26",
        brightBlue: "#5D9CEC",
        brightMagenta: "#8F7AE0",
        brightCyan: "#2AA1B3",
        brightWhite: "#475569",
    };
}

function buildTerminalFont(settings: Settings): string {
    const base = normalizeFontFamily(settings.fontFamily);
    return `${base}, "Symbols Nerd Font Mono", "JetBrainsMono Nerd Font", "MesloLGS NF", "FiraCode Nerd Font", monospace`;
}

function isAltGr(e: KeyboardEvent): boolean {
    return (e.ctrlKey && e.altKey) || Boolean(e.getModifierState?.("AltGraph"));
}

function isGlobalAppChord(e: KeyboardEvent): boolean {
    if (isAltGr(e)) return false;
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (k === "s") return true; // Ctrl+S / Ctrl+Shift+S
    if (e.shiftKey && (k === "o" || k === "g")) return true; // Open folder / Git
    if (!e.shiftKey && (k === "b" || k === "," || e.code === "Backquote" || k === "ñ")) return true;
    if (
        k === "+" || k === "=" || e.code === "Equal" || e.code === "NumpadAdd" ||
        k === "-" || k === "_" || e.code === "Minus" || e.code === "NumpadSubtract" ||
        (!e.shiftKey && (k === "0" || e.code === "Digit0" || e.code === "Numpad0"))
    ) {
        return true;
    }
    return false;
}

interface TermTab {
    key: number;
    ptyId: number | null;
    spawnGen: number;
    title: string;
    host: HTMLElement;
    xterm: Terminal;
    fit: FitAddon;
    exited: boolean;
    disposed: boolean;
    lastCols: number;
    lastRows: number;
    lineHintBuf: string;
    unsubData: (() => void) | null;
    unsubExit: (() => void) | null;
}

function createTerminalManager(
    termPort: TerminalPort,
    store: AppStore,
    onCommandActivity?: (hint: string) => void,
) {
    const viewport = h("div", {
        class: "panel-view terminal-pane",
        onclick: () => {
            const sel = window.getSelection();
            if (sel && sel.toString().length > 0) return;
            getActiveTab()?.xterm.focus();
        },
    });
    const toolbar = h("div", { class: "terminal-toolbar" });
    const tabsContainer = h("div", { class: "terminal-sessions" });
    const actionsContainer = h("div", { class: "terminal-actions" });

    let nextTabKey = 1;
    let tabs: TermTab[] = [];
    let activeKey: number | null = null;
    let fitRaf: number | null = null;
    let activityTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleActivity = (cmdHint: string) => {
        if (!onCommandActivity) return;
        if (activityTimer) clearTimeout(activityTimer);
        activityTimer = setTimeout(() => {
            activityTimer = null;
            onCommandActivity(cmdHint);
        }, 550);
    };

    const getActiveTab = (): TermTab | null => tabs.find((t) => t.key === activeKey) ?? null;

    const fitTab = (tab: TermTab) => {
        if (tab.disposed || tab.host.hidden) return;
        if (tab.host.clientWidth < 16 || tab.host.clientHeight < 16) return;
        try {
            tab.fit.fit();
        } catch {
            return;
        }
        const cols = tab.xterm.cols;
        const rows = tab.xterm.rows;
        if (cols < 2 || rows < 1) return;
        if (cols !== tab.lastCols || rows !== tab.lastRows) {
            tab.lastCols = cols;
            tab.lastRows = rows;
            if (tab.ptyId !== null && !tab.exited) {
                void termPort.resize(tab.ptyId, cols, rows).catch(() => {});
            }
        }
    };

    const scheduleFitActive = () => {
        if (fitRaf !== null) cancelAnimationFrame(fitRaf);
        fitRaf = requestAnimationFrame(() => {
            fitRaf = null;
            const active = getActiveTab();
            if (active) fitTab(active);
        });
    };

    const renderToolbar = () => {
        tabsContainer.replaceChildren();
        for (const tab of tabs) {
            const isActive = tab.key === activeKey;
            const label = h("span", { class: "terminal-session-label" }, tab.title);
            const pill = h(
                "button",
                {
                    class: cx("terminal-session-pill", isActive && "active"),
                    title: tab.title,
                    onclick: () => activateTab(tab.key, true),
                },
                label,
            );
            tabsContainer.append(pill);
        }
    };

    const activateTab = (key: number, focus = false) => {
        activeKey = key;
        for (const t of tabs) {
            t.host.hidden = t.key !== key;
        }
        renderToolbar();
        const active = getActiveTab();
        if (active) {
            fitTab(active);
            scheduleFitActive();
            if (focus) active.xterm.focus();
        }
    };

    const nextUniqueTitle = (baseName: string, excludeKey: number): string => {
        const used = new Set(tabs.filter((t) => t.key !== excludeKey).map((t) => t.title));
        if (!used.has(baseName)) return baseName;
        let n = 2;
        while (used.has(`${baseName} (${n})`)) n++;
        return `${baseName} (${n})`;
    };

    const spawnForTab = async (tab: TermTab, cwd?: string) => {
        const myGen = ++tab.spawnGen;
        tab.exited = false;
        tab.unsubData?.();
        tab.unsubExit?.();
        tab.unsubData = null;
        tab.unsubExit = null;

        fitTab(tab);
        const cols = Math.max(2, tab.xterm.cols || 80);
        const rows = Math.max(1, tab.xterm.rows || 14);
        tab.lastCols = cols;
        tab.lastRows = rows;

        try {
            const info = await termPort.spawn(cols, rows, cwd);
            if (tab.disposed || tab.spawnGen !== myGen) {
                void termPort.kill(info.id).catch(() => {});
                return;
            }
            tab.ptyId = info.id;
            tab.title = nextUniqueTitle(info.shellName, tab.key);
            renderToolbar();

            tab.unsubData = termPort.onData(info.id, (chunk) => {
                if (!tab.disposed && tab.spawnGen === myGen) tab.xterm.write(chunk);
            });
            tab.unsubExit = termPort.onExit(info.id, (code) => {
                if (tab.disposed || tab.spawnGen !== myGen || tab.ptyId !== info.id) return;
                tab.exited = true;
                tab.ptyId = null;
                const suffix = code !== null ? ` (código ${code})` : "";
                tab.xterm.write(`\r\n\x1b[90m[Proceso terminado${suffix} — presiona Enter para reiniciar]\x1b[0m\r\n`);
            });

            // Reajusta inmediatamente por si el contenedor cambió de tamaño durante el spawn
            scheduleFitActive();
        } catch (err) {
            if (!tab.disposed && tab.spawnGen === myGen) {
                tab.exited = true;
                tab.xterm.write(`\r\n\x1b[31mNo se pudo iniciar la terminal: ${String(err)}\x1b[0m\r\n`);
            }
        }
    };

    const restartTab = async (tab: TermTab, cwd?: string) => {
        tab.spawnGen++;
        const oldId = tab.ptyId;
        tab.ptyId = null;
        tab.unsubData?.();
        tab.unsubExit?.();
        tab.unsubData = null;
        tab.unsubExit = null;
        if (oldId !== null) {
            await termPort.kill(oldId).catch(() => {});
        }
        if (tab.disposed) return;
        tab.xterm.reset();
        await spawnForTab(tab, cwd);
    };

    const closeTab = async (key: number) => {
        const idx = tabs.findIndex((t) => t.key === key);
        if (idx === -1) return;
        const [tab] = tabs.splice(idx, 1);
        tab.disposed = true;
        tab.spawnGen++;
        tab.unsubData?.();
        tab.unsubExit?.();
        if (tab.ptyId !== null) {
            void termPort.kill(tab.ptyId).catch(() => {});
        }
        tab.xterm.dispose();
        tab.host.remove();

        if (tabs.length === 0) {
            activeKey = null;
            renderToolbar();
            if (store.getState().panelVisible) {
                store.dispatch({ type: "panel/toggle" });
            }
            return;
        }
        if (activeKey === key) {
            const next = tabs[Math.min(idx, tabs.length - 1)];
            activateTab(next.key, true);
        } else {
            renderToolbar();
        }
    };

    const createTab = (focus = false, cwd?: string) => {
        const settings = store.getState().settings;
        const key = nextTabKey++;
        const host = h("div", { class: "terminal-instance" });
        viewport.append(host);

        const xterm = new Terminal({
            allowTransparency: true,
            cursorBlink: settings.cursorBlinking !== "solid",
            cursorStyle: "bar",
            fontFamily: buildTerminalFont(settings),
            fontSize: Math.max(11, Math.min(24, settings.fontSize)),
            lineHeight: 1.25,
            scrollback: 5000,
            theme: buildXtermTheme(settings),
            macOptionIsMeta: true,
            rightClickSelectsWord: false,
        });

        const fit = new FitAddon();
        const webLinks = new WebLinksAddon((event, uri) => {
            if (event.ctrlKey || event.metaKey) {
                void invoke("open_external_url", { url: uri }).catch(() => {});
            }
        });
        xterm.loadAddon(fit);
        xterm.loadAddon(webLinks);
        xterm.open(host);

        const tab: TermTab = {
            key,
            ptyId: null,
            spawnGen: 0,
            title: "terminal",
            host,
            xterm,
            fit,
            exited: false,
            disposed: false,
            lastCols: 0,
            lastRows: 0,
            lineHintBuf: "",
            unsubData: null,
            unsubExit: null,
        };

        xterm.attachCustomKeyEventHandler((e) => {
            if (e.type !== "keydown") return true;
            if (isAltGr(e)) return true;

            const k = e.key.toLowerCase();
            const mod = IS_MAC ? e.metaKey : e.ctrlKey;

            // Copiar: Ctrl+Shift+C siempre, o Ctrl+C / Cmd+C solo si hay selección (sin selección envía SIGINT)
            if ((e.ctrlKey && e.shiftKey && !e.altKey && k === "c") || (mod && !e.shiftKey && !e.altKey && k === "c" && xterm.hasSelection())) {
                const sel = xterm.getSelection();
                if (sel) {
                    void navigator.clipboard?.writeText(sel).catch(() => {});
                    xterm.clearSelection();
                }
                e.preventDefault();
                return false;
            }

            // Pegar: en macOS (Cmd+V) o Ctrl+V estándar dejamos pasar el evento nativo `paste` de xterm
            // (que funciona de forma fiable en WebKitGTK y WKWebView); en Ctrl+Shift+V leemos clipboard API.
            if (e.ctrlKey && e.shiftKey && !e.altKey && k === "v") {
                e.preventDefault();
                void navigator.clipboard?.readText()
                    .then((text) => {
                        if (text && !tab.disposed) xterm.paste(text);
                    })
                    .catch(() => {});
                return false;
            }
            if (mod && !e.shiftKey && !e.altKey && k === "v") {
                return false;
            }

            // Nueva terminal estilo VS Code: Ctrl+Shift+`
            if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.code === "Backquote" || k === "ñ")) {
                e.preventDefault();
                createTab(true);
                return false;
            }

            // Deja pasar atajos globales de LumenCode para que shortcuts.ts los ejecute
            if (isGlobalAppChord(e)) {
                return false;
            }

            return true;
        });

        xterm.onData((data) => {
            if (tab.disposed) return;
            if (tab.exited) {
                if (data === "\r" || data === "\n") {
                    void restartTab(tab);
                }
                return;
            }
            if (tab.ptyId === null) return;

            if (data.includes("\r")) {
                const hint = tab.lineHintBuf.trim();
                tab.lineHintBuf = "";
                scheduleActivity(hint);
            } else if (data === "\x03" || data === "\x15" || data === "\x04") {
                tab.lineHintBuf = "";
            } else if (data === "\x7f") {
                tab.lineHintBuf = tab.lineHintBuf.slice(0, -1);
            } else if (data.length === 1 && data >= " ") {
                if (tab.lineHintBuf.length < 120) tab.lineHintBuf += data;
            }

            void termPort.write(tab.ptyId, data).catch(() => {});
        });

        host.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const hasSelection = xterm.hasSelection();
            showContextMenu(e.clientX, e.clientY, [
                {
                    label: "Copiar",
                    shortcut: IS_MAC ? "⌘C" : "Ctrl+Shift+C",
                    disabled: !hasSelection,
                    run: () => {
                        const sel = xterm.getSelection();
                        if (sel) {
                            void navigator.clipboard?.writeText(sel).catch(() => {});
                            xterm.clearSelection();
                        }
                    },
                },
                {
                    label: "Pegar",
                    shortcut: IS_MAC ? "⌘V" : "Ctrl+Shift+V",
                    run: () => {
                        void navigator.clipboard?.readText()
                            .then((text) => {
                                if (text && !tab.disposed) xterm.paste(text);
                            })
                            .catch(() => {});
                    },
                },
                { label: "Seleccionar todo", run: () => xterm.selectAll() },
                "separator",
                { label: "Limpiar terminal", run: () => xterm.clear() },
                { label: "Nueva terminal", shortcut: IS_MAC ? "⌘⇧`" : "Ctrl+Shift+`", run: () => createTab(true) },
                { label: "Reiniciar terminal", run: () => void restartTab(tab) },
                { label: "Cerrar terminal", run: () => void closeTab(tab.key) },
            ]);
        });

        tabs.push(tab);
        activateTab(key, focus);

        // Espera un frame si el panel recién se mostró para medir cols/rows reales antes de arrancar el shell
        requestAnimationFrame(() => {
            if (!tab.disposed) {
                void spawnForTab(tab, cwd);
            }
        });
    };

    const newBtn = h(
        "button",
        {
            class: "terminal-action-btn",
            title: `Nueva terminal (${IS_MAC ? "⌘⇧`" : "Ctrl+Shift+`"})`,
            "aria-label": "Nueva terminal",
            onclick: () => createTab(true),
        },
        "+",
    );
    const clearBtn = h(
        "button",
        {
            class: "terminal-action-btn",
            title: "Limpiar terminal",
            "aria-label": "Limpiar terminal",
            onclick: () => {
                const active = getActiveTab();
                active?.xterm.clear();
                active?.xterm.focus();
            },
        },
        "⌫",
    );
    const killBtn = h(
        "button",
        {
            class: "terminal-action-btn terminal-action-danger",
            title: "Cerrar terminal activa",
            "aria-label": "Cerrar terminal activa",
            onclick: () => {
                if (activeKey !== null) void closeTab(activeKey);
            },
        },
        "×",
    );

    actionsContainer.append(newBtn, clearBtn, killBtn);
    toolbar.append(tabsContainer, actionsContainer);

    const resizeObserver = new ResizeObserver(() => {
        scheduleFitActive();
    });
    resizeObserver.observe(viewport);

    window.addEventListener("resize", () => {
        scheduleFitActive();
    });

    void document.fonts?.ready.then(() => {
        scheduleFitActive();
    });

    const ensureOpen = (focus = false) => {
        if (tabs.length === 0) {
            createTab(focus);
            return;
        }
        scheduleFitActive();
        if (focus) {
            requestAnimationFrame(() => getActiveTab()?.xterm.focus());
        }
    };

    const applySettings = (settings: Settings) => {
        const theme = buildXtermTheme(settings);
        const fontFamily = buildTerminalFont(settings);
        const fontSize = Math.max(11, Math.min(24, settings.fontSize));
        const cursorBlink = settings.cursorBlinking !== "solid";
        for (const tab of tabs) {
            if (tab.disposed) continue;
            tab.xterm.options.theme = theme;
            tab.xterm.options.fontFamily = fontFamily;
            tab.xterm.options.fontSize = fontSize;
            tab.xterm.options.cursorBlink = cursorBlink;
        }
        scheduleFitActive();
    };

    const onWorkspaceChanged = (root: string | null) => {
        if (!root) return;
        // Al abrir o cambiar de proyecto, sincroniza la terminal activa dentro de la nueva carpeta
        const active = getActiveTab();
        if (active) {
            void restartTab(active, root);
        }
    };

    return {
        root: viewport,
        toolbar,
        ensureOpen,
        fit: scheduleFitActive,
        focus: () => ensureOpen(true),
        applySettings,
        onWorkspaceChanged,
        setToolbarVisible: (visible: boolean) => {
            toolbar.hidden = !visible;
        },
    };
}

export function mountBottomPanel(
    el: HTMLElement,
    store: AppStore,
    terminal: TerminalPort,
    onTerminalCommand?: (cmd: string) => void,
    onNavigate?: (path: string, line: number, character: number) => void,
) {
    const header = h("div", { class: "panel-tabs", role: "tablist" });
    const tabsGroup = h("div", { class: "panel-tabs-left" });
    const body = h("div", { class: "panel-body" });
    const termView = createTerminalManager(terminal, store, onTerminalCommand);
    const problemsEl = h("div", { class: "panel-view problems-view" });
    const problemsByFile = new Map<string, LumenDiagnostic[]>();

    const views: Record<PanelView, HTMLElement> = {
        problems: problemsEl,
        output: h("div", { class: "panel-view placeholder" }, "Sin salida"),
        debug: h("div", { class: "panel-view placeholder" }, "Inicia una sesión de depuración para usar la consola"),
        terminal: termView.root,
    };
    body.append(...Object.values(views));

    const buttons = VIEWS.map((v) => {
        const b = h(
            "button",
            { class: "panel-tab", role: "tab", onclick: () => store.dispatch({ type: "panel/show", view: v.id }) },
            v.label,
        );
        tabsGroup.append(b);
        return { id: v.id, b };
    });

    header.append(tabsGroup, termView.toolbar);

    function renderProblems() {
        let total = 0;
        const rows: HTMLElement[] = [];

        for (const [filePath, diags] of problemsByFile) {
            if (diags.length === 0) continue;
            const fileName = filePath.split(/[\\/]/).pop() || filePath;
            for (const d of diags) {
                total++;
                const icon = d.severity === "error" ? "✕" : d.severity === "warning" ? "▲" : "ℹ";
                rows.push(
                    h(
                        "button",
                        {
                            class: `problem-row problem-row-${d.severity}`,
                            title: `${filePath}:${d.line}:${d.column}\n${d.message}`,
                            onclick: () => onNavigate?.(filePath, d.line - 1, d.column - 1),
                        },
                        h("span", { class: `problem-icon problem-sev-${d.severity}` }, icon),
                        h("span", { class: "problem-msg" }, d.message),
                        h("span", { class: "problem-loc" }, `${fileName} [${d.line}, ${d.column}]`),
                    ),
                );
            }
        }

        const probTab = buttons.find((x) => x.id === "problems")?.b;
        if (probTab) {
            probTab.textContent = total > 0 ? `Problems (${total})` : "Problems";
        }

        if (rows.length === 0) {
            problemsEl.className = "panel-view placeholder";
            problemsEl.replaceChildren("No se han detectado problemas en el área de trabajo");
        } else {
            problemsEl.className = "panel-view problems-view";
            problemsEl.replaceChildren(...rows);
        }
    }

    renderProblems();
    el.append(header, body);

    function syncTabs(s: AppState) {
        for (const { id, b } of buttons) b.classList.toggle("active", id === s.panelView);
        for (const id of Object.keys(views) as PanelView[]) views[id].hidden = id !== s.panelView;
        termView.setToolbarVisible(s.panelView === "terminal");
    }

    function render(s: AppState) {
        el.hidden = !s.panelVisible;
        syncTabs(s);
        if (s.panelVisible && s.panelView === "terminal") {
            termView.ensureOpen(false);
        }
    }

    render(store.getState());
    store.subscribe((s, p) => {
        if (s.settings !== p.settings) {
            termView.applySettings(s.settings);
        }

        if (s.panelVisible !== p.panelVisible) {
            const editorEl = document.getElementById("editor");
            if (s.panelVisible) {
                syncTabs(s);
                animateLayoutWithPanel(
                    el,
                    editorEl,
                    true,
                    () => {
                        el.hidden = false;
                        if (s.panelView === "terminal") termView.ensureOpen(false);
                    },
                    () => {
                        const cur = store.getState();
                        if (cur.panelVisible && cur.panelView === "terminal") termView.focus();
                    },
                );
            } else {
                animateLayoutWithPanel(
                    el,
                    editorEl,
                    false,
                    () => {},
                    () => { if (!store.getState().panelVisible) el.hidden = true; },
                );
            }
        } else if (s.panelView !== p.panelView) {
            syncTabs(s);
            if (s.panelVisible) {
                animateCaelestiaIn(views[s.panelView]);
                if (s.panelView === "terminal") termView.focus();
            }
        }

        if (s.rootPath !== p.rootPath) {
            problemsByFile.clear();
            renderProblems();
            termView.onWorkspaceChanged(s.rootPath);
        }
    });

    return {
        fitTerminal() {
            termView.fit();
        },
        updateDiagnostics(path: string, diags: LumenDiagnostic[]) {
            if (diags.length === 0) problemsByFile.delete(path);
            else problemsByFile.set(path, diags);
            renderProblems();
        },
        replaceWorkspaceDiagnostics(diagsByFile: Map<string, LumenDiagnostic[]>) {
            const preservedLsp = new Map<string, LumenDiagnostic[]>();
            for (const [path, diags] of problemsByFile) {
                if (lspClient.hasActiveServerFor(path)) {
                    preservedLsp.set(path, diags);
                }
            }
            problemsByFile.clear();
            for (const [path, diags] of diagsByFile) {
                if (diags.length > 0 && !preservedLsp.has(path) && !lspClient.hasActiveServerFor(path)) {
                    problemsByFile.set(path, diags);
                }
            }
            for (const [path, diags] of preservedLsp) {
                if (diags.length > 0) problemsByFile.set(path, diags);
            }
            renderProblems();
        },
    };
}
