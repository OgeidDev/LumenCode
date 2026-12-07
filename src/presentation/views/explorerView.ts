import type { GitFileStatus } from "../../domain/git";
import type { AppState, FileNode } from "../../domain/types";
import { fileNameOf, parentDirOf } from "../../domain/path";
import type { AppStore } from "../../application/reducer";
import type { UseCases } from "../../application/useCases";
import { toRelativeRepoPath } from "../../infraestructure/gitClient";
import { animateCaelestiaItems, animateCaelestiaItemsOut, captureTabsFlip, playTabsFlip } from "../animate";
import { attachSmoothScroll } from "../smoothScroll";
import { cx, h, iconButton } from "../dom";
import { ICONS, iconForFile, iconForFolder } from "../icons";
import { findIconTheme } from "../../infraestructure/iconThemeRepository";
import { showContextMenu } from "../contextMenu";
import { beginEditorDrag, endEditorDrag, onEditorDragEnd } from "../editor/tabDrag";

export function mountExplorer(el: HTMLElement, store: AppStore, uc: UseCases) {
    const treeEl = h("div", { class: "tree", role: "tree", tabIndex: 0 });
    attachSmoothScroll(treeEl);
    let selectedNode: FileNode | null = null;

    treeEl.addEventListener("keydown", (e) => {
        if (e.key === "F2" && selectedNode && selectedNode.path !== store.getState().rootPath) {
            e.preventDefault();
            void uc.renameEntry(selectedNode);
        }
    });

    onEditorDragEnd(() => {
        treeEl.querySelectorAll(".tree-row.dragging").forEach((n) => n.classList.remove("dragging"));
    });

    function openMenuAt(x: number, y: number, targetDir?: string, fileNode?: FileNode, isRoot = false) {
        const root = store.getState().rootPath;
        const noRoot = !root;
        const dir = targetDir ?? root ?? undefined;
        const folderLabel = dir ? ` (${fileNameOf(dir)})` : "";

        showContextMenu(x, y, [
            ...(fileNode && !isRoot
                ? [
                    ...(!fileNode.isDir
                        ? [
                            { label: `Abrir "${fileNode.name}"`, run: () => uc.openFile(fileNode.path) },
                            { label: `Abrir "${fileNode.name}" a la derecha`, run: () => uc.openFileInSplit(fileNode.path) },
                          ]
                        : []),
                    { label: `Renombrar "${fileNode.name}"`, shortcut: "F2", run: () => uc.renameEntry(fileNode) },
                    ...(!fileNode.isDir
                        ? [{ label: `Eliminar "${fileNode.name}"`, run: () => uc.deleteFile(fileNode) }]
                        : []),
                    "separator" as const,
                  ]
                : []),
            { label: `Nuevo archivo${folderLabel}`, disabled: noRoot, run: () => uc.createEntry("file", dir) },
            { label: `Nueva carpeta${folderLabel}`, disabled: noRoot, run: () => uc.createEntry("folder", dir) },
            "separator",
            { label: "Abrir archivo...", shortcut: "Ctrl+O", run: uc.openFileDialog },
            { label: "Abrir carpeta...", shortcut: "Ctrl+Shift+O", run: uc.openFolder },
            { label: "Actualizar", disabled: noRoot, run: uc.refresh },
            { label: "Colapsar todo", disabled: noRoot, run: uc.collapseAll },
        ]);
    }

    const menuBtn = iconButton(ICONS.dots, "Más acciones", () => {
        const r = menuBtn.getBoundingClientRect();
        openMenuAt(r.left, r.bottom + 4);
    });

    // Clic derecho en cualquier zona libre del panel lateral
    el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openMenuAt(e.clientX, e.clientY);
    });

    el.append(
        h("div", { class: "sidebar-header" }, h("span", { class: "sidebar-title" }, "Explorer Files"), menuBtn),
        treeEl,
    );

    function findNodeByPath(nodes: FileNode[], path: string): FileNode | null {
        for (const n of nodes) {
            if (n.path === path) return n;
            if (n.children) {
                const found = findNodeByPath(n.children, path);
                if (found) return found;
            }
        }
        return null;
    }

    function buildGitMaps(s: AppState) {
        const fileMap = new Map<string, GitFileStatus>();
        const dirtyDirs = new Set<string>();
        const g = s.git;
        const isWin = Boolean(g?.root && /^[A-Za-z]:/.test(g.root));
        const normKey = (rel: string) => (isWin ? rel.toLowerCase() : rel);
        if (g?.is_repo && g.root) {
            for (const e of g.entries) {
                const rel = e.path.replace(/\\/g, "/");
                fileMap.set(normKey(rel), e);
                const parts = rel.split("/");
                for (let i = 1; i < parts.length; i++) {
                    dirtyDirs.add(normKey(parts.slice(0, i).join("/")));
                }
            }
        }
        return { repoRoot: g?.root ?? null, isWin, fileMap, dirtyDirs };
    }

    function renderNode(
        node: FileNode,
        depth: number,
        s: AppState,
        gitMaps: ReturnType<typeof buildGitMaps>,
        isRoot = false,
        parentPath?: string,
    ): HTMLElement[] {
        const open = s.expanded.has(node.path);
        const chevron = h("span", { class: cx("chevron", open && "open") });

        if (node.isDir) chevron.innerHTML = ICONS.chevron;

        const iconTheme = findIconTheme(s.settings.iconTheme);
        const icon = h("span", { class: "node-icon" });
        icon.innerHTML = node.isDir ? iconForFolder(node.name, open, iconTheme) : iconForFile(node.name, iconTheme);

        const rawRel = gitMaps.repoRoot ? toRelativeRepoPath(gitMaps.repoRoot, node.path) : null;
        const rel = rawRel ? (gitMaps.isWin ? rawRel.toLowerCase() : rawRel) : null;
        const gitEntry = !node.isDir && rel ? gitMaps.fileMap.get(rel) : undefined;
        const dirDirty = node.isDir && !isRoot && rel ? gitMaps.dirtyDirs.has(rel) : false;

        const row = h(
            "div",
            {
                class: cx("tree-row", isRoot && "root", node.isDir ? "dir" : "file", s.activePath === node.path && "active"),
                style: `--depth:${depth}`,
                title: node.path,
                role: "treeitem",
                "data-flip-id": node.path,
                "data-parent": parentPath,
                "aria-expanded": node.isDir ? String(open) : undefined,
                draggable: node.isDir ? "false" : "true",
                ondragstart: node.isDir
                    ? (e: DragEvent) => e.preventDefault()
                    : (e: DragEvent) => {
                        beginEditorDrag(node.path, "explorer");
                        if (e.dataTransfer) {
                            e.dataTransfer.effectAllowed = "copy";
                            e.dataTransfer.setData("text/plain", node.path);
                        }
                        row.classList.add("dragging");
                    },
                ondragend: node.isDir
                    ? undefined
                    : () => {
                        row.classList.remove("dragging");
                        endEditorDrag();
                    },
                onclick: () => {
                    selectedNode = isRoot ? null : node;
                    void (node.isDir ? uc.toggleFolder(node) : uc.openFile(node.path));
                },
                oncontextmenu: (e: MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    selectedNode = isRoot ? null : node;
                    const targetDir = node.isDir ? node.path : parentDirOf(node.path);
                    openMenuAt(e.clientX, e.clientY, targetDir, node, isRoot);
                },
            },
            chevron,
            icon,
            h("span", { class: cx("label", gitEntry && `git-label-${gitEntry.status}`) }, node.name),
            gitEntry ? h("span", { class: `git-badge git-${gitEntry.status}` }, gitEntry.status) : null,
            dirDirty ? h("span", { class: "git-folder-dot" }, "●") : null,
        );

        const rows = [row];
        if (node.isDir && open && node.children) {
            for (const child of node.children) rows.push(...renderNode(child, depth + 1, s, gitMaps, false, node.path));
        }
        return rows;
    }

    function render(s: AppState) {
        if (!s.rootPath) {
            treeEl.replaceChildren(
                h("div", { class: "tree-empty" },
                    h("p", {}, "No hay ninguna carpeta abierta"),
                    h("button", { class: "btn primary", onclick: () => void uc.openFolder() }, "Abrir carpeta"),
                ),
            );
            return;
        }

        const gitMaps = buildGitMaps(s);
        const root: FileNode = { path: s.rootPath, name: fileNameOf(s.rootPath), isDir: true, children: s.tree };
        treeEl.replaceChildren(...renderNode(root, 0, s, gitMaps, true));
    }

    function patchRowsInPlace(s: AppState) {
        if (!s.rootPath) return;
        const gitMaps = buildGitMaps(s);
        const rows = Array.from(treeEl.children) as HTMLElement[];
        for (const row of rows) {
            const nodePath = row.dataset.flipId;
            if (!nodePath) continue;
            const isDir = row.classList.contains("dir");
            const isRoot = row.classList.contains("root");

            row.classList.toggle("active", s.activePath === nodePath);

            const rawRel = gitMaps.repoRoot ? toRelativeRepoPath(gitMaps.repoRoot, nodePath) : null;
            const rel = rawRel ? (gitMaps.isWin ? rawRel.toLowerCase() : rawRel) : null;
            const gitEntry = !isDir && rel ? gitMaps.fileMap.get(rel) : undefined;
            const dirDirty = isDir && !isRoot && rel ? gitMaps.dirtyDirs.has(rel) : false;

            const labelEl = row.querySelector<HTMLElement>(".label");
            if (labelEl) {
                labelEl.className = cx("label", gitEntry && `git-label-${gitEntry.status}`);
            }

            const existingBadge = row.querySelector<HTMLElement>(".git-badge");
            if (gitEntry) {
                if (existingBadge) {
                    existingBadge.className = `git-badge git-${gitEntry.status}`;
                    existingBadge.textContent = gitEntry.status;
                } else {
                    row.append(h("span", { class: `git-badge git-${gitEntry.status}` }, gitEntry.status));
                }
            } else {
                existingBadge?.remove();
            }

            const existingDot = row.querySelector<HTMLElement>(".git-folder-dot");
            if (dirDirty && !existingDot) {
                row.append(h("span", { class: "git-folder-dot" }, "●"));
            } else if (!dirDirty && existingDot) {
                existingDot.remove();
            }
        }
    }

    render(store.getState());
    store.subscribe((s, p) => {
        const structureChanged =
            s.tree !== p.tree ||
            s.expanded !== p.expanded ||
            s.rootPath !== p.rootPath ||
            s.settings.iconTheme !== p.settings.iconTheme;
        const decorChanged = s.activePath !== p.activePath || s.git !== p.git;

        if (!structureChanged && decorChanged) {
            patchRowsInPlace(s);
            return;
        }

        if (structureChanged) {
            const expandedChanged = s.expanded !== p.expanded && s.rootPath === p.rootPath;
            const collapsedPaths = expandedChanged
                ? [...p.expanded].filter((path) => !s.expanded.has(path))
                : [];
            const isDescendantOfCollapsed = (nodePath: string) =>
                collapsedPaths.some((cp) => nodePath.startsWith(`${cp}/`) || nodePath.startsWith(`${cp}\\`));

            const prevRows = Array.from(treeEl.children) as HTMLElement[];
            const outgoing = collapsedPaths.length > 0
                ? prevRows.filter((el) => {
                    const fp = el.dataset.flipId ?? "";
                    if (!fp || fp === s.rootPath) return false;
                    return s.expanded.size === 0 || isDescendantOfCollapsed(fp);
                })
                : [];
            const outgoingSet = new Set(outgoing);
            const flipState = expandedChanged
                ? captureTabsFlip(prevRows.filter((el) => !outgoingSet.has(el)))
                : null;
            const stayingPrevIds = new Set(
                prevRows.filter((el) => !outgoingSet.has(el)).map((el) => el.dataset.flipId ?? ""),
            );

            if (s.rootPath !== p.rootPath) {
                selectedNode = null;
            } else if (selectedNode && s.tree !== p.tree) {
                selectedNode = findNodeByPath(s.tree, selectedNode.path);
            }

            if (outgoing.length > 0) animateCaelestiaItemsOut(outgoing);

            render(s);
            if (s.rootPath !== p.rootPath) {
                animateCaelestiaItems(Array.from(treeEl.children) as HTMLElement[]);
            } else if (expandedChanged) {
                const nextRows = Array.from(treeEl.children) as HTMLElement[];
                const stayingNext = nextRows.filter((el) => stayingPrevIds.has(el.dataset.flipId ?? ""));
                playTabsFlip(flipState, stayingNext);

                const newlyExpanded = [...s.expanded].filter((path) => !p.expanded.has(path));
                if (newlyExpanded.length === 1) {
                    const children = nextRows.filter(
                        (el) => el.dataset.parent === newlyExpanded[0],
                    );
                    animateCaelestiaItems(children);
                }
            }
        }
    });
}