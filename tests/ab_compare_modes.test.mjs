import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../web/compare_slider_preview.js", import.meta.url),"utf8").replace(/^import .*;\r?\n/gm,"");
function setup(mode) {
    const listeners = new Map();
    const pairLog = [];
    const pairCanvas = { getContext: () => recordingContext(pairLog) };
    function recordingContext(log) {
        return new Proxy({measureText:()=>({width:30})}, {get:(target,k)=>target[k] || ((...args)=>log.push([k,...args])),set:(_,k,v)=>(log.push([k,v]),true)});
    }
    const context = vm.createContext({
        app:{ registerExtension(extension){this.extension=extension;},graph:{setDirtyCanvas(){}} },
        prepareLegacyCanvas:(_ctx,width)=>width,
        document:{createElement:tag=>tag==="canvas"?pairCanvas:{},head:{appendChild(){}}},
        window:{addEventListener:(key,f)=>listeners.set(key,f),removeEventListener:key=>listeners.delete(key)}
    });
    vm.runInContext(source,context);
    const a={naturalWidth:80,naturalHeight:60,complete:true}, b={...a};
    const node={properties:{no8d_ab_mode:mode}, _no8dABImages:{a:{img:a},b:{img:b}}, addWidget(type,name,value,cb,options){return this.combo={type,name,value,cb,options};},addCustomWidget(w){return w;}};
    context.installWidget(node);
    const w=node._no8dCompareWidget;
    w.rect=w.imageRect=[0,0,80,60];
    const log=[];
    const ctx=recordingContext(log);
    const draw=()=>{log.length=0;w.drawComparison(ctx,w.rect,a,b,true,true);return log.filter(e=>e[0]==="drawImage").map(e=>e.slice(1));};
    return {a,b,draw,w,node,log,listeners,pairLog,pairCanvas,context,ctx};
}
test("legacy workflows default to mode 3; six modes selectable and persisted without backend inputs",()=>{
    const {node}=setup(undefined);
    assert.equal(node.combo.options.values.length,6);
    assert.equal(node.combo.value,node.combo.options.values[2]);
    for(const [i,id] of ["hold","difference","lr","tb","pairLR","pairTB"].entries()){
        node.combo.cb(node.combo.options.values[i]);
        assert.equal(node.properties.no8d_ab_mode,id);
        assert.equal(node.combo.value,node.combo.options.values[i]);
    }
});
test("opening, copying, and saving use the rendered image for each mode", async () => {
    for (const mode of ["pairLR", "pairTB", "difference", "lr", "tb", "hold"]) {
        const {context,node,draw,pairCanvas,pairLog,b}=setup(mode);
        node._no8dSplit=37.5;
        if (mode==="difference") {
            b.naturalWidth=1728;
            b.naturalHeight=2304;
        }
        const opened=[];
        const copied=[];
        const locations=[];
        const blob=new Blob(["test"],{type:"image/png"});
        pairCanvas.toBlob=(callback,type)=>{
            assert.equal(type,"image/png");
            if (mode==="pairLR") assert.deepEqual([pairCanvas.width,pairCanvas.height],[161,60]);
            if (mode==="pairTB") assert.deepEqual([pairCanvas.width,pairCanvas.height],[80,121]);
            if (mode==="difference") assert.deepEqual([pairCanvas.width,pairCanvas.height],[1728,2304]);
            callback(blob);
        };
        context.ClipboardItem=class {
            constructor(data) { this.png=data["image/png"]; }
        };
        context.navigator={clipboard:{async write([item]){copied.push(await item.png);}}};
        context.FormData=FormData;
        context.URLSearchParams=URLSearchParams;
        context.api={
            apiURL:path=>path,
            async fetchApi(path,{method,body}){
                assert.equal(path,"/upload/image");
                assert.equal(method,"POST");
                const type=body.get("type");
                const subfolder=body.get("subfolder") || "";
                locations.push([type,subfolder]);
                assert.equal(body.get("image").name,"NO8D-AB.png");
                return {ok:true,json:async()=>({name:"NO8D-AB.png",subfolder,type})};
            },
        };
        context.window.open=url=>opened.push(url);
        class PreviewNode {
            getExtraMenuOptions(_canvas,options) {
                options.push({content:mode==="difference"?"打开图像":"Open Image",callback:()=>opened.push("original")});
                options.push({content:"复制图像",callback:()=>copied.push("original")});
                options.push({content:mode==="difference"?"Save Image":"保存图像",callback:()=>opened.push("original")});
            }
        }
        await context.app.extension.beforeRegisterNodeDef(PreviewNode,{name:"NO8DABPreview"});
        draw();
        const options=[];
        PreviewNode.prototype.getExtraMenuOptions.call(node,null,options);
        await options[0].callback();
        assert.deepEqual(opened,["/view?filename=NO8D-AB.png&subfolder=&type=temp"]);
        await options[1].callback();
        assert.deepEqual(copied,[blob]);
        await options[2].callback();
        assert.deepEqual(locations,[["temp",""],["output","NO8D"]]);
        assert.equal(opened.length,1);
        if (mode==="lr" || mode==="tb") {
            const clip=mode==="lr"?["rect",0,0,30,60]:["rect",0,0,80,22.5];
            const divider=mode==="lr"?["moveTo",30,0]:["moveTo",0,22.5];
            assert.deepEqual(pairLog.filter(([op])=>op==="rect"),[clip,clip,clip]);
            assert.deepEqual(pairLog.filter(([op])=>op==="moveTo"),[divider,divider,divider]);
        }
        if (mode==="difference") {
            assert.deepEqual(pairLog.filter(([op])=>op==="globalCompositeOperation").map(([,value])=>value),
                ["difference","color-dodge","difference","color-dodge","difference","color-dodge"]);
        }
    }
});
test("creating comparison widgets can resize the node without reinstalling them", async () => {
    let extension;
    const context = vm.createContext({
        app: { registerExtension(value) { extension = value; } },
        document: { createElement: () => ({}), head: { appendChild() {} } },
        t: key => key,
    });
    vm.runInContext(source, context);
    class PreviewNode {
        type = "NO8DABPreview";
        widgets = [{ name: "auto_output" }];
        addWidget(type, name, value, callback, options) {
            const widget = { type, name, value, callback, options };
            this.widgets.push(widget);
            this.onResize();
            return widget;
        }
        addCustomWidget(widget) {
            this.widgets.push(widget);
            this.onResize();
            return widget;
        }
    }
    await extension.beforeRegisterNodeDef(PreviewNode, { name: "NO8DABPreview" });
    const node = new PreviewNode();
    node.onNodeCreated();
    node.onResize();
    assert.equal(node.widgets.filter(widget => widget.name === "no8d_compare_mode").length, 1);
    assert.equal(node.widgets.filter(widget => widget === node._no8dCompareWidget).length, 1);
});
test("hold mode displays B, holds A, restores B on release outside, cancellation or blur",()=>{
    const {a,b,draw,w,listeners}=setup("hold");
    for(const type of ["pointerup","pointercancel","blur"]){
        assert.equal(draw()[0][0],b);
        assert.equal(w.mouse({type:"pointerdown",button:0,pointerId:4},[20,20]),true);
        assert.equal(draw()[0][0],a);
        listeners.get(type)({type});
        assert.equal(draw()[0][0],b);
        assert.equal(listeners.size,0);
    }
});
test("difference composites RGB absolute differences then brightens small deltas",()=>{
    const {draw,log}=setup("difference");draw();
    assert.deepEqual(log.filter(x=>x[0]==="globalCompositeOperation").map(x=>x[1]),["difference","color-dodge"]);
});
test("wipe axes use the corresponding coordinate and clipping rectangle",()=>{
    for(const [id,p,clip] of [["lr",[20,54],[0,0,20,60]],["tb",[70,15],[0,0,80,15]]]){
        const {node,draw,w,log}=setup(id);
        w.setSplitFromPos(p);assert.equal(node._no8dSplit,25);
        draw();assert.deepEqual(log.find(x=>x[0]==="rect").slice(1),clip);
    }
});
test("both split pane modes draw one composite with a centered white divider",()=>{
    for(const [mode,expected,divider] of [
        ["pairLR",[[0,30,80,60],[80,30,80,60]],[79,0,2,120]],
        ["pairTB",[[40,0,80,60],[40,60,80,60]],[0,59,160,2]],
    ]){
        const {a,b,draw,pairLog,pairCanvas}=setup(mode);
        assert.deepEqual(draw(), [[pairCanvas,0,0,80,60]]);
        assert.deepEqual(pairLog, [
            ["drawImage",a,...expected[0]],
            ["drawImage",b,...expected[1]],
            ["fillStyle","#fff"],
            ["fillRect",...divider],
        ]);
        pairLog.length=0;
        draw();
        assert.equal(pairLog.length,0);
    }
});

test("a split pane image is not cached when its dimensions arrive before its pixels", () => {
    const { a, b, w, node, ctx, pairLog } = setup("pairLR");
    b.complete = false;
    w.draw(ctx, node, 400, 0, 320);
    assert.equal(pairLog.length, 0);
    b.complete = true;
    w.draw(ctx, node, 400, 0, 320);
    assert.deepEqual(pairLog.filter(([op]) => op === "drawImage").map(([, img]) => img), [a, b]);
});
