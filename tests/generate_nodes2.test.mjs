import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourcePath = path.join(root, "web", "generate.js");
const source = fs.readFileSync(sourcePath, "utf8")
    .replace(/^import .*?;\r?\n/gm, "");
const canvasSource = fs.readFileSync(path.join(root, "web", "no8d_canvas.js"), "utf8")
    .replace(/^import .*?;\r?\n/gm, "").replace(/^export /gm, "");

function loadGenerateHelpers(app) {
    const api = app.api ?? { apiURL: (value) => value };
    const registerBypassElement = () => {};
    const factory = new Function(
        "app",
        "api",
        "shouldPassKeyToComfy",
        "no8dLocale",
        "t",
        "refreshBypassElements",
        "registerBypassElement",
        "wrapBypassRefresh",
        "requestAnimationFrame",
        `${canvasSource}\n${source}\nreturn {
            applyGeneratePreview, NO8DGenerateCanvasWidget, hideToolbarWidgets, setCursorDirty, setDirty,
            installLiveSamplerPreview, no8dLiveFrames, queuePublishedGenerateImage,
        };`,
    );
    return factory(
        app,
        api,
        () => false,
        () => "en",
        (value) => value,
        () => {},
        registerBypassElement,
        () => {},
        (callback) => callback(),
    );
}

const drawCalls = [];
const dirtyCalls = [];
const graphCanvasStyle = {
    setProperty: () => {},
    removeProperty: () => {},
};
const node = {
    type: "NO8DGenerate",
    _no8dGenerateCanvas: {
        triggerDraw: () => drawCalls.push("draw"),
        setPreview: async () => {},
    },
};
const unrelatedNode = {
    type: "OtherNode",
    _no8dGenerateCanvas: { triggerDraw: () => drawCalls.push("wrong") },
};
const app = {
    canvas: { canvas: { style: graphCanvasStyle } },
    graph: {
        _nodes: [node, unrelatedNode],
        setDirtyCanvas: (...args) => dirtyCalls.push(args),
    },
    registerExtension: () => {},
};
const helpers = loadGenerateHelpers(app);
const toolbarWidgets = ["steps", "cfg", "sampler_name", "scheduler", "denoise", "mask_feather"]
    .map((name) => ({ name, type: "number", value: 1 }));
helpers.hideToolbarWidgets({ widgets: toolbarWidgets });
assert.ok(toolbarWidgets.every((widget) => widget.type === "hidden" && widget.serialize),
    "toolbar values remain serializable without creating converted-widget input rows");

helpers.setDirty();
assert.deepEqual(drawCalls, ["draw"], "dirty graph refreshes the Nodes2.0 legacy canvas bridge");
assert.deepEqual(dirtyCalls, [[true, true]], "dirty graph keeps the classic canvas invalidation");

helpers.setCursorDirty();
assert.deepEqual(drawCalls, ["draw", "draw"], "cursor refresh redraws the Nodes2.0 legacy canvas bridge");
assert.deepEqual(dirtyCalls, [[true, true], [true, false]], "cursor refresh keeps partial classic invalidation");

await helpers.applyGeneratePreview(node, { images: [{ filename: "generated.png", type: "temp" }] });
assert.deepEqual(
    drawCalls,
    ["draw", "draw", "draw"],
    "async preview completion redraws through triggerDraw",
);

const nestedNode = {
    type: "NO8DGenerate",
    _no8dGenerateCanvas: { triggerDraw: () => drawCalls.push("nested") },
};
app.rootGraph = {
    _nodes: [
        node,
        unrelatedNode,
        { type: "SubgraphNode", subgraph: { _nodes: [nestedNode] } },
    ],
};
helpers.setDirty();
assert.deepEqual(
    drawCalls,
    ["draw", "draw", "draw", "draw", "nested"],
    "root graph dirty refresh reaches nested NO8DGenerate nodes",
);

function makeCanvas(rect) {
    const listeners = new Map();
    const styleValues = {};
    return {
        style: {
            setProperty: (name, value) => { styleValues[name] = value; },
            removeProperty: (name) => { delete styleValues[name]; },
        },
        addEventListener: (name, callback) => listeners.set(name, callback),
        removeEventListener: (name, callback) => {
            if (listeners.get(name) === callback) listeners.delete(name);
        },
        getBoundingClientRect: () => rect,
        dispatch(name, event) { listeners.get(name)?.(event); },
        hasListener(name) { return listeners.has(name); },
        styleValues,
    };
}

const hoverWidget = new helpers.NO8DGenerateCanvasWidget({ properties: {} }, "canvas", "");
const hoverEvents = [];
hoverWidget.updateHover = (pos, event) => hoverEvents.push({ pos, event });
hoverWidget.clearHover = () => hoverEvents.push({ clear: true });
const vueCanvas = makeCanvas({ left: 10, top: 20, width: 200, height: 100 });
globalThis.LiteGraph = { vueNodesMode: true };
hoverWidget.bindVueHoverCanvas(vueCanvas, 400, 200);
vueCanvas.dispatch("pointermove", { buttons: 0, clientX: 110, clientY: 70 });
vueCanvas.dispatch("pointermove", { buttons: 1, clientX: 150, clientY: 80 });
vueCanvas.dispatch("pointerleave", {});
assert.deepEqual(hoverEvents[0].pos, [200, 100], "Nodes2.0 hover maps CSS pixels to widget coordinates");
assert.deepEqual(hoverEvents[1], { clear: true }, "Nodes2.0 pointerleave clears hover state");
hoverWidget.setTransformCursor("move");
assert.equal(vueCanvas.styleValues.cursor, "grab", "Nodes2.0 cursor targets the legacy widget canvas");
hoverWidget.toolbarRect = [10, 150, 380, 50];
const editor = { style: {} };
hoverWidget.positionBottomEditor(editor, null, null, 40);
assert.equal(editor.style.left, "15px");
assert.equal(editor.style.top, "75px", "tool editor uses the actual Vue widget origin");
assert.equal(editor.style.transform, "scale(0.5)");
globalThis.LiteGraph = { vueNodesMode: true };
assert.ok(hoverWidget.computeLayoutSize().maxHeight > 1500, "the canvas can fill a tall Nodes 2.0 node");
delete globalThis.LiteGraph;
assert.equal(vueCanvas.hasListener("pointermove"), true);
hoverWidget.dispose();
assert.equal(vueCanvas.hasListener("pointermove"), false, "disposing removes the Nodes2.0 hover listener");

console.log("generate Nodes2.0 behavior tests passed");

{
    const listeners = new Map();
    const api = { addEventListener: (name, handler) => listeners.set(name, handler) };
    const emit = (name, detail) => listeners.get(name)({ detail });
    const base = {
        id: 1, type: "NO8DGenerate", properties: { no8d_generate_auto_output: false },
        outputs: [{ links: [1, 2] }], _no8dGenerateCanvas: {},
    };
    const refine = { id: 2, type: "NO8DGenerate", outputs: [{ links: [3] }], _no8dGenerateCanvas: {} };
    const select = { id: 3, outputs: [{ links: [4] }] };
    const save = { id: 4 };
    const graph = {
        _nodes: [base, refine, select, save],
        getNodeById(id) { return this._nodes.find((item) => item.id === Number(id)); },
        links: { 1: { target_id: 2 }, 2: { target_id: 3 }, 3: { target_id: 3 }, 4: { target_id: 4 } },
    };
    base.graph = refine.graph = graph;
    const client = { api, graph, registerExtension(ext) { this.extension = ext; } };
    const h = loadGenerateHelpers(client);
    const widget = Object.create(h.NO8DGenerateCanvasWidget.prototype);
    Object.assign(widget, { node: base, completedImages: new WeakSet() });
    const history = { naturalWidth: 64, naturalHeight: 64 };
    widget.image = history;
    assert.ok(!widget.canPublishCurrentImage(), "unconfirmed editor source");
    widget.completedImages.add(history);
    assert.ok(widget.canPublishCurrentImage(), "completed image without a mask");
    widget.image = { naturalWidth: 32, naturalHeight: 32 };
    assert.ok(!widget.canPublishCurrentImage());
    widget.image = history;
    assert.ok(widget.canPublishCurrentImage(), "return to a completed image");
    for (const key of ["publishPending", "executionActive", "loadingResult", "disposed"]) {
        widget[key] = true;
        assert.ok(!widget.canPublishCurrentImage(), key);
        widget[key] = false;
    }
    base.properties.no8d_generate_auto_output = true;
    assert.ok(!widget.canPublishCurrentImage());
    base.properties.no8d_generate_auto_output = false;

    let sink = "SaveImage";
    client.graphToPrompt = async () => ({ output: {
        1: { class_type: base.type }, 2: { class_type: refine.type, inputs: { image: ["1", 0] } },
        3: { class_type: "Switch", inputs: { on_false: ["1", 0], on_true: ["2", 0] } },
        4: { class_type: sink, inputs: { images: ["3", 0] } },
    } });
    let calls = 0;
    api.queuePrompt = (_, { output }, options) => {
        calls++;
        assert.deepEqual(options.partialExecutionTargets, ["3", "4"]);
        const [load] = output[3].inputs.on_false;
        assert.equal(output[load].class_type, "LoadImage");
        assert.equal(output[load].inputs.image, "selected.png");
        assert.deepEqual(output[2].inputs.image, [load, 0]);
        assert.deepEqual(output[3].inputs.on_true, ["2", 0]);
    };
    await h.queuePublishedGenerateImage(base, "selected.png");
    assert.equal(calls, 1);
    sink = "LatePreview";
    save.constructor = { nodeData: { name: sink, output_node: true } };
    await h.queuePublishedGenerateImage(base, "selected.png");
    assert.equal(calls, 2);

    // A non-output leaf cannot pull the automatic generator into execution.
    // An independent save branch must not make a missing refinement look successful.
    client.extension.beforeRegisterNodeDef(null, { name: "CustomPreview", output_node: true });
    client.extension.beforeRegisterNodeDef(null, { name: "CustomFilter", output_node: false });
    const output = { output_node: true };
    for (const [leaf, separateSave, expected, definition, instance] of [
        ["ImageScale", false, ["2", "3"]],
        ["ImageScale", true, ["2", "3", "4"]],
        ["CustomPreview", false, ["3"], { output_node: false }],
        ["CustomFilter", false, ["2", "3"], output],
        ["LatePreview", false, ["3"], output],
        ["InstancePreview", false, ["3"], undefined, output],
        ["Unknown", false, ["2", "3"]],
        ["Unknown", true, ["2", "3", "4"]],
        ["Replaced", false, ["2", "3"], { name: "Other", output_node: true }],
        ["Malformed", false, ["2", "3"], { output_node: "false" }],
    ]) {
        select.constructor = { nodeData: definition };
        select.nodeData = instance;
        base.outputs[0].links = separateSave ? [1, 2] : [1];
        graph.links[2].target_id = 4;
        select.outputs = [];
        client.graphToPrompt = async () => ({ output: {
            1: { class_type: base.type },
            2: { class_type: refine.type, inputs: { image: ["1", 0] } },
            3: { class_type: leaf, inputs: { image: ["2", 0] } },
            ...(separateSave ? { 4: { class_type: "SaveImage", inputs: { images: ["1", 0] } } } : {}),
        } });
        let targets;
        api.queuePrompt = (_, prompt, options) => { targets = options.partialExecutionTargets; };
        await h.queuePublishedGenerateImage(base, "selected.png");
        assert.deepEqual(targets.sort(), expected, leaf);
    }

    h.installLiveSamplerPreview();
    const original = globalThis.createImageBitmap;
    try {
        const pending = [];
        globalThis.createImageBitmap = () => new Promise((resolve) => pending.push(resolve));
        const frame = { jobId: "active", nodeId: "1.0.0.1", blob: {} };
        emit("execution_start", { prompt_id: "active" });
        await emit("b_preview_with_metadata", { ...frame, jobId: "old" });
        assert.equal(pending.length, 0);
        const first = emit("b_preview_with_metadata", frame);
        const second = emit("b_preview_with_metadata", frame);
        const closed = [];
        const bitmap = { close: () => closed.push("current") };
        pending[1](bitmap);
        await second;
        pending[0]({ close: () => closed.push("stale") });
        await first;
        assert.equal(h.no8dLiveFrames.get(base).bitmap, bitmap);
        assert.ok(!h.no8dLiveFrames.has(refine));
        emit("execution_interrupted", { prompt_id: "active" });
        assert.equal(h.no8dLiveFrames.size, 0);
        assert.deepEqual(closed, ["stale", "current"]);
    } finally {
        if (original === undefined) delete globalThis.createImageBitmap;
        else globalThis.createImageBitmap = original;
    }
}
