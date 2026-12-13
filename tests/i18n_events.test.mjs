import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

test("locale subscribers respond to native settings and browser events", () => {
    const settings = new EventTarget();
    const window = new EventTarget();
    const context = vm.createContext({ app: { ui: { settings } }, window });
    const source = readFileSync(new URL("../web/no8d_i18n.js", import.meta.url), "utf8")
        .replace(/^import .*;\r?\n/gm, "")
        .replace(/^export /gm, "");
    vm.runInContext(source, context);
    let calls = 0;
    context.onLocaleChange(() => calls++);
    settings.dispatchEvent(new Event("Comfy.Locale.change"));
    settings.dispatchEvent(new Event("Comfy.Language.change"));
    window.dispatchEvent(new Event("storage"));
    window.dispatchEvent(new Event("languagechange"));
    assert.equal(calls, 4);
    settings.dispatchEvent(new Event("unrelated.change"));
    assert.equal(calls, 4);
});

test("legacy prompt rules migrate live widgets and both workflow value formats", () => {
    const context = vm.createContext({
        app: { registerExtension() {} },
    });
    const source = readFileSync(new URL("../web/prompt_plus_i18n.js", import.meta.url), "utf8")
        .replace(/^import .*;\r?\n/gm, "");
    vm.runInContext(source, context);
    const node = { widgets: [{ name: "prompt_rules", value: "Natural language" }] };
    const info = { widgets_values: ["Natural language"], widgets_values_named: { prompt_rules: "Natural language" } };
    context.migrateLegacyWidgetValues(node, "NO8DBatchPromptPlus", info);
    assert.equal(node.widgets[0].value, "Krea2");
    assert.equal(info.widgets_values[0], "Krea2");
    assert.equal(info.widgets_values_named.prompt_rules, "Krea2");
});

function loadMigrationExtension(file) {
    const context = vm.createContext({
        app: { registerExtension(extension) { this.extension = extension; }, graph: { _nodes: [] } },
        no8dLocale: () => "zh", t: (key) => key,
        wrapBypassRefresh() {}, registerWidgetBypassElements() {}, refreshBypassElements() {},
        setTimeout(callback) { callback(); },
    });
    const source = readFileSync(new URL(`../web/${file}`, import.meta.url), "utf8")
        .replace(/^import .*;\r?\n/gm, "");
    vm.runInContext(source, context);
    return context;
}

function configurableNode(type, names) {
    return class {
        constructor() {
            this.type = type;
            this.widgets = names.map((name) => ({ name, options: {} }));
        }
        configure(info) {
            this.widgets.forEach((widget, index) => {
                widget.value = info.widgets_values_named?.[widget.name] ?? info.widgets_values[index];
            });
            this.onConfigure?.(info);
            return "configured";
        }
    };
}

test("legacy latent migration runs before native widget assignment, including named values", async () => {
    const context = loadMigrationExtension("empty_latent_i18n.js");
    const names = ["aspect_ratio", "short_side", "invert_ratio", "manual_short_side", "manual_long_side", "batch_size"];
    const Node = configurableNode("NO8DEmptyLatent", names);
    await context.app.extension.beforeRegisterNodeDef(Node, { name: "NO8DEmptyLatent" });
    for (const named of [undefined, { model_type: "SD3 / Flux / Krea2", aspect_ratio: "9:16", short_side: "768", invert_ratio: true, manual_width: 0, manual_height: 0, batch_size: 1 }]) {
        const info = { widgets_values: ["SD3 / Flux / Krea2", "768", "9:16", true, 0, 0, 1], widgets_values_named: named };
        const node = new Node();
        assert.equal(node.configure(info), "configured");
        assert.deepEqual(node.widgets.map((widget) => widget.value), ["9:16", "768", true, 0, 0, 1]);
        const saved = structuredClone(info);
        assert.equal(node.configure(saved), "configured");
        assert.deepEqual(node.widgets.map((widget) => widget.value), ["9:16", "768", true, 0, 0, 1], "reloading an upgraded workflow is idempotent");
    }
    const resaved = new Node();
    resaved.configure({ widgets_values: ["SD3 / Flux / Krea2", "768", "9:16", true, 0, 0] });
    assert.equal(resaved.widgets[5].value, 1, "a workflow resaved with the old misalignment recovers its lost batch default");
});

test("all legacy prompt combos normalize before native widget assignment", async () => {
    const context = loadMigrationExtension("prompt_plus_i18n.js");
    const names = ["prompt_rules", "style_preset", "composition_preset", "length_preset", "output_language", "extra_rules", "seed", "control_after_generate"];
    const Node = configurableNode("NO8DBatchPromptPlus", names);
    await context.app.extension.beforeRegisterNodeDef(Node, { name: "NO8DBatchPromptPlus" });
    for (const named of [undefined, { prompt_rules: "Natural language", style_preset: "Auto", composition_preset: "Auto", length_preset: "Standard", output_language: "English" }]) {
        const node = new Node();
        node.configure({ widgets_values: ["Natural language", "Auto", "Auto", "Standard", "English", "", 0, "fixed"], widgets_values_named: named });
        assert.deepEqual(node.widgets.slice(0, 5).map((widget) => widget.value), ["Krea2", "自行判断", "自行判断", "标准", "英文"]);
    }
});
