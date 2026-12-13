import { app } from "../../scripts/app.js";
import { prepareLegacyCanvas, legacyCanvasPosition, releaseLegacyCanvas } from "./no8d_canvas.js";
import { api } from "../../scripts/api.js";
import { t } from "./no8d_i18n.js";

const NODE_NAME = "NO8DABPreview";
const MIN_WIDTH = 320;
const MIN_HEIGHT = 320;
const EDGE_PAD = 10;
const NATIVE_PREVIEW_WIDGET = "$$canvas-image-preview";
const EMPTY_IMAGE_SRC = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
const BADGE_HEIGHT = 22;
const BADGE_INSET = 8;
const BADGE_GAP = 6;
const FOOTER_HEIGHT = 32;

// Store stable mode IDs in properties, not translated names or backend inputs.
const compareModes = ["hold", "difference", "lr", "tb", "pairLR", "pairTB"];
const modeNames = ["1 · B / Hold A", "2 · Difference", "3 · Left-right wipe", "4 · Top-bottom wipe", "5 · Side by side", "6 · Stacked"];
const modeNamesZh = ["1 · 按住看 A", "2 · 差异高亮", "3 · 左右滑块", "4 · 上下滑块", "5 · 左右拼接", "6 · 上下拼接"];
function currentMode(node) {
    const mode = node?.properties?.no8d_ab_mode;
    return compareModes.includes(mode) ? mode : "lr";
}
function refreshPreview(node) {
    app.graph?.setDirtyCanvas?.(true, true);
    node?._no8dCompareWidget?.triggerDraw?.();
}

const legacyDomStyle = document.createElement("style");
legacyDomStyle.textContent = `
    .dom-widget.no8d-compare-fit-widget,
    .dom-widget.no8d-compare-widget {
        pointer-events: none !important;
        overflow: hidden !important;
    }
`;
document.head.appendChild(legacyDomStyle);

function isTargetNode(node) {
    const type = node?.constructor?.comfyClass || node?.comfyClass || node?.type;
    return type === NODE_NAME;
}

function imageRefs(refs) {
    return Array.isArray(refs) ? refs.filter((ref) => ref?.filename) : [];
}

function imageRefsFromMessage(message, key) {
    if (!message || typeof message !== "object") return [];
    const direct = imageRefs(message[key]);
    if (direct.length) return direct;
    const uiRefs = imageRefs(message.ui?.[key]);
    if (uiRefs.length) return uiRefs;
    const outputRefs = imageRefs(message.output?.[key]);
    if (outputRefs.length) return outputRefs;
    for (const value of Object.values(message)) {
        if (value && typeof value === "object") {
            const nested = imageRefsFromMessage(value, key);
            if (nested.length) return nested;
        }
    }
    return [];
}

function imageKey(ref) {
    return `${ref?.type || ""}/${ref?.subfolder || ""}/${ref?.filename || ""}`;
}

function makeViewUrl(ref) {
    const params = new URLSearchParams(ref || {});
    return api.apiURL(`/view?${params.toString()}`);
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function fitRect(img, rect) {
    const naturalWidth = img?.naturalWidth || img?.width;
    const naturalHeight = img?.naturalHeight || img?.height;
    if (!naturalWidth || !naturalHeight) return null;
    const [, , boxW, boxH] = rect;
    const scale = Math.min(boxW / naturalWidth, boxH / naturalHeight);
    const w = Math.max(1, naturalWidth * scale);
    const h = Math.max(1, naturalHeight * scale);
    return [
        rect[0] + (boxW - w) / 2,
        rect[1] + (boxH - h) / 2,
        w,
        h,
    ];
}

function drawContainedImage(ctx, img, rect) {
    const fit = fitRect(img, rect);
    if (!fit) return null;
    ctx.drawImage(img, fit[0], fit[1], fit[2], fit[3]);
    return fit;
}

function previewReady(img) {
    return Boolean(img?.complete && img.naturalWidth);
}

function imageDimensionLabel(entry, side) {
    const width = Number(entry?.img?.naturalWidth) || 0;
    const height = Number(entry?.img?.naturalHeight) || 0;
    return width && height ? `${side} · ${width} × ${height}` : "";
}

function drawDimensionBadge(ctx, entry, side, rect, align, maxWidth) {
    const label = imageDimensionLabel(entry, side);
    if (!label) return null;
    ctx.font = "12px sans-serif";
    const badgeWidth = Math.min(ctx.measureText(label).width + 14, maxWidth);
    const x = align === "right"
        ? rect[0] + rect[2] - badgeWidth - BADGE_INSET
        : rect[0] + BADGE_INSET;
    const y = rect[1] + (rect[3] - BADGE_HEIGHT) / 2;
    ctx.fillStyle = "rgba(0,0,0,0.68)";
    ctx.beginPath();
    ctx.roundRect?.(x, y, badgeWidth, BADGE_HEIGHT, 5);
    if (!ctx.roundRect) ctx.rect(x, y, badgeWidth, BADGE_HEIGHT);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + badgeWidth / 2, y + BADGE_HEIGHT / 2, Math.max(1, badgeWidth - 10));
    return [x, y, badgeWidth, BADGE_HEIGHT];
}

function releaseDecodedImage(img) {
    if (!img) return;
    img.onload = null;
    img.onerror = null;
    try {
        img.src = EMPTY_IMAGE_SRC;
    } catch (_) {}
}

function imageUsedOutsideSlot(node, slot, img) {
    const images = node?._no8dABImages || {};
    return Object.entries(images).some(([key, entry]) => key !== slot && entry?.img === img);
}

function releasePreviewEntry(node, slot, entry) {
    if (!entry) return;
    if (entry.img && !imageUsedOutsideSlot(node, slot, entry.img)) releaseDecodedImage(entry.img);
}

function releaseUniqueEntry(entry) {
    if (!entry) return;
    if (entry.img) releaseDecodedImage(entry.img);
}

function loadPreviewImage(node, slot, ref) {
    const key = ref?.filename ? imageKey(ref) : "";
    node._no8dABImages = node._no8dABImages || {};
    const oldEntry = node._no8dABImages[slot];
    if (!key) {
        node._no8dABImages[slot] = null;
        releasePreviewEntry(node, slot, oldEntry);
        syncNativeImageState(node);
        return;
    }
    if (oldEntry?.key === key) return;
    const reusable = Object.entries(node._no8dABImages)
        .find(([otherSlot, entry]) => otherSlot !== slot && entry?.key === key)?.[1];
    if (reusable) {
        node._no8dABImages[slot] = reusable;
        releasePreviewEntry(node, slot, oldEntry);
        syncNativeImageState(node);
        refreshPreview(node);
        return;
    }
    const img = new Image();
    img.onload = () => {
        // A pending image can be reused by both slots; the originating slot
        // can change before decoding finishes.
        if (!Object.values(node._no8dABImages || {}).some((entry) => entry?.img === img)) return;
        syncNativeImageState(node);
        refreshPreview(node);
    };
    img.onerror = () => {
        let changed = false;
        for (const [name, entry] of Object.entries(node._no8dABImages || {})) {
            if (entry?.img !== img) continue;
            node._no8dABImages[name] = null;
            changed = true;
        }
        if (changed) {
            // A saved temporary file may no longer exist after restarting.
            // Permit a fresh event/cache restore instead of blocking on it.
            node._no8dABLastOutput = null;
            syncNativeImageState(node);
            refreshPreview(node);
        }
    };
    node._no8dABImages[slot] = { key, ref, img };
    img.src = makeViewUrl(ref);
    releasePreviewEntry(node, slot, oldEntry);
}

function suppressNativePreviewWidget(node) {
    if (!node) return;
    node.preview = undefined;
    const widgets = node.widgets || [];
    const index = widgets.findIndex((widget) => widget?.name === NATIVE_PREVIEW_WIDGET);
    if (index >= 0) {
        widgets[index].onRemove?.();
        widgets.splice(index, 1);
    }
}

function syncNativeImageState(node) {
    if (!node) return;
    suppressNativePreviewWidget(node);
    const images = node._no8dABImages || {};
    const slotOrder = node._no8dNativeImageSlot === "b" ? ["b", "a"] : ["a", "b"];
    const entries = slotOrder
        .map((slot) => images[slot])
        .filter((entry) => previewReady(entry?.img));
    node.imgs = entries.map((entry) => entry.img);
    node.images = entries.map((entry) => entry.ref);
    node.imageIndex = 0;
    node.overIndex = 0;
}

function clearNativeImageState(node) {
    if (!node) return;
    suppressNativePreviewWidget(node);
    node.imgs = undefined;
    node.images = undefined;
    node.imageIndex = 0;
    node.overIndex = 0;
    node._no8dNativeImageSlot = null;
}

function persistPreviewRefs(node) {
    const images = node?._no8dABImages || {};
    node.properties = node.properties || {};
    node.properties.no8d_ab_preview = {
        a: images.a?.ref ? { ...images.a.ref } : null,
        b: images.b?.ref ? { ...images.b.ref } : null,
    };
}

function setPreviousSingleRef(node, ref) {
    node._no8dABPreviousSingleRef = ref?.filename ? { ...ref } : null;
}

function listLength(node) {
    const lists = node?._no8dABRefLists || {};
    return Math.max(lists.a?.length || 0, lists.b?.length || 0);
}

function refAt(list, index) {
    if (!Array.isArray(list) || !list.length) return null;
    if (index < 0) return null;
    return list[Math.min(Math.max(0, index), list.length - 1)];
}

function applyListIndex(node, index) {
    const total = listLength(node);
    if (!total) return;
    node._no8dABListIndex = clamp(index, 0, total - 1);
    const lists = node._no8dABRefLists || {};
    const aList = lists.a || [];
    const bList = lists.b || [];
    const onlyA = aList.length > 1 && !bList.length;
    const onlyB = bList.length > 1 && !aList.length;
    const currentA = onlyB ? refAt(bList, node._no8dABListIndex - 1) : refAt(aList, node._no8dABListIndex);
    const currentB = onlyA ? refAt(aList, node._no8dABListIndex - 1) : refAt(bList, node._no8dABListIndex);
    if (currentA) loadPreviewImage(node, "a", currentA);
    else loadPreviewImage(node, "a", null);
    if (currentB) loadPreviewImage(node, "b", currentB);
    else loadPreviewImage(node, "b", null);
}

function graphById(graph, id, seen = new Set()) {
    if (!graph || seen.has(graph)) return null;
    seen.add(graph);
    if (String(graph.id) === id) return graph;
    const indexed = graph.subgraphs?.get?.(id);
    if (indexed) return indexed;
    for (const node of graph.nodes || graph._nodes || []) {
        const found = graphById(node?.subgraph, id, seen);
        if (found) return found;
    }
    return null;
}

function decodedOutputId(value) {
    try {
        return decodeURIComponent(value);
    } catch {
        return null;
    }
}

function nodeFromOutputId(id) {
    const root = app.rootGraphOrUndefined || app.rootGraph || app.graph;
    const key = String(id);
    if (key.startsWith("~root:")) {
        const localId = decodedOutputId(key.slice(6));
        return localId != null ? root?.getNodeById?.(localId) : null;
    }
    if (key.startsWith("~subgraph:")) {
        const encoded = key.slice(10);
        const separator = encoded.indexOf(":");
        if (separator < 1) return null;
        const localId = decodedOutputId(encoded.slice(separator + 1));
        return localId != null ? graphById(root, encoded.slice(0, separator))?.getNodeById?.(localId) : null;
    }

    // The current frontend caches results by graph UUID, not by its node's
    // execution path. Keep compatibility with older path-keyed snapshots.
    const direct = root?.getNodeById?.(key);
    if (direct) return direct;
    const first = key.indexOf(":");
    if (first > 0) {
        const graph = graphById(root, key.slice(0, first));
        const localized = graph?.getNodeById?.(key.slice(first + 1));
        if (localized) return localized;
    }
    let graph = root;
    let node;
    for (const part of key.split(":")) {
        node = graph?.getNodeById?.(part);
        graph = node?.subgraph;
    }
    return node;
}

function restorePreviewRefs(node) {
    if (node?._no8dABImages?.a || node?._no8dABImages?.b) return;
    for (const [id, output] of Object.entries(app.nodeOutputs || {})) {
        if (nodeFromOutputId(id) === node
            && (imageRefsFromMessage(output, "a_images").length || imageRefsFromMessage(output, "b_images").length)) {
            receivePreviewRefs(node, output);
            return;
        }
    }
    const refs = node?.properties?.no8d_ab_preview;
    if (!refs) return;
    if (refs.a?.filename) loadPreviewImage(node, "a", refs.a);
    if (refs.b?.filename) loadPreviewImage(node, "b", refs.b);
}

function selectNativeImageAt(node, pos) {
    const widget = node?._no8dCompareWidget;
    const images = node?._no8dABImages || {};
    const hasA = previewReady(images.a?.img);
    const hasB = previewReady(images.b?.img);
    if (!widget || (!hasA && !hasB)) return;

    if (hasA && hasB) {
        const rect = widget.imageRect || widget.rect;
        const mode = currentMode(node);
        const axis = mode === "tb" || mode === "pairTB" ? 1 : 0;
        const split = mode.startsWith("pair") ? 50 : node._no8dSplit ?? 50;
        node._no8dNativeImageSlot = mode === "hold" ? (widget.dragging ? "a" : "b")
            : mode === "difference" ? "b" : pos[axis] <= rect[axis] + rect[axis+2] * split / 100 ? "a" : "b";
    } else {
        node._no8dNativeImageSlot = hasA ? "a" : "b";
    }
    syncNativeImageState(node);
}

function isSecondaryClick(event) {
    return event?.button === 2;
}

function isPointLike(value) {
    return value != null
        && Number.isFinite(Number(value[0]))
        && Number.isFinite(Number(value[1]));
}

function selectNativeImageUnderPointer(node, canvas) {
    const graphMouse = canvas?.graph_mouse || app.canvas?.graph_mouse;
    if (!isPointLike(graphMouse) || !isPointLike(node?.pos)) return;
    selectNativeImageAt(node, [
        graphMouse[0] - node.pos[0],
        graphMouse[1] - node.pos[1],
    ]);
}

function receivePreviewRefs(node, message) {
    if (!node || !message) return;
    const aRefs = imageRefsFromMessage(message, "a_images");
    const bRefs = imageRefsFromMessage(message, "b_images");
    const total = Math.max(aRefs.length, bRefs.length);
    if (!total) return;
    const signature = JSON.stringify([aRefs.map(imageKey), bRefs.map(imageKey)]);
    // The execution callback and the node-output refresh can report the
    // same result twice. In single-input mode that would make A and B equal.
    if (node._no8dABLastOutput === signature) return;
    node._no8dABLastOutput = signature;

    if (total > 1) {
        node._no8dABRefLists = {
            a: aRefs.map((ref) => ({ ...ref })),
            b: bRefs.map((ref) => ({ ...ref })),
        };
        applyListIndex(node, total - 1);
        if (!bRefs.length && aRefs.length) setPreviousSingleRef(node, aRefs[aRefs.length - 1]);
        else if (!aRefs.length && bRefs.length) setPreviousSingleRef(node, bRefs[bRefs.length - 1]);
        persistPreviewRefs(node);
        refreshPreview(node);
        return;
    }

    node._no8dABRefLists = null;
    node._no8dABListIndex = 0;
    const currentA = aRefs[0];
    const currentB = bRefs[0];

    if (currentA && currentB) {
        loadPreviewImage(node, "a", currentA);
        loadPreviewImage(node, "b", currentB);
    } else if (currentA) {
        const previous = node._no8dABPreviousSingleRef;
        loadPreviewImage(node, "b", previous);
        loadPreviewImage(node, "a", currentA);
        setPreviousSingleRef(node, currentA);
    } else if (currentB) {
        const previous = node._no8dABPreviousSingleRef;
        loadPreviewImage(node, "a", previous);
        loadPreviewImage(node, "b", currentB);
        setPreviousSingleRef(node, currentB);
    }
    persistPreviewRefs(node);
    refreshPreview(node);
}

function hasComparableImages(node) {
    const images = node?._no8dABImages || {};
    return Boolean(images.a?.img?.naturalWidth || images.b?.img?.naturalWidth);
}

function pointInRect(pos, rect) {
    if (!rect) return false;
    if (pos[0] < rect[0] || pos[0] > rect[0] + rect[2]) return false;
    if (pos[1] < rect[1] || pos[1] > rect[1] + rect[3]) return false;
    return true;
}

function isPrimaryButtonDown(event) {
    return Boolean((event?.buttons ?? 1) & 1);
}

function canvasPanActive() {
    return Boolean(app.canvas?.read_only || app.canvas?._spaceKeyHeld);
}

function comparisonPointerEvent(type, event, buttons = event.buttons) {
    return new PointerEvent(type, {
        clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId,
        pointerType: event.pointerType, isPrimary: event.isPrimary, buttons,
        button: 0, bubbles: true, cancelable: true,
    });
}

function stopCanvasPanTracking(widget) {
    for (const type of ["pointermove", "pointerup", "pointercancel"]) {
        window.removeEventListener(type, widget.resumeSplitDrag, true);
    }
    widget.panPointerId = null;
}

function resumeSplitDrag(event, widget) {
    if (event.pointerId !== widget.panPointerId) return;
    if (event.type !== "pointermove" || !isPrimaryButtonDown(event)) {
        stopCanvasPanTracking(widget);
        return;
    }
    if (canvasPanActive()) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    stopCanvasPanTracking(widget);
    app.canvas.canvas.dispatchEvent(comparisonPointerEvent("pointerup", event, 0));
    widget.renderCanvas.dispatchEvent(comparisonPointerEvent("pointerdown", event));
    if (event.isTrusted) widget.renderCanvas.setPointerCapture(event.pointerId);
}

function forwardCanvasPan(event, node) {
    const canvas = app.canvas?.canvas;
    if (!canvas) return;
    if (event.type === "pointerdown" && event.button === 0) {
        // The Vue preview canvas otherwise leaves keyboard focus outside LiteGraph.
        canvas.focus({ preventScroll: true });
        event.preventDefault();
    }
    if (!canvasPanActive()) return;
    const switchingDrag = event.type === "pointermove" && isPrimaryButtonDown(event)
        && Boolean(node?._no8dABDragging || node?._no8dCompareWidget?.dragging);
    if (!switchingDrag && (event.type !== "pointerdown" || event.button !== 0)) return;
    stopSplitDrag(node);
    event.stopImmediatePropagation();
    event.preventDefault();
    const widget = node?._no8dCompareWidget;
    if (widget?.renderCanvas) {
        widget.panPointerId = event.pointerId;
        for (const type of ["pointermove", "pointerup", "pointercancel"]) {
            window.addEventListener(type, widget.resumeSplitDrag, true);
        }
    }
    canvas.dispatchEvent(comparisonPointerEvent("pointerdown", event));
}

function updateNodeSplit(node, pos) {
    const widget = node?._no8dCompareWidget;
    if (!widget || !hasComparableImages(node)) return false;
    return widget.setSplitFromPos(pos);
}

function startSplitDrag(node, event, pos) {
    if (canvasPanActive()) return false;
    const widget = node?._no8dCompareWidget;
    if (!widget || event?.button !== 0 || !pointInRect(pos, widget.rect) || !hasComparableImages(node)) return false;
    const mode = currentMode(node);
    if (!["lr","tb","hold"].includes(mode)) return false;
    node._no8dABDragging = true;
    widget.dragging = true;
    if (mode === "hold") {
        widget.holdPointerId = event.pointerId;
        for (const type of ["pointerup", "pointercancel", "blur"])
            window.addEventListener?.(type, widget.releaseHold, true);
        refreshPreview(node);
    } else updateNodeSplit(node, pos);
    return true;
}

function continueSplitDrag(node, event, pos) {
    if (canvasPanActive()) {
        stopSplitDrag(node);
        return false;
    }
    const widget = node?._no8dCompareWidget;
    if (!widget) return false;
    if (!isPrimaryButtonDown(event)) {
        stopSplitDrag(node);
        return pointInRect(pos, widget.rect);
    }
    if (!node._no8dABDragging && !widget.dragging) return pointInRect(pos, widget.rect);
    node._no8dABDragging = true;
    widget.dragging = true;
    updateNodeSplit(node, pos);
    return true;
}

function stopSplitDrag(node) {
    const widget = node?._no8dCompareWidget;
    const wasDragging = Boolean(node?._no8dABDragging || widget?.dragging);
    if (node) node._no8dABDragging = false;
    if (widget) {
        widget.dragging = false;
        if (widget.releaseHold) for (const type of ["pointerup", "pointercancel", "blur"])
            window.removeEventListener?.(type, widget.releaseHold, true);
        if (wasDragging && currentMode(node) === "hold") refreshPreview(node);
    }
    return wasDragging;
}

class NO8DCompareWidget {
    constructor(node) {
        this.type = "custom";
        this.name = "no8d_ab_preview";
        this.options = {};
        this.value = "";
        this.node = node;
        this.dragging = false;
        this.releaseHold = (e) => {
            if (e.pointerId == null || this.holdPointerId == null || e.pointerId === this.holdPointerId)
                stopSplitDrag(this.node);
        };
        this.rect = [0, 0, MIN_WIDTH, MIN_HEIGHT];
        this.imageRect = null;
        this.forwardCanvasPan = (event) => forwardCanvasPan(event, this.node);
        this.resumeSplitDrag = (event) => resumeSplitDrag(event, this);
    }

    computeLayoutSize() {
        return { minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT, maxHeight: 1000000 };
    }

    setSplitFromPos(pos) {
        const rect = this.imageRect || this.rect;
        const mode = currentMode(this.node);
        if (mode !== "lr" && mode !== "tb") return false;
        const axis = mode === "tb" ? 1 : 0;
        if (!rect?.[axis + 2]) return false;
        this.node._no8dSplit = clamp(((pos[axis] - rect[axis]) / rect[axis+2]) * 100, 0, 100);
        refreshPreview(this.node);
        return true;
    }

    canExportComparison() {
        const images = this.node._no8dABImages;
        return previewReady(images?.a?.img) && previewReady(images?.b?.img);
    }

    compositePng() {
        if (!this.canExportComparison()) return Promise.resolve(null);
        const { a, b } = this.node._no8dABImages;
        const mode = currentMode(this.node);
        const preview = document.createElement("canvas");
        if (!mode.startsWith("pair")) {
            const reference = mode === "hold" && this.dragging ? a.img : b.img;
            preview.width = reference.naturalWidth;
            preview.height = reference.naturalHeight;
            this.drawComparison(preview.getContext("2d"), [0, 0, preview.width, preview.height], a.img, b.img, true, true);
        } else {
            const horizontal = mode === "pairLR";
            const sharedAxis = horizontal ? "naturalHeight" : "naturalWidth";
            const joinAxis = horizontal ? "naturalWidth" : "naturalHeight";
            const shared = Math.max(a.img[sharedAxis], b.img[sharedAxis]);
            const lengthA = Math.max(1, Math.round(shared * a.img[joinAxis] / a.img[sharedAxis]));
            const lengthB = Math.max(1, Math.round(shared * b.img[joinAxis] / b.img[sharedAxis]));
            preview.width = horizontal ? lengthA + 1 + lengthB : shared;
            preview.height = horizontal ? shared : lengthA + 1 + lengthB;
            const ctx = preview.getContext("2d");
            if (horizontal) {
                ctx.drawImage(a.img, 0, 0, lengthA, shared);
                ctx.drawImage(b.img, lengthA + 1, 0, lengthB, shared);
            } else {
                ctx.drawImage(a.img, 0, 0, shared, lengthA);
                ctx.drawImage(b.img, 0, lengthA + 1, shared, lengthB);
            }
            ctx.fillStyle = "#fff";
            if (horizontal) ctx.fillRect(lengthA, 0, 1, shared);
            else ctx.fillRect(0, lengthA, shared, 1);
        }
        return new Promise(resolve => preview.toBlob(resolve, "image/png"));
    }

    async storeComposite(type) {
        const blob = await this.compositePng();
        if (!blob) return;
        const form = new FormData();
        form.append("image", blob, "NO8D-AB.png");
        form.append("type", type);
        if (type === "output") form.append("subfolder", "NO8D");
        const response = await api.fetchApi("/upload/image", { method: "POST", body: form });
        if (!response.ok) throw new Error(`Could not store A/B composite (HTTP ${response.status})`);
        return response.json();
    }

    drawComparison(ctx, baseRect, a, b, hasA, hasB) {
        const [x, y, w, h] = baseRect;
        const mode = currentMode(this.node);
        if (!hasA || !hasB || mode === "hold") {
            drawContainedImage(ctx, !hasB || (hasA && this.dragging) ? a : b, baseRect);
            return;
        }
        if (mode.startsWith("pair")) {
            const lr = mode === "pairLR";
            const width = Math.ceil(w * 2);
            const height = Math.ceil(h * 2);
            const canvas = this.pairCanvas ||= document.createElement("canvas");
            if (canvas.width !== width || canvas.height !== height ||
                this.pairMode !== mode || this.pairA !== a || this.pairB !== b) {
                canvas.width = width;
                canvas.height = height;
                const pair = canvas.getContext("2d");
                const halfWidth = lr ? width / 2 : width;
                const halfHeight = lr ? height : height / 2;
                drawContainedImage(pair, a, [0, 0, halfWidth, halfHeight]);
                drawContainedImage(pair, b, [lr ? halfWidth : 0, lr ? 0 : halfHeight, halfWidth, halfHeight]);
                pair.fillStyle = "#fff";
                if (lr) pair.fillRect(halfWidth - 1, 0, 2, height);
                else pair.fillRect(0, halfHeight - 1, width, 2);
                this.pairMode = mode;
                this.pairA = a;
                this.pairB = b;
            }
            ctx.drawImage(canvas, x, y, w, h);
            return;
        }
        drawContainedImage(ctx, b, baseRect);
        if (mode === "difference") {
            // Display-space RGB absolute difference, amplified for low-contrast changes.
            ctx.save();
            ctx.globalCompositeOperation = "difference";
            drawContainedImage(ctx, a, baseRect);
            ctx.restore();
            ctx.save();
            ctx.globalCompositeOperation = "color-dodge";
            ctx.fillStyle = "rgb(192,192,192)";
            ctx.fillRect(x,y,w,h);
            ctx.restore();
            return;
        }
        const tb = mode === "tb";
        const ratio = clamp((this.node._no8dSplit ?? 50)/100, 0, 1);
        const splitX = x + w * ratio;
        const splitY = y + h * ratio;
        ctx.save();
        ctx.beginPath();
        ctx.rect(x,y,tb ? w : w*ratio,tb ? h*ratio : h);
        ctx.clip();
        drawContainedImage(ctx, a, baseRect);
        ctx.restore();
        ctx.strokeStyle = "rgba(255,255,255,0.6)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tb ? x : splitX, tb ? splitY : y);
        ctx.lineTo(tb ? x+w : splitX, tb ? splitY : y+h);
        ctx.stroke();
    }

    nodePosFromEventPos(pos) {
        if (!Array.isArray(pos)) return pos;
        if (pointInRect(pos, this.rect)) return pos;
        return [pos[0] + this.rect[0], pos[1] + this.rect[1]];
    }

    mouse(event, pos) {
        if (canvasPanActive()) {
            stopSplitDrag(this.node);
            return false;
        }
        const nodePos = this.renderCanvas && this.renderCanvas !== app.canvas?.canvas
            ? legacyCanvasPosition(this.renderCanvas, event, pos) : this.nodePosFromEventPos(pos);
        const type = String(event?.type || "");
        if (type.includes("contextmenu") || (type.includes("down") && event.button !== 0)) {
            if (type.includes("contextmenu") || isSecondaryClick(event)) {
                selectNativeImageAt(this.node, nodePos);
            }
            return false;
        }
        if (type.includes("down") && event.button === 0 && pointInRect(nodePos, this.pageRect)) {
            const total = listLength(this.node);
            if (total > 1) {
                applyListIndex(this.node, ((Number(this.node._no8dABListIndex) || 0) + 1) % total);
                persistPreviewRefs(this.node);
                refreshPreview(this.node);
                return true;
            }
        }
        if (type.includes("up") || type.includes("cancel")) {
            return stopSplitDrag(this.node);
        }
        if (!pointInRect(nodePos, this.rect)) {
            if (type.includes("move")) return continueSplitDrag(this.node, event, nodePos);
            return Boolean(this.dragging);
        }
        if (type.includes("down") && event.button === 0) {
            return startSplitDrag(this.node, event, nodePos);
        }
        if (type.includes("move")) {
            return continueSplitDrag(this.node, event, nodePos);
        }
        return Boolean(this.dragging);
    }

    draw(ctx, node, width, y, height) {
        width = prepareLegacyCanvas(ctx, width, height || MIN_HEIGHT, this);
        if (this.renderCanvas) {
            this.renderCanvas.addEventListener("pointerdown", this.forwardCanvasPan, true);
            this.renderCanvas.addEventListener("pointermove", this.forwardCanvasPan, true);
        }
        if (globalThis.LiteGraph?.vueNodesMode) height = this.renderHeight || height;
        const vueMode = Boolean(globalThis.LiteGraph?.vueNodesMode);
        const fullWidth = vueMode ? width : (node.size?.[0] || width);
        const fullHeight = vueMode ? y + (height || MIN_HEIGHT) : (node.size?.[1] || MIN_HEIGHT);
        const rect = [
            EDGE_PAD,
            y + EDGE_PAD,
            Math.max(1, fullWidth - EDGE_PAD * 2),
            Math.max(1, fullHeight - y - EDGE_PAD * 2),
        ];
        this.rect = rect;
        this.imageRect = null;

        ctx.save();
        ctx.fillStyle = "#101010";
        ctx.fillRect(rect[0], rect[1], rect[2], rect[3]);

        const images = node._no8dABImages || {};
        const aEntry = images.a;
        const bEntry = images.b;
        const a = aEntry?.img;
        const b = bEntry?.img;
        const hasA = previewReady(a);
        const hasB = previewReady(b);

        if (!hasA && !hasB) {
            ctx.fillStyle = "#ddd";
            ctx.font = "12px sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(t("abNoComparableImage"), rect[0] + rect[2] / 2, rect[1] + rect[3] / 2);
            ctx.restore();
            return;
        }

        const imageAreaHeight = Math.max(1, rect[3] - FOOTER_HEIGHT);
        const imageAreaRect = [rect[0], rect[1], rect[2], imageAreaHeight];
        const footerRect = [rect[0], rect[1] + imageAreaHeight, rect[2], FOOTER_HEIGHT];
        const mode = currentMode(node);
        const reference = !hasB || (hasA && mode === "hold" && this.dragging) ? a : b;
        const baseRect = mode.startsWith("pair") ? imageAreaRect : fitRect(reference, imageAreaRect) || imageAreaRect;
        this.imageRect = baseRect;
        this.drawComparison(ctx, baseRect, a, b, hasA, hasB);
        ctx.strokeStyle = "rgba(255,255,255,0.12)";
        ctx.beginPath();
        ctx.moveTo(footerRect[0], footerRect[1] + 0.5);
        ctx.lineTo(footerRect[0] + footerRect[2], footerRect[1] + 0.5);
        ctx.stroke();
        const total = listLength(node);
        ctx.font = "12px sans-serif";
        const pageLabel = total > 1 ? `${(Number(node._no8dABListIndex) || 0) + 1}/${total}` : "";
        const pageBadgeWidth = pageLabel ? ctx.measureText(pageLabel).width + 14 : 0;
        const centerReserve = pageBadgeWidth ? pageBadgeWidth + BADGE_GAP * 2 : BADGE_GAP;
        const splitFooterSpace = (hasA && hasB) || pageBadgeWidth > 0;
        const dimensionBadgeMaxWidth = splitFooterSpace
            ? Math.max(1, (footerRect[2] - BADGE_INSET * 2 - centerReserve) / 2)
            : Math.max(1, footerRect[2] - BADGE_INSET * 2 - centerReserve);
        if (hasA) drawDimensionBadge(ctx, aEntry, "A", footerRect, "left", dimensionBadgeMaxWidth);
        if (hasB) drawDimensionBadge(ctx, bEntry, "B", footerRect, "right", dimensionBadgeMaxWidth);
        if (total > 1) {
            const labelWidth = pageBadgeWidth;
            const labelHeight = BADGE_HEIGHT;
            const x = footerRect[0] + (footerRect[2] - labelWidth) / 2;
            const yPos = footerRect[1] + (footerRect[3] - labelHeight) / 2;
            this.pageRect = [x, yPos, labelWidth, labelHeight];
            ctx.fillStyle = "rgba(0,0,0,0.6)";
            ctx.beginPath();
            ctx.roundRect?.(x, yPos, labelWidth, labelHeight, 5);
            if (!ctx.roundRect) ctx.rect(x, yPos, labelWidth, labelHeight);
            ctx.fill();
            ctx.fillStyle = "#fff";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(pageLabel, x + labelWidth / 2, yPos + labelHeight / 2);
        } else {
            this.pageRect = null;
        }
        ctx.restore();
    }
}

function installWidget(node) {
    if (node._no8dCompareWidget || typeof node.addCustomWidget !== "function") return;
    const zh = /^zh/i.test(app.ui?.settings?.getSettingValue?.("Comfy.Locale") || globalThis.navigator?.language || "");
    const names = zh ? modeNamesZh : modeNames;
    if (node.addWidget) {
        const combo = node.addWidget("combo", "no8d_compare_mode", names[2], value => {
            const id = compareModes[names.indexOf(value)];
            if (!id) return;
            stopSplitDrag(node);
            (node.properties ||= {}).no8d_ab_mode = id;
            refreshPreview(node);
        }, { values: names, serialize: false });
        combo.label = zh ? "对比方式" : "Comparison mode";
        combo.serialize = false;
        Object.defineProperty(combo, "value", {configurable:true,
            get: () => names[compareModes.indexOf(currentMode(node))],
            set: value => { const id = compareModes[names.indexOf(value)]; if (id) (node.properties ||= {}).no8d_ab_mode = id; }});
    }
    node._no8dSplit = node._no8dSplit ?? 50;
    node._no8dCompareWidget = node.addCustomWidget(new NO8DCompareWidget(node));
    node.size = node.size || [MIN_WIDTH, MIN_HEIGHT];
    node.size[0] = Math.max(node.size[0] || MIN_WIDTH, MIN_WIDTH);
    node.size[1] = Math.max(node.size[1] || MIN_HEIGHT, MIN_HEIGHT);
}

function syncWidgetLabels(node) {
    const autoOutput = (node.widgets || []).find((widget) => widget?.name === "auto_output");
    if (!autoOutput) return;
    const label = t("abAutoOutput");
    autoOutput.label = label;
    autoOutput.options = autoOutput.options || {};
    autoOutput.options.label = label;
}

function orderWidgets(node) {
    if (!Array.isArray(node.widgets)) return;
    const previewIndex = node.widgets.findIndex((widget) => widget === node._no8dCompareWidget);
    const autoOutputIndex = node.widgets.findIndex((widget) => widget?.name === "auto_output");
    if (previewIndex < 0 || autoOutputIndex < 0 || autoOutputIndex < previewIndex) return;
    const [autoOutput] = node.widgets.splice(autoOutputIndex, 1);
    node.widgets.splice(previewIndex, 0, autoOutput);
}

function removeLegacyDomWidgets(node) {
    if (!node) return;
    if (node._no8dCompareEls?.root) {
        node._no8dCompareEls.root.remove?.();
        node._no8dCompareEls = null;
    }
    if (!Array.isArray(node.widgets)) return;
    if (!node.widgets.some((widget) => widget?.name === "no8d_compare_slider")) return;
    node.widgets = node.widgets.filter((widget) => {
        if (widget?.name !== "no8d_compare_slider") return true;
        widget.element?.remove?.();
        widget.inputEl?.remove?.();
        widget.domElement?.remove?.();
        return false;
    });
}

function activateNode(node, restore = true) {
    if (!isTargetNode(node)) return;
    if (node.properties) delete node.properties.no8d_ab_previous_single;
    suppressNativePreviewWidget(node);
    removeLegacyDomWidgets(node);
    syncWidgetLabels(node);
    installWidget(node);
    orderWidgets(node);
    if (restore) restorePreviewRefs(node);
    syncNativeImageState(node);
}

function disposeNode(node) {
    if (!node) return;
    const widget = node._no8dCompareWidget;
    if (widget) { stopSplitDrag(node); stopCanvasPanTracking(widget); }
    widget?.renderCanvas?.removeEventListener("pointerdown", widget.forwardCanvasPan, true);
    widget?.renderCanvas?.removeEventListener("pointermove", widget.forwardCanvasPan, true);
    releaseLegacyCanvas(node._no8dCompareWidget);
    const images = node._no8dABImages || {};
    for (const entry of new Set([images.a, images.b].filter(Boolean))) {
        releaseUniqueEntry(entry);
    }
    removeLegacyDomWidgets(node);
    clearNativeImageState(node);
    node._no8dABImages = {};
    node._no8dABRefLists = {};
    node._no8dABPreviousSingleRef = null;
    node._no8dABDragging = false;
    node._no8dCompareWidget = null;
}

app.registerExtension({
    name: "NO8D.Control.ABPreview",
    onNodeOutputsUpdated(outputs) {
        for (const [id, output] of Object.entries(outputs || {})) {
            const node = nodeFromOutputId(id);
            if (!isTargetNode(node)) continue;
            activateNode(node, false);
            receivePreviewRefs(node, output);
        }
    },
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (nodeData.name !== NODE_NAME) return;
        const onCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            onCreated?.apply(this, arguments);
            activateNode(this);
        };
        const onConfigure = nodeType.prototype.onConfigure;
        nodeType.prototype.onConfigure = function () {
            onConfigure?.apply(this, arguments);
            setTimeout(() => activateNode(this), 0);
        };
        const onRemoved = nodeType.prototype.onRemoved;
        nodeType.prototype.onRemoved = function () {
            disposeNode(this);
            onRemoved?.apply(this, arguments);
        };
        const onResize = nodeType.prototype.onResize;
        nodeType.prototype.onResize = function () {
            removeLegacyDomWidgets(this);
            onResize?.apply(this, arguments);
            refreshPreview(this);
        };
        const onDrawBackground = nodeType.prototype.onDrawBackground;
        nodeType.prototype.onDrawBackground = function () {
            const imgs = this.imgs;
            const images = this.images;
            this.imgs = undefined;
            this.images = undefined;
            try {
                return onDrawBackground?.apply(this, arguments);
            } finally {
                this.imgs = imgs;
                this.images = images;
            }
        };
        const onMouseDown = nodeType.prototype.onMouseDown;
        nodeType.prototype.onMouseDown = function (event, pos) {
            const selectContextImage = isTargetNode(this) && isSecondaryClick(event);
            if (selectContextImage) selectNativeImageAt(this, pos);
            if (isTargetNode(this) && startSplitDrag(this, event, pos)) return true;
            const result = onMouseDown?.apply(this, arguments);
            if (selectContextImage) selectNativeImageAt(this, pos);
            return result;
        };
        const onMouseMove = nodeType.prototype.onMouseMove;
        nodeType.prototype.onMouseMove = function (event, pos) {
            if (isTargetNode(this) && continueSplitDrag(this, event, pos)) return true;
            return onMouseMove?.apply(this, arguments);
        };
        const onMouseUp = nodeType.prototype.onMouseUp;
        nodeType.prototype.onMouseUp = function () {
            if (isTargetNode(this) && stopSplitDrag(this)) return true;
            return onMouseUp?.apply(this, arguments);
        };
        const getExtraMenuOptions = nodeType.prototype.getExtraMenuOptions;
        nodeType.prototype.getExtraMenuOptions = function (canvas, options) {
            if (isTargetNode(this)) selectNativeImageUnderPointer(this, canvas);
            const result = getExtraMenuOptions?.apply(this, arguments);
            const widget = this._no8dCompareWidget;
            if (widget?.canExportComparison()) {
                const openImage = options?.find(option => option?.content === "Open Image" || option?.content === "打开图像");
                if (openImage) openImage.callback = async () => {
                    const image = await widget.storeComposite("temp");
                    if (image) {
                        const { name, subfolder, type } = image;
                        window.open(makeViewUrl({ filename: name, subfolder, type }), "_blank", "noopener,noreferrer");
                    }
                };
                const copyImage = options?.find(option => option?.content === "Copy Image" || option?.content === "复制图像");
                if (copyImage) copyImage.callback = () => navigator.clipboard.write([
                    new ClipboardItem({ "image/png": widget.compositePng() }),
                ]);
                const saveImage = options?.find(option => option?.content === "Save Image" || option?.content === "保存图像");
                if (saveImage) saveImage.callback = () => widget.storeComposite("output");
            }
            return result;
        };
        const onExecuted = nodeType.prototype.onExecuted;
        nodeType.prototype.onExecuted = function (message) {
            removeLegacyDomWidgets(this);
            if (!isTargetNode(this)) onExecuted?.apply(this, arguments);
            activateNode(this, false);
            receivePreviewRefs(this, message);
        };
    },
    async nodeCreated(node) {
        activateNode(node);
    },
});
