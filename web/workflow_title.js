import { app } from "../../scripts/app.js";
import { no8dLocale } from "./no8d_i18n.js";

const TYPE = "NO8DWorkflowTitle";
const TITLE = "NO8D-title / NO8D-标题";
const CONFIG = "no8d_workflow_title";
const FONTS = new Map([
    ["system", "system-ui, sans-serif"],
    ["sans", "Arial, sans-serif"],
    ["serif", "Georgia, serif"],
    ["mono", '"Cascadia Mono", Consolas, monospace'],
]);
const WEIGHTS = ["400", "600", "700"];
const DEFAULTS = {
    link: "",
    color: "#ffb544",
    size: 36,
    font: "system",
    weight: "600",
    italic: false,
};
const WORDS = {
    en: ["Edit title", "Title", "Hyperlink", "Color", "Title size", "Save", "Cancel", "Use a full http:// or https:// link."],
    zh: ["编辑标题", "标题内容", "超链接", "颜色", "字号", "保存", "取消", "请输入以 http:// 或 https:// 开头的完整网页地址。"],
};
const words = () => WORDS[no8dLocale()] || WORDS.en;
const typographyWords = {
    en: ["Font", "Weight", "Italic", ["System", "Sans-serif", "Serif", "Monospace"], ["Regular", "Semibold", "Bold"]],
    zh: ["字体", "字重", "斜体", ["系统默认", "无衬线", "衬线", "等宽"], ["常规", "半粗体", "粗体"]],
};

function safeLink(raw) {
    if (typeof raw !== "string" || !/^https?:\/\//i.test(raw.trim())) return "";
    try {
        const url = new URL(raw.trim());
        return url.hostname && !url.username && !url.password ? url.href : "";
    } catch {
        return "";
    }
}

function format(values) {
    const size = Number(values.size);
    return {
        link: safeLink(values.link),
        color: /^#[0-9a-f]{6}$/i.test(values.color || "") ? values.color : DEFAULTS.color,
        size: Number.isFinite(size) && size > 0 ? Math.max(10, Math.round(size)) : DEFAULTS.size,
        font: FONTS.has(values.font) ? values.font : DEFAULTS.font,
        weight: WEIGHTS.includes(values.weight) ? values.weight : DEFAULTS.weight,
        italic: values.italic === true,
    };
}

function el(tag, options = {}) {
    return Object.assign(document.createElement(tag), options);
}

function style(element, properties) {
    Object.assign(element.style, properties);
    return element;
}

function runsOf(value) {
    if (Array.isArray(value?.runs)) {
        return value.runs.filter(r => typeof r?.text === "string" && r.text).map(r => ({ text: r.text, ...format(r) }));
    }
    const base = format(value || {});
    const runs = [];
    if (typeof value?.brand === "string" && value.brand) {
        runs.push({ ...base, text: value.brand + "\n", size: Math.round(base.size * .66), weight: "400", link: "" });
    }
    runs.push({ ...base, text: typeof value?.heading === "string" ? value.heading : "Workflow Title" });
    return runs;
}

function render(root, runs, preview = false) {
    root.replaceChildren();
    for (const run of runs) {
        const item = el(run.link && !preview ? "a" : "span", { textContent: run.text });
        style(item, {
            color: run.color, fontSize: run.size + "px", fontFamily: FONTS.get(run.font),
            fontWeight: run.weight, fontStyle: run.italic ? "italic" : "normal",
            // Some fonts map 600 and 700 to the same face.
            webkitTextStrokeWidth: run.weight === "700" ? "0.025em" : "0",
            textDecoration: run.link ? "underline" : "none",
        });
        if (run.link && !preview) {
            Object.assign(item, { href: run.link, title: run.link, target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" });
            item.addEventListener("click", event => {
                if (event.detail === 0 || event.ctrlKey || event.metaKey) return;
                event.preventDefault();
                if (event.detail === 1) root.linkTimer = setTimeout(() => item.click(), 400);
            });
        }
        root.append(item);
    }
}

function compact(text, styles) {
    const runs = [];
    for (let i = 0; i < text.length; i++) {
        const last = runs.at(-1);
        if (last && Object.keys(DEFAULTS).every(key => last[key] === styles[i][key])) last.text += text[i];
        else runs.push({ ...styles[i], text: text[i] });
    }
    return runs;
}

function stop(event) { event.stopPropagation(); }

function mixedTitleStyle(styles, start, end) {
    const selected = styles.slice(start, end);
    return {
        size: selected.some(style => style.size !== selected[0].size),
        color: selected.some(style => style.color !== selected[0].color),
    };
}

function editTitle(node) {
    if (node._no8dTitleDialog?.open) return;
    const [edit, label, url, color, size, save, cancel, invalid] = words();
    const runs = runsOf(node.properties[CONFIG]);
    let text = runs.map(run => run.text).join("");
    let styles = runs.flatMap(({ text, ...format }) => Array(text.length).fill(format));
    const value = styles[0] || DEFAULTS;
    const dialog = style(el("dialog"), {
        position: "fixed", inset: "0", margin: "auto", boxSizing: "border-box",
        width: "min(700px, 94vw)", maxHeight: "94vh", overflow: "auto",
        padding: "20px", color: "#eaeaea", background: "#23252b", border: "1px solid #545860", borderRadius: "10px",
    });
    dialog.setAttribute("aria-label", edit);
    const form = style(el("form"), { display: "grid", gap: "12px", font: "14px system-ui, sans-serif" });
    const heading = el("strong", { textContent: edit });
    const viewport = style(el("div"), {
        background: "#141518", padding: "14px", minWidth: "0", minHeight: "140px",
        borderRadius: "6px", overflow: "auto", cursor: "text",
    });
    const input = style(el("div", { contentEditable: "plaintext-only", className: "no8d-title-editor" }), {
        width: "max-content", whiteSpace: "pre", lineHeight: "1.25",
        userSelect: "text", fontSize: "36px", color: DEFAULTS.color,
    });
    viewport.append(input);
    viewport.addEventListener("click", event => {
        if (event.target === viewport) input.focus();
    });
    const fit = () => {
        const width = viewport.clientWidth - 28;
        if (width <= 0) return;
        input.style.zoom = Math.min(1, width / Math.max(1, input.scrollWidth), window.innerHeight * .45 / Math.max(1, input.scrollHeight));
    };
    const observer = new ResizeObserver(fit);
    input.setAttribute("role", "textbox");
    input.setAttribute("aria-multiline", "true");
    input.setAttribute("aria-label", label);
    const toolbar = style(el("div"), { display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "end" });
    form.append(heading, viewport, toolbar);
    render(input, runs, true);
    const field = (label, type, val, attrs = {}, options = []) => {
        const wrapper = style(el("label", { textContent: label }), { display: "grid", gap: "4px" });
        const input = type === "select" ? el("select") : el("input", { type, ...attrs });
        for (const [value, textContent] of options) input.append(el("option", { value, textContent }));
        input.value = val;
        style(input, { padding: type === "color" ? "0" : "6px", minHeight: "28px", borderRadius: "4px", color: "#eee", background: "#15171a", border: "1px solid #545860" });
        wrapper.append(input);
        wrapper.style.flex = type === "text" ? "0 0 100%" : "1 1 auto";
        input.style.width = "100%";
        toolbar.append(wrapper);
        return input;
    };
    const [font, weight, italic, fontLabels, weightLabels] = typographyWords[no8dLocale()] || typographyWords.en;
    const fontInput = field(font, "select", value.font, {}, [...FONTS.keys()].map((key, index) => [key, fontLabels[index]]));
    const weightKey = run => run.weight + (run.italic ? "i" : "");
    const weightOptions = WEIGHTS.map((key, index) => [key, weightLabels[index]]);
    const italicOptions = weightOptions.map(([key, name]) => [key + "i", key === "400" ? italic : name + " " + italic]);
    const weightInput = field(weight, "select", weightKey(value), {}, [...weightOptions, ...italicOptions]);
    const sizeInput = field(size, "number", String(value.size), { min: "10", step: "1", required: true });
    const colorInput = field(color, "color", value.color);
    const colorLabel = colorInput.parentElement.firstChild;
    const linkInput = field(url, "text", value.link, { maxLength: 2000, placeholder: "https://", inputMode: "url" });
    const buttons = style(el("div"), { display: "flex", gap: "8px", justifyContent: "flex-end" });
    const cancelButton = el("button", { type: "button", textContent: cancel });
    const saveButton = el("button", { type: "submit", textContent: save });
    cancelButton.addEventListener("click", () => dialog.close());
    const zh = no8dLocale() === "zh";
    const mixed = zh ? "混合" : "Mixed";
    const unify = el("button", {
        type: "button", hidden: true, textContent: zh ? "统一字号和颜色" : "Match size and color",
        title: zh ? "使用选区首字的字号和颜色" : "Use the first character’s size and color",
    });
    unify.style.marginRight = "auto";
    buttons.append(unify, cancelButton, saveButton);
    form.append(buttons);
    dialog.append(form);
    for (const event of ["keydown", "keyup", "pointerdown", "pointerup", "click", "wheel"]) dialog.addEventListener(event, stop);
    const controls = { color: colorInput, size: sizeInput, font: fontInput, weight: weightInput, link: linkInput };
    let start = 0;
    let end = 0;
    function updateMixed() {
        const state = mixedTitleStyle(styles, start, end);
        unify.hidden = !state.size && !state.color;
        sizeInput.required = !state.size;
        sizeInput.placeholder = state.size ? mixed : "";
        if (state.size) sizeInput.value = "";
        colorInput.style.opacity = state.color ? ".45" : "1";
        colorInput.title = state.color ? mixed : color;
        colorLabel.textContent = state.color ? color + " · " + mixed : color;
    }
    const syncControls = () => {
        if (document.activeElement !== input) return;
        const selection = document.getSelection();
        if (!selection.rangeCount || !input.contains(selection.anchorNode) || !input.contains(selection.focusNode)) return;
        const range = selection.getRangeAt(0);
        const prefix = range.cloneRange();
        prefix.selectNodeContents(input);
        prefix.setEnd(range.startContainer, range.startOffset);
        start = prefix.toString().length;
        end = start + range.toString().length;
        CSS.highlights.delete("no8d-title-selection");
        const current = styles[start] || styles.at(-1) || value;
        for (const [key, control] of Object.entries(controls)) {
            control.value = key === "weight" ? weightKey(current) : current[key];
        }
        updateMixed();
        linkInput.setCustomValidity("");
    };
    document.addEventListener("selectionchange", syncControls);
    input.addEventListener("pointerup", syncControls);
    input.addEventListener("keyup", syncControls);
    toolbar.addEventListener("pointerdown", syncControls);
    function selectedRange() {
        const range = document.createRange();
        let offset = 0;
        const walker = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
            const node = walker.currentNode;
            const limit = offset + node.length;
            if (start >= offset && start <= limit) range.setStart(node, start - offset);
            if (end <= limit) {
                range.setEnd(node, end - offset);
                return range;
            }
            offset = limit;
        }
        range.selectNodeContents(input);
        range.collapse(false);
        return range;
    }
    function highlight() {
        if (start !== end) CSS.highlights.set("no8d-title-selection", new Highlight(selectedRange()));
    }
    input.addEventListener("blur", highlight);
    let mouseFocus = false;
    input.addEventListener("pointerdown", () => { mouseFocus = true; });
    input.addEventListener("pointerup", () => { mouseFocus = false; });
    input.addEventListener("pointercancel", () => { mouseFocus = false; });
    input.addEventListener("focus", () => {
        CSS.highlights.delete("no8d-title-selection");
        if (mouseFocus) return;
        const selection = document.getSelection();
        selection.removeAllRanges();
        selection.addRange(selectedRange());
    });
    let replaced = null;
    input.addEventListener("beforeinput", () => {
        syncControls();
        replaced = start < end ? { start, end } : null;
    });
    input.addEventListener("input", () => {
        const next = input.textContent;
        const caret = document.getSelection().getRangeAt(0).cloneRange();
        caret.selectNodeContents(input);
        caret.setEnd(document.getSelection().focusNode, document.getSelection().focusOffset);
        const position = caret.toString().length;
        let start = 0;
        while (start < position && start < text.length && text[start] === next[start]) start++;
        let end = text.length;
        let tail = next.length;
        while (end > start && tail > start && text[end - 1] === next[tail - 1]) { end--; tail--; }
        if (replaced && next.slice(0, replaced.start) === text.slice(0, replaced.start)
            && next.slice(position) === text.slice(replaced.end) && position >= replaced.start) {
            start = replaced.start;
            end = replaced.end;
            tail = position;
        }
        replaced = null;
        const inherited = styles[start] || styles[start - 1] || value;
        styles = styles.slice(0, start).concat(Array(tail - start).fill(inherited), styles.slice(end));
        text = next;
        syncControls();
    });
    function applyFormat(change) {
        const from = start === end ? 0 : start;
        const to = start === end ? text.length : end;
        for (let i = from; i < to; i++) styles[i] = format({ ...styles[i], ...change });
        render(input, compact(text, styles), true);
        updateMixed();
        highlight();
    }
    unify.addEventListener("click", () => {
        const { size, color } = styles[start];
        sizeInput.value = String(size);
        colorInput.value = color;
        applyFormat({ size, color });
    });
    for (const [key, control] of Object.entries(controls)) {
        control.addEventListener("input", () => {
            if (key === "link") linkInput.setCustomValidity("");
            if (key === "size" && (!control.value || !control.validity.valid)) return;
            const change = key === "weight"
                ? { weight: control.value.slice(0, 3), italic: control.value.endsWith("i") }
                : { [key]: control.value };
            applyFormat(change);
        });
    }
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (linkInput.value.trim() && !safeLink(linkInput.value)) {
            linkInput.setCustomValidity(invalid);
            linkInput.reportValidity();
            return;
        }
        node.graph?.beforeChange?.(node);
        node.properties[CONFIG] = { runs: compact(text, styles) };
        node.refreshTitle();
        const min = node.titleMinHeight();
        if (node.size[1] < min) node.setSize([node.size[0], min]);
        node.graph?.afterChange?.(node);
        node.setDirtyCanvas?.(true, true);
        dialog.close();
    });
    dialog.addEventListener("close", () => {
        observer.disconnect();
        window.removeEventListener("resize", fit);
        document.removeEventListener("selectionchange", syncControls);
        CSS.highlights.delete("no8d-title-selection");
        dialog.remove();
        node._no8dTitleDialog = null;
    }, { once: true });
    document.body.append(dialog);
    node._no8dTitleDialog = dialog;
    dialog.showModal();
    observer.observe(viewport);
    observer.observe(input);
    window.addEventListener("resize", fit);
    fit();
    input.focus();
}

function registerTitleNode(liteGraph, BaseNode) {
    if (!liteGraph?.registerNodeType || !BaseNode || liteGraph.registered_node_types?.[TYPE]) return;
    document.head.append(el("style", { textContent: `
        .no8d-title-editor::selection, ::highlight(no8d-title-selection) { background-color: #448aff80; color: inherit; }
        [data-node-id]:has(.no8d-title) .lg-node-header { opacity: 0; cursor: grab; }
        [data-node-id]:has(.no8d-title) [data-testid="node-badges"] { display: none; }
    ` }));
    class NO8DWorkflowTitle extends BaseNode {
        static title = TITLE;
        static collapsable = false;

        constructor() {
            super(NO8DWorkflowTitle.title);
            this.isVirtualNode = true;
            this.properties ||= {};
            this.properties[CONFIG] = { ...DEFAULTS };
            this.serialize_widgets = false;
            this.color = "transparent";
            this.bgcolor = "transparent";
            const root = style(el("div"), { width: "100%", height: "100%", boxSizing: "border-box", position: "relative", padding: "6px 10px", background: "transparent", font: "14px system-ui, sans-serif", cursor: "text", userSelect: "none", overflow: "hidden" });
            root.className = "no8d-title";
            style(root, { whiteSpace: "pre-wrap", overflowWrap: "anywhere", lineHeight: "1.25" });
            root.addEventListener("dblclick", event => {
                event.stopPropagation();
                clearTimeout(root.linkTimer);
                editTitle(this);
            });
            this._no8dTitleView = root;
            const widget = this.addDOMWidget("no8d_title_view", "no8d_title", root, { serialize: false, hideOnZoom: false });
            widget.serialize = false;
            widget.computeLayoutSize = () => ({ minWidth: 220, minHeight: this.titleMinHeight(), maxWidth: 1000000, maxHeight: 1000000 });
            this.setSize([650, 115]);
            this.refreshTitle();
        }

        titleMinHeight() {
            const lines = [0];
            for (const run of runsOf(this.properties[CONFIG])) {
                run.text.split("\n").forEach((part, index) => {
                    if (index) lines.push(0);
                    if (part) lines[lines.length - 1] = Math.max(lines.at(-1), run.size);
                });
            }
            return Math.ceil(lines.reduce((sum, size) => sum + Math.max(size, 14) * 1.25, 22));
        }

        onConfigure() {
            this.refreshTitle();
        }

        onRemoved() {
            clearTimeout(this._no8dTitleView.linkTimer);
            this._no8dTitleDialog?.close();
        }

        refreshTitle() {
            render(this._no8dTitleView, runsOf(this.properties[CONFIG]));
        }

        getExtraMenuOptions(_canvas, options) {
            options.unshift({ content: words()[0], callback: () => editTitle(this) });
        }
    }
    liteGraph.registerNodeType(TYPE, NO8DWorkflowTitle);
    NO8DWorkflowTitle.category = "NO8D-control";
}

app.registerExtension({
    name: "NO8D.Control.WorkflowTitle",
    registerCustomNodes() {
        registerTitleNode(globalThis.LiteGraph, globalThis.LGraphNode || globalThis.LiteGraph?.LGraphNode);
    },
    beforeRegisterVueAppNodeDefs(defs) {
        const def = defs.find((node) => node.name === TYPE);
        if (def) def.display_name = TITLE;
    },
});
