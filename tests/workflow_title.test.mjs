import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../web/workflow_title.js", import.meta.url), "utf8")
    .replace(/^import .*;\r?\n/gm, "");

function fixture() {
    class Element {
        constructor(tag) { this.tag = tag; this.style = {}; this.items = []; this.attributes = {}; this.events = {}; }
        set textContent(value) { this.text = value; this.items = []; }
        get textContent() { return this.text; }
        setAttribute(k, v) { this.attributes[k] = v; }
        removeAttribute(k) { delete this[k]; }
        append(...items) {
            for (const item of items) item.parentElement = this;
            this.items.push(...items);
        }
        get firstChild() { return { textContent: this.text }; }
        replaceChildren(...items) { this.items = items; }
        addEventListener(k, fn) { (this.events[k] ||= []).push(fn); }
        fire(k) { for (const fn of this.events[k] || []) fn({ preventDefault() {}, stopPropagation() {} }); }
        showModal() { this.open = true; }
        close() { this.open = false; this.fire("close"); }
        remove() { this.removed = true; }
        focus() { this.focused = true; }
        setCustomValidity(value) { this.validityError = value; }
        reportValidity() { this.checkedValidity = true; }
    }
    const context = vm.createContext({
        app: { registerExtension(extension) { this.extension = extension; } },
        no8dLocale: () => "zh",
        URL, clearTimeout, CSS: { highlights: new Map() },
        window: { innerHeight: 800, addEventListener() {}, removeEventListener() {} },
        ResizeObserver: class {
            constructor(callback) { this.callback = callback; }
            observe(element) { element.resize = this.callback; }
            disconnect() {}
        },
        document: { addEventListener() {}, removeEventListener() {}, createElement: (tag) => new Element(tag), head: new Element("head"), body: new Element("body") },
        LGraphNode: class {
            addDOMWidget(name, type, root, options) { return (this.domWidget = { name, type, root, options }); }
            setSize(size) { this.size = size; }
        },
        LiteGraph: {
            NO_TITLE: 1, registered_node_types: {},
            registerNodeType(type, klass) { this.registered_node_types[type] = klass; },
        }
    });
    vm.runInContext(source, context);
    context.app.extension.registerCustomNodes();
    return { context, node: new context.LiteGraph.registered_node_types.NO8DWorkflowTitle() };
}

test("title keeps the native drag header and is excluded from execution", () => {
    const { node } = fixture();
    assert.equal(node.isVirtualNode, true);
    assert.notEqual(node.constructor.title_mode, 1);
    node._no8dTitleView.fire("dblclick");
    assert.equal(node._no8dTitleDialog.open, true);
    assert.equal(node.bgcolor, "transparent");
    assert.equal(node.domWidget.options.serialize, false);
    assert.equal(node.domWidget.options.hideOnZoom, false);
    assert.equal(node._no8dTitleView.items.length, 1);
    assert.equal(node._no8dTitleView.items[0].textContent, "Workflow Title");
});

test("Vue search indexes the bilingual title under the original workflow type", () => {
    const { context, node } = fixture();
    const title = { name: "NO8DWorkflowTitle", display_name: "NO8DWorkflowTitle" };
    const other = { name: "Other", display_name: "Other node" };
    context.app.extension.beforeRegisterVueAppNodeDefs([title, other]);
    assert.equal(title.display_name, "NO8D-title / NO8D-标题");
    assert.equal(title.display_name, node.constructor.title);
    assert.equal(title.name, "NO8DWorkflowTitle");
    assert.equal(other.display_name, "Other node");
});

test("workflow properties restore a safe clickable heading and optional brand", () => {
    const { node } = fixture();
    const title = { brand: "", heading: "H3I | Tile restoration", link: "https://example.org/demo", size: 48, color: "#ffd930", font: "serif", weight: "700", italic: true };
    node.properties = JSON.parse(JSON.stringify({ no8d_workflow_title: title }));
    node.onConfigure();
    const [link] = node._no8dTitleView.items;
    assert.equal(link.href, title.link);
    assert.equal(link.target, "_blank");
    assert.match(link.rel, /noopener/);
    assert.equal(link.style.fontSize, "48px");
    assert.equal(link.style.fontFamily, "Georgia, serif");
    assert.equal(link.style.fontStyle, "italic");
});

test("unsafe links and markup remain literal", () => {
    const { node } = fixture();
    for (const link of ["javascript:alert(1)", "data:text/html,hello", "file:///secret", "//example.org", "https://name:password@example.org"]) {
        node.properties.no8d_workflow_title = { runs: [{ text: "<img src=x>", link, color: "url(...) ", size: 1000 }] };
        node.onConfigure();
        const [item] = node._no8dTitleView.items;
        assert.equal(item.tag, "span");
        assert.equal(item.textContent, "<img src=x>");
        assert.equal(item.style.color, "#ffb544");
        assert.equal(item.style.fontSize, "1000px");
    }
});

test("mixed size and color are detected only inside the selected line", () => {
    const { context } = fixture();
    const green = { size: 180, color: "#99ff00" };
    const white = { size: 90, color: "#ffffff" };
    const styles = [white, green, white, white];
    const mixed = context.mixedTitleStyle(styles, 1, 4);
    assert.equal(mixed.size, true);
    assert.equal(mixed.color, true);
    assert.equal(context.mixedTitleStyle(styles, 2, 4).size, false);
    assert.equal(context.mixedTitleStyle(styles, 1, 2).color, false);
});

test("legacy lines merge, styles render inline and persist after reload", () => {
    const { node } = fixture();
    node.properties.no8d_workflow_title = { brand: "Old", heading: "ABC" };
    node.onConfigure();
    node._no8dTitleView.fire("dblclick");
    const form = node._no8dTitleDialog.items[0];
    const [, viewport, toolbar] = form.items;
    const [input] = viewport.items;
    viewport.clientWidth = 628;
    input.scrollWidth = 2400;
    input.scrollHeight = 600;
    input.resize();
    assert.equal(input.style.zoom, 0.25);
    input.scrollWidth = 300;
    input.scrollHeight = 180;
    input.resize();
    assert.equal(input.style.zoom, 1);
    assert.equal(input.contentEditable, "plaintext-only");
    assert.equal(input.items.map(item => item.textContent).join(""), "Old\nABC");
    const [font, weight, size, color, link] = toolbar.items.map(label => label.items[0]);
    assert.equal(font.value, "system");
    weight.value = "600";
    weight.fire("input");
    const semibold = input.items[0].style.webkitTextStrokeWidth;
    weight.value = "700i";
    weight.fire("input");
    assert.notEqual(input.items[0].style.webkitTextStrokeWidth, semibold);
    assert.equal(input.items[0].style.fontStyle, "italic");
    color.value = "#123abc";
    color.fire("input");
    size.validity = { valid: true };
    assert.equal(size.max, undefined);
    for (const pixels of [300, 500]) {
        size.value = String(pixels);
        size.fire("input");
        assert.equal(input.items[0].style.fontSize, pixels + "px");
    }
    assert.equal(input.items.map(item => item.textContent).join(""), "Old\nABC");
    assert.equal(input.items[0].style.color, "#123abc");

    link.value = "javascript:go()";
    link.fire("input");
    form.fire("submit");
    assert.equal(link.checkedValidity, true);
    link.value = "https://example.org/";
    link.fire("input");
    form.fire("submit");
    const restored = fixture().node;
    restored.properties = JSON.parse(JSON.stringify(node.properties));
    restored.onConfigure();
    assert.equal(restored._no8dTitleView.items[0].style.fontSize, "500px");
    assert.equal(restored._no8dTitleView.items[0].href, link.value);
    assert.equal(restored._no8dTitleView.items[0].style.color, color.value);
});
