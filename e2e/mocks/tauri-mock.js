// Tauri API Mock + Store bridge — injected before app loads
// lz-string 1.5.0（WTFPL，pieroxy；取自 node_modules/lz-string/libs/lz-string.min.js）
// 内联：`.excalidraw.md` 的 compressed-json 块编解码用，与 Rust `lz-str` 语义一致。
// 仅注入 window.LZString，不污染全局命名空间。
window.LZString = function(){var r=String.fromCharCode,o="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=",n="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$",e={};function t(r,o){if(!e[r]){e[r]={};for(var n=0;n<r.length;n++)e[r][r.charAt(n)]=n}return e[r][o]}var i={compressToBase64:function(r){if(null==r)return"";var n=i._compress(r,6,function(r){return o.charAt(r)});switch(n.length%4){default:case 0:return n;case 1:return n+"===";case 2:return n+"==";case 3:return n+"="}},decompressFromBase64:function(r){return null==r?"":""==r?null:i._decompress(r.length,32,function(n){return t(o,r.charAt(n))})},compressToUTF16:function(o){return null==o?"":i._compress(o,15,function(o){return r(o+32)})+" "},decompressFromUTF16:function(r){return null==r?"":""==r?null:i._decompress(r.length,16384,function(o){return r.charCodeAt(o)-32})},compressToUint8Array:function(r){for(var o=i.compress(r),n=new Uint8Array(2*o.length),e=0,t=o.length;e<t;e++){var s=o.charCodeAt(e);n[2*e]=s>>>8,n[2*e+1]=s%256}return n},decompressFromUint8Array:function(o){if(null==o)return i.decompress(o);for(var n=new Array(o.length/2),e=0,t=n.length;e<t;e++)n[e]=256*o[2*e]+o[2*e+1];var s=[];return n.forEach(function(o){s.push(r(o))}),i.decompress(s.join(""))},compressToEncodedURIComponent:function(r){return null==r?"":i._compress(r,6,function(r){return n.charAt(r)})},decompressFromEncodedURIComponent:function(r){return null==r?"":""==r?null:(r=r.replace(/ /g,"+"),i._decompress(r.length,32,function(o){return t(n,r.charAt(o))}))},compress:function(o){return i._compress(o,16,function(o){return r(o)})},_compress:function(r,o,n){if(null==r)return"";var e,t,i,s={},u={},a="",p="",c="",l=2,f=3,h=2,d=[],m=0,v=0;for(i=0;i<r.length;i+=1)if(a=r.charAt(i),Object.prototype.hasOwnProperty.call(s,a)||(s[a]=f++,u[a]=!0),p=c+a,Object.prototype.hasOwnProperty.call(s,p))c=p;else{if(Object.prototype.hasOwnProperty.call(u,c)){if(c.charCodeAt(0)<256){for(e=0;e<h;e++)m<<=1,v==o-1?(v=0,d.push(n(m)),m=0):v++;for(t=c.charCodeAt(0),e=0;e<8;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}else{for(t=1,e=0;e<h;e++)m=m<<1|t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t=0;for(t=c.charCodeAt(0),e=0;e<16;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}0==--l&&(l=Math.pow(2,h),h++),delete u[c]}else for(t=s[c],e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;0==--l&&(l=Math.pow(2,h),h++),s[p]=f++,c=String(a)}if(""!==c){if(Object.prototype.hasOwnProperty.call(u,c)){if(c.charCodeAt(0)<256){for(e=0;e<h;e++)m<<=1,v==o-1?(v=0,d.push(n(m)),m=0):v++;for(t=c.charCodeAt(0),e=0;e<8;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}else{for(t=1,e=0;e<h;e++)m=m<<1|t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t=0;for(t=c.charCodeAt(0),e=0;e<16;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1}0==--l&&(l=Math.pow(2,h),h++),delete u[c]}else for(t=s[c],e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;0==--l&&(l=Math.pow(2,h),h++)}for(t=2,e=0;e<h;e++)m=m<<1|1&t,v==o-1?(v=0,d.push(n(m)),m=0):v++,t>>=1;for(;;){if(m<<=1,v==o-1){d.push(n(m));break}v++}return d.join("")},decompress:function(r){return null==r?"":""==r?null:i._decompress(r.length,32768,function(o){return r.charCodeAt(o)})},_decompress:function(o,n,e){var t,i,s,u,a,p,c,l=[],f=4,h=4,d=3,m="",v=[],g={val:e(0),position:n,index:1};for(t=0;t<3;t+=1)l[t]=t;for(s=0,a=Math.pow(2,2),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;switch(s){case 0:for(s=0,a=Math.pow(2,8),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;c=r(s);break;case 1:for(s=0,a=Math.pow(2,16),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;c=r(s);break;case 2:return""}for(l[3]=c,i=c,v.push(c);;){if(g.index>o)return"";for(s=0,a=Math.pow(2,d),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;switch(c=s){case 0:for(s=0,a=Math.pow(2,8),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;l[h++]=r(s),c=h-1,f--;break;case 1:for(s=0,a=Math.pow(2,16),p=1;p!=a;)u=g.val&g.position,g.position>>=1,0==g.position&&(g.position=n,g.val=e(g.index++)),s|=(u>0?1:0)*p,p<<=1;l[h++]=r(s),c=h-1,f--;break;case 2:return v.join("")}if(0==f&&(f=Math.pow(2,d),d++),l[c])m=l[c];else{if(c!==h)return null;m=i+i.charAt(0)}v.push(m),l[h++]=i+m.charAt(0),i=m,0==--f&&(f=Math.pow(2,d),d++)}}};return i}();"function"==typeof define&&define.amd?define(function(){return LZString}):"undefined"!=typeof module&&null!=module?module.exports=LZString:"undefined"!=typeof angular&&null!=angular&&angular.module("LZString",[]).factory("LZString",function(){return LZString});

window.__TAURI_INTERNALS__ = {
  metadata: {},
  invoke: mockInvoke,
  // 与真实 Tauri convertFileSrc 一致：整个路径 encodeURIComponent
  // （buildAssetUrl 依赖前缀提取，不编码会取错 lastIndexOf("/") 导致路径重复）
  convertFileSrc: function (path) {
    // 图片查看器切图用例按路径区分 data URL（__biaoyue_image_src__ 注入，
    // 未注入回落统一图）；其余场景保持 asset:// 协议。
    var override = window.__biaoyue_image_src__;
    if (override && Object.prototype.hasOwnProperty.call(override, path)) {
      return override[path];
    }
    // 需要 Playwright route 拦截 fetch 的用例（#3039）：显式指向本地 http 代理前缀。
    if (typeof window.__biaoyue_asset_proxy__ === "string") {
      return window.__biaoyue_asset_proxy__ + "/" + encodeURIComponent(path);
    }
    return "asset://localhost/" + encodeURIComponent(path);
  },
  // 事件桥（#1474 第 7 项）：listen 依赖 transformCallback 注册回调 id；
  // 测试用 window.__mock_emit__(event, payload) 主动派发。
  transformCallback: function (callback, once) {
    var id = Math.floor(Math.random() * 1e9);
    window["_" + id] = function (payload) {
      try {
        callback(payload);
      } finally {
        if (once) delete window["_" + id];
      }
    };
    return id;
  },
};

// 事件插件内部登记表（#1474 第 7 项）：@tauri-apps/api/event 的 unlisten 路径
// 会调用 __TAURI_EVENT_PLUGIN_INTERNALS__.unregisterListener，缺了会抛 TypeError。
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener: function (event, eventId) {
    var handlers = window.__mock_event_handlers__ || {};
    if (handlers[event] === eventId) delete handlers[event];
    delete window["_" + eventId];
  },
};

// Expose store access for E2E tests
window.__biaoyue_store__ = null;
window.__biaoyue_saved_files__ = [];
window.__biaoyue_saved_binaries__ = [];
// Agent 调用记录（票 2.4）：e2e 断言证据包形状与「只发问题」用。
window.__biaoyue_agent_calls__ = [];
window.__biaoyue_agent_replies__ = [];
// 浏览器任务记录（票 3.1）：mock 版 user-state/browser-tasks/。
window.__biaoyue_browser_tasks__ = [];
window.__biaoyue_search_calls__ = 0;
// 证据卡 mock 写索引计数：恒为 0（证据卡绝不写 index）。
window.__biaoyue_index_writes__ = 0;
// 用户图形库 mock 状态（由测试按需覆盖 __mock_shape_library_builtins__ / __mock_shape_library_pick__）。
window.__mock_shape_library_state__ = {
  library: { schemaVersion: 1, items: [], hiddenBuiltins: [] },
  builtins: [],
  snapshots: [],
  warnings: [],
};
// 窗口拖动观测：mock 环境无真实窗口位移，记录 startDragging 调用次数供 e2e 断言。
window.__dragCalls__ = 0;
window.__mock_emit__ = function (event, payload) {
  var handlers = window.__mock_event_handlers__ || {};
  var id = handlers[event];
  var fn = id ? window["_" + id] : null;
  if (typeof fn === "function") {
    fn({ event: event, id: id, payload: payload });
    return true;
  }
  return false;
};
window.__biaoyue_openFile__ = function (path, content, title) {
  if (!window.__biaoyue_store__) return false;
  var store = window.__biaoyue_store__.getState();
  store.openFile(path, content);
  store.addRecentFile(path, title || path.split("/").pop());
  return true;
};

// xlsx 保真夹具模型（format-fidelity-a §3.2）：来自真实 Rust read_xlsx_model
// 对 sample-fidelity.xlsx 的输出（cargo test 导出），形状与 serde camelCase 对齐。
window.FIDELITY_XLSX_MODEL = [
  {
    name: "StyleMatrix",
    rows: [
      {
        cells: [
          {
            reference: "A1",
            value: "Metric",
            kind: "text",
            styleId: 1,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: true,
                italic: false,
                color: { type: "rgb", rgb: "FFFFFFFF" },
              },
              fill: {
                pattern: "solid",
                fgColor: { type: "rgb", rgb: "FF4472C4" },
                bgColor: null,
              },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "center",
                vertical: "center",
                wrapText: false,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B1",
            value: "Value",
            kind: "text",
            styleId: 1,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: true,
                italic: false,
                color: { type: "rgb", rgb: "FFFFFFFF" },
              },
              fill: {
                pattern: "solid",
                fgColor: { type: "rgb", rgb: "FF4472C4" },
                bgColor: null,
              },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "center",
                vertical: "center",
                wrapText: false,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "C1",
            value: "Note",
            kind: "text",
            styleId: 1,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: true,
                italic: false,
                color: { type: "rgb", rgb: "FFFFFFFF" },
              },
              fill: {
                pattern: "solid",
                fgColor: { type: "rgb", rgb: "FF4472C4" },
                bgColor: null,
              },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "center",
                vertical: "center",
                wrapText: false,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "D1",
            value: "Date",
            kind: "text",
            styleId: 1,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: true,
                italic: false,
                color: { type: "rgb", rgb: "FFFFFFFF" },
              },
              fill: {
                pattern: "solid",
                fgColor: { type: "rgb", rgb: "FF4472C4" },
                bgColor: null,
              },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "center",
                vertical: "center",
                wrapText: false,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 1,
        height: 30.0,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A2",
            value: "Font name+size",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B2",
            value: "Font name+size",
            kind: "text",
            styleId: 2,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: null,
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 2,
        height: 18.0,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A3",
            value: "Bold",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B3",
            value: "Bold",
            kind: "text",
            styleId: 3,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: true,
                italic: false,
                color: null,
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 3,
        height: 24.0,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A4",
            value: "Italic",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B4",
            value: "Italic",
            kind: "text",
            styleId: 4,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: true,
                color: null,
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 4,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A5",
            value: "BoldItalic",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B5",
            value: "BoldItalic",
            kind: "text",
            styleId: 5,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: true,
                italic: true,
                color: null,
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 5,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A6",
            value: "Color red",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B6",
            value: "Color red",
            kind: "text",
            styleId: 6,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "rgb", rgb: "FFFF0000" },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 6,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A7",
            value: "Size 20",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B7",
            value: "Size 20",
            kind: "text",
            styleId: 7,
            style: {
              font: {
                name: "Calibri",
                size: 20.0,
                bold: false,
                italic: false,
                color: null,
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 7,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A8",
            value: "Name Times",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B8",
            value: "Name Times",
            kind: "text",
            styleId: 8,
            style: {
              font: {
                name: "Times New Roman",
                size: 11.0,
                bold: false,
                italic: false,
                color: null,
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 8,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A9",
            value: "Fill yellow",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B9",
            value: "FFFF00",
            kind: "text",
            styleId: 9,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: {
                pattern: "solid",
                fgColor: { type: "rgb", rgb: "FFFFFF00" },
                bgColor: null,
              },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 9,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A10",
            value: "Fill green",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B10",
            value: "00B050",
            kind: "text",
            styleId: 10,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: {
                pattern: "solid",
                fgColor: { type: "rgb", rgb: "FF00B050" },
                bgColor: null,
              },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 10,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A11",
            value: "Border box",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B11",
            value: "boxed",
            kind: "text",
            styleId: 11,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: {
                  style: "thick",
                  color: { type: "rgb", rgb: "FF0000FF" },
                },
                right: {
                  style: "thick",
                  color: { type: "rgb", rgb: "FF0000FF" },
                },
                top: { style: "thin", color: { type: "rgb", rgb: "FF000000" } },
                bottom: {
                  style: "thin",
                  color: { type: "rgb", rgb: "FF000000" },
                },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 11,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A12",
            value: "Align center",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B12",
            value: "centered",
            kind: "text",
            styleId: 12,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "center",
                vertical: "center",
                wrapText: false,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 12,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A13",
            value: "Align right-bottom",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B13",
            value: "right bottom",
            kind: "text",
            styleId: 13,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "right",
                vertical: "bottom",
                wrapText: false,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 13,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A14",
            value: "Wrap text",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B14",
            value: "a very long text that should wrap inside the cell",
            kind: "text",
            styleId: 14,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: null,
                vertical: "top",
                wrapText: true,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 14,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A15",
            value: "Rotate 0",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B15",
            value: "flat",
            kind: "text",
            styleId: 15,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "center",
                vertical: null,
                wrapText: false,
                textRotation: 0,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 15,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A16",
            value: "Rotate 90",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B16",
            value: "vertical",
            kind: "text",
            styleId: 16,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: {
                horizontal: "center",
                vertical: null,
                wrapText: false,
                textRotation: 90,
              },
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 16,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A17",
            value: "General",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B17",
            value: "1234.5",
            kind: "number",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 17,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A18",
            value: "Integer",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B18",
            value: "1234",
            kind: "number",
            styleId: 17,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: { formatId: 1, formatCode: "0", kind: "integer" },
            },
          },
        ],
        rowIndex: 18,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A19",
            value: "Decimal 2dp",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B19",
            value: "1234.567",
            kind: "number",
            styleId: 18,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 2,
                formatCode: "0.00",
                kind: "decimal",
              },
            },
          },
        ],
        rowIndex: 19,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A20",
            value: "Thousands",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B20",
            value: "1234.567",
            kind: "number",
            styleId: 19,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 4,
                formatCode: "#,##0.00",
                kind: "thousands",
              },
            },
          },
        ],
        rowIndex: 20,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A21",
            value: "Percent",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B21",
            value: "0.8567",
            kind: "number",
            styleId: 20,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 10,
                formatCode: "0.00%",
                kind: "percent",
              },
            },
          },
        ],
        rowIndex: 21,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A22",
            value: "Currency",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B22",
            value: "1234.567",
            kind: "number",
            styleId: 21,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 164,
                formatCode: '"¥"#,##0.00',
                kind: "currency",
              },
            },
          },
        ],
        rowIndex: 22,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A23",
            value: "Date serial 46336",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B23",
            value: "46336",
            kind: "number",
            styleId: 22,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 166,
                formatCode: "yyyy-mm-dd",
                kind: "date",
              },
            },
            dateValue: "2026-11-10",
          },
        ],
        rowIndex: 23,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A24",
            value: "DateTime",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B24",
            value: "46336.60416666666",
            kind: "number",
            styleId: 23,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 167,
                formatCode: "yyyy-mm-dd hh:mm:ss",
                kind: "dateTime",
              },
            },
            dateValue: "2026-11-10 14:30:00",
          },
        ],
        rowIndex: 24,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A25",
            value: "merged across A:B",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 25,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A26",
            value: "Hidden row",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B26",
            value: "should be hidden",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 26,
        hidden: true,
      },
      {
        cells: [
          {
            reference: "A27",
            value: "Formula cached",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B27",
            value: "2468.567",
            kind: "number",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
            formula: "B18+B19",
          },
        ],
        rowIndex: 27,
        hidden: false,
      },
    ],
    cols: [
      { min: 1, max: 1, width: 30.0, hidden: false },
      { min: 2, max: 2, width: 12.5, hidden: false },
      { min: 3, max: 3, width: 22.0, hidden: false },
      { min: 4, max: 4, width: 18.0, hidden: true },
    ],
    rowHeights: [
      { row: 1, height: 30.0, hidden: false },
      { row: 2, height: 18.0, hidden: false },
      { row: 3, height: 24.0, hidden: false },
      { row: 26, hidden: true },
    ],
    merges: [{ range: "A25:B25" }],
    freeze: { xSplit: null, ySplit: 1, topLeftCell: "A2" },
  },
  {
    name: "SecondSheet",
    rows: [
      {
        cells: [
          {
            reference: "A1",
            value: "Second",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
          {
            reference: "B1",
            value: "Sheet",
            kind: "text",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 1,
        hidden: false,
      },
      {
        cells: [
          {
            reference: "A2",
            value: "42",
            kind: "number",
            styleId: 0,
            style: {
              font: {
                name: "Calibri",
                size: 11.0,
                bold: false,
                italic: false,
                color: { type: "theme", theme: 1 },
              },
              fill: { pattern: "none", fgColor: null, bgColor: null },
              border: {
                left: { style: "", color: null },
                right: { style: "", color: null },
                top: { style: "", color: null },
                bottom: { style: "", color: null },
                diagonal: { style: "", color: null },
              },
              alignment: null,
              numberFormat: {
                formatId: 0,
                formatCode: "General",
                kind: "general",
              },
            },
          },
        ],
        rowIndex: 2,
        hidden: false,
      },
    ],
  },
];

// docx 保真夹具（format-fidelity-a 票 2.3 / #2794）：真实 sample-fidelity.docx 字节
// （base64）+ Rust read_docx_structure_document 的结构快照（14 顶层块）。
window.FIDELITY_DOCX_BASE64 =
  "UEsDBBQAAAAIAFJukV3kmsOsXwEAADkFAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLWUy07DMBBF9/0Ky1uUOGWBEEraBY8ldFE+wNiTxCJ+yHZL+/eMG4hQ1ZYAZZnM3HvPOOOU843uyBp8UNZUdJoXlIARVirTVPR5+ZBdUxIiN5J31kBFtxDofDYpl1sHgaDYhIq2MbobxoJoQfOQWwcGK7X1mkd89A1zXLzyBthlUVwxYU0EE7OYPOhsQkh5BzVfdZHcb7DSs3joAiW3fW+Kqyh3rlOCR6yztZF7QdlHSI7KXU9olQsX2EDZsZBUPJ5xUupMsydVOo2Y3veiJzxXrySQBffxkWtsYW/WSyatWGmU5afjD4xo61oJGPTJzXkrIAT8YLrLh4rmynwZ/ShKiNsOwvlBet8xBGalX8Cj6vwQg/UYjha4BD89P0VvPAahtjb+C0JvPAZBg1Sc7TZ5mv9uxRFj4a0LeM89/HyWz1uc1BlO4cBH9e0qDaHo/ufzg3TLJcgD8SXb/flm71BLAwQUAAAACABSbpFdF1a+wekAAABXAgAACwAAAF9yZWxzLy5yZWxzrZLNTsMwDIDve4rI9zXdkBBCTXdBSLshNB7AStw2ovlRYmB7eywEiCEGO3CMY3/+bLnb7MOsnqlUn6KBVdOComiT83E08LC7XV6BqozR4ZwiGThQhU2/6O5pRpaaOvlclUBiNTAx52utq50oYG1Spig/QyoBWZ5l1BntI46k1217qctXBvQLpY6wausMlK1bgdodMp2DT8PgLd0k+xQo8g9dvmUIGctIbOAlFafde7gRLOiTQuvzhU7PqwMxOmTUNhVa5iLVhb2s99NJdO4kXN8y/nC6+M8l0Z4pOnK/W2HOH1KdPrqH/hVQSwMEFAAAAAgAUm6RXQNNRlV8BAAACRIAABEAAAB3b3JkL2RvY3VtZW50LnhtbM1Y3W/bOAx/v79C8PvVSZoVXdB0QNu1G9Dtiqa33ass07EA2RIk5at//agPO8m1Sd2sw5YHmZIo8kdSoqicfVhWgsxBGy7rcdI/6iUEaiZzXk/Hyb8P13+fJsRYWudUyBrGyQpM8uH8r7PFKJdsVkFtCUqozWgxTkpr1ShNDSuhouZIKqhxrpC6oha7epoupM6VlgyMQQWVSAe93klaUV4nUYzuIkYWBWdwFQEEIRoEtWiEKbkyyTkCzGS+cl/lmzvtPxO7EkAWozkV4+QTUGdoP0nPz9KWJzSBzlLXMimkbhb1/C/xE+axGT0+aUYuzfZY2grzrhoZRRk6UmkwoOeQnE9opRDTNc9BcLsijV1upQ3rA7zWmE2E/CnCE//rpntV2xIsZ6TgSzvTQNDP5Oqfy/9wIOKxYNDv5KskGqggM1xKcmrp0W6A0ZP1rIogxVy0/guOwrnPeTPWRCAu+F8sdmC/5tpYImAOgnALFaFClfQwUP23AjUBJuv8z0eVgT0Q1K+LXydMz57gwUsneH1QB6dPD2oYe/GwPNAMNWMuJBXoKZhnsdpMxE+UlYktxF7IjeZ5gIHT33Fq4fyKX7tSqJLOrGynLzBnYn72PakaMS5/CnBLzOM4GQZuAYXdy5BJa2W1l0XzablfCK8NpoZPHXi+7eFJt41Lt13mHOTIKX4vpQgeGgybvPua4XRLoA0aWGijPvZ9Y0kbhXxJ12InitZtXm/ExvVPcnLWZTd9cXsoJyXuYEyolGlpDLGlBiCYzWdV/dz+SgP2tDXkAHPmXnNjDOKxVNudJu1A/w003hp4HVTBDAZC7Mb7OoivwXEx+B1aL/dofYPYbKL59R48/i0e3KM1ejBtk+kfkv8/VhnkOW52XtEpvFCe5ZouEBmSCrOh4DWQnBv74BO9oy5a6ral7j0VC2rVpRSOappServAvgqTiQcBS+uqdbYcJ+/f905c/NiqpdPAUxTA7MfA6e96Yn2rfZs1t79y1f+dJjx3dz+paYWOuuPMV5D9yMK+zm80VSVn1xoZ7jQOU0ymfigaSQ+w0T8XNkRdYS1KZpofIEoFyCgNqZFqYSH109LqOTrE7SfXQV9Ed/Uad/lN1D9SGJ90zeSWuL34REImuLrmQjjDHU30CNx+xAz+OX+XeN8aq8Gy0pEFst5jLJ2sjYl0W5TrGX9o6GhZ6Mp98XFFlh7nKoabur2zZ+Ok68UKS7obwBLDEe5yYdaHis5vTcTSsEQwQX0a/e85NuK62XenrDlL/sS1R+yFJ9LG4R8+c/iHnQ7/hD8CsQsQcyDuZYnPomXHJ9rbvBKdfnDFGUDdBUHMhU4QOgm1ZYB7F2KhSQsLOtLOoT6lN537mdioQrtV8w++bmy0KaqpD9sB+OLVEhHGXsA4PP0pjLdSGuiI0eDWDRJDhXYPBWioGaxvPSjoTFhMjiMejuFxiG4hpe22IG5HNZ08hnu1P4hhKJF+dzrsNQxfqHve4wMAx4eBxVfq626o7dd99xiIveCgxqK0+WskXf+Jc/4DUEsDBBQAAAAIAFJukV0EAHfJ9AAAADQDAAAcAAAAd29yZC9fcmVscy9kb2N1bWVudC54bWwucmVsc63SzWrEIBAH8Ps+hcy9Mdl+UErMXpaFvZb0AaxOEmn8QN3SvH0HAs0utKSHHGfEvz916sOXHdknxmS8E1AVJTB0ymvjegFv7enuGVjK0mk5eocCJkxwaHb1K44y0540mJAYhbgkYMg5vHCe1IBWpsIHdLTS+WhlpjL2PEj1IXvk+7J84vE6A5odYzex7KwFxLOugLVTwP/E+64zCo9eXSy6/MspPOVppCuwVsYes4C5LigH+J+C/ZYCd7HvGOl9F8RPa8Vxv6VjQKkxLoi5rlYID1sSOu/zNWGu1wiPWxKMpXFcBBa1kXOzKgL9ETFqfjPszTdQSwMEFAAAAAgAUm6RXcxOt2/pAQAAaAYAAA8AAAB3b3JkL3N0eWxlcy54bWy9VFFv0zAQft+vsPzOkgZUqmrpBENlSAjQNHh3Yrex5NjG57brfj1nOynJOsa0Ip7i+87+7vN3F19c3rWKbIUDaXRJJ+c5JULXhku9Lun32+WrGSXgmeZMGS1KuhdALxdnF7s5+L0SQPC8hvmupI33dp5lUDeiZXBurNCYWxnXMo+hW2c747h1phYASN+qrMjzadYyqenijBDk5Kb+IFZsozwEJGLum+uwRYriZ2m0B7KbM6ilLOkVU7JykiLSvNMwQLKwHe4xsWWqpEXRI1cwxrKOPBuV7FXYkQqbVIBlNd4kyFh54dC/aR4kKBmsKt5O++BmoxBgG2+6SrarZEeVAvLAgt5oJPJ7iySWObZ2zDaBm6edWDhEceMnXtIvwXRFg0TNWtHfs4Pj/X8uY2OSmnjw79UO/NeChQGZHFVoUoJMUpGKgeBf9WP1tbjzT+oaGB9ws/HByM9b1Z/KB1YOZiXWfdD019Pjpids0PQXmlD80YTiP5gweb4JxeyRyZ892wTPKiVGBtwG5KOT/MiBmCEx9aQFvWJfqaQZF+/xkcDnKOVS1tj+ZHg3OhX3JX0TF/gPijANuK6NMu7wn/1mUGLlT6SojPemPZHEyXVzqhCJrxsX1/+E5cfLWcKwDLrVheMpOixh8QtQSwMEFAAAAAgAUm6RXUpAizkzAQAA7gIAABIAAAB3b3JkL251bWJlcmluZy54bWy1Ul1vwiAUfd+vaEh8nLTOuKUp9c1ky7Lswf0AbK9KApcGsNV/v1tq3TR7WZY9Afd8hAOnWB6NTlpwXlkULJumLAGsbK1wJ9jHenX/xBIfJNZSWwTBTuDZsrwruhwPZgOOeAlZoM87wfYhNDnnvtqDkX5qG0DCttYZGejodryzrm6crcB7UhrNZ2m64EYqZOVdkpCt3PjgZBXeDia5Oj3XgqWRFXnmoIN6hRb0+tQAUVupBYtT3U8Zv1B1qwlXtHw5RICCuTBKs1ERIUq3MheshkoZqa8YZLeG44Uyyaa38Es1ghq24Qpt3l1Ji8KaKD0q2OOM3r7L9xJ38fEfFilJCj6Qhyw8+v4YLPvHYJPZ36Jl8/lvsvXbbx9/LgbGQuBQBEpb3LRjvNDojL3yvBmKWn4CUEsDBBQAAAAIAFJukV0fJ72EuQAAAPQAAAAQAAAAd29yZC9oZWFkZXIxLnhtbCWOzY7CMAyE7zyF5fuSwgGtqibcKo4clgeIEi/NKj+VYyi8/abl4pE134xmOL9ShCdxDSVrPOw7BMqu+JDvGm8/49c3QhWbvY0lk8Y3VTyb3bD0k2do4Vz7ReMkMvdKVTdRsnVfZsrN+y2crLSX72op7Gcujmpt3SmqY9edVLIho9kBtMLZrOfKq/w5WPqnjRodZSFGZQb1cRu84RsnZgyeYpA3jOElDya4kPXEKy1bhj/Jtllto80/UEsDBBQAAAAIAFJukV3joFZ7tgAAAO8AAAAQAAAAd29yZC9mb290ZXIxLnhtbCWOsW7DMAxE93yFwD2WmyEoDEsZCmTOkHyAINGOCokyKCJO/76ys/BA3LvDjZd3TuqFXGMhA19dDwrJlxBpNvC4X4/foKo4Ci4VQgN/WOFiD+M6TMKqhakOq4GnyDJoXf0Ts6tdWZCaNxXOTtrLs14Lh4WLx1pbd0761PdnnV0ksAelWuFit3PjTX69WoeXSwY8kiCDtqP+uA3e8Z0T+1NoiqFB0SUV2E2ygbLj/Am1uXrfa/8BUEsDBBQAAAAIAFJukV3bOjVAQAAAAEUAAAAVAAAAd29yZC9tZWRpYS9pbWFnZTEucG5n6wzwc+flkuJiYGDg9fRwCQLSjCDMwQQkJ5QH3wNSPJ4ujiEVt5IN/GZzMjAxMRpnVBn+AIozeLr6uaxzSmgCAFBLAwQUAAAACABSbpFdcX1rtkwBAACTAgAAEQAAAGRvY1Byb3BzL2NvcmUueG1snZLBasMwEETv+Qqhuy07gVCM7UAbcmqgkJSW3oS0cURlSUibOv77yk5iCC09FHQRO/M0q91ydW41+QIflDUVzdOMEjDCSmWair7uN8kDJQG5kVxbAxXtIdBVPSuFK4T18OKtA48KAokgEwrhKnpEdAVjQRyh5SGNChOLB+tbjvHqG+a4+OQNsHmWLVkLyCVHzgZg4iYinV2ZUkxMd/J6JEjBQEMLBgPL05zRSYvg2/CrYaywCXsOapJ1XZd2i1EYM+Xsffu8G+MnygztC6D1jJBSigIVaqh3vHUayEZJ0Ap7srbiNKQp2SS56oUHjtbXQnPlVSAHdcaTB9KAAT9URstNNZji32oecBuncFAgH/u/vD/Fl3fHZi9YkCT2WmDv4gBvlbfF03q/ofU8my+TPE/ybJ9lxXg+hkR3/jtme33q39AbIK4R+7FH9TdQSwMEFAAAAAgAUm6RXZ4nc2GmAAAA2wAAABAAAABkb2NQcm9wcy9hcHAueG1sTY5BCsIwEEX3PUXIPk11ISJpiyCuXegBQjKtgWYSJlOptzcrdfl5n8cz4xYX8QIqIWEvd20nBaBLPuDcy8f9qo5SFLbo7ZIQevmGIsehMTdKGYgDFFENWHr5ZM4nrYt7QrSlrRgrmRJFy3XSrNM0BQeX5NYIyHrfdQcNGwN68Cp/hXJohDDnnJfgLNeuwS02UChqChuvBGoGBLKcyOj/W2P0L2v4AFBLAQIUAxQAAAAIAFJukV3kmsOsXwEAADkFAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgAUm6RXRdWvsHpAAAAVwIAAAsAAAAAAAAAAAAAAIABkAEAAF9yZWxzLy5yZWxzUEsBAhQDFAAAAAgAUm6RXQNNRlV8BAAACRIAABEAAAAAAAAAAAAAAIABogIAAHdvcmQvZG9jdW1lbnQueG1sUEsBAhQDFAAAAAgAUm6RXQQAd8n0AAAANAMAABwAAAAAAAAAAAAAAIABTQcAAHdvcmQvX3JlbHMvZG9jdW1lbnQueG1sLnJlbHNQSwECFAMUAAAACABSbpFdzE63b+kBAABoBgAADwAAAAAAAAAAAAAAgAF7CAAAd29yZC9zdHlsZXMueG1sUEsBAhQDFAAAAAgAUm6RXUpAizkzAQAA7gIAABIAAAAAAAAAAAAAAIABkQoAAHdvcmQvbnVtYmVyaW5nLnhtbFBLAQIUAxQAAAAIAFJukV0fJ72EuQAAAPQAAAAQAAAAAAAAAAAAAACAAfQLAAB3b3JkL2hlYWRlcjEueG1sUEsBAhQDFAAAAAgAUm6RXeOgVnu2AAAA7wAAABAAAAAAAAAAAAAAAIAB2wwAAHdvcmQvZm9vdGVyMS54bWxQSwECFAMUAAAACABSbpFd2zo1QEAAAABFAAAAFQAAAAAAAAAAAAAAgAG/DQAAd29yZC9tZWRpYS9pbWFnZTEucG5nUEsBAhQDFAAAAAgAUm6RXXF9a7ZMAQAAkwIAABEAAAAAAAAAAAAAAIABMg4AAGRvY1Byb3BzL2NvcmUueG1sUEsBAhQDFAAAAAgAUm6RXZ4nc2GmAAAA2wAAABAAAAAAAAAAAAAAAIABrQ8AAGRvY1Byb3BzL2FwcC54bWxQSwUGAAAAAAsACwC8AgAAgRAAAAAA";
window.FIDELITY_DOCX_BASE64_BYTES = (function () {
  var bin = atob(window.FIDELITY_DOCX_BASE64);
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
})();
window.FIDELITY_DOCX_STRUCTURE = [
  {
    kind: "heading",
    headingPath: ["Sample Fidelity Document"],
    blockIndex: 0,
    contentHash: "abc33fd62f0e0bd0",
    blockKey: "heading:Sample Fidelity Document:0:abc33fd62f0e0bd0",
    heading: {
      level: 1,
      runs: [
        {
          text: "Sample Fidelity Document",
          bold: true,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "paragraph",
    headingPath: ["Sample Fidelity Document"],
    blockIndex: 1,
    contentHash: "e1c61e5d7ec9e765",
    blockKey: "paragraph:Sample Fidelity Document:1:e1c61e5d7ec9e765",
    paragraph: {
      align: null,
      runs: [
        {
          text: "Synthetic fixture for DOCX fidelity tests. No real user data.",
          bold: false,
          italic: true,
        },
      ],
    },
  },
  {
    kind: "list",
    headingPath: ["Sample Fidelity Document"],
    blockIndex: 2,
    contentHash: "4ea6a898aa082234",
    blockKey: "list:Sample Fidelity Document:2:4ea6a898aa082234",
    list: {
      ordered: true,
      runs: [
        {
          text: "First level item alpha",
          bold: false,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "list",
    headingPath: ["Sample Fidelity Document"],
    blockIndex: 3,
    contentHash: "8ffbbc4186232d3c",
    blockKey: "list:Sample Fidelity Document:3:8ffbbc4186232d3c",
    list: {
      ordered: true,
      runs: [
        {
          text: "Second level item alpha",
          bold: false,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "list",
    headingPath: ["Sample Fidelity Document"],
    blockIndex: 4,
    contentHash: "9289d8cab8c389e7",
    blockKey: "list:Sample Fidelity Document:4:9289d8cab8c389e7",
    list: {
      ordered: true,
      runs: [
        {
          text: "Second level item beta",
          bold: false,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "list",
    headingPath: ["Sample Fidelity Document"],
    blockIndex: 5,
    contentHash: "77c410e30ed14aa3",
    blockKey: "list:Sample Fidelity Document:5:77c410e30ed14aa3",
    list: {
      ordered: true,
      runs: [
        {
          text: "First level item beta",
          bold: false,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "heading",
    headingPath: ["Sample Fidelity Document", "Table and merges"],
    blockIndex: 6,
    contentHash: "42e8a1c923dc7ad9",
    blockKey:
      "heading:Sample Fidelity Document/Table and merges:6:42e8a1c923dc7ad9",
    heading: {
      level: 2,
      runs: [
        {
          text: "Table and merges",
          bold: true,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "table",
    headingPath: ["Sample Fidelity Document", "Table and merges"],
    blockIndex: 7,
    contentHash: "65abd133ba10d5ca",
    blockKey:
      "table:Sample Fidelity Document/Table and merges:7:65abd133ba10d5ca",
    rows: [
      [
        {
          blocks: [
            {
              paragraph: {
                align: null,
                runs: [
                  {
                    text: "Merged header across three columns",
                    bold: true,
                    italic: false,
                  },
                ],
              },
            },
          ],
          colspan: 3,
          rowspan: null,
        },
      ],
      [
        {
          blocks: [
            {
              paragraph: {
                align: null,
                runs: [
                  {
                    text: "Vertical merged cell",
                    bold: false,
                    italic: false,
                  },
                ],
              },
            },
          ],
          colspan: null,
          rowspan: 2,
        },
        {
          blocks: [
            {
              paragraph: {
                align: null,
                runs: [
                  {
                    text: "B2",
                    bold: false,
                    italic: false,
                  },
                ],
              },
            },
          ],
          colspan: null,
          rowspan: null,
        },
        {
          blocks: [
            {
              paragraph: {
                align: null,
                runs: [
                  {
                    text: "C2",
                    bold: false,
                    italic: false,
                  },
                ],
              },
            },
          ],
          colspan: null,
          rowspan: null,
        },
      ],
      [
        {
          blocks: [
            {
              paragraph: {
                align: null,
                runs: [
                  {
                    text: "B3",
                    bold: false,
                    italic: false,
                  },
                ],
              },
            },
          ],
          colspan: null,
          rowspan: null,
        },
        {
          blocks: [
            {
              paragraph: {
                align: null,
                runs: [
                  {
                    text: "C3",
                    bold: false,
                    italic: false,
                  },
                ],
              },
            },
          ],
          colspan: null,
          rowspan: null,
        },
      ],
    ],
    table: {
      autoWidth: true,
      layout: null,
      borders: {
        top: {
          none: false,
          css: "0.5pt solid #000000",
          color: "#000000",
        },
        left: {
          none: false,
          css: "0.5pt solid #000000",
          color: "#000000",
        },
        bottom: {
          none: false,
          css: "0.5pt solid #000000",
          color: "#000000",
        },
        right: {
          none: false,
          css: "0.5pt solid #000000",
          color: "#000000",
        },
        insideH: {
          none: false,
          css: "0.5pt solid #000000",
          color: "#000000",
        },
        insideV: {
          none: false,
          css: "0.5pt solid #000000",
          color: "#000000",
        },
      },
    },
  },
  {
    kind: "heading",
    headingPath: ["Sample Fidelity Document", "Embedded image"],
    blockIndex: 8,
    contentHash: "df97d4e8f481c322",
    blockKey:
      "heading:Sample Fidelity Document/Embedded image:8:df97d4e8f481c322",
    heading: {
      level: 2,
      runs: [
        {
          text: "Embedded image",
          bold: true,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "paragraph",
    headingPath: ["Sample Fidelity Document", "Embedded image"],
    blockIndex: 9,
    contentHash: "bd12efe07f320b12",
    blockKey:
      "paragraph:Sample Fidelity Document/Embedded image:9:bd12efe07f320b12",
    paragraph: {
      align: null,
      runs: [],
    },
  },
  {
    kind: "paragraph",
    headingPath: ["Sample Fidelity Document", "Embedded image"],
    blockIndex: 10,
    contentHash: "4f303961184d2a37",
    blockKey:
      "paragraph:Sample Fidelity Document/Embedded image:10:4f303961184d2a37",
    paragraph: {
      align: null,
      runs: [
        {
          text: "Size twelve body text",
          bold: false,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "paragraph",
    headingPath: ["Sample Fidelity Document", "Embedded image"],
    blockIndex: 11,
    contentHash: "01876e21797ae227",
    blockKey:
      "paragraph:Sample Fidelity Document/Embedded image:11:01876e21797ae227",
    paragraph: {
      align: null,
      runs: [
        {
          text: "Size eighteen body text",
          bold: false,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "paragraph",
    headingPath: ["Sample Fidelity Document", "Embedded image"],
    blockIndex: 12,
    contentHash: "27b2d36c1a868862",
    blockKey:
      "paragraph:Sample Fidelity Document/Embedded image:12:27b2d36c1a868862",
    paragraph: {
      align: null,
      runs: [
        {
          text: "Tight spacing paragraph",
          bold: false,
          italic: false,
        },
      ],
    },
  },
  {
    kind: "paragraph",
    headingPath: ["Sample Fidelity Document", "Embedded image"],
    blockIndex: 13,
    contentHash: "87170a8c7de42831",
    blockKey:
      "paragraph:Sample Fidelity Document/Embedded image:13:87170a8c7de42831",
    paragraph: {
      align: null,
      runs: [
        {
          text: "Loose spacing paragraph",
          bold: false,
          italic: false,
        },
      ],
    },
  },
];

// drawio 保真夹具（format-fidelity-a 票 4.2 / #2796）：真实 sample-fidelity.drawio
// 字节（base64），供 read_file_base64 返回。
window.FIDELITY_DRAWIO_BASE64 =
  "PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0iVVRGLTgiPz4KPG14ZmlsZSBob3N0PSJhcHAuZGlhZ3JhbXMubmV0IiB0eXBlPSJkZXZpY2UiPgogIDxkaWFncmFtIGlkPSJwYWdlMSIgbmFtZT0iUGFnZS0xIj4mbHQ7bXhHcmFwaE1vZGVsIGR4PSIxMjAwIiBkeT0iODAwIiBncmlkPSIxIiBncmlkU2l6ZT0iMTAiIGd1aWRlcz0iMSIgdG9vbHRpcHM9IjEiIGNvbm5lY3Q9IjEiIGFycm93cz0iMSIgZm9sZD0iMSIgcGFnZT0iMSIgcGFnZVNjYWxlPSIxIiBwYWdlV2lkdGg9Ijg1MCIgcGFnZUhlaWdodD0iMTEwMCIgbWF0aD0iMCIgc2hhZG93PSIwIiZndDsmbHQ7cm9vdCZndDsKJmx0O214Q2VsbCBpZD0iMCIvJmd0OwombHQ7bXhDZWxsIGlkPSIxIiBwYXJlbnQ9IjAiLyZndDsKJmx0O214Q2VsbCBpZD0iMiIgdmFsdWU9IlN0YXJ0IiBzdHlsZT0icm91bmRlZD0xO3doaXRlU3BhY2U9d3JhcDtodG1sPTE7ZmlsbENvbG9yPSNkNWU4ZDQ7c3Ryb2tlQ29sb3I9IzgyYjM2NjsiIHZlcnRleD0iMSIgcGFyZW50PSIxIiZndDsmbHQ7bXhHZW9tZXRyeSB4PSIxMDAiIHk9IjEwMCIgd2lkdGg9IjEyMCIgaGVpZ2h0PSI2MCIgYXM9Imdlb21ldHJ5Ii8mZ3Q7Jmx0Oy9teENlbGwmZ3Q7CiZsdDtteENlbGwgaWQ9IjMiIHZhbHVlPSJEYXRhYmFzZSIgc3R5bGU9InNoYXBlPWN5bGluZGVyMzt3aGl0ZVNwYWNlPXdyYXA7aHRtbD0xO2JvdW5kZWRMYmw9MTtiYWNrZ3JvdW5kT3V0bGluZT0xO3NpemU9MTU7ZmlsbENvbG9yPSNkYWU4ZmM7c3Ryb2tlQ29sb3I9IzZjOGViZjsiIHZlcnRleD0iMSIgcGFyZW50PSIxIiZndDsmbHQ7bXhHZW9tZXRyeSB4PSI0MDAiIHk9IjkwIiB3aWR0aD0iODAiIGhlaWdodD0iODAiIGFzPSJnZW9tZXRyeSIvJmd0OyZsdDsvbXhDZWxsJmd0OwombHQ7bXhDZWxsIGlkPSI0IiB2YWx1ZT0iRG9jdW1lbnQiIHN0eWxlPSJzaGFwZT1kb2N1bWVudDt3aGl0ZVNwYWNlPXdyYXA7aHRtbD0xO2JvdW5kZWRMYmw9MTtmaWxsQ29sb3I9I2ZmZjJjYztzdHJva2VDb2xvcj0jZDZiNjU2OyIgdmVydGV4PSIxIiBwYXJlbnQ9IjEiJmd0OyZsdDtteEdlb21ldHJ5IHg9IjQwMCIgeT0iMjYwIiB3aWR0aD0iODAiIGhlaWdodD0iNjAiIGFzPSJnZW9tZXRyeSIvJmd0OyZsdDsvbXhDZWxsJmd0OwombHQ7bXhDZWxsIGlkPSI1IiB2YWx1ZT0iQ29udGFpbmVyIiBzdHlsZT0ic3dpbWxhbmU7d2hpdGVTcGFjZT13cmFwO2h0bWw9MTtzdGFydFNpemU9MzA7ZmlsbENvbG9yPSNmNWY1ZjU7c3Ryb2tlQ29sb3I9IzY2NjY2NjsiIHZlcnRleD0iMSIgcGFyZW50PSIxIiZndDsmbHQ7bXhHZW9tZXRyeSB4PSI4MCIgeT0iMjQwIiB3aWR0aD0iMjQwIiBoZWlnaHQ9IjE2MCIgYXM9Imdlb21ldHJ5Ii8mZ3Q7Jmx0Oy9teENlbGwmZ3Q7CiZsdDtteENlbGwgaWQ9IjYiIHZhbHVlPSJDaGlsZCIgc3R5bGU9InJvdW5kZWQ9MTt3aGl0ZVNwYWNlPXdyYXA7aHRtbD0xO2ZpbGxDb2xvcj0jZTFkNWU3O3N0cm9rZUNvbG9yPSM5NjczYTY7IiB2ZXJ0ZXg9IjEiIHBhcmVudD0iNSImZ3Q7Jmx0O214R2VvbWV0cnkgeD0iNDAiIHk9IjYwIiB3aWR0aD0iMTAwIiBoZWlnaHQ9IjUwIiBhcz0iZ2VvbWV0cnkiLyZndDsmbHQ7L214Q2VsbCZndDsKJmx0O214Q2VsbCBpZD0iNyIgdmFsdWU9IkNoaWxkMiIgc3R5bGU9InJvdW5kZWQ9MTt3aGl0ZVNwYWNlPXdyYXA7aHRtbD0xO2ZpbGxDb2xvcj0jZTFkNWU3O3N0cm9rZUNvbG9yPSM5NjczYTY7IiB2ZXJ0ZXg9IjEiIHBhcmVudD0iNSImZ3Q7Jmx0O214R2VvbWV0cnkgeD0iMTYwIiB5PSI2MCIgd2lkdGg9IjYwIiBoZWlnaHQ9IjUwIiBhcz0iZ2VvbWV0cnkiLyZndDsmbHQ7L214Q2VsbCZndDsKJmx0O214Q2VsbCBpZD0iOCIgc3R5bGU9ImVkZ2VTdHlsZT1vcnRob2dvbmFsRWRnZVN0eWxlO3JvdW5kZWQ9MDtvcnRob2dvbmFsTG9vcD0xO2pldHR5U2l6ZT1hdXRvO2h0bWw9MTsiIGVkZ2U9IjEiIHBhcmVudD0iMSIgc291cmNlPSIyIiB0YXJnZXQ9IjMiJmd0OyZsdDtteEdlb21ldHJ5IHJlbGF0aXZlPSIxIiBhcz0iZ2VvbWV0cnkiJmd0OyZsdDtBcnJheSBhcz0icG9pbnRzIiZndDsmbHQ7bXhQb2ludCB4PSIzMDAiIHk9IjEzMCIvJmd0OyZsdDtteFBvaW50IHg9IjMwMCIgeT0iMTMwIi8mZ3Q7Jmx0Oy9BcnJheSZndDsmbHQ7L214R2VvbWV0cnkmZ3Q7Jmx0Oy9teENlbGwmZ3Q7CiZsdDtteENlbGwgaWQ9IjkiIHN0eWxlPSJlZGdlU3R5bGU9b3J0aG9nb25hbEVkZ2VTdHlsZTtyb3VuZGVkPTA7b3J0aG9nb25hbExvb3A9MTtqZXR0eVNpemU9YXV0bztodG1sPTE7IiBlZGdlPSIxIiBwYXJlbnQ9IjEiIHNvdXJjZT0iMiIgdGFyZ2V0PSI0IiZndDsmbHQ7bXhHZW9tZXRyeSByZWxhdGl2ZT0iMSIgYXM9Imdlb21ldHJ5IiZndDsmbHQ7QXJyYXkgYXM9InBvaW50cyImZ3Q7Jmx0O214UG9pbnQgeD0iMjYwIiB5PSIxMzAiLyZndDsmbHQ7bXhQb2ludCB4PSIyNjAiIHk9IjI5MCIvJmd0OyZsdDsvQXJyYXkmZ3Q7Jmx0Oy9teEdlb21ldHJ5Jmd0OyZsdDsvbXhDZWxsJmd0OwombHQ7L3Jvb3QmZ3Q7Jmx0Oy9teEdyYXBoTW9kZWwmZ3Q7PC9kaWFncmFtPgogIDxkaWFncmFtIGlkPSJwYWdlMiIgbmFtZT0iQ29tcHJlc3NlZC1QYWdlIiBjb21wcmVzc2VkPSJUcnVlIj4xWlpOYzlvd0VJWi9qZSt5QllRY2dkTDBrRTQ3dzZGbklTMjJHdG5ya2RjQjk5ZFh4dklYaHBaT2srbjBoUFJxVjFvOXJ5UVQ4RTE2ZXJJaVR6NmpBaE5FVEowQy9pR0lvakJpelAzVVN0VW95MWFJclZZK3FCZDIrZ2Q0c1EwcnRZSmlGRWlJaG5RK0ZpVm1HVWdhYWNKYVBJN0REbWpHcStZaWhvbXdrOEpNMVc5YVVlSjNNV2U5L2dsMG5MUXJoKzMrVXRFR2U2RkloTUxqUU9MYmdHOHNJdFV0dGdwcWloc3dOYjhXVFpQNjhYWkFWNTZGak83TjhRVzlDbFA2WGE1TW5naGZKbFh0M2wyYXcrdzY2Mk9pQ1hhNWtQWEkwVG50dElSUzQzcWhheDYwTVJzMGFNOTUvTENVSUtYVEM3TDRBb09SL1hJK2MrajQybGNBbHVCMGN5ZGhSOGtkTDhBVXlGWXVwRDliVFVwMTBULzJQblZhTXZCbzZUWGhqMGJjVGQxeTR4dlg4Tnh1WXd3bkdOZEFVNHJPOTd4dXlzcm9USUhsditlNXg5SkZxdWQ5SndqNUV0dGEvVktTbXdhOFhqVDNKWnhQVGRpSFNoM1lOUk5DOXNBZjRXMU1tTjFod3ZJZFBZZ21IanlKTkwxdGdrSlpwdWU5L2JFSGw0ZjhBSXZyaDF3OVBPNFpleCsrbk4zSGQvRkdmUG4wVVZEdWZmUmR0SlJnakprdzIxNWQyNGFjRzY4aDlESFBpTGxuK1IySUt2L1lpNUp3akw1WnMxN28xOVJjWFZoYWVmSEZJR0Zqb09FZG5kSzFZQVRwMS9IODExaWRVMWZXaW1vUWtLUE9xQmpNL0xVV2V0UDQ1YVZZc0F2dXpZeTlDMTFwZHhzeis0K01DYThZRS8wTFkyYUxzVEhSN0crTmNVcjdCVzh6K3Y5QmZQc1Q8L2RpYWdyYW0+CjwvbXhmaWxlPgo=";

// 最小 Visio OOXML 夹具（drawio-editing 2.1）：含 [Content_Types].xml +
// visio/document.xml + visio/pages/pages.xml + visio/pages/page1.xml，
// 与 .artifacts/drawio-editing/minimal.vsdx 同结构（spike 验过的导入路径）。
window.__MINIMAL_VSDX_BASE64__ =
  "UEsDBBQAAAAIAGy2n12hGWVx4gAAAOEBAAATABwAW0NvbnRlbnRfVHlwZXNdLnhtbFVUCQAD7Gs2a+xrNmt1eAsAAQT1AQAABAAAAACVkU1OxDAMhfecIsoWNemwQAg1nQU/S2AxHMBKPJ2IxomSTJm5PW4rtqBuLMXP73u20u0vYRQT5uIjGblTrRRINjpPg5Gfh9fmQYpSgRyMkdDIKxa572+6wzVhEWymYuSp1vSodbEnDFBUTEisHGMOUPmZB53AfsGA+q5t77WNVJFqU2eG7LtnPMJ5rOLlwu11EbZL8bTOzVFGQkqjt1BZ1rOq++6d987eofiAXN8g8JSePAO0i/Yc2Kr+5kzkVCjN4lEuwzdfrQJ4uv03IfE1Za1bQhbDFvpuK/0Xrpcf6n8AUEsDBAoAAAAAAGy2n10AAAAAAAAAAAAAAAAGABwAdmlzaW8vVVQJAAPsazZr7Gs2a3V4CwABBPUBAAAEAAAAAFBLAwQUAAAACABstp9dvdNAKYYAAACmAAAAEgAcAHZpc2lvL2RvY3VtZW50LnhtbFVUCQAD7Gs2a+xrNmt1eAsAAQT1AQAABAAAAABVzT0OwjAMQOGdU0TeqdtOCCXpUnEBfvYodWmkxkZ1qOD2lIGBA7zv2e6VZ7PSoknYQVPVYIijDInvDq6X0/4ARkvgIczC5OBNCp3f2Vvail7iMxMXsyGsDqZSHkdEjRPloFVOcRGVsVRRMso4pki4fkNs66bFHBKDtz/lTKVsW0Vv8Y/3H1BLAwQKAAAAAABstp9dAAAAAAAAAAAAAAAADAAcAHZpc2lvL19yZWxzL1VUCQAD7Gs2a+xrNmt1eAsAAQT1AQAABAAAAABQSwMECgAAAAAAbLafXQAAAAAAAAAAAAAAAAwAHAB2aXNpby9wYWdlcy9VVAkAA+xrNmvsazZrdXgLAAEE9QEAAAQAAAAAUEsDBBQAAAAIAGy2n12QNKJmGAEAALwBAAAVABwAdmlzaW8vcGFnZXMvcGFnZTEueG1sVVQJAAPsazZr7Gs2a3V4CwABBPUBAAAEAAAAAGVQTUsDMRC9+ytC7nbaKiIlm4KuRcGD0Cq7x5DO7gbyRRJL+++dbmsVenp5bzJv3oxY7p1lO0zZBF/x2WTKGXodtsb3Ff/crG4fOctF+a2ywWPFD5j5Ut6ID9Xjc/AFfcmMPHyu+FBKXABkPaBTeeKMTiGHrkx0cBC6zmiEnaFJMJ/O5uCU8fzUu0hX3SGip1oXklOFaOrPFnXQ347Gksn0ARJaVSh7HkzMo9siR6UpaUyYMe2QS7EeVMR8RvZW06KcbQ6Rfo0SZ+/G47ocLCl0gZWx9o9tcF8uTIojla9obWBf67oRMAqiWVHSWS3FE/bGN3Iu4Pw6Ke1FaaV48dtG3gsY8chaeTcyqsHFCcZwv0j54f/V5Q9QSwMEFAAAAAgAbLafXQqCmHTsAAAAaAEAABUAHAB2aXNpby9wYWdlcy9wYWdlcy54bWxVVAkAA+xrNmvsazZrdXgLAAEE9QEAAAQAAAAAZY/BasMwDIbve4qge+OkG2MU2z2sDAZjDNqO5GhcJTHEVrC8bnv7uW3GCjtJn6T/lyTXX34sjhjZUVBQlxUUGCwdXOgV7HdPiwcoOJlwMCMFVPCNDGt9I99Mj1xkcWAFQ0rTSgi2A3rDpXc2ElOXSkteUNc5i+Lo8gqxrOql8MYFuGhX8Z+aJgy511H0JmWM/WyxIfvhMaRsUt2LiKNJ+Wge3MSgzwcVzxsF+YNX43Gv4FRa1Bf8o3eHn1trxlya6TGbYmwU3F1zq+B29t0OiEnLFxdwR1o2upKi0bI9xVZL8dsQV8PnfA6sfwBQSwMECgAAAAAAbLafXQAAAAAAAAAAAAAAAAYAHABfcmVscy9VVAkAA+xrNmvsazZrdXgLAAEE9QEAAAQAAAAAUEsDBBQAAAAIAGy2n10PuQ1QtgAAABcBAAALABwAX3JlbHMvLnJlbHNVVAkAA+xrNmvsazZrdXgLAAEE9QEAAAQAAAAAZc/NasMwDAfw+57C6N4o6WGUEie3Qq8jewBjq4lZbBnLK8vbz1AKDT3q68df/fgXVnWnLJ6jhq5pQVG07HycNXxPl8MJlBQTnVk5koaNBMbho/+i1ZR6I4tPoioSRcNSSjojil0oGGk4UayTG+dgSi3zjMnYHzMTHtv2E/OrAcPOVFenIV9dB2raEr3ZwdvMwrfSWA549zV/Rbt2j6Jj+xsolqqYPFPR8Fh99puaD3DocffP8A9QSwECHgMUAAAACABstp9doRllceIAAADhAQAAEwAYAAAAAAABAAAApIEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFVUBQAD7Gs2a3V4CwABBPUBAAAEAAAAAFBLAQIeAwoAAAAAAGy2n10AAAAAAAAAAAAAAAAGABgAAAAAAAAAEADtQS8BAAB2aXNpby9VVAUAA+xrNmt1eAsAAQT1AQAABAAAAABQSwECHgMUAAAACABstp9dvdNAKYYAAACmAAAAEgAYAAAAAAABAAAApIFvAQAAdmlzaW8vZG9jdW1lbnQueG1sVVQFAAPsazZrdXgLAAEE9QEAAAQAAAAAUEsBAh4DCgAAAAAAbLafXQAAAAAAAAAAAAAAAAwAGAAAAAAAAAAQAO1BQQIAAHZpc2lvL19yZWxzL1VUBQAD7Gs2a3V4CwABBPUBAAAEAAAAAFBLAQIeAwoAAAAAAGy2n10AAAAAAAAAAAAAAAAMABgAAAAAAAAAEADtQYcCAAB2aXNpby9wYWdlcy9VVAUAA+xrNmt1eAsAAQT1AQAABAAAAABQSwECHgMUAAAACABstp9dkDSiZhgBAAC8AQAAFQAYAAAAAAABAAAApIHNAgAAdmlzaW8vcGFnZXMvcGFnZTEueG1sVVQFAAPsazZrdXgLAAEE9QEAAAQAAAAAUEsBAh4DFAAAAAgAbLafXQqCmHTsAAAAaAEAABUAGAAAAAAAAQAAAKSBNAQAAHZpc2lvL3BhZ2VzL3BhZ2VzLnhtbFVUBQAD7Gs2a3V4CwABBPUBAAAEAAAAAFBLAQIeAwoAAAAAAGy2n10AAAAAAAAAAAAAAAAGABgAAAAAAAAAEADtQW8FAABfcmVscy9VVAUAA+xrNmt1eAsAAQT1AQAABAAAAABQSwECHgMUAAAACABstp9dD7kNULYAAAAXAQAACwAYAAAAAAABAAAApIGvBQAAX3JlbHMvLnJlbHNVVAUAA+xrNmt1eAsAAQT1AQAABAAAAABQSwUGAAAAAAkACQD0AgAAqgYAAAAA";

// ── AI entry (C4) mock state ─────────────────────────────────
// config 持久化到 localStorage：模拟真实「配置文件在重启后仍在」，
// 否则 reload 后 load_config 又回到默认响应，无法测持久化。
var aiState = { config: null, snapshots: [], seq: 0 };
try {
  var __persisted = localStorage.getItem("__mock_config");
  if (__persisted) {
    aiState.config = JSON.parse(__persisted);
  }
} catch (e) {
  /* 忽略 */
}

// 环境迁移（MIG-1..MIG-5）mock state：导出包 / 迁移快照均在内存，
// 不碰真实文件系统；测试用 window.__biaoyue_migration_env__ 注入初始环境。
var migrationState = {
  // 环境 = 一份 config 快照（与 aiState.config 同形状），导出/恢复都作用在它上面。
  env: null,
  package: null,
  exports: [],
  snapshots: [],
  seq: 0,
};
window.__biaoyue_migration_env__ = null;
window.__biaoyue_migration_exports__ = [];
window.__biaoyue_migration_snapshots__ = [];
function migrationEnv() {
  // 测试注入优先（window.__biaoyue_migration_env__）：非空时始终以注入为准，
  // 使测试改环境后导出/快照读到的就是改后值。
  var injected = window.__biaoyue_migration_env__;
  if (injected && typeof injected === "object") {
    migrationState.env = JSON.parse(JSON.stringify(injected));
    return migrationState.env;
  }
  if (!migrationState.env) {
    migrationState.env = aiState.config
      ? JSON.parse(JSON.stringify(aiState.config))
      : {};
  }
  return migrationState.env;
}
function migrationStamp() {
  migrationState.seq += 1;
  return (
    new Date().toISOString().replace(/[:.]/g, "-") +
    "-" +
    String(migrationState.seq)
  );
}

// ── 数据面（html-toolbar）mock state ─────────────────────────
// 默认集合与 src-tauri/src/resources/html-toolbar.default.json 逐项一致；
// 测试用 window.__biaoyue_surface_items__ 覆盖默认项，用
// window.__biaoyue_surface_error__ 模拟加载失败。
var DEFAULT_SURFACE_ITEMS = [
  { id: "ai-rewrite", label: "改写", icon: "edit", group: "ai" },
  { id: "ai-translate", label: "翻译", icon: "globe", group: "ai" },
  { id: "ai-polish", label: "润色", icon: "sparkle", group: "ai" },
  { id: "format-bold", label: "粗体", icon: "bold", group: "format" },
  { id: "format-italic", label: "斜体", icon: "italic", group: "format" },
  {
    id: "format-underline",
    label: "下划线",
    icon: "underline",
    group: "format",
  },
  { id: "format-strike", label: "删除线", icon: "strike", group: "format" },
  { id: "format-code", label: "行内代码", icon: "code", group: "format" },
  { id: "format-link", label: "链接", icon: "link", group: "format" },
  { id: "insert-snippet", label: "插入片段", icon: "quote", group: "format" },
  { id: "align-left", label: "左对齐", icon: "alignLeft", group: "align" },
  { id: "align-center", label: "居中", icon: "alignCenter", group: "align" },
  { id: "align-right", label: "右对齐", icon: "alignRight", group: "align" },
];

// ── 数据面（menus）mock state ───────────────────────────────
// 默认集合与 src-tauri/src/resources/menus.default.json 逐项一致；
// 测试用 window.__biaoyue_menu_items__ 覆盖默认项（整组替换）。
var DEFAULT_NEW_DOC_ITEMS = [
  { filenamePattern: "未命名", templateId: "", initialContent: "" },
];

function newDocItems() {
  var override = window.__biaoyue_new_doc__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_NEW_DOC_ITEMS);
}

var DEFAULT_MENU_ITEMS = [
  {
    id: "pane-new-file",
    group: "pane-header",
    order: 1,
    label: "新建文件",
    icon: "file",
    action: "new-file",
    enabled: true,
  },
  {
    id: "pane-new-excalidraw",
    group: "pane-header",
    order: 2,
    label: "新建 Excalidraw 白板",
    icon: "excalidraw",
    action: "new-excalidraw-file",
    enabled: true,
  },
  {
    id: "pane-new-drawio",
    group: "pane-header",
    order: 3,
    label: "新建 Drawio 图",
    icon: "drawio",
    action: "new-drawio-file",
    enabled: true,
  },
  {
    id: "pane-split-right",
    group: "pane-header",
    order: 4,
    label: "右分",
    icon: "splitRight",
    action: "splitRight",
    enabled: true,
  },
  {
    id: "pane-split-down",
    group: "pane-header",
    order: 5,
    label: "下分",
    icon: "splitDown",
    action: "splitDown",
    enabled: true,
  },
  {
    id: "pane-mode-toggle",
    group: "pane-header",
    order: 6,
    label: "预览/编辑",
    icon: "eye",
    action: "toggleMode",
    enabled: true,
  },
  {
    id: "pane-source",
    group: "pane-header",
    order: 7,
    label: "源码模式",
    icon: "code",
    action: "source",
    enabled: true,
  },
  {
    id: "pane-presentation",
    group: "pane-header",
    order: 8,
    label: "演示",
    icon: "play",
    action: "presentation",
    enabled: true,
  },
  {
    id: "pane-close",
    group: "pane-header",
    order: 9,
    label: "关闭此格",
    icon: "close",
    action: "closePane",
    enabled: true,
  },
  {
    id: "export-docx",
    group: "export-submenu",
    order: 1,
    label: "Word",
    icon: "exportWord",
    action: "exportDocx",
    enabled: true,
  },
  {
    id: "export-mdpkg",
    group: "export-submenu",
    order: 2,
    label: ".mdpkg",
    icon: "exportMdpkg",
    action: "exportMdpkg",
    enabled: true,
  },
  {
    id: "export-png",
    group: "export-submenu",
    order: 3,
    label: "图片",
    icon: "image",
    action: "exportPng",
    enabled: true,
  },
  {
    id: "export-pdf",
    group: "export-submenu",
    order: 4,
    label: "PDF",
    icon: "pdf",
    action: "exportPdf",
    enabled: true,
  },
  {
    id: "export-html",
    group: "export-submenu",
    order: 5,
    label: "HTML",
    icon: "html",
    action: "exportHtml",
    enabled: true,
  },
  {
    id: "export-zip",
    group: "export-submenu",
    order: 6,
    label: "ZIP",
    icon: "exportZip",
    action: "exportZip",
    enabled: true,
  },
  {
    id: "tab-preview",
    group: "tab-context",
    order: 1,
    label: "悬浮小窗",
    icon: "pip",
    action: "previewTab",
    enabled: true,
  },
  {
    id: "tab-move-submenu",
    group: "tab-context",
    order: 2,
    label: "页签迁移",
    icon: "moveTo",
    action: "moveTabSubmenu",
    enabled: true,
  },
  {
    id: "tab-add-field",
    group: "tab-context",
    order: 3,
    label: "添加字段",
    icon: "plus",
    action: "addField",
    enabled: true,
  },
  {
    id: "tab-export",
    group: "tab-context",
    order: 4,
    label: "导出",
    icon: "export",
    action: "export",
    enabled: true,
  },
  {
    id: "tab-print",
    group: "tab-context",
    order: 5,
    label: "打印",
    icon: "print",
    action: "print",
    enabled: true,
  },
  {
    id: "tab-copy-path",
    group: "tab-context",
    order: 6,
    label: "复制路径",
    icon: "copyPath",
    action: "copyPath",
    enabled: true,
  },
  {
    id: "tab-copy-file",
    group: "tab-context",
    order: 7,
    label: "复制文件",
    icon: "copyFile",
    action: "copyFile",
    enabled: true,
  },
  {
    id: "tab-reveal",
    group: "tab-context",
    order: 8,
    label: "打开文件位置",
    icon: "locate",
    action: "reveal",
    enabled: true,
  },
  {
    id: "tab-move",
    group: "tab-context",
    order: 9,
    label: "移动到…",
    icon: "moveTo",
    action: "moveTo",
    enabled: true,
  },
  {
    id: "tab-reload",
    group: "tab-context",
    order: 10,
    label: "重新加载",
    icon: "refresh",
    action: "reload",
    enabled: true,
  },
  {
    id: "tab-close",
    group: "tab-context",
    order: 11,
    label: "关闭",
    icon: "close",
    action: "closeTab",
    enabled: true,
  },
  {
    id: "tab-close-others",
    group: "tab-context",
    order: 12,
    label: "关闭其他",
    icon: "closeOthers",
    action: "closeOthers",
    enabled: true,
  },
  {
    id: "tab-move-left",
    group: "tab-move-submenu",
    order: 1,
    label: "左分栏",
    icon: "splitLeft",
    action: "moveTabLeft",
    enabled: true,
  },
  {
    id: "tab-move-right",
    group: "tab-move-submenu",
    order: 2,
    label: "右分栏",
    icon: "splitRight",
    action: "moveTabRight",
    enabled: true,
  },
  {
    id: "tab-move-up",
    group: "tab-move-submenu",
    order: 3,
    label: "上分栏",
    icon: "splitUp",
    action: "moveTabUp",
    enabled: true,
  },
  {
    id: "tab-move-down",
    group: "tab-move-submenu",
    order: 4,
    label: "下分栏",
    icon: "splitDown",
    action: "moveTabDown",
    enabled: true,
  },
  {
    id: "preview-open-folder",
    group: "preview-context",
    order: 1,
    label: "打开所在文件夹",
    icon: "folder",
    action: "openFolder",
    enabled: true,
  },
  {
    id: "preview-save-as",
    group: "preview-context",
    order: 2,
    label: "另存为…",
    icon: "export",
    action: "saveAs",
    enabled: true,
  },
  {
    id: "preview-copy-path",
    group: "preview-context",
    order: 3,
    label: "复制文件路径",
    icon: "copyPath",
    action: "copyPath",
    enabled: true,
  },
  {
    id: "preview-close",
    group: "preview-context",
    order: 4,
    label: "关闭预览",
    icon: "close",
    action: "closePreview",
    enabled: true,
  },
  {
    id: "ai-preset-theme-groups",
    group: "ai-float-presets",
    order: 1,
    label: "按主题分组",
    icon: "grid",
    action: "preset:theme-groups",
    enabled: true,
  },
  {
    id: "ai-preset-pinned-recent-only",
    group: "ai-float-presets",
    order: 2,
    label: "只留收藏和最近",
    icon: "pin",
    action: "preset:pinned-recent-only",
    enabled: true,
  },
  {
    id: "ai-preset-pinned-scale",
    group: "ai-float-presets",
    order: 3,
    label: "收藏段放大",
    icon: "zoomIn",
    action: "preset:pinned-scale",
    enabled: true,
  },
  {
    id: "ai-preset-grid-list",
    group: "ai-float-presets",
    order: 4,
    label: "网格改列表",
    icon: "grid",
    action: "preset:grid-list",
    enabled: true,
  },
  {
    id: "ai-preset-grid-group-type",
    group: "ai-float-presets",
    order: 5,
    label: "网格按类型分组",
    icon: "grid",
    action: "preset:grid-group-type",
    enabled: true,
  },
  {
    id: "ai-preset-unread-filter",
    group: "ai-float-presets",
    order: 6,
    label: "加未读筛选",
    icon: "eye",
    action: "preset:unread-filter",
    enabled: true,
  },
];

// ── 数据面（icons）mock state ───────────────────────────────
// 默认集合与 src-tauri/src/resources/icons.default.json 逐项一致；
// 测试用 window.__biaoyue_icon_items__ 覆盖（map 型逐键深合并）。
var DEFAULT_ICON_ITEMS = [
  {
    key: "markdown",
    label: "Markdown",
    s: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z M8.5 16.5V10L12 14.2L15.5 10V16.5",
  },
  {
    key: "html",
    label: "HTML",
    s: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z M10 12l-2 2.5L10 17 M14 12l2 2.5L14 17 M13 11l-2 7",
  },
  {
    key: "text",
    label: "文本",
    s: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z M9.5 12h5 M9.5 15h5 M9.5 18h3",
  },
  {
    key: "pdf",
    label: "PDF",
    s: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z M9.5 17V11h2.6a2 2 0 010 4H9.5",
  },
  { key: "video", label: "视频", s: "M3.5 6h17v12h-17z M10 9.5l5 2.5-5 2.5z" },
  {
    key: "image",
    label: "图片",
    s: "M3.5 5h17v14h-17z M8 10.2a1.4 1.4 0 110-2.8 1.4 1.4 0 010 2.8z M5 17.5l4.5-5 3 3.2 2-2.2 4.5 4",
  },
  { key: "code", label: "代码", s: "M9 8l-5 4 5 4 M15 8l5 4-5 4" },
  {
    key: "audio",
    label: "音频",
    s: "M10 18V7l7-2v11 M10 18a2 2 0 11-4 0 2 2 0 014 0z M17 16a2 2 0 11-4 0 2 2 0 014 0z",
  },
  {
    key: "xmind",
    label: "思维导图",
    s: "M12 12m-2.5 0a2.5 2.5 0 105 0 2.5 2.5 0 10-5 0 M12 9.5V5.5 M12 5.5l-3 2.5 M12 5.5l3 2.5 M9.5 13.5l-4 3 M14.5 13.5l4 3 M5.5 19.5h3.5 M15 19.5h3.5",
  },
  { key: "excalidraw", label: "白板", s: "M4 20l3.5-9.5 4 4.5L20 6 M14 15h6" },
  {
    key: "drawio",
    label: "流程图",
    s: "M4 6.5h5v4H4z M15 13.5h5v4h-5z M9 8.5h3.5a2 2 0 012 2v1 M17.5 13.5H14a2 2 0 01-2-2v-1",
  },
  {
    key: "docx",
    label: "Word 文档",
    s: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z M9.5 17l1.6-6 1.6 6 M13.5 17l1.6-6 1.6 6",
  },
  {
    key: "xlsx",
    label: "Excel 表格",
    s: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z M9 4v16 M15 4v16 M4 10h16 M4 14h16",
  },
  {
    key: "pptx",
    label: "PPT 演示",
    s: "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2z M12 9.5l4 2.5-4 2.5z",
  },
  { key: "folder", label: "文件夹", s: "M3.5 7h6l2 2h9v10h-17z" },
  {
    key: "moveTo",
    label: "移动到",
    s: "M8 5h5a5 5 0 0 1 5 5v1 M18 7.5L21.5 11 18 14.5 M8 19h13",
  },
  {
    key: "clock",
    label: "时钟",
    s: "M12 4a8 8 0 1 1 0 16 8 8 0 1 1 0-16 M12 7.5V12l3 2",
  },
  { key: "file", label: "文件", s: "M6 3h8l4 4v14H6z M14 3v4h4" },
  {
    key: "attachment",
    label: "附件",
    s: "M9 13l6.5-6.5a3 3 0 014.2 4.2l-7.5 7.5a5 5 0 01-7.1-7.1l7.5-7.5",
  },
  { key: "close", label: "关闭", s: "M6.5 6.5l11 11 M17.5 6.5l-11 11" },
  {
    key: "closeOthers",
    label: "关闭其他",
    parts: [{ s: "M4 4l6 6M10 4l-6 6" }, { s: "M14 7h6" }, { s: "M14 13h6" }],
  },
  {
    key: "search",
    label: "搜索",
    s: "M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13z M15.5 15.5L21 21",
  },
  {
    key: "sun",
    label: "浅色",
    s: "M12 8a4 4 0 100 8 4 4 0 000-8z M12 2.5v2 M12 19.5v2 M2.5 12h2 M19.5 12h2",
  },
  {
    key: "sunBright",
    label: "亮色",
    s: "M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z M12 2.5v3 M20.23 7.25l-1.9 1.1 M20.23 16.75l-1.9 -1.1 M12 21.5v-3 M3.77 16.75l1.9 -1.1 M3.77 7.25l1.9 1.1",
  },
  {
    key: "sunWarm",
    label: "暖色",
    s: "M12 8.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7z M12 2.5v2.2 M12 19.3v2.2 M2.5 12h2.2 M19.3 12h2.2",
  },
  {
    key: "moon",
    label: "深色",
    s: "M13.5 3a9 9 0 107.5 12.9A7.2 7.2 0 0113.5 3z",
  },
  { key: "monitor", label: "跟随系统", s: "M4 5h16v11H4z M9.5 18.5h5" },
  {
    key: "pin",
    label: "钉住",
    s: "M9 4h6 M12 4v1.4 M9.4 6.4h5.2l1.2 3.4H8.2L9.4 6.4z M8.4 9.8h7.2 M12 9.8v6.2",
  },
  {
    key: "pinOff",
    label: "取消钉住",
    s: "M9 4h6 M12 4v1.4 M9.4 6.4h5.2l1.2 3.4H8.2L9.4 6.4z M8.4 9.8h7.2 M12 9.8v6.2 M7.4 16.6L16.6 7.4",
  },
  {
    key: "grid",
    label: "网格概览",
    s: "M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z",
  },
  { key: "check", label: "完成", s: "M5 12.5l4.5 4.5L19 7.5" },
  {
    key: "lock",
    label: "锁定",
    s: "M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M7 11V7a5 5 0 0 1 10 0v4",
  },
  {
    key: "warning",
    label: "警告",
    s: "M12 3.5l9.5 16H2.5z M12 9.5v4.5 M11.4 16.6h1.2",
  },
  {
    key: "settings",
    label: "设置",
    s: "M18.6 10.1L20.3 10A0.6 0.6 0 0 1 21 10.6L21 13.4A0.6 0.6 0 0 1 20.3 14L18.6 13.9A0.6 0.6 0 0 0 18 14.2L17.4 15.3A0.6 0.6 0 0 0 17.5 16L18.8 17.2A0.6 0.6 0 0 1 18.7 18.1L16.5 19.9A0.6 0.6 0 0 1 15.6 19.8L14.6 18.3A0.6 0.6 0 0 0 14 18L12.8 18.3A0.6 0.6 0 0 0 12.4 18.8L12.1 20.6A0.6 0.6 0 0 1 11.4 21.1L8.6 20.4A0.6 0.6 0 0 1 8.2 19.7L8.7 18A0.6 0.6 0 0 0 8.5 17.3L7.6 16.6A0.6 0.6 0 0 0 6.9 16.5L5.4 17.4A0.6 0.6 0 0 1 4.5 17.2L3.3 14.6A0.6 0.6 0 0 1 3.6 13.8L5.3 13.2A0.6 0.6 0 0 0 5.7 12.6L5.7 11.4A0.6 0.6 0 0 0 5.3 10.8L3.6 10.2A0.6 0.6 0 0 1 3.3 9.4L4.5 6.8A0.6 0.6 0 0 1 5.4 6.6L6.9 7.5A0.6 0.6 0 0 0 7.6 7.4L8.5 6.7A0.6 0.6 0 0 0 8.7 6L8.2 4.3A0.6 0.6 0 0 1 8.6 3.6L11.4 2.9A0.6 0.6 0 0 1 12.1 3.4L12.4 5.2A0.6 0.6 0 0 0 12.8 5.7L14 6A0.6 0.6 0 0 0 14.6 5.7L15.6 4.2A0.6 0.6 0 0 1 16.5 4.1L18.7 5.9A0.6 0.6 0 0 1 18.8 6.8L17.5 8A0.6 0.6 0 0 0 17.4 8.7L18 9.8A0.6 0.6 0 0 0 18.6 10.1Z M12 8.8a3.2 3.2 0 1 0 0 6.4a3.2 3.2 0 1 0 0 -6.4z",
  },
  {
    key: "expand",
    label: "全屏格",
    s: "M4 9V4h5 M15 4h5v5 M4 15v5h5 M15 20h5v-5",
  },
  {
    key: "collapse",
    label: "退出全屏",
    s: "M4 9h5V4 M20 9h-5V4 M4 15h5v5 M20 15h-5v5",
  },
  {
    key: "more",
    label: "更多",
    d: "M5 11h2.4v2.4H5z M10.8 11h2.4v2.4h-2.4z M16.6 11h2.4v2.4h-2.4z",
  },
  {
    key: "eye",
    label: "预览",
    s: "M2.5 12c2.2-3.4 5.6-5.4 9.5-5.4s7.3 2 9.5 5.4c-2.2 3.4-5.6 5.4-9.5 5.4s-7.3-2-9.5-5.4z M12 9.4a2.6 2.6 0 100 5.2 2.6 2.6 0 000-5.2z",
  },
  {
    key: "eyeOff",
    label: "隐藏字段",
    s: "M2.5 12c2.2-3.4 5.6-5.4 9.5-5.4s7.3 2 9.5 5.4c-2.2 3.4-5.6 5.4-9.5 5.4s-7.3-2-9.5-5.4z M12 9.4a2.6 2.6 0 100 5.2 2.6 2.6 0 000-5.2z M5.2 5.2l13.6 13.6",
  },
  { key: "plus", label: "添加", s: "M12 5v14 M5 12h14" },
  {
    key: "pencil",
    label: "编辑",
    s: "M4 20h4l10.4-10.4-4-4L4 16z M14.4 5.6l1.5-1.5a1 1 0 011.4 0l2.6 2.6a1 1 0 010 1.4l-1.5 1.5z",
  },
  { key: "export", label: "导出", s: "M12 15V3 M8 7l4-4 4 4 M4 14v6h16v-6" },
  {
    key: "exportWord",
    label: "Word 导出",
    s: "M6 3h8l4 4v14H6z M14 3v4h4 M8.5 9.5l1.6 6.5 1.9-4.3 1.9 4.3 1.6-6.5",
  },
  {
    key: "exportZip",
    label: "ZIP 导出",
    s: "M4 5h16v14H4z M12 5v14 M10.6 8h2.8 M10.6 11h2.8 M10.6 14h2.8",
  },
  {
    key: "exportMdpkg",
    label: ".mdpkg 导出",
    s: "M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9",
  },
  {
    key: "print",
    label: "打印",
    s: "M6 9V2h12v7 M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2 M6 14h12v8H6z",
  },
  {
    key: "share",
    label: "分享",
    s: "M6 12a2 2 0 100-4 2 2 0 000 4z M18 6a2 2 0 100-4 2 2 0 000 4z M18 22a2 2 0 100-4 2 2 0 000 4z M8 10l8-3 M8 14l8 3",
  },
  {
    key: "splitRight",
    label: "向右分栏",
    parts: [
      { s: "M4 5h6.5v14H4z" },
      { s: "M13.5 5h6.5v14h-6.5z", dash: "2 2" },
    ],
  },
  {
    key: "splitDown",
    label: "向下分栏",
    parts: [{ s: "M5 4h14v6.5H5z" }, { s: "M5 13.5h14v6.5H5z", dash: "2 2" }],
  },
  {
    key: "splitLeft",
    label: "向左分栏",
    parts: [
      { s: "M4 5h6.5v14H4z", dash: "2 2" },
      { s: "M13.5 5h6.5v14h-6.5z" },
    ],
  },
  {
    key: "splitUp",
    label: "向上分栏",
    parts: [{ s: "M5 4h14v6.5H5z", dash: "2 2" }, { s: "M5 13.5h14v6.5H5z" }],
  },
  { key: "refresh", label: "刷新", s: "M20 12a8 8 0 10-2.3 5.6 M20 6v6h-6" },
  {
    key: "locate",
    label: "定位",
    s: "M12 6.8a5.2 5.2 0 100 10.4 5.2 5.2 0 000-10.4z M12 9.6a2.4 2.4 0 100 4.8 2.4 2.4 0 000-4.8z M12 2v3 M12 19v3 M2 12h3 M19 12h3",
  },
  {
    key: "copyPath",
    label: "复制路径",
    parts: [{ s: "M3 7h5l1.8 1.8h4.2v7.4H3z" }, { s: "M16.5 5.5l4 13" }],
  },
  {
    key: "copyFile",
    label: "复制文件",
    parts: [
      { s: "M4.5 6h6.5l3 3v9.5H4.5z" },
      { s: "M15.5 12.5L20 8 M20 8h-3 M20 8v3" },
    ],
  },
  { key: "chevronDown", label: "展开", s: "M6 9l6 6 6-6" },
  { key: "chevronRight", label: "展开栏", s: "M9 7l6 5-6 5" },
  { key: "chevronLeft", label: "收起栏", s: "M15 7l-6 5 6 5" },
  {
    key: "sparkle",
    label: "AI",
    d: "M12 2l1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z M18.6 2.6l.7 2.2 2.2.7-2.2.7-.7 2.2-.7-2.2-2.2-.7 2.2-.7z M5.6 14.6l.6 1.9 1.9.6-1.9.6-.6 1.9-.6-1.9L3.1 17.1l1.9-.6z",
  },
  { key: "immersive", label: "禅模式", s: "M7.2 17.8a7.5 7.5 0 119.6 0" },
  { key: "play", label: "播放", d: "M8.5 5.2v13.6L19 12z" },
  { key: "pause", label: "暂停", d: "M7.4 5h3.2v14H7.4z M13.4 5h3.2v14h-3.2z" },
  {
    key: "prev",
    label: "上一首",
    parts: [{ s: "M7 5v14" }, { d: "M18 5.4v13.2L9.6 12z" }],
  },
  {
    key: "next",
    label: "下一首",
    parts: [{ s: "M17 5v14" }, { d: "M6 5.4v13.2L14.4 12z" }],
  },
  {
    key: "volume",
    label: "音量",
    s: "M4 9.5h3.5L12 5.8v12.4L7.5 14.5H4z M15.5 9.2a4 4 0 010 5.6 M18.2 6.6a7.5 7.5 0 010 10.8",
  },
  {
    key: "volumeMute",
    label: "静音",
    s: "M4 9.5h3.5L12 5.8v12.4L7.5 14.5H4z M5.8 7.2l5.4 9.6",
  },
  {
    key: "playlist",
    label: "播放列表",
    s: "M4 6h10 M4 11h10 M4 16h7 M15 13.5l5.5 3-5.5 3z",
  },
  {
    key: "loopNone",
    label: "不循环",
    s: "M5.5 10.5a5.5 5.5 0 0111-2.9 M18.5 13.5a5.5 5.5 0 01-11 2.9 M14 7.6h2.5V5.1 M10 16.4H7.5v2.5",
  },
  {
    key: "loopSingle",
    label: "单曲循环",
    s: "M5.5 10.5a5.5 5.5 0 0111-2.9 M18.5 13.5a5.5 5.5 0 01-11 2.9 M14 7.6h2.5V5.1 M10 16.4H7.5v2.5 M11.5 10v4.5 M10.4 11.2l1.1-1.1",
  },
  {
    key: "loopPlaylist",
    label: "列表循环",
    s: "M5.5 10.5a5.5 5.5 0 0111-2.9 M18.5 13.5a5.5 5.5 0 01-11 2.9 M14 7.6h2.5V5.1 M10 16.4H7.5v2.5 M10.5 10v4.5 M10.5 10l3.2 4.5 M13.7 10v4.5",
  },
  {
    key: "loopShuffle",
    label: "随机播放",
    parts: [
      { s: "M3.5 6.5h2.7l8.6 11h2.7 M3.5 17.5h2.7l8.6-11h2.7" },
      { d: "M18.6 4.2l3.4 3.3-3.4 3.3z M18.6 16.5l3.4 3.3-3.4 3.3z" },
    ],
  },
  {
    key: "subtitle",
    label: "字幕",
    s: "M4 5h16v9H9.5L6 17.5V14H4z M8 8.5h8 M8 11.5h5",
  },
  {
    key: "timestampNote",
    label: "时间戳笔记",
    s: "M4 20.5l4.5-1.1L19 8.9a2.1 2.1 0 0 0-3-3L5.5 16.4 4 20.5z M14.5 7.5l2.9 2.9 M13 21h8",
  },
  {
    key: "enterKey",
    label: "回车",
    parts: [
      { s: "M5 6h14a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2z" },
      { s: "M16 9v3.2a2.3 2.3 0 01-2.3 2.3H9.2 M12.9 11.9L9.2 14.5l3.7 2.6" },
    ],
  },
  {
    key: "keyboardHints",
    label: "快捷键",
    s: "M4.5 6h15A1.5 1.5 0 0121 7.5v9a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 16.5v-9A1.5 1.5 0 014.5 6z M6.5 9h1 M10 9h1 M13.5 9h1 M17 9h1 M6.5 12h1 M17 12h1 M9 12h6 M8 15h8",
  },
  { key: "pip", label: "画中画", s: "M3 5.5h18v13H3z M12.5 12.5h6v4h-6z" },
  {
    key: "fullscreen",
    label: "全屏",
    s: "M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5",
  },
  {
    key: "layoutAuto",
    label: "自动布局",
    parts: [
      { s: "M4.5 19.5L14.2 9.8" },
      { s: "M15 4l0.8 2.7 2.7 0.8-2.7 0.8L15 11l-0.8-2.7-2.7-0.8 2.7-0.8z" },
      { s: "M20 12l0.5 1.6 1.6 0.5-1.6 0.5-0.5 1.6-0.5-1.6-1.6-0.5 1.6-0.5z" },
      { s: "M8 3l0.5 1.6 1.6 0.5-1.6 0.5L8 7.2l-0.5-1.6L5.9 5.1l1.6-0.5z" },
    ],
  },
  {
    key: "droplet",
    label: "墨滴",
    parts: [
      {
        s: "M12 3.5c3.2 3.9 5.5 7.2 5.5 9.9a5.5 5.5 0 1 1-11 0c0-2.7 2.3-6 5.5-9.9z",
      },
    ],
  },
  {
    key: "tune",
    label: "画面",
    parts: [
      { s: "M4 7h9M17 7h3M4 17h3M11 17h9" },
      { s: "M15 7a2 2 0 1 0 0.01 0zM9 17a2 2 0 1 0 0.01 0z" },
    ],
  },
  {
    key: "palette",
    label: "颜色",
    parts: [
      {
        d: "M12 3c-4.97 0-9 4.03-9 9s4.03 9 9 9c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c2.76 0 5-2.24 5-5 0-4.42-4.03-8-9-8zm-5.5 9c-.83 0-1.5-.67-1.5-1.5S5.67 9 6.5 9 8 9.67 8 10.5 7.33 12 6.5 12zm3-4C8.67 8 8 7.33 8 6.5S8.67 5 9.5 5s1.5.67 1.5 1.5S10.33 8 9.5 8zm5 0c-.83 0-1.5-.67-1.5-1.5S13.67 5 14.5 5s1.5.67 1.5 1.5S15.33 8 14.5 8zm3 4c-.83 0-1.5-.67-1.5-1.5S16.67 9 17.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z",
      },
    ],
  },
  {
    key: "rotate",
    label: "旋转画面",
    parts: [{ s: "M4 12a8 8 0 1 1 2.4 5.7" }, { s: "M3 8v4h4" }],
  },
  {
    key: "zoomIn",
    label: "放大画面",
    parts: [
      { s: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z" },
      { s: "M16 16l5 5M11 8v6M8 11h6" },
    ],
  },
  {
    key: "zoomOut",
    label: "缩小画面",
    parts: [
      { s: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z" },
      { s: "M16 16l5 5M8 11h6" },
    ],
  },
  {
    key: "camera",
    label: "截取当前画面",
    parts: [
      {
        s: "M3 8.5A1.5 1.5 0 0 1 4.5 7h3l1.5-2h6l1.5 2h3A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z",
      },
      { s: "M12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" },
    ],
  },
  {
    key: "speed",
    label: "倍速",
    s: "M4.5 18a8 8 0 1115 0 M12 14l3.6-5.6 M12 14h.01",
  },
  {
    key: "width",
    label: "宽度",
    s: "M4 12h16 M4 12l3.5-3.5 M4 12l3.5 3.5 M20 12l-3.5-3.5 M20 12l-3.5 3.5",
  },
  {
    key: "heart",
    label: "收藏",
    s: "M12 19.5s-6.8-4.3-6.8-9.2A3.6 3.6 0 0112 8a3.6 3.6 0 016.8 2.3c0 4.9-6.8 9.2-6.8 9.2z",
  },
  {
    key: "heartFilled",
    label: "已收藏",
    d: "M12 20.2s-7.4-4.6-7.4-9.8A3.9 3.9 0 0112 7.6a3.9 3.9 0 017.4 2.8c0 5.2-7.4 9.8-7.4 9.8z",
  },
  {
    key: "home",
    label: "首页",
    s: "M4 11l8-7 8 7 M6 10v9h12v-9 M10 19v-5h4v5",
  },
  {
    key: "convert",
    label: "转换",
    s: "M4.6 5h8.8A1.6 1.6 0 0 1 15 6.6v5.8a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 12.4V6.6A1.6 1.6 0 0 1 4.6 5z M17 9.5h4 M21 9.5l-2-2 M21 9.5l-2 2 M3 18h9",
  },
  { key: "align", label: "对齐", s: "M4 6h16 M6.5 10h11 M4 14h16 M8.5 18h7" },
  {
    key: "bold",
    label: "加粗",
    s: "M7 5h5.4a3.4 3.4 0 0 1 0 6.8H7z M7 11.8h6.2a3.6 3.6 0 0 1 0 7.2H7z",
  },
  { key: "italic", label: "斜体", s: "M10 5h7 M7 19h7 M14.5 5 9.5 19" },
  {
    key: "underline",
    label: "下划线",
    s: "M7 5v6a5 5 0 0 0 10 0V5 M5.5 20h13",
  },
  {
    key: "strike",
    label: "删除线",
    s: "M6 9.2c0-2.2 2.4-3.7 6-3.7s6 1.5 6 3.7 M6 14.8c0 2.2 2.4 3.7 6 3.7s6-1.5 6-3.7 M4 12h16",
  },
  {
    key: "link",
    label: "链接",
    s: "M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1 M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1",
  },
  {
    key: "h1",
    label: "一级标题",
    s: "M4 6v12 M12 6v12 M4 12h8 M17 9.5 19.5 8v10",
  },
  {
    key: "h2",
    label: "二级标题",
    s: "M4 6v12 M12 6v12 M4 12h8 M16.4 10a2.3 2.3 0 0 1 4 1.5c0 2.6-4 3.2-4 6.5H21",
  },
  {
    key: "h3",
    label: "三级标题",
    s: "M4 6v12 M12 6v12 M4 12h8 M16.4 9h4l-2.4 3.2a3 3 0 1 1-1.6 5",
  },
  {
    key: "h4",
    label: "四级标题",
    s: "M4 6v12 M12 6v12 M4 12h8 M16.6 8v5.2h3 M19.6 8v8",
  },
  {
    key: "h5",
    label: "五级标题",
    s: "M4 6v12 M12 6v12 M4 12h8 M16.4 8h4l-.6 3.4h-2.2a2.2 2.2 0 1 0 2.2 2.2",
  },
  {
    key: "h6",
    label: "六级标题",
    s: "M4 6v12 M12 6v12 M4 12h8 M19.8 8.4a2.2 2.2 0 0 0-2.2 2.2v3.2a2.2 2.2 0 0 0 4.4 0v-1a2.2 2.2 0 0 0-4.4 0",
  },
  {
    key: "bullet",
    label: "无序列表",
    s: "M9 7h11 M9 12h11 M9 17h11 M4.6 7a1.1 1.1 0 1 0 0-.01 M4.6 12a1.1 1.1 0 1 0 0-.01 M4.6 17a1.1 1.1 0 1 0 0-.01",
  },
  {
    key: "ordered",
    label: "有序列表",
    s: "M9 7h11 M9 12h11 M9 17h11 M4 5.5 5.4 4.8V8 M3.6 11.4a1.4 1.4 0 0 1 2.6.6c0 1.3-2.6 1.8-2.6 3.2h2.7",
  },
  {
    key: "todo",
    label: "待办",
    s: "M4.9 4.5h4.2A1.4 1.4 0 0 1 10.5 5.9v4.2a1.4 1.4 0 0 1-1.4 1.4H4.9a1.4 1.4 0 0 1-1.4-1.4V5.9A1.4 1.4 0 0 1 4.9 4.5z M5 7.4 6.2 8.6 8.2 5.8 M12.5 7.5h8 M12.5 15h8 M3.5 15h6",
  },
  { key: "quote", label: "引用", s: "M5 5v14 M10 7h9 M10 12h9 M10 17h6" },
  {
    key: "blockcode",
    label: "代码块",
    s: "M4.6 4.5h14.8A1.6 1.6 0 0 1 21 6.1v11.8a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 17.9V6.1A1.6 1.6 0 0 1 4.6 4.5z M8.5 9.5 6.5 12l2 2.5 M15.5 9.5 17.5 12l-2 2.5",
  },
  {
    key: "callout",
    label: "高亮",
    s: "M4.6 5h14.8A1.6 1.6 0 0 1 21 6.6v10.8a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 17.4V6.6A1.6 1.6 0 0 1 4.6 5z M7 12h4 M14 12h3",
  },
  {
    key: "table",
    label: "表格",
    s: "M4.6 5h14.8A1.6 1.6 0 0 1 21 6.6v10.8a1.6 1.6 0 0 1-1.6 1.6H4.6A1.6 1.6 0 0 1 3 17.4V6.6A1.6 1.6 0 0 1 4.6 5z M3 10h18 M9.5 10v9 M15 10v9",
  },
  {
    key: "undo",
    label: "后退",
    s: "M4.5 9.5h9a4.5 4.5 0 0 1 0 9H9 M8 5.5 4.5 9.5 8 13.5",
  },
  {
    key: "redo",
    label: "前进",
    s: "M19.5 9.5h-9a4.5 4.5 0 0 0 0 9H15 M16 5.5 19.5 9.5 16 13.5",
  },
  {
    key: "copy",
    label: "复制选区",
    s: "M10.5 8.5h7A2 2 0 0 1 19.5 10.5v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2",
  },
  {
    key: "trash",
    label: "删除",
    s: "M4.5 7h15 M9 7V5.2A1.2 1.2 0 0 1 10.2 4h3.6A1.2 1.2 0 0 1 15 5.2V7 M6.5 7l.8 12.2A1.4 1.4 0 0 0 8.7 20.5h6.6a1.4 1.4 0 0 0 1.4-1.3L17.5 7",
  },
  {
    key: "cut",
    label: "剪下",
    s: "M7 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5z M7 13.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5z M9.2 8.6 19.5 19 M19.5 5 9.2 15.4",
  },
  {
    key: "paste",
    label: "粘贴",
    s: "M6.5 5h11a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18.5v-12A1.5 1.5 0 0 1 6.5 5z M9 3h6v4H9z M8.5 12h7 M8.5 15.5h7",
  },
  { key: "arrowUp", label: "上移", s: "M12 19V5 M6 11l6-6 6 6" },
  { key: "arrowDown", label: "下移", s: "M12 5v14 M6 13l6 6 6-6" },
  {
    key: "scissors",
    label: "剪切",
    s: "M6 9a3 3 0 1 0 0-6 3 3 0 1 0 0 6z M8.12 8.12 12 12 M20 4 8.12 15.88 M6 21a3 3 0 1 0 0-6 3 3 0 1 0 0 6z M14.8 14.8 20 20",
  },
  {
    key: "brush",
    label: "清除格式刷",
    s: "M15.5 4.5 10 10l4 4 5.5-5.5a2.8 2.8 0 0 0-4-4z M10 10c-2 0-3.4 1.4-3.4 3.4 0 1.6-1 2.4-2.6 3 2.6 1.6 6.6 1.4 8-1.4",
  },
  {
    key: "formatPainter",
    label: "格式刷",
    s: "M9.5 3.2h5a1.2 1.2 0 0 1 1.2 1.2v2.1a1.2 1.2 0 0 1-1.2 1.2h-5a1.2 1.2 0 0 1-1.2-1.2V4.4a1.2 1.2 0 0 1 1.2-1.2z M4 10.4h16a1.4 1.4 0 0 1 1.4 1.4v5.4a1.4 1.4 0 0 1-1.4 1.4H4a1.4 1.4 0 0 1-1.4-1.4v-5.4A1.4 1.4 0 0 1 4 10.4z M4 14.2h16 M13.6 18.4h2.6a1 1 0 0 1 1 1v1.2a1 1 0 0 1-1 1h-2.6a1 1 0 0 1-1-1v-1.2a1 1 0 0 1 1-1z",
  },
  {
    key: "eraser",
    label: "清除格式",
    s: "M5.2 15.5 13.7 7a1.8 1.8 0 0 1 2.5 0l2.8 2.8a1.8 1.8 0 0 1 0 2.5l-6.8 6.8H8.4z M5.2 15.5l3.2 3.2h6.8 M15.2 9.5l3.2 3.2 M4 20.5h16",
  },
  {
    key: "highlighter",
    label: "荧光笔",
    s: "M9.5 4.5h5v3h-5z M10.5 7.5 5 18l1.6 1.5L14 12.5 M13.5 7.5 19 18l-1.6 1.5L10 12.5",
  },
  { key: "alignLeft", label: "左对齐", s: "M4 6h16 M4 12h10 M4 18h13" },
  { key: "alignCenter", label: "居中", s: "M4 6h16 M7 12h10 M5.5 18h13" },
  { key: "alignRight", label: "右对齐", s: "M4 6h16 M10 12h10 M7 18h13" },
  { key: "alignJustify", label: "两端对齐", s: "M4 6h16 M4 12h16 M4 18h16" },
  {
    key: "alignDistribute",
    label: "分散对齐",
    s: "M3 5v14 M21 5v14 M8 12h8 M8 12l2-2 M8 12l2 2 M16 12l-2-2 M16 12l-2 2",
  },
  { key: "edit", label: "改写", s: "M15.5 4.5 19.5 8.5 8 20l-4.5.5L4 16z" },
  {
    key: "globe",
    label: "翻译",
    s: "M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8z M3.8 12h16.4 M12 3.6c2.6 2.4 4 5.4 4 8.4s-1.4 6-4 8.4c-2.6-2.4-4-5.4-4-8.4s1.4-6 4-8.4z",
  },
  {
    key: "bulb",
    label: "提示",
    s: "M9.2 17h5.6 M10 20h4 M12 3.5a5.6 5.6 0 0 1 3 10.3V17H9v-3.2A5.6 5.6 0 0 1 12 3.5z",
  },
  {
    key: "info",
    label: "信息",
    s: "M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8z M12 11v5 M12 8.2v.01",
  },
  {
    key: "danger",
    label: "危险",
    s: "M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8z M9.4 9.4l5.2 5.2 M14.6 9.4l-5.2 5.2",
  },
  {
    key: "indent",
    label: "增加缩进",
    s: "M4 6h16 M4 18h16 M9 12h11 M4 9l3 3-3 3",
  },
  {
    key: "outdent",
    label: "减少缩进",
    s: "M4 6h16 M4 18h16 M9 12h11 M7 9l-3 3 3 3",
  },
  { key: "divider", label: "分割线", s: "M4 12h16" },
  { key: "columns1", label: "1 栏", s: "M3.5 5.5h17.0v13.0h-17.0z" },
  {
    key: "columns2",
    label: "2 栏",
    s: "M3.5 5.5h17.0v13.0h-17.0z M12.00 5.5V18.5",
  },
  {
    key: "columns3",
    label: "3 栏",
    s: "M3.5 5.5h17.0v13.0h-17.0z M9.17 5.5V18.5 M14.83 5.5V18.5",
  },
  {
    key: "columns4",
    label: "4 栏",
    s: "M3.5 5.5h17.0v13.0h-17.0z M7.75 5.5V18.5 M12.00 5.5V18.5 M16.25 5.5V18.5",
  },
  {
    key: "columns5",
    label: "5 栏",
    s: "M3.5 5.5h17.0v13.0h-17.0z M6.90 5.5V18.5 M10.30 5.5V18.5 M13.70 5.5V18.5 M17.10 5.5V18.5",
  },
  {
    key: "abstract",
    label: "摘要",
    s: "M8 5h8v2H8z M6 5h12v14H6z M9 10h6 M9 13h6 M9 16h4",
  },
  {
    key: "success",
    label: "成功",
    s: "M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8z M8.4 12.2l2.4 2.4 4.6-4.8",
  },
  {
    key: "question",
    label: "问题",
    s: "M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 0 0 0-16.8z M9.6 9.2a2.5 2.5 0 0 1 4.8.8c0 1.7-2.4 2-2.4 3.6 M12 16.8v.01",
  },
  { key: "failure", label: "失败", s: "M5 5h14v14H5z M9 9l6 6 M15 9l-6 6" },
  {
    key: "bug",
    label: "Bug",
    s: "M9 6a3 3 0 0 1 6 0 M7 9h10v6a5 5 0 0 1-10 0z M3.5 10h3.5 M17 10h3.5 M3.5 15h3.5 M17 15h3.5 M8 6l-1.5-2 M16 6l1.5-2",
  },
  {
    key: "example",
    label: "示例",
    s: "M6 4h9l4 4v12H6z M15 4v4h4 M9 12h7 M9 15h5",
  },
  {
    key: "docPropertyVariant",
    label: "属性面板形态切换（L 一行条 / T 精排双列）",
    parts: [{ s: "M5 5v14 M5 19h13" }, { s: "M5 5h14 M12 5v14" }],
  },
  { key: "selectAll", label: "全选", s: "M4.5 4.5h15v15h-15z M8 12l3 3 5.5-6" },
  { key: "foldTriangle", label: "折叠三角", d: "M8 5 L17 12 L8 19 Z" },
  {
    key: "visual",
    label: "视频画面",
    s: "M3.5 5h17v11h-17z M9 18.5h6 M10 8.5l4.5 2.25-4.5 2.25z",
  },
  {
    key: "calendar",
    label: "日期",
    s: "M4 5h16v15H4z M16 3v4 M8 3v4 M4 10h16",
  },
  {
    key: "fieldNumber",
    label: "数字",
    s: "M4 8l2-1v9 M3 17h5 M10 8h4v4l-4 4h4 M17 8h4v4h-3 M17 12h3v4h-4",
  },
  { key: "fieldSelect", label: "单选", s: "M4 6h16v12H4z M8 10l3 3 3-3" },
  {
    key: "fieldMultiselect",
    label: "多选",
    s: "M4 5h16v14H4z M8 10l2.5 2.5L16 8 M8 15l2.5 2.5L16 13",
  },
  {
    key: "fieldSwitch",
    label: "开关",
    s: "M8 8h8a4 4 0 010 8H8a4 4 0 010-8z M12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z",
  },
  { key: "fieldTags", label: "标签", s: "M3 12V4h8l9 9-8 8-9-9z M7.5 8.5h.01" },
  {
    key: "fieldUrl",
    label: "网址",
    s: "M10 14a3.5 3.5 0 005 0l3-3a3.5 3.5 0 00-5-5l-1 1 M14 10a3.5 3.5 0 00-5 0l-3 3a3.5 3.5 0 005 5l1-1",
  },
  {
    key: "fieldPhone",
    label: "电话",
    s: "M6 3h4l1.5 4.5-2.2 1.7a12 12 0 005.5 5.5l1.7-2.2L21 14v4a2 2 0 01-2 2A15 15 0 014 5a2 2 0 012-2z",
  },
  {
    key: "fieldEmail",
    label: "电子邮件",
    s: "M3.5 6h17v12h-17z M3.5 7l8.5 6 8.5-6",
  },
  {
    key: "fieldList",
    label: "列表",
    s: "M8 7h12 M8 12h12 M8 17h12 M4 7h.01 M4 12h.01 M4 17h.01",
  },
  { key: "panelLeft", label: "左边栏", s: "M3.5 5h17v14h-17z M9 5v14" },
  { key: "panelRight", label: "右边栏", s: "M3.5 5h17v14h-17z M15 5v14" },
];

var DEFAULT_READER_PRESETS = [
  { id: "compact", label: "紧凑", fontSize: 15, width: 960, skin: "paper" },
  { id: "standard", label: "标准", fontSize: 17, width: 1080, skin: "paper" },
  { id: "wide", label: "宽屏", fontSize: 19, width: 1280, skin: "paper" },
];

function readerPresets() {
  var override = window.__biaoyue_reader_presets__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_READER_PRESETS);
}

var DEFAULT_CARE_SCALE = [
  { id: "small", label: "小", scale: 0.9 },
  { id: "medium", label: "中", scale: 1.0 },
  { id: "large", label: "大", scale: 1.2 },
  { id: "xlarge", label: "超大", scale: 1.4 },
];

function careScaleItems() {
  // __biaoyue_care_scale_items_null__ = true 模拟「重置」：真实后端删除覆盖后
  // load_surfaces 返回默认四档，故此处返回默认（而非空）。
  if (window.__biaoyue_care_scale_items_null__)
    return cloneJson(DEFAULT_CARE_SCALE);
  var override = window.__biaoyue_care_scale__;
  if (Array.isArray(override)) {
    // __biaoyue_care_scale_partial__ = true 模拟真实后端的「按 id 并入」：
    // 覆盖数组只列部分 id 时，未列出的默认档由后端补回（#2251）。
    if (window.__biaoyue_care_scale_partial__) {
      var merged = cloneJson(DEFAULT_CARE_SCALE);
      override.forEach(function (item) {
        var slot = merged.find(function (d) {
          return d.id === item.id;
        });
        if (slot) Object.assign(slot, item);
        else merged.push(item);
      });
      return merged;
    }
    return cloneJson(override);
  }
  return cloneJson(DEFAULT_CARE_SCALE);
}

var DEFAULT_PANE_MODES = [
  { id: "simple", label: "简易", hotzonePx: 16, revealMs: 0, hintLinePx: 0 },
  { id: "standard", label: "常规", hotzonePx: 16, revealMs: 0, hintLinePx: 0 },
  {
    id: "hardcore",
    label: "硬核",
    hotzonePx: 0,
    revealMs: 3000,
    hintLinePx: 1,
  },
];

function paneModes() {
  var override = window.__biaoyue_pane_modes__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_PANE_MODES);
}

function menuItems() {
  var override = window.__biaoyue_menu_items__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_MENU_ITEMS);
}

// 键位面（票 1.4）：真实语义为「内置默认 ← 用户覆盖」。未注入覆盖时返回空
// 数组（应用回落代码默认）；注入覆盖时返回内置默认 + 覆盖行（按 id 并入）。
var BUILTIN_KEYBINDINGS = [
  {
    id: "global-quick-open",
    keys: { global: "⌘P" },
    command: "quick-open",
    kind: "chord",
    family: "global",
    label: "快速打开",
    core: true,
    implemented: true,
    remappable: true,
  },
  {
    id: "global-settings",
    keys: { global: "⌘," },
    command: "open-settings",
    kind: "chord",
    family: "global",
    label: "设置",
    core: true,
    implemented: true,
    remappable: true,
  },
];

function keybindingItems() {
  // 旧注入路径（__biaoyue_keybindings__）按全量替换语义返回，保持既有 spec 不变；
  // 票 1.4 写面路径（__mock_keybindings__）按真实「默认 ← 覆盖」合并。
  if (Array.isArray(window.__biaoyue_keybindings__)) {
    return cloneJson(window.__biaoyue_keybindings__);
  }
  var override = readMockJson("__mock_keybindings__", null);
  if (!Array.isArray(override)) return [];
  var merged = cloneJson(BUILTIN_KEYBINDINGS);
  override.forEach(function (entry) {
    var index = merged.findIndex(function (item) {
      return item.id === entry.id;
    });
    if (index >= 0) merged[index] = cloneJson(entry);
    else merged.push(cloneJson(entry));
  });
  return merged;
}

// 内置命令目录投影（票 1.1）：与 Rust `command_catalog_entries()` 同形状。
// 真值由 e2e 用例在 node 侧读 commands.default.json 注入 __biaoyue_command_catalog__；
// 此常量仅作未注入时的兜底，避免 mock 与目录真值漂移。
var BUILTIN_COMMAND_CATALOG = [
  {
    id: "open-grid",
    label: "网格概览",
    icon: "grid",
    scope: "global",
    description: "打开网格概览，浏览全部文档",
    keywords: ["网格", "概览", "grid"],
    surfaces: ["palette"],
  },
  {
    id: "open-settings",
    label: "设置",
    icon: "settings",
    scope: "global",
    description: "打开应用设置",
    keywords: ["设置", "偏好", "settings"],
    surfaces: ["palette"],
  },
  {
    id: "new-browser-tab",
    label: "新建浏览器页签",
    icon: "globe",
    scope: "global",
    description: "新建一个浏览器页签",
    keywords: ["浏览器", "页签", "browser"],
    surfaces: ["palette"],
  },
  {
    id: "open-browser-history",
    label: "全局历史",
    icon: "clock",
    scope: "global",
    description: "查看浏览器全局历史记录",
    keywords: ["历史", "history", "浏览器"],
    surfaces: ["palette"],
  },
  {
    id: "new-excalidraw-file",
    label: "新建 Excalidraw 白板",
    icon: "excalidraw",
    scope: "global",
    description: "新建一个空白的 Excalidraw 白板",
    keywords: ["白板", "excalidraw", "画布", "diagram"],
    surfaces: ["palette"],
  },
  {
    id: "new-drawio-file",
    label: "新建 Drawio 图",
    icon: "drawio",
    scope: "global",
    description: "新建一个空白的 Drawio 图",
    keywords: ["流程图", "drawio", "diagram", "图表"],
    surfaces: ["palette"],
  },
];

// 与 Rust `CommandCatalogEntry::from_json` 同语义：缺省字段补齐为空串/空数组，
// 保证 mock 返回形状与真实 `list_extensions` 逐字段一致。
function normalizeCommandCatalog(list) {
  if (!Array.isArray(list)) return [];
  return list.map(function (item) {
    var src = item && typeof item === "object" ? item : {};
    return {
      id: typeof src.id === "string" ? src.id : "",
      label: typeof src.label === "string" ? src.label : "",
      icon: typeof src.icon === "string" ? src.icon : "",
      scope: typeof src.scope === "string" ? src.scope : "",
      description: typeof src.description === "string" ? src.description : "",
      keywords: Array.isArray(src.keywords)
        ? src.keywords.filter(function (k) {
            return typeof k === "string";
          })
        : [],
      surfaces: Array.isArray(src.surfaces)
        ? src.surfaces.filter(function (s) {
            return typeof s === "string";
          })
        : [],
      // 票 1.2：插件命令字段（camelCase 与 Rust 投影一致）。
      pluginId: typeof src.pluginId === "string" ? src.pluginId : undefined,
      source:
        src.source === "plugin" || src.source === "builtin"
          ? src.source
          : undefined,
      contexts: Array.isArray(src.contexts)
        ? src.contexts.filter(function (c) {
            return typeof c === "string";
          })
        : undefined,
      priority: typeof src.priority === "number" ? src.priority : undefined,
      // 票 1.3：执行模型与确认卡文本（camelCase 与 Rust 投影一致）。
      execution:
        src.execution === "host" || src.execution === "skill"
          ? src.execution
          : undefined,
      confirmation:
        typeof src.confirmation === "string" && src.confirmation.trim()
          ? src.confirmation
          : undefined,
      // P1：host 型引用的宿主命令 id（camelCase 与 Rust 投影一致）。
      hostCommand:
        typeof src.hostCommand === "string" && src.hostCommand.trim()
          ? src.hostCommand
          : undefined,
      // 票 2.4：skill 型引用的技能名（camelCase 与 Rust 投影一致）。
      skillName:
        typeof src.skillName === "string" && src.skillName.trim()
          ? src.skillName
          : undefined,
    };
  });
}

var DEFAULT_NEW_DOC = [
  { filenamePattern: "未命名", templateId: "", initialContent: "" },
];

function newDocItems() {
  var override = window.__biaoyue_new_doc__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_NEW_DOC);
}

var DEFAULT_UNDERLINE_STYLES = [
  { id: "solid", label: "实线", style: "solid", color: "" },
  { id: "dashed", label: "虚线", style: "dashed", color: "" },
  { id: "dotted", label: "点线", style: "dotted", color: "" },
  { id: "wavy", label: "波浪", style: "wavy", color: "" },
  { id: "hollow-dot", label: "空圆心", style: "hollow-dot", color: "" },
  { id: "filled-dot", label: "实圆心", style: "filled-dot", color: "" },
  { id: "sketch-pencil", label: "手绘铅笔", style: "sketch-pencil", color: "" },
  {
    id: "sketch-marker",
    label: "手绘马克笔",
    style: "sketch-marker",
    color: "",
  },
];

function underlineStyleItems() {
  var override = window.__biaoyue_underline_styles__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_UNDERLINE_STYLES);
}

function surfaceItems() {
  var override = window.__biaoyue_surface_items__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_SURFACE_ITEMS);
}

function iconItems() {
  var override = window.__biaoyue_icon_items__;
  if (override && typeof override === "object" && !Array.isArray(override)) {
    var out = cloneJson(DEFAULT_ICON_ITEMS);
    for (var key in override) {
      if (!Object.prototype.hasOwnProperty.call(override, key)) continue;
      var def = override[key];
      if (!def || typeof def !== "object") continue;
      var hit = -1;
      for (var i = 0; i < out.length; i++) {
        if (out[i].key === key) {
          hit = i;
          break;
        }
      }
      if (hit >= 0) {
        out[hit] = Object.assign({}, out[hit], def);
      } else if (def.label && (def.s || def.d || def.parts)) {
        // 新增概念键：整条定义追加（与 Rust merge_map_surface 同语义）
        var item = { key: key };
        if (def.label) item.label = def.label;
        if (def.d) item.d = def.d;
        if (def.s) item.s = def.s;
        if (def.dash) item.dash = def.dash;
        if (def.parts) item.parts = cloneJson(def.parts);
        out.push(item);
      }
    }
    return out;
  }
  return cloneJson(DEFAULT_ICON_ITEMS);
}

// ── 数据面（capsules）mock state ─────────────────────────────
// 默认集合与 src-tauri/src/resources/capsules.default.json 逐项一致；
// 测试用 window.__biaoyue_capsule_items__ 覆盖默认项（list 型整体替换）。
var DEFAULT_CAPSULE_ITEMS = [
  {
    id: "clear-format",
    label: "清除格式",
    icon: "eraser",
    order: 1,
    row: "top",
  },
  {
    id: "painter",
    label: "格式刷",
    icon: "formatPainter",
    order: 2,
    row: "top",
  },
  { id: "ai-polish", label: "润色", icon: "sparkle", order: 3, row: "top" },
  { id: "convert", label: "转换", icon: "convert", order: 4, row: "top" },
  { id: "format-code", label: "行内代码", icon: "code", order: 5, row: "top" },
  { id: "format-link", label: "链接", icon: "link", order: 6, row: "top" },
  { id: "align", label: "对齐", icon: "align", order: 7, row: "top" },
  {
    id: "history-cut",
    label: "剪切",
    icon: "scissors",
    order: 8,
    row: "bottom",
  },
  { id: "history-copy", label: "复制", icon: "copy", order: 9, row: "bottom" },
  {
    id: "capsule-font",
    label: "颜色",
    icon: "palette",
    order: 10,
    row: "bottom",
  },
  { id: "format-bold", label: "加粗", icon: "bold", order: 11, row: "bottom" },
  {
    id: "format-italic",
    label: "斜体",
    icon: "italic",
    order: 12,
    row: "bottom",
  },
  {
    id: "format-underline",
    label: "下划线",
    icon: "underline",
    order: 13,
    row: "bottom",
  },
  {
    id: "format-strike",
    label: "删除线",
    icon: "strike",
    order: 14,
    row: "bottom",
  },
];

function capsuleItems() {
  var override = window.__biaoyue_capsule_items__;
  return Array.isArray(override)
    ? cloneJson(override)
    : cloneJson(DEFAULT_CAPSULE_ITEMS);
}

// ── 扩展包管理（#184）mock state ─────────────────────────────
var extensionPackages = [
  {
    id: "builtin-reading",
    name: "阅读增强",
    version: "1.0.0",
    description: "内置阅读扩展",
    source: "builtin",
    verifiedSource: "builtin",
    kind: "skill",
    permissions: [],
    minAppVersion: "",
    contributes: {},
    warnings: [],
    enabled: true,
    dir: null,
    skill: "# 阅读增强\n\n内置扩展：提供阅读辅助能力。",
  },
  {
    id: "builtin-outline",
    name: "大纲导航",
    version: "1.0.0",
    description: "内置大纲扩展",
    source: "builtin",
    verifiedSource: "builtin",
    kind: "skill",
    permissions: [],
    minAppVersion: "",
    contributes: {},
    warnings: [],
    enabled: true,
    dir: null,
    skill: "# 大纲导航\n\n内置扩展：提供文档大纲导航。",
  },
  {
    id: "builtin-theme",
    name: "内置主题",
    version: "0.1.0",
    description:
      "标月内置的基底主题（默认 --app-* 色板），作为主题基底与兜底。",
    source: "builtin",
    verifiedSource: "builtin",
    kind: "theme",
    permissions: [],
    minAppVersion: "",
    contributes: {
      theme: {
        "--app-accent": "#6366f1",
        "--app-accent-soft": "rgba(99, 102, 241, 0.1)",
        "--app-bg": "#f7f7f6",
        "--app-surface": "#fbfaf8",
        "--app-sunken": "#f4f2ec",
        "--app-text": "#24262b",
        "--app-text-strong": "#16181c",
        "--app-text-2": "#55595f",
        "--app-text-3": "#8b8f96",
        "--app-border": "#e7e3db",
        "--app-border-strong": "#d8d3c8",
        "--app-radius": "6px",
        "--app-shadow":
          "0 1px 2px rgba(31, 26, 20, 0.05), 0 8px 24px rgba(31, 26, 20, 0.05)",
      },
    },
    warnings: [],
    enabled: true,
    dir: null,
    skill: "",
  },
  {
    id: "user-theme-dark",
    name: "暗夜主题",
    version: "1.0.0",
    description: "用户导入的暗色主题包。",
    source: "user",
    verifiedSource: "user",
    kind: "theme",
    permissions: ["theme:write"],
    minAppVersion: "",
    contributes: {
      theme: {
        "--app-bg": "#101010",
        "--app-surface": "#181818",
        "--app-sunken": "#0a0a0a",
        "--app-text": "#f0f0f0",
        "--app-text-strong": "#ffffff",
        "--app-text-2": "#b0b0b0",
        "--app-text-3": "#808080",
        "--app-border": "#2a2a2a",
        "--app-border-strong": "#3a3a3a",
        "--app-accent": "#7c8cff",
        "--app-accent-soft": "rgba(124, 140, 255, 0.12)",
      },
    },
    warnings: [],
    enabled: true,
    dir: "/tmp/extensions/user-theme-dark",
    skill: "",
    priority: 0,
  },
];
window.__biaoyue_extension_packages__ = extensionPackages;

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

// excalidraw 编辑态默认原始场景（与 read_excalidraw_document 默认受控场景同元素：
// 矩形 / 椭圆 / 文本 / 箭头），供 1.1 只读 e2e 与 1.2 编辑 e2e 共用。
function defaultExcalidrawSourceScene() {
  return {
    type: "excalidraw",
    version: 2,
    source: "biaoyue",
    elements: [
      {
        id: "rect-1",
        type: "rectangle",
        x: 20,
        y: 20,
        width: 120,
        height: 60,
        angle: 0,
        strokeColor: "#1e1e1e",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roughness: 1,
        opacity: 100,
        seed: 1,
        roundness: null,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
        groupIds: [],
        frameId: null,
        index: null,
        version: 1,
        versionNonce: 1,
        customData: undefined,
      },
      {
        id: "ellipse-1",
        type: "ellipse",
        x: 200,
        y: 30,
        width: 80,
        height: 80,
        angle: 0,
        strokeColor: "#1e1e1e",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roughness: 1,
        opacity: 100,
        seed: 2,
        roundness: null,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
        groupIds: [],
        frameId: null,
        index: null,
        version: 1,
        versionNonce: 2,
        customData: undefined,
      },
      {
        id: "text-1",
        type: "text",
        x: 20,
        y: 110,
        width: 120,
        height: 24,
        angle: 0,
        strokeColor: "#1e1e1e",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roughness: 1,
        opacity: 100,
        seed: 3,
        roundness: null,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
        groupIds: [],
        frameId: null,
        index: null,
        version: 1,
        versionNonce: 3,
        fontSize: 20,
        fontFamily: 5,
        text: "你好，标月",
        textAlign: "left",
        verticalAlign: "top",
        containerId: null,
        originalText: "你好，标月",
        autoResize: true,
        lineHeight: 1.25,
        customData: undefined,
      },
      {
        id: "arrow-1",
        type: "arrow",
        x: 60,
        y: 60,
        width: 100,
        height: 0,
        angle: 0,
        strokeColor: "#1e1e1e",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roughness: 1,
        opacity: 100,
        seed: 4,
        roundness: null,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
        groupIds: [],
        frameId: null,
        index: null,
        version: 1,
        versionNonce: 4,
        points: [
          [0, 0],
          [100, 0],
        ],
        lastCommittedPoint: null,
        startBinding: null,
        endBinding: null,
        startArrowhead: null,
        endArrowhead: "arrow",
        elbowed: false,
        customData: undefined,
      },
    ],
    appState: {
      viewBackgroundColor: "white",
      gridSize: null,
      gridStep: null,
      gridModeEnabled: false,
    },
    files: {},
  };
}

// `.excalidraw.md` / 裸 `.md` 白板的 `## Drawing` 围栏定位：返回 { bodyStart,
// bodyEnd, encoding, locked }（字节偏移按 UTF-16 码元，与 JS 字符串索引一致）。
// 与 Rust `excalidraw_markdown::find_drawing_fence` 同口径。
function excalidrawMdFence(text) {
  var lines = text.split("\n");
  var inDrawing = false;
  var offset = 0;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/\r$/, "");
    var hashes = 0;
    while (line.charAt(hashes) === "#") hashes++;
    var isHeading = hashes > 0 && hashes <= 6 &&
      (hashes === line.length || line.charAt(hashes) === " ");
    if (isHeading && hashes <= 2) {
      if (inDrawing) return null;
      if (line.slice(hashes).trim().toLowerCase() === "drawing") inDrawing = true;
    } else if (inDrawing && line.slice(0, 3) === "```") {
      var lang = line.slice(3).trim().toLowerCase();
      var encoding = lang === "json"
        ? "json"
        : lang === "compressed-json" ? "compressed-json" : null;
      if (!encoding) {
        offset += lines[i].length + 1;
        continue;
      }
      var bodyStart = offset + lines[i].length + 1;
      var cursor = bodyStart;
      for (var j = i + 1; j < lines.length; j++) {
        var close = lines[j].replace(/\r$/, "").trim();
        if (close === "```") {
          return {
            bodyStart: bodyStart,
            bodyEnd: cursor,
            encoding: encoding,
            locked: excalidrawMdLocked(text),
          };
        }
        cursor += lines[j].length + 1;
      }
      return null;
    }
    offset += lines[i].length + 1;
  }
  return null;
}

function excalidrawMdLocked(text) {
  var match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return false;
  return /^excalidraw-plugin:\s*locked\s*$/im.test(match[1]);
}

// 内容嗅探：裸 `.md` 的 Obsidian Excalidraw 白板（1.3 / D4）。与 Rust
// `excalidraw_markdown::is_excalidraw_markdown_content` 同口径。
function excalidrawMarkdownSniff(text) {
  if (!text) return false;
  var fm = text.match(/^(?:[ \t]*\r?\n)*[ \t]*---[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*---/);
  if (!fm || !/^excalidraw-plugin\s*:/im.test(fm[1])) return false;
  return /^#{2}[ \t]+drawing[ \t]*$/im.test(text);
}

// 路径 + 磁盘内容是否走 Obsidian md 容器（复合扩展名或裸 `.md` 嗅探命中）。
function excalidrawMdContainer(path, diskText) {
  if (/\.excalidraw\.md$/i.test(path || "")) return true;
  return (
    /\.md$/i.test(path || "") &&
    typeof diskText === "string" &&
    excalidrawMarkdownSniff(diskText)
  );
}

// 解码 `.excalidraw.md` 的 Drawing 块 → { sceneJson, encoding, locked }；
// 缺块 / 解码失败返回 null（mock 侧据此拒为可读错误）。
function excalidrawMdDecode(text) {
  var fence = excalidrawMdFence(text);
  if (!fence) return null;
  var body = text.slice(fence.bodyStart, fence.bodyEnd);
  if (fence.encoding === "json") {
    var trimmed = body.trim();
    if (!trimmed) return null;
    return { sceneJson: trimmed, encoding: "json", locked: fence.locked };
  }
  var compact = body.replace(/\s+/g, "");
  if (!compact) return null;
  var json = window.LZString.decompressFromBase64(compact);
  if (!json) return null;
  return { sceneJson: json, encoding: "compressed-json", locked: fence.locked };
}

// 把场景 JSON 按原编码原位回写进 `.excalidraw.md`；缺块返回 null。
function excalidrawMdEncode(text, sceneJson) {
  var fence = excalidrawMdFence(text);
  if (!fence) return null;
  var body;
  if (fence.encoding === "json") {
    body = sceneJson + "\n";
  } else {
    var compact = window.LZString.compressToBase64(sceneJson);
    var parts = [];
    for (var i = 0; i < compact.length; i += 256) {
      parts.push(compact.slice(i, i + 256));
    }
    body = parts.join("\n\n") + "\n";
  }
  return text.slice(0, fence.bodyStart) + body + text.slice(fence.bodyEnd);
}

// `.excalidraw.svg` / `.excalidraw.png` 内嵌 scene 编解码（2.2 / D4）。
// 与 Rust `excalidraw_image.rs` 同口径：载荷 `{version:"1",encoding:"bstring",
// compressed:true,encoded}`，encoded 是 deflate 后的字节串（Latin-1）。
// 样本生成用未压缩分支（`compressed:false`，官方 `decode` 直接 UTF-8 解码，
// Rust 兼容）；解码器额外支持 `compressed:true` 的 deflate 字节串——官方导出
// （2.3 编辑态导出 SVG/PNG）产出的正是这一形态，e2e 需按真实字节解回场景。
function excalidrawImagePayload(sceneJson) {
  var payload = {
    version: "1",
    encoding: "bstring",
    compressed: false,
    encoded: sceneJson,
  };
  return JSON.stringify(payload);
}

async function excalidrawDeflateText(text) {
  try {
    var bytes = new TextEncoder().encode(text);
    var stream = new Blob([bytes])
      .stream()
      .pipeThrough(new CompressionStream("deflate"));
    var buf = new Uint8Array(await new Response(stream).arrayBuffer());
    var out = "";
    for (var i = 0; i < buf.length; i++) out += String.fromCharCode(buf[i]);
    return out;
  } catch (_e) {
    return null;
  }
}

function excalidrawSvgSample(sceneJson) {
  var payload = excalidrawImagePayload(sceneJson);
  var b64 = btoa(unescape(encodeURIComponent(payload)));
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10">' +
    "<!-- svg-source:excalidraw --><metadata>" +
    "<!-- payload-type:application/vnd.excalidraw+json -->" +
    "<!-- payload-version:2 -->" +
    "<!-- payload-start -->" + b64 + "<!-- payload-end -->" +
    "</metadata><defs></defs></svg>"
  );
}

function crc32Bytes(bytes) {
  var table = [];
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  var crc = 0xffffffff;
  for (var i = 0; i < bytes.length; i++) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(name, data) {
  var out = [];
  var len = data.length;
  out.push((len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255);
  for (var i = 0; i < 4; i++) out.push(name.charCodeAt(i));
  for (var j = 0; j < data.length; j++) out.push(data[j]);
  var crc = crc32Bytes(out.slice(4));
  out.push((crc >>> 24) & 255, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255);
  return out;
}

function bytesFromString(text) {
  var out = [];
  for (var i = 0; i < text.length; i++) out.push(text.charCodeAt(i) & 255);
  return out;
}

function utf8FromBytes(bytes) {
  return decodeURIComponent(escape(String.fromCharCode.apply(null, bytes)));
}

function excalidrawPngSample(sceneJson) {
  var signature = [137, 80, 78, 71, 13, 10, 26, 10];
  var ihdr = [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0];
  var idat = [120, 156, 0, 0, 0, 0, 0];
  var text = bytesFromString(
    "application/vnd.excalidraw+json\0" + excalidrawImagePayload(sceneJson),
  );
  var out = signature.slice();
  var chunks = [pngChunk("IHDR", ihdr), pngChunk("tEXt", text), pngChunk("IDAT", idat), pngChunk("IEND", [])];
  for (var i = 0; i < chunks.length; i++) {
    for (var j = 0; j < chunks[i].length; j++) out.push(chunks[i][j]);
  }
  return out;
}

function excalidrawPngToBase64(bytes) {
  var binary = "";
  for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function excalidrawPngFromBase64(b64) {
  var binary = atob(b64);
  var out = [];
  for (var i = 0; i < binary.length; i++) out.push(binary.charCodeAt(i) & 255);
  return out;
}

// 从 PNG 字节读第一个 keyword 命中的 tEXt 文本（Latin-1）。
function excalidrawPngReadScene(bytes) {
  var at = 8;
  while (at + 12 <= bytes.length) {
    var len =
      (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3];
    var name = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (name === "tEXt") {
      var data = bytes.slice(at + 8, at + 8 + len);
      var sep = data.indexOf(0);
      var keyword = "";
      for (var i = 0; i < sep; i++) keyword += String.fromCharCode(data[i]);
      if (keyword === "application/vnd.excalidraw+json") {
        var text = "";
        for (var j = sep + 1; j < data.length; j++) text += String.fromCharCode(data[j]);
        return text;
      }
    }
    if (name === "IEND") break;
    at = at + 12 + len;
  }
  return null;
}

// e2e 页面上下文桥：供测试构造样本 / 读回内嵌 scene（与上面的实现同口径）。
window.__biaoyue_excalidraw_svg_sample__ = excalidrawSvgSample;
window.__biaoyue_excalidraw_png_sample__ = function (sceneJson) {
  return excalidrawPngToBase64(excalidrawPngSample(sceneJson));
};
window.__biaoyue_excalidraw_image_scene__ = excalidrawImageDecode;

// 解码图片容器内嵌 scene（SVG 文本 / PNG base64）→ 场景 JSON 或 null。
// 载荷 JSON → 场景 JSON。官方 `compressed:true` 时 `encoded` 是 deflate 字节串，
// 用浏览器 DecompressionStream（zlib）解压；`compressed:false` 直接 UTF-8 解码。
async function excalidrawPayloadDecode(payload) {
  if (!payload.encoded) return null;
  if (payload.compressed === false) {
    return decodeURIComponent(escape(payload.encoded));
  }
  const bytes = [];
  for (let i = 0; i < payload.encoded.length; i++) {
    bytes.push(payload.encoded.charCodeAt(i) & 255);
  }
  try {
    const stream = new Blob([new Uint8Array(bytes)])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    return await new Response(stream).text();
  } catch (e) {
    console.warn("[TauriMock] excalidraw payload inflate 失败", e);
    return null;
  }
}

async function excalidrawImageDecode(path, disk) {
  if (/\.excalidraw\.svg$/i.test(path || "")) {
    var m = disk.match(/<!-- payload-start -->\s*([\s\S]*?)\s*<!-- payload-end -->/);
    if (!m) return null;
    // 官方 base64 是字节串（Latin-1），不能按 UTF-8 解：逐字节取 charCode。
    var binary = atob(m[1]);
    var json = "";
    for (var i = 0; i < binary.length; i++) json += String.fromCharCode(binary.charCodeAt(i));
    return await excalidrawPayloadDecode(JSON.parse(json));
  }
  if (/\.excalidraw\.png$/i.test(path || "")) {
    var text = excalidrawPngReadScene(excalidrawPngFromBase64(disk));
    if (!text) return null;
    return await excalidrawPayloadDecode(JSON.parse(text));
  }
  return null;
}

// 构造一份最小 `.excalidraw.md`（compressed-json 折行），供 e2e 注入磁盘。
function excalidrawMdSample(scene, plugin) {
  var compact = window.LZString.compressToBase64(JSON.stringify(scene));
  var parts = [];
  for (var i = 0; i < compact.length; i += 256) {
    parts.push(compact.slice(i, i + 256));
  }
  var body = parts.join("\n\n") + "\n";
  return "---\nexcalidraw-plugin: " + (plugin || "parsed") +
    "\ntags: [excalidraw]\n---\n\n# Excalidraw Data\n\n## Text Elements\n\n%%\n## Drawing\n```compressed-json\n" +
    body + "```\n%%\n";
}

// 把磁盘原始 `.excalidraw` 场景 JSON 映射为只读查看器消费的受控静态节点
// （`read_excalidraw_document` 的返回形状），供保存后只读预览刷新断言。
function excalidrawSceneFromSource(text) {
  try {
    var parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.elements)) return null;
    return {
      elements: parsed.elements
        .filter(function (el) {
          return el && typeof el === "object" && !el.isDeleted;
        })
        .map(function (el) {
          return {
            id: typeof el.id === "string" ? el.id : undefined,
            kind: typeof el.type === "string" ? el.type : "rectangle",
            x: Number(el.x) || 0,
            y: Number(el.y) || 0,
            width: Number(el.width) || 0,
            height: Number(el.height) || 0,
            angle: Number(el.angle) || 0,
            strokeColor:
              typeof el.strokeColor === "string" ? el.strokeColor : "",
            backgroundColor:
              typeof el.backgroundColor === "string" ? el.backgroundColor : "",
            text: typeof el.text === "string" ? el.text : null,
            fontSize: typeof el.fontSize === "number" ? el.fontSize : null,
            points: Array.isArray(el.points) ? el.points : [],
            containerId: el.containerId ?? null,
            textAlign: el.textAlign ?? null,
            verticalAlign: el.verticalAlign ?? null,
            strokeWidth: el.strokeWidth ?? null,
            roughness: el.roughness ?? null,
            seed: el.seed ?? null,
            opacity: el.opacity ?? null,
            rounded: el.roundness != null,
            strokeStyle: el.strokeStyle ?? null,
            arrowheadStart: el.startArrowhead ?? null,
            arrowheadEnd: el.endArrowhead ?? null,
            fillStyle: el.fillStyle ?? null,
            fontFamily: el.fontFamily != null ? String(el.fontFamily) : null,
            imageId: el.fileId ?? null,
            pressures: null,
          };
        }),
      files: [],
      diagnostics: [],
    };
  } catch (_e) {
    return null;
  }
}

// drawio 编辑态安全上限（drawio-editing 1.4）：与 Rust read_drawio_source 同口径。
var DRAWIO_MAX_EDIT_BYTES = 16 * 1024 * 1024;
var DRAWIO_READONLY_MAX_BYTES = 2 * 1024 * 1024;
var DRAWIO_MAX_COMPRESSED_BYTES = 8 * 1024 * 1024;
var DRAWIO_MAX_PAGES = 100;
var DRAWIO_MAX_ELEMENTS = 100000;

function drawioPagesLimitError(text) {
  // 只读打开口径：单文件 2MB（与 Rust read_drawio_pages 一致）。
  if (text.length > DRAWIO_READONLY_MAX_BYTES) {
    return (
      "Draw.io 图文本 " +
      text.length +
      " 字节超过上限 " +
      DRAWIO_READONLY_MAX_BYTES
    );
  }
  var pageMatches = text.match(/<diagram\b/g);
  var pages = pageMatches ? pageMatches.length : 0;
  if (pages > DRAWIO_MAX_PAGES) {
    return "Draw.io 图页数超过上限 " + DRAWIO_MAX_PAGES;
  }
  var elementCount = 0;
  var diagramRe = /<diagram\b[^>]*>([\s\S]*?)<\/diagram>/g;
  var m;
  while ((m = diagramRe.exec(text)) !== null) {
    var decoded = m[1]
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
    var tagRe = /<[a-zA-Z][^>]*>/g;
    var t;
    while ((t = tagRe.exec(decoded)) !== null) {
      elementCount += 1;
      if (elementCount > DRAWIO_MAX_ELEMENTS) {
        return "Draw.io 图 XML 元素数超过上限 " + DRAWIO_MAX_ELEMENTS;
      }
    }
  }
  return null;
}

function drawioEditLimitError(text) {
  var lower = text.toLowerCase();
  if (lower.indexOf("mxgraphmodel") < 0 && lower.indexOf("mxcell") < 0) {
    return "不是有效的 Draw.io 图（缺少 mxGraphModel / mxCell 结构）";
  }
  if (text.length > DRAWIO_MAX_EDIT_BYTES) {
    return (
      "Draw.io 图文本 " +
      text.length +
      " 字节超过上限 " +
      DRAWIO_MAX_EDIT_BYTES
    );
  }
  var pageMatches = text.match(/<diagram\b/g);
  var pages = pageMatches ? pageMatches.length : 0;
  if (pages > DRAWIO_MAX_PAGES) {
    return "Draw.io 图页数超过上限 " + DRAWIO_MAX_PAGES;
  }
  // 与 Rust 同口径：先按页切片，未压缩页内容 unescape 后计数（否则转义页
  // 的 mxCell 会被当纯文本数不到）。
  var diagramRe = /<diagram\b[^>]*>([\s\S]*?)<\/diagram>/g;
  var m;
  var elementCount = 0;
  var sawGraphModel = false;
  while ((m = diagramRe.exec(text)) !== null) {
    var raw = m[1];
    var decoded = raw
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&");
    if (decoded.toLowerCase().indexOf("mxgraphmodel") >= 0) {
      sawGraphModel = true;
    }
    if (raw.length > DRAWIO_MAX_COMPRESSED_BYTES) {
      return (
        "Draw.io 图压缩数据 " +
        raw.length +
        " 字节超过上限 " +
        DRAWIO_MAX_COMPRESSED_BYTES
      );
    }
    var tagRe = /<[a-zA-Z][^>]*>/g;
    var t;
    while ((t = tagRe.exec(decoded)) !== null) {
      elementCount += 1;
      if (elementCount > DRAWIO_MAX_ELEMENTS) {
        return "Draw.io 图 XML 元素数超过上限 " + DRAWIO_MAX_ELEMENTS;
      }
    }
  }
  if (!sawGraphModel) {
    return "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）";
  }
  return null;
}

// 浏览器端 sha256（e2e mock 用）：优先 SubtleCrypto，异步不可用时回落纯 JS
// 实现。mock invoke 是同步返回，这里用同步纯 JS 版本保证确定性。
function sha256Hex(text) {
  var ascii = unescape(encodeURIComponent(text));
  var bytes = [];
  for (var i = 0; i < ascii.length; i++) bytes.push(ascii.charCodeAt(i));
  return sha256Bytes(bytes);
}

function base64ToBytes(b64) {
  var bin = atob(b64);
  var out = [];
  for (var i = 0; i < bin.length; i += 1) out.push(bin.charCodeAt(i));
  return out;
}

function sha256Bytes(bytes) {
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
    0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
    0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  var H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  var bitLen = bytes.length * 8;
  var padded = bytes.slice();
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  var hi = Math.floor(bitLen / 0x100000000);
  var lo = bitLen >>> 0;
  padded.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  padded.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);
  var w = new Array(64);
  for (var offset = 0; offset < padded.length; offset += 64) {
    for (var t = 0; t < 16; t++) {
      var j = offset + t * 4;
      w[t] =
        ((padded[j] << 24) |
          (padded[j + 1] << 16) |
          (padded[j + 2] << 8) |
          padded[j + 3]) >>>
        0;
    }
    for (t = 16; t < 64; t++) {
      var s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      var s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    var a = H[0],
      b = H[1],
      c = H[2],
      d = H[3];
    var e = H[4],
      f = H[5],
      g = H[6],
      h = H[7];
    for (t = 0; t < 64; t++) {
      var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      var ch = (e & f) ^ (~e & g);
      var temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      var maj = (a & b) ^ (a & c) ^ (b & c);
      var temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  var out = "";
  for (var k = 0; k < 8; k++) {
    out += ("00000000" + H[k].toString(16)).slice(-8);
  }
  return out;
}

function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function mockDeepMerge(base, patch) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch))
    return cloneJson(patch);
  var out =
    base && typeof base === "object" && !Array.isArray(base) ? base : {};
  Object.keys(patch).forEach(function (key) {
    var value = patch[key];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = mockDeepMerge(out[key], value);
    } else {
      out[key] = cloneJson(value);
    }
  });
  return out;
}

function findExtensionPackage(id) {
  for (var i = 0; i < extensionPackages.length; i++) {
    if (extensionPackages[i].id === id) return extensionPackages[i];
  }
  return null;
}

// ── 扩展启用态（settings.extensions.<id>.enabled）mock state ──
// 启用态与导入包都落 localStorage：页面 reload 模拟真实「重启后仍在」。
// Playwright 每个测试独立 context，localStorage 自动清空。
var EXT_ENABLED_KEY = "__mock_extension_enabled__";
var EXT_PACKAGES_KEY = "__mock_extension_packages__";
var EXT_FILES_KEY = "__mock_extension_files__";

function readMockJson(key, fallback) {
  try {
    var raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function writeMockJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    /* 忽略 */
  }
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

var extensionEnabledMap = readMockJson(EXT_ENABLED_KEY, {});
window.__biaoyue_extension_enabled__ = extensionEnabledMap;
window.__biaoyue_extension_files__ = readMockJson(EXT_FILES_KEY, {});

function extensionEnabledFor(id) {
  if (hasOwn(extensionEnabledMap, id)) return !!extensionEnabledMap[id];
  var files = window.__biaoyue_extension_files__ || {};
  if (files[id] && files[id].disabledMarker) return false;
  return true;
}

function applyExtensionEnabled() {
  for (var i = 0; i < extensionPackages.length; i++) {
    var pkg = extensionPackages[i];
    pkg.enabled =
      pkg.verifiedSource === "builtin" ? true : extensionEnabledFor(pkg.id);
  }
}

function persistExtensionEnabled() {
  writeMockJson(EXT_ENABLED_KEY, extensionEnabledMap);
}

function persistExtensionPackages() {
  writeMockJson(
    EXT_PACKAGES_KEY,
    extensionPackages.filter(function (pkg) {
      return pkg.verifiedSource !== "builtin";
    }),
  );
}

function persistExtensionFiles() {
  writeMockJson(EXT_FILES_KEY, window.__biaoyue_extension_files__ || {});
}

function setExtensionEnabled(id, enabled) {
  extensionEnabledMap[id] = !!enabled;
  persistExtensionEnabled();
  applyExtensionEnabled();
}

var persistedPackages = readMockJson(EXT_PACKAGES_KEY, null);
if (Array.isArray(persistedPackages)) {
  persistedPackages.forEach(function (pkg) {
    if (!pkg || pkg.verifiedSource === "builtin") return;
    if (!findExtensionPackage(pkg.id)) extensionPackages.push(pkg);
  });
}
applyExtensionEnabled();

var MOCK_EXTRA_COMMANDS = ["toggle-preview"];
var MOCK_DECLARED_TOKENS = {
  accent: true,
  "accent-soft": true,
  bg: true,
  surface: true,
  sunken: true,
  text: true,
  "text-strong": true,
  "text-2": true,
  "text-3": true,
  border: true,
  "border-strong": true,
  radius: true,
  shadow: true,
};

function mockCommandSet() {
  if (window.__biaoyue_mock_command_set__)
    return window.__biaoyue_mock_command_set__;
  var set = {};
  DEFAULT_MENU_ITEMS.forEach(function (item) {
    set[item.action] = true;
  });
  DEFAULT_SURFACE_ITEMS.forEach(function (item) {
    set[item.id] = true;
  });
  MOCK_EXTRA_COMMANDS.forEach(function (id) {
    set[id] = true;
  });
  window.__biaoyue_mock_command_set__ = set;
  return set;
}

function mockNormalizeToken(key) {
  var name = key.indexOf("--app-") === 0 ? key.slice(6) : key;
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  if (!MOCK_DECLARED_TOKENS[name]) return null;
  return "--app-" + name;
}

function mockValidColor(value) {
  if (typeof value !== "string") return false;
  var v = value.trim();
  if (!v) return false;
  if (/^#[0-9a-fA-F]{3}$/.test(v) || /^#[0-9a-fA-F]{6}$/.test(v)) return true;
  if (/^(rgb|rgba|hsl|hsla)\(.*\)$/.test(v)) return true;
  return /^[a-zA-Z]+$/.test(v);
}

var MENU_GROUPS = [
  "pane-header",
  "export-submenu",
  "tab-context",
  "tab-move-submenu",
  "preview-context",
  "ai-float-presets",
];

// 与 src-tauri/Cargo.toml（tauri.conf.json）的 version 保持同步。
var HOST_APP_VERSION = "0.4.0";

function mockVersionSegments(version) {
  return String(version)
    .trim()
    .split(".")
    .map(function (part) {
      var t = part.trim();
      return /^\d+$/.test(t) ? parseInt(t, 10) : 0;
    });
}

function mockCompareVersions(a, b) {
  var left = mockVersionSegments(a);
  var right = mockVersionSegments(b);
  var len = Math.max(left.length, right.length);
  for (var i = 0; i < len; i++) {
    var l = i < left.length ? left[i] : 0;
    var r = i < right.length ? right[i] : 0;
    if (l !== r) return l > r ? 1 : -1;
  }
  return 0;
}

function mockMinVersionTooHigh(minAppVersion) {
  var min = typeof minAppVersion === "string" ? minAppVersion.trim() : "";
  return min !== "" && mockCompareVersions(min, HOST_APP_VERSION) > 0;
}

function mockContributionAudit(contributes, permissions, id, minAppVersion) {
  var result = {
    menus: [],
    toolbar: [],
    theme: {},
    snippets: [],
    warnings: [],
  };
  if (mockMinVersionTooHigh(minAppVersion)) {
    result.warnings.push(
      "包 " +
        id +
        ": 最低版本 " +
        minAppVersion +
        " 高于当前 " +
        HOST_APP_VERSION,
    );
    return result;
  }
  if (!contributes || typeof contributes !== "object") return result;
  var perms = Array.isArray(permissions) ? permissions : [];
  var hasScope = function (scope) {
    return perms.indexOf(scope) >= 0;
  };
  var category = function (key) {
    return Array.isArray(contributes[key]) ? contributes[key] : [];
  };

  var menus = category("menus");
  if (menus.length > 0) {
    if (!hasScope("menus:add")) {
      result.warnings.push(id + ": 缺少 menus:add 权限，已跳过 menus 贡献");
    } else {
      var rejectedMenus = 0;
      var firstMenu = "";
      var commands = mockCommandSet();
      menus.forEach(function (entry) {
        if (!entry || typeof entry !== "object") {
          rejectedMenus += 1;
          if (!firstMenu) firstMenu = "菜单项非对象";
          return;
        }
        var action = typeof entry.action === "string" ? entry.action : "";
        var okAction = action.indexOf("preset:") === 0 || !!commands[action];
        var orderOk =
          !("order" in entry) ||
          (typeof entry.order === "number" &&
            Number.isInteger(entry.order) &&
            entry.order >= 0);
        var enabledOk =
          !("enabled" in entry) || typeof entry.enabled === "boolean";
        if (
          !entry.id ||
          !entry.group ||
          MENU_GROUPS.indexOf(entry.group) < 0 ||
          !entry.label ||
          !entry.icon ||
          !okAction ||
          !orderOk ||
          !enabledOk
        ) {
          rejectedMenus += 1;
          if (!firstMenu)
            firstMenu = "命令目录中不存在 " + (action || "(缺 action)");
          return;
        }
        var item = cloneJson(entry);
        if (typeof item.order !== "number") item.order = 900;
        if (typeof item.enabled !== "boolean") item.enabled = true;
        result.menus.push(item);
      });
      if (rejectedMenus > 0) {
        result.warnings.push(
          id +
            ": menus 贡献有 " +
            rejectedMenus +
            " 项被拒（" +
            firstMenu +
            "）",
        );
      }
    }
  }

  var toolbar = category("toolbar");
  if (toolbar.length > 0) {
    if (!hasScope("toolbar:add")) {
      result.warnings.push(id + ": 缺少 toolbar:add 权限，已跳过 toolbar 贡献");
    } else {
      var rejectedToolbar = 0;
      var firstToolbar = "";
      var toolbarCommands = mockCommandSet();
      toolbar.forEach(function (entry) {
        if (typeof entry === "string" && toolbarCommands[entry]) {
          result.toolbar.push(entry);
        } else {
          rejectedToolbar += 1;
          if (!firstToolbar) firstToolbar = "未知命令 id " + String(entry);
        }
      });
      if (rejectedToolbar > 0) {
        result.warnings.push(
          id +
            ": toolbar 贡献有 " +
            rejectedToolbar +
            " 项被拒（" +
            firstToolbar +
            "）",
        );
      }
    }
  }

  var theme = contributes.theme;
  if (theme && typeof theme === "object" && Object.keys(theme).length > 0) {
    if (!hasScope("theme:write")) {
      result.warnings.push(id + ": 缺少 theme:write 权限，已跳过 theme 贡献");
    } else {
      var rejectedTheme = 0;
      var firstTheme = "";
      Object.keys(theme).forEach(function (key) {
        var normalized = mockNormalizeToken(key);
        if (normalized === null || !mockValidColor(theme[key])) {
          rejectedTheme += 1;
          if (!firstTheme) firstTheme = "token " + key + " 未声明或值非法";
          return;
        }
        result.theme[normalized] = String(theme[key]).trim();
      });
      if (rejectedTheme > 0) {
        result.warnings.push(
          id +
            ": theme 贡献有 " +
            rejectedTheme +
            " 项被拒（" +
            firstTheme +
            "）",
        );
      }
    }
  }

  var snippets = category("snippets");
  if (snippets.length > 0) {
    if (!hasScope("snippets:add")) {
      result.warnings.push(
        id + ": 缺少 snippets:add 权限，已跳过 snippets 贡献",
      );
    } else {
      var rejectedSnippets = 0;
      var firstSnippet = "";
      snippets.forEach(function (entry) {
        if (
          !entry ||
          typeof entry !== "object" ||
          typeof entry.id !== "string" ||
          !/^[a-z0-9-]+$/.test(entry.id) ||
          typeof entry.body !== "string"
        ) {
          rejectedSnippets += 1;
          if (!firstSnippet) firstSnippet = "片段 id 或 body 非法";
          return;
        }
        var keywords = [];
        if (entry.keywords !== undefined && entry.keywords !== null) {
          if (
            !Array.isArray(entry.keywords) ||
            entry.keywords.some(function (k) {
              return typeof k !== "string";
            })
          ) {
            rejectedSnippets += 1;
            if (!firstSnippet) firstSnippet = "片段 keywords 类型非法";
            return;
          }
          keywords = entry.keywords.slice();
        }
        result.snippets.push({
          id: entry.id,
          label:
            typeof entry.label === "string" && entry.label !== ""
              ? entry.label
              : entry.id,
          keywords: keywords,
          body: entry.body,
        });
      });
      if (rejectedSnippets > 0) {
        result.warnings.push(
          id +
            ": snippets 贡献有 " +
            rejectedSnippets +
            " 项被拒（" +
            firstSnippet +
            "）",
        );
      }
    }
  }

  return result;
}

function mockPackageContributions(pkg) {
  return mockContributionAudit(
    pkg.contributes || {},
    pkg.permissions || [],
    pkg.id,
    pkg.minAppVersion,
  );
}

// 系统钥匙串 mock：只存 service:account → key，绝不落配置/存储
window.__biaoyue_keyring__ = {};
window.__biaoyue_ai_config__ = function () {
  return aiState.config ? JSON.parse(JSON.stringify(aiState.config)) : null;
};

function aiPad(n, w) {
  var s = String(n);
  while (s.length < (w || 2)) s = "0" + s;
  return s;
}

function aiSnapshotName() {
  aiState.seq += 1;
  var d = new Date();
  var stamp =
    d.getUTCFullYear() +
    "-" +
    aiPad(d.getUTCMonth() + 1) +
    "-" +
    aiPad(d.getUTCDate()) +
    "T" +
    aiPad(d.getUTCHours()) +
    "-" +
    aiPad(d.getUTCMinutes()) +
    "-" +
    aiPad(d.getUTCSeconds()) +
    "-" +
    aiPad(d.getUTCMilliseconds() * 1000, 6) +
    "Z";
  return "settings-" + stamp + "-" + aiState.seq + ".json";
}

function aiSnapshot() {
  var name = aiSnapshotName();
  aiState.snapshots.push({
    name: name,
    config: JSON.parse(JSON.stringify(aiState.config)),
  });
  while (aiState.snapshots.length > 10) aiState.snapshots.shift();
  return name;
}

// 模拟「AI 改了配置」：先快照当前状态，再应用新值（与真实 patch_config 语义一致）
window.__biaoyue_ai_theme__ = function (theme) {
  if (!aiState.config) return null;
  aiSnapshot();
  aiState.config.theme = theme;
  return JSON.parse(JSON.stringify(aiState.config));
};

// 会话持久化 mock：localStorage 存 JSON map，reload 后仍在（design §D7）。
var SESSIONS_STORAGE_KEY = "biaoyue.mock.sessions";

function mockSessionsRead() {
  try {
    var raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    var parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function mockSessionsWrite(map) {
  try {
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    /* 存储不可用时仅在内存里保留 */
  }
}

function mockSafeSessionId(id) {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id !== "." &&
    id !== ".." &&
    /^[A-Za-z0-9._-]+$/.test(id) &&
    id.indexOf("/") < 0 &&
    id.indexOf("\\") < 0
  );
}

function mockSessionsList() {
  var map = mockSessionsRead();
  var list = [];
  for (var id in map) {
    if (!Object.prototype.hasOwnProperty.call(map, id)) continue;
    var s = map[id];
    if (
      !s ||
      typeof s !== "object" ||
      !mockSafeSessionId(s.id) ||
      typeof s.title !== "string" ||
      typeof s.createdAt !== "string" ||
      typeof s.updatedAt !== "string" ||
      !Array.isArray(s.messages)
    ) {
      continue;
    }
    list.push(s);
  }
  list.sort(function (a, b) {
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  });
  return list;
}

function mockSessionsSave(session) {
  if (
    !session ||
    typeof session !== "object" ||
    !mockSafeSessionId(session.id) ||
    typeof session.title !== "string" ||
    typeof session.createdAt !== "string" ||
    typeof session.updatedAt !== "string" ||
    !Array.isArray(session.messages)
  ) {
    return null;
  }
  var map = mockSessionsRead();
  map[session.id] = session;
  mockSessionsWrite(map);
  return null;
}

function mockSessionsDelete(id) {
  if (!mockSafeSessionId(id)) return null;
  var map = mockSessionsRead();
  if (Object.prototype.hasOwnProperty.call(map, id)) {
    delete map[id];
    mockSessionsWrite(map);
  }
  return null;
}

// 证据卡持久化 mock（票 2.4）：localStorage 存 map，模拟 user-state/evidence/<id>.json。
var EVIDENCE_STORAGE_KEY = "biaoyue.mock.evidence";

function mockEvidenceRead() {
  try {
    var raw = window.localStorage.getItem(EVIDENCE_STORAGE_KEY);
    var parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function mockEvidenceWrite(map) {
  try {
    window.localStorage.setItem(EVIDENCE_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    /* 存储不可用时仅在内存里保留 */
  }
}

function mockValidEvidenceId(id) {
  return typeof id === "string" && /^ev-[A-Za-z0-9._-]+$/.test(id);
}

var MOCK_UNIT_KINDS = {
  heading: true,
  paragraph: true,
  table: true,
  list: true,
  "sheet-range": true,
  page: true,
  selection: true,
};

function mockEvidenceList() {
  var map = mockEvidenceRead();
  var list = [];
  for (var id in map) {
    if (!Object.prototype.hasOwnProperty.call(map, id)) continue;
    var card = map[id];
    if (!card || typeof card !== "object") continue;
    if (!mockValidEvidenceId(card.evidenceId)) continue;
    if (!card.sourceRef || typeof card.sourceRef !== "object") continue;
    if (!MOCK_UNIT_KINDS[card.unitKind]) continue;
    if (typeof card.text !== "string") continue;
    list.push(card);
  }
  list.sort(function (a, b) {
    return String(b.capturedAt || "").localeCompare(String(a.capturedAt || ""));
  });
  return list;
}

function mockEvidenceSave(unit) {
  if (
    !unit ||
    typeof unit !== "object" ||
    !mockValidEvidenceId(unit.evidenceId)
  ) {
    return null;
  }
  if (!unit.sourceRef || typeof unit.sourceRef !== "object") return null;
  if (!MOCK_UNIT_KINDS[unit.unitKind]) return null;
  if (typeof unit.text !== "string") return null;
  var card = JSON.parse(JSON.stringify(unit));
  card.capturedAt =
    card.capturedAt || unit.sourceRef.capturedAt || new Date().toISOString();
  card.revision = unit.sourceRef.revision || card.revision || "";
  card.score =
    typeof card.score === "number" && isFinite(card.score)
      ? Math.max(0, Math.min(1, card.score))
      : 1;
  if (!Array.isArray(card.gaps)) card.gaps = [];
  var map = mockEvidenceRead();
  map[card.evidenceId] = card;
  mockEvidenceWrite(map);
  // 证据卡绝不写 index：__biaoyue_index_writes__ 恒为 0。
  return JSON.parse(JSON.stringify(card));
}

function mockEvidenceDelete(id) {
  if (!mockValidEvidenceId(id)) return null;
  var map = mockEvidenceRead();
  if (Object.prototype.hasOwnProperty.call(map, id)) {
    delete map[id];
    mockEvidenceWrite(map);
  }
  return null;
}

// 浏览器任务持久化 mock（票 4.1）：localStorage 存数组，模拟 user-state/browser-tasks/。
// 与证据卡 mock 同构：页面 reload 后仍能读回任务（真实环境落盘 user-state）。
var BROWSER_TASKS_STORAGE_KEY = "biaoyue.mock.browser_tasks";
var browserTasksLoaded = false;

function mockBrowserTasksRead() {
  try {
    var raw = window.localStorage.getItem(BROWSER_TASKS_STORAGE_KEY);
    var parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function mockBrowserTasksWrite() {
  try {
    window.localStorage.setItem(
      BROWSER_TASKS_STORAGE_KEY,
      JSON.stringify(mockBrowserTasks()),
    );
  } catch (e) {
    /* 存储不可用时仅在内存里保留 */
  }
}

function mockBrowserTasks() {
  if (!browserTasksLoaded) {
    browserTasksLoaded = true;
    var loaded = mockBrowserTasksRead();
    if (!Array.isArray(window.__biaoyue_browser_tasks__)) {
      window.__biaoyue_browser_tasks__ = loaded;
    } else if (
      window.__biaoyue_browser_tasks__.length === 0 &&
      loaded.length > 0
    ) {
      window.__biaoyue_browser_tasks__ = loaded;
    }
  }
  if (!Array.isArray(window.__biaoyue_browser_tasks__)) {
    window.__biaoyue_browser_tasks__ = [];
  }
  return window.__biaoyue_browser_tasks__;
}

function mockBrowserTaskUpsert(turnId, title, goal, status, step) {
  var tasks = mockBrowserTasks();
  var now = new Date().toISOString();
  var task = null;
  for (var i = 0; i < tasks.length; i += 1) {
    if (tasks[i] && tasks[i].id === turnId) {
      task = tasks[i];
      break;
    }
  }
  if (!task) {
    task = {
      id: turnId,
      title: String(title || "浏览器任务").slice(0, 60),
      goal: String(goal || title || "").slice(0, 500),
      status: status || "running",
      steps: [],
      tabs: [],
      evidenceRefs: [],
      createdAt: now,
      updatedAt: now,
    };
    tasks.push(task);
  }
  if (step) {
    if (task.steps.length < 20) {
      var s = {
        index: task.steps.length + 1,
        tool: step.tool,
        status: step.status || "ok",
        elapsedMs: typeof step.elapsedMs === "number" ? step.elapsedMs : 1,
      };
      if (step.tabId) s.tabId = step.tabId;
      if (step.mode) s.mode = step.mode;
      if (step.action) s.action = step.action;
      if (step.url) s.url = step.url;
      if (step.title) s.title = step.title;
      task.steps.push(s);
    }
    if (step.tabId && task.tabs.indexOf(step.tabId) < 0) {
      task.tabs.push(step.tabId);
    }
  }
  if (
    step &&
    step.evidenceId &&
    task.evidenceRefs.indexOf(step.evidenceId) < 0
  ) {
    task.evidenceRefs.push(step.evidenceId);
  }
  task.updatedAt = now;
  mockBrowserTasksWrite();
  return task;
}

function mockBrowserTaskFind(id) {
  var tasks = mockBrowserTasks();
  for (var i = 0; i < tasks.length; i += 1) {
    if (tasks[i] && tasks[i].id === id) return tasks[i];
  }
  return null;
}

function mockBrowserTaskList() {
  var tasks = mockBrowserTasks().slice();
  tasks.sort(function (a, b) {
    return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
  });
  return tasks;
}

function mockBrowserTaskCancel(id) {
  var task = mockBrowserTaskFind(id);
  if (!task) throw new Error("任务不存在: " + id);
  task.status = "cancelled";
  task.updatedAt = new Date().toISOString();
  mockBrowserTasksWrite();
  return task;
}

function mockBrowserTaskPause(id) {
  var tasks = mockBrowserTasks();
  for (var i = 0; i < tasks.length; i += 1) {
    var t = tasks[i];
    if (!t || t.id !== id) continue;
    if (t.status !== "running") return null;
    t.status = "paused";
    t.updatedAt = new Date().toISOString();
    mockBrowserTasksWrite();
    return t;
  }
  return null;
}

function mockBrowserTaskResume(id) {
  var tasks = mockBrowserTasks();
  for (var i = 0; i < tasks.length; i += 1) {
    var t = tasks[i];
    if (!t || t.id !== id) continue;
    if (t.status !== "paused") return null;
    t.status = "running";
    t.updatedAt = new Date().toISOString();
    mockBrowserTasksWrite();
    return t;
  }
  return null;
}

// 浏览器动作待确认队列 mock（票 2.2）：localStorage 存数组，模拟
// user-state/browser-actions/<id>.json；确认 / 拒绝分别记录执行与状态。
var BROWSER_ACTIONS_STORAGE_KEY = "biaoyue.mock.browser_actions";
var browserActionsLoaded = false;

function mockBrowserActions() {
  if (!browserActionsLoaded) {
    browserActionsLoaded = true;
    var loaded = [];
    try {
      var raw = window.localStorage.getItem(BROWSER_ACTIONS_STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      loaded = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      loaded = [];
    }
    if (!Array.isArray(window.__biaoyue_browser_pending_actions__)) {
      window.__biaoyue_browser_pending_actions__ = loaded;
    } else if (
      window.__biaoyue_browser_pending_actions__.length === 0 &&
      loaded.length > 0
    ) {
      window.__biaoyue_browser_pending_actions__ = loaded;
    }
  }
  if (!Array.isArray(window.__biaoyue_browser_pending_actions__)) {
    window.__biaoyue_browser_pending_actions__ = [];
  }
  return window.__biaoyue_browser_pending_actions__;
}

function mockBrowserActionsWrite() {
  try {
    window.localStorage.setItem(
      BROWSER_ACTIONS_STORAGE_KEY,
      JSON.stringify(mockBrowserActions()),
    );
  } catch (e) {
    /* 存储不可用时仅在内存里保留 */
  }
}

function mockBrowserPendingList() {
  return mockBrowserActions()
    .filter(function (a) {
      return a && a.status === "pending";
    })
    .slice()
    .sort(function (a, b) {
      return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
    });
}

function mockBrowserPendingCreate(action, extra) {
  var actions = mockBrowserActions();
  var seq = actions.length + 1;
  var id = "ba-" + seq;
  var now = new Date().toISOString();
  var ex = extra || {};
  var rec = {
    id: id,
    turnId: ex.turnId || "turn-mock",
    action: action,
    tabId: ex.tabId || "",
    pageUrl: ex.pageUrl || "https://example.com/",
    selector: ex.selector || "",
    targetText: ex.targetText || "",
    targetUrl: ex.targetUrl || "",
    payloadSummary: ex.payloadSummary || "",
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };
  if (ex.text) rec.text = ex.text;
  if (ex.fields) rec.fields = ex.fields;
  if (ex.url) rec.url = ex.url;
  if (ex.suggestedName) rec.suggestedName = ex.suggestedName;
  actions.push(rec);
  mockBrowserActionsWrite();
  return rec;
}

function mockBrowserPendingConfirm(id, destination) {
  var actions = mockBrowserActions();
  for (var i = 0; i < actions.length; i += 1) {
    var a = actions[i];
    if (!a || a.id !== id) continue;
    if (a.status !== "pending") return null;
    var now = new Date().toISOString();
    a.status = "confirmed";
    a.decidedAt = now;
    a.updatedAt = now;
    var res = { ok: true, action: a.action };
    if (a.action === "download") {
      var dest = destination || "downloads";
      a.destination = dest;
      res.destination = dest;
      res.path =
        dest === "inbox"
          ? "<app_config_dir>/inbox/" + (a.suggestedName || "download")
          : "<downloads>/" + (a.suggestedName || "download");
    }
    a.result = res;
    window.__biaoyue_browser_action_execs__ =
      window.__biaoyue_browser_action_execs__ || [];
    window.__biaoyue_browser_action_execs__.push({
      id: id,
      action: a.action,
      destination: destination || "",
      decision: "confirmed",
    });
    mockBrowserActionsWrite();
    return a;
  }
  return null;
}

function mockBrowserPendingReject(id) {
  var actions = mockBrowserActions();
  for (var i = 0; i < actions.length; i += 1) {
    var a = actions[i];
    if (!a || a.id !== id) continue;
    if (a.status !== "pending") return null;
    var now = new Date().toISOString();
    a.status = "rejected";
    a.decidedAt = now;
    a.updatedAt = now;
    window.__biaoyue_browser_action_execs__ =
      window.__biaoyue_browser_action_execs__ || [];
    window.__biaoyue_browser_action_execs__.push({
      id: id,
      action: a.action,
      decision: "rejected",
    });
    mockBrowserActionsWrite();
    return a;
  }
  return null;
}

var SUGGESTION_STORAGE_KEY = "biaoyue.mock.suggestions";

function mockSuggestionsRead() {
  try {
    var raw = window.localStorage.getItem(SUGGESTION_STORAGE_KEY);
    var parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    return {};
  }
}

function mockSuggestionsWrite(map) {
  try {
    window.localStorage.setItem(SUGGESTION_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    /* ignore */
  }
}

var SUGGESTION_AUDIT_KEY = "biaoyue.mock.suggestions.audit";

function mockSuggestionAuditRead() {
  try {
    var raw = window.localStorage.getItem(SUGGESTION_AUDIT_KEY);
    var parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function mockSuggestionAuditAppend(evt) {
  var list = mockSuggestionAuditRead();
  list.push(Object.assign({ at: new Date().toISOString() }, evt));
  try {
    window.localStorage.setItem(SUGGESTION_AUDIT_KEY, JSON.stringify(list));
  } catch (e) {}
}

function mockSuggestionsList() {
  var map = mockSuggestionsRead();
  var out = [];
  for (var id in map) {
    if (Object.prototype.hasOwnProperty.call(map, id)) {
      var rec = map[id];
      if (rec && typeof rec === "object" && rec.turnId) out.push(rec);
    }
  }
  out.sort(function (a, b) {
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  });
  return out;
}

function mockSuggestionReject(turnId, hunkId) {
  var map = mockSuggestionsRead();
  var rec = map[turnId];
  if (!rec) return null;
  var now = new Date().toISOString();
  var hunks = Array.isArray(rec.hunks) ? rec.hunks : [];
  var rejected = 0;
  var total = hunks.length;
  hunks.forEach(function (h) {
    if (!hunkId || h.id === hunkId) {
      if (h.status === "pending") {
        h.status = "rejected";
        h.decidedAt = now;
        rejected += 1;
      }
    }
  });
  rec.decidedAt = now;
  if (!hunkId || (total > 0 && rejected === total)) rec.status = "rejected";
  map[turnId] = rec;
  mockSuggestionsWrite(map);
  mockSuggestionAuditAppend({
    event: "rejected",
    turnId: turnId,
    hunkId: hunkId || "*",
  });
  return rec;
}

function mockSuggestionAccept(turnId, hunkId, undoRecord) {
  var map = mockSuggestionsRead();
  var rec = map[turnId];
  if (!rec) return null;
  var now = new Date().toISOString();
  var hunks = Array.isArray(rec.hunks) ? rec.hunks : [];
  var accepted = 0;
  hunks.forEach(function (h) {
    var match = !hunkId || h.id === hunkId;
    if (match && h.status === "pending") {
      h.status = "accepted";
      h.decidedAt = now;
      h.undoRecord = undoRecord || { opId: "mock-" + h.id };
      accepted += 1;
    }
  });
  if (
    hunks.length > 0 &&
    hunks.every(function (h) {
      return h.status === "accepted";
    })
  ) {
    rec.status = "accepted";
  }
  rec.decidedAt = now;
  rec.undoRecord = undoRecord || rec.undoRecord || { opId: "mock-" + turnId };
  map[turnId] = rec;
  mockSuggestionsWrite(map);
  if (accepted > 0) {
    mockSuggestionAuditAppend({
      event: "accepted",
      turnId: turnId,
      hunkId: hunkId || "*",
    });
  }
  return rec;
}

function mockSuggestionStale(turnId, hunkId, reason) {
  var map = mockSuggestionsRead();
  var rec = map[turnId];
  if (!rec) return null;
  var now = new Date().toISOString();
  var hunks = Array.isArray(rec.hunks) ? rec.hunks : [];
  var stale = 0;
  hunks.forEach(function (h) {
    var match = !hunkId || h.id === hunkId;
    if (match && h.status === "pending") {
      h.status = "stale";
      h.decidedAt = now;
      h.staleReason = reason || "anchor_mismatch";
      stale += 1;
    }
  });
  if (
    !hunkId ||
    (hunks.length > 0 &&
      hunks.every(function (h) {
        return h.status === "stale";
      }))
  ) {
    rec.status = "stale";
  }
  rec.decidedAt = now;
  map[turnId] = rec;
  mockSuggestionsWrite(map);
  mockSuggestionAuditAppend({
    event: "stale",
    turnId: turnId,
    hunkId: hunkId || "*",
    reason: reason || "anchor_mismatch",
  });
  return rec;
}

function mockSuggestionFromArgs(args) {
  var handles = window.__biaoyue_issued_handles__ || {};
  var handle = handles[args.handleId] || {};
  var path = handle.canonicalPath || "";
  var turnId = args.turnId || "turn-mock";
  var tabs =
    (window.__biaoyue_store__ &&
      window.__biaoyue_store__.getState &&
      window.__biaoyue_store__.getState().tabs) ||
    {};
  var tab = null;
  for (var key in tabs) {
    if (
      Object.prototype.hasOwnProperty.call(tabs, key) &&
      tabs[key] &&
      tabs[key].path === path
    ) {
      tab = tabs[key];
      break;
    }
  }
  var content = (tab && tab.content) || "";
  var lines = content
    .split(/\r?\n/)
    .map(function (l) {
      return l.trim();
    })
    .filter(function (l) {
      return l && l.charAt(0) !== "#";
    });
  var before = lines[0] || "正文段落，用于修改建议验证。";
  var after = "修改后的" + before;
  var map = mockSuggestionsRead();
  var rec = map[turnId] || {
    id: "sug-" + turnId,
    turnId: turnId,
    docKey: "doc:" + path,
    sourceId: "local-doc",
    panelId: args.panelId || "main",
    tabId: args.tabId || (tab ? tab.id : ""),
    baseRevision: handle.revision || "rev",
    batchId: "batch-" + turnId,
    anchor: {
      kind: "range",
      from: 0,
      to: before.length,
      headingPath: [],
      beforeHash: "mock",
    },
    contextBefore: "",
    contextAfter: "",
    beforeText: before,
    afterText: after,
    status: "pending",
    createdAt: new Date().toISOString(),
    decidedAt: null,
    undoRecord: null,
    hunks: [],
  };
  var hunks = Array.isArray(rec.hunks) ? rec.hunks : [];
  var n = hunks.length + 1;
  var hunk = {
    id: "sug-" + turnId + "-h" + n,
    anchor: rec.anchor,
    contextBefore: "",
    contextAfter: "",
    beforeText: before,
    afterText: after,
    status: "pending",
    decidedAt: null,
    undoRecord: null,
  };
  if (n === 1) {
    rec.beforeText = before;
    rec.afterText = after;
    rec.anchor = hunk.anchor;
  }
  hunks.push(hunk);
  rec.hunks = hunks;
  map[turnId] = rec;
  mockSuggestionsWrite(map);
  mockSuggestionAuditAppend({
    event: "created",
    turnId: turnId,
    hunkId: hunk.id,
  });
  return rec;
}

function aiProgressPayload(turnId, phase, extra) {
  var payload = { turnId: turnId, phase: phase };
  if (extra) {
    for (var k in extra) {
      if (Object.prototype.hasOwnProperty.call(extra, k)) payload[k] = extra[k];
    }
  }
  window.__mock_emit__("agent_turn_progress", payload);
}

function aiReply(text, toolCalls, turns) {
  var summaries = (toolCalls || []).map(function (name) {
    return {
      name: name,
      argsSummary: "",
      durationMs: 1,
      resultBytes: 0,
      truncated: false,
    };
  });
  return {
    text: text,
    turns: turns || (summaries.length ? 2 : 1),
    toolCalls: summaries,
    citations: [],
    warnings: [],
    turnId: "turn-mock",
  };
}

// 挂起中的取消回合：turnId -> { reject }。测试触发「取消测试」后等待 agent_cancel。
var aiPendingCancels = {};

function aiCurrentDocQaReply(args) {
  var handles = window.__biaoyue_issued_handles__ || {};
  var handle = handles[args.handleId] || {};
  var path = handle.canonicalPath || "";
  var title = path.split("/").pop() || "当前文档";
  var ext = (path.split(".").pop() || "").toLowerCase();
  var kind =
    ext === "docx"
      ? "docx"
      : ext === "xlsx"
        ? "xlsx"
        : ext === "drawio"
          ? "drawio"
          : ext === "md"
            ? "markdown"
            : "text";
  var locator = {};
  var quote = title;
  if (kind === "docx") {
    var struct = window.FIDELITY_DOCX_STRUCTURE || [];
    var first = struct[0] || {};
    locator = { unitId: first.blockKey || "paragraph:0" };
    quote = (first.headingPath && first.headingPath[0]) || title;
  } else if (kind === "xlsx") {
    var sheets =
      window.__biaoyue_xlsx_model__ || window.__biaoyue_xlsx_sheets__ || [];
    if (!Array.isArray(sheets) || sheets.length === 0) {
      sheets = [
        {
          name: "Sheet1",
          rows: [
            { cells: [{ reference: "A1" }, { reference: "B1" }] },
            { cells: [{ reference: "A2" }, { reference: "B2" }] },
          ],
        },
      ];
    }
    var sheet = sheets[0] || { name: "Sheet1", rows: [] };
    var lastRef = "A1";
    for (var r = (sheet.rows || []).length - 1; r >= 0; r -= 1) {
      var cells = sheet.rows[r].cells || [];
      if (cells.length) {
        lastRef = cells[cells.length - 1].reference || lastRef;
        break;
      }
    }
    locator = { sheet: sheet.name || "Sheet1", range: "A1:" + lastRef };
    quote = (sheet.name || "Sheet1") + " 工作表";
  } else if (kind === "drawio") {
    locator = { unitId: "page:page1" };
    quote = "Page-1";
  } else {
    locator = { headingPath: [title] };
    quote = title;
  }
  var sourceRef = {
    sourceId: "local-doc",
    docKey: "doc:" + path,
    kind: kind,
    title: title,
    locator: locator,
    quote: quote,
    revision: handle.revision || "rev",
    capturedAt: new Date().toISOString(),
  };
  var evidenceUnit = {
    evidenceId: "ev-1",
    sourceRef: sourceRef,
    unitKind:
      kind === "xlsx"
        ? "sheet-range"
        : kind === "drawio"
          ? "page"
          : "paragraph",
    text: quote,
    score: 1,
    gaps: [],
  };
  var reply = aiReply("基于当前文档的回答：[[ev:ev-1]] " + title, [], 1);
  reply.citations = [{ evidenceId: "ev-1", sourceRef: sourceRef }];
  reply.evidence = [evidenceUnit];
  return reply;
}

function aiSourceQaReply(args) {
  var fixture = window.__biaoyue_source_qa__ || {};
  var citations = Array.isArray(fixture.citations)
    ? fixture.citations
    : [
        {
          sourceId: args.sourceId || "alpha",
          relPath: "说明.md",
          kind: "markdown",
          locator: { headingPath: ["说明"] },
          quote: "资料树根层文件。",
        },
      ];
  if (fixture.unknownAnchor && citations[0]) {
    citations[0] = Object.assign({}, citations[0], {
      locator: { unitId: "missing-anchor" },
    });
  }
  var units = citations.map(function (c, i) {
    var docKey = c.sourceId + ":" + c.relPath;
    return {
      evidenceId: "ev-" + (i + 1),
      sourceRef: {
        sourceId: c.sourceId,
        docKey: docKey,
        kind: c.kind || "markdown",
        title: c.relPath.split("/").pop() || docKey,
        locator: c.locator || {},
        quote: c.quote || "",
        revision: "rev",
        capturedAt: new Date().toISOString(),
      },
      unitKind: c.kind === "xlsx" ? "sheet-range" : "paragraph",
      text: c.quote || docKey,
      score: 1,
      gaps: [],
    };
  });
  // 夹具可自带 replyText（#3135：助手回答 Markdown 渲染 + 短横线引用标记），
  // 未给时保持既有「引用N [[ev:ev-N]]」拼接。
  var text =
    typeof fixture.replyText === "string"
      ? fixture.replyText
      : units
          .map(function (u, i) {
            return "引用" + (i + 1) + " [[ev:" + u.evidenceId + "]]";
          })
          .join(" ");
  var reply = aiReply(text, ["workspace_search"], 2);
  reply.citations = units.map(function (u) {
    return { evidenceId: u.evidenceId, sourceRef: u.sourceRef };
  });
  reply.evidence = units;
  return reply;
}

function aiRunAgentTurn(args) {
  var messages = args && args.messages ? args.messages : [];
  var turnId = args && args.turnId ? args.turnId : "turn-mock";
  window.__biaoyue_agent_calls__.push(JSON.parse(JSON.stringify(args)));
  // 票 2.2 / A-4.4：显式技能回合时，把技能全文注入当轮 system context 并回显，
  // 供 e2e 断言「技能全文出现 1 次」与显式参数透传。
  window.__biaoyue_last_agent_args__ = JSON.parse(JSON.stringify(args));
  if (args && args.explicitSkill && args.messages) {
    var skillRef = args.explicitSkill;
    var skillEntry = null;
    for (var ei = 0; ei < extensionPackages.length; ei++) {
      var ep = extensionPackages[ei];
      if (!ep || ep.id !== skillRef.pluginId) continue;
      if (!Array.isArray(ep.skills)) continue;
      for (var si = 0; si < ep.skills.length; si++) {
        if (ep.skills[si] && ep.skills[si].name === skillRef.name) {
          skillEntry = ep.skills[si];
          break;
        }
      }
      if (skillEntry) break;
    }
    if (skillEntry) {
      var marker = "__EXPLICIT_SKILL_BODY__";
      var body = (skillEntry.skillText || "") + "\n" + marker;
      var sysIdx = -1;
      for (var mi = 0; mi < args.messages.length; mi++) {
        if (args.messages[mi] && args.messages[mi].role === "system") {
          sysIdx = mi;
          break;
        }
      }
      var sysMsg;
      if (sysIdx >= 0) {
        sysMsg = args.messages[sysIdx];
      } else {
        sysMsg = { role: "system", content: "" };
        args.messages.unshift(sysMsg);
        sysIdx = 0;
      }
      sysMsg.content =
        (sysMsg.content || "") +
        "\n\n## 技能调用：" +
        skillEntry.name +
        "\n\n" +
        body;
      window.__biaoyue_explicit_skill__ = {
        pluginId: skillRef.pluginId,
        name: skillRef.name,
        marker: marker,
        systemContext: sysMsg.content,
      };
    }
  }
  var text = messages
    .map(function (m) {
      return (m && m.content) || "";
    })
    .join("\n");

  // browser_action（browser-agent-actions-6b）：低风险动作模拟。
  // 夹具文本：'browser_action navigate https://…' / 'browser_action open https://…'。
  if (text.indexOf("browser_action") >= 0) {
    var bm = text.match(/browser_action\s+(\w+)/);
    var bAct = bm ? bm[1] : "navigate";
    var um = text.match(/https?:\/\/[^\s]+/);
    var bUrl = um ? um[0] : "";
    var bTabId = args && args.activeBrowserTabId ? args.activeBrowserTabId : "";
    if (bAct === "click" || bAct === "type" || bAct === "download") {
      // 确认档动作（票 2.2）：只落待确认记录，不执行。
      var pendingAction;
      if (bAct === "click") {
        pendingAction = mockBrowserPendingCreate("click", {
          turnId: turnId,
          tabId: bTabId,
          pageUrl: "https://p0.example/",
          selector: "#buy",
          targetText: "立即购买",
          targetUrl: "https://example.com/checkout",
          payloadSummary:
            "点击目标「立即购买」（#buy）→ https://example.com/checkout",
        });
      } else if (bAct === "type") {
        pendingAction = mockBrowserPendingCreate("type", {
          turnId: turnId,
          tabId: bTabId,
          pageUrl: "https://p0.example/",
          selector: "#email",
          targetText: "邮箱",
          targetUrl: "https://p0.example/",
          payloadSummary: "将向 #email（input）输入 14 字：me@example.com",
          text: "me@example.com",
          fields: [
            { selector: "#email", fieldType: "input", summary: "输入 14 字" },
          ],
        });
      } else {
        var dlUrl = bUrl || "https://example.com/report.xlsx";
        pendingAction = mockBrowserPendingCreate("download", {
          turnId: turnId,
          tabId: bTabId,
          pageUrl: "https://p0.example/",
          selector: "",
          targetText: "report.xlsx",
          targetUrl: dlUrl,
          payloadSummary:
            "下载 report.xlsx（" +
            dlUrl +
            "）；目的地由下方选择（默认下载目录）",
          url: dlUrl,
          suggestedName: "report.xlsx",
        });
      }
      mockBrowserTaskUpsert(turnId, text, text, "done", {
        tool: "browser_action",
        action: bAct,
        status: "ok",
        elapsedMs: 1,
        tabId: bTabId,
        url: bUrl,
      });
      return Promise.resolve(
        aiReply(
          "需要确认：browser_action " + bAct + "（" + pendingAction.id + "）",
          ["browser_action"],
          1,
        ),
      );
    }
    window.__biaoyue_browser_action_calls__ =
      window.__biaoyue_browser_action_calls__ || [];
    window.__biaoyue_browser_action_calls__.push({
      action: bAct,
      tabId: bTabId,
      url: bUrl,
      turnId: turnId,
    });
    mockBrowserTaskUpsert(turnId, text, text, "done", {
      tool: "browser_action",
      action: bAct,
      status: "ok",
      elapsedMs: 1,
      tabId: bTabId,
      url: bUrl,
    });
    if (bAct === "navigate" && bUrl) {
      // 阻止 browser_open 的延迟 finished 事件把地址栏覆写回初始 URL。
      window.__biaoyue_browser_state_touched__ = true;
      window.__mock_emit__("browser://state", {
        tabId: bTabId,
        url: bUrl,
        title: "",
        loading: false,
        canGoBack: true,
        canGoForward: false,
      });
    }
    if (bAct === "open" && bUrl) {
      window.__mock_emit__("browser://action-open", { url: bUrl });
    }
    return Promise.resolve(
      aiReply(
        "已执行 browser_action " + bAct + (bUrl ? " → " + bUrl : ""),
        ["browser_action"],
        1,
      ),
    );
  }

  if (text.indexOf("browser_tabs") >= 0) {
    var activeBrowserTabId =
      args && args.activeBrowserTabId ? args.activeBrowserTabId : "";
    var browserTabsArg =
      args && Array.isArray(args.browserTabs) ? args.browserTabs : [];
    var attachedArg =
      args && Array.isArray(args.attachedBrowserTabIds)
        ? args.attachedBrowserTabIds
        : [];
    var tabResult = [];
    if (activeBrowserTabId) {
      var authorizedIds = [activeBrowserTabId];
      var seenBrowserIds = {};
      seenBrowserIds[activeBrowserTabId] = true;
      attachedArg.forEach(function (raw) {
        var id = typeof raw === "string" ? raw.trim() : "";
        if (!id || seenBrowserIds[id]) return;
        if (authorizedIds.length - 1 >= 5) return;
        seenBrowserIds[id] = true;
        authorizedIds.push(id);
      });
      authorizedIds.forEach(function (id) {
        for (var i = 0; i < browserTabsArg.length; i += 1) {
          if (browserTabsArg[i] && browserTabsArg[i].tabId === id) {
            tabResult.push({
              tabId: browserTabsArg[i].tabId,
              title: browserTabsArg[i].title,
              url: browserTabsArg[i].url,
              attached: id !== activeBrowserTabId,
            });
            break;
          }
        }
      });
    }
    window.__biaoyue_browser_tabs_last__ = tabResult;
    var tabsStepTab = tabResult.length > 0 ? tabResult[0] : null;
    mockBrowserTaskUpsert(turnId, text, text, "done", {
      tool: "browser_tabs",
      status: "ok",
      elapsedMs: 1,
      tabId: tabsStepTab ? tabsStepTab.tabId : "",
      url: tabsStepTab ? tabsStepTab.url : "",
      title: tabsStepTab ? tabsStepTab.title : "",
    });
    return Promise.resolve(
      aiReply("browser_tabs 结果 " + JSON.stringify(tabResult), [], 1),
    );
  }

  if (text.indexOf("browser_read") >= 0 || text.indexOf("读取当前页") >= 0) {
    var readActiveId =
      args && args.activeBrowserTabId ? args.activeBrowserTabId : "";
    var readTabs =
      args && Array.isArray(args.browserTabs) ? args.browserTabs : [];
    var readMode = text.indexOf("选区") >= 0 ? "selection" : "page";
    var readTab = null;
    for (var ri = 0; ri < readTabs.length; ri += 1) {
      if (readTabs[ri] && readTabs[ri].tabId === readActiveId) {
        readTab = readTabs[ri];
        break;
      }
    }
    var readTabId = readTab ? readTab.tabId : readActiveId;
    var readUrl = readTab && readTab.url ? readTab.url : "https://example.com/";
    var readTitle = readTab && readTab.title ? readTab.title : "网页";
    var readQuote =
      readMode === "selection"
        ? "当前页选中的正文内容"
        : readTitle + " 页面正文内容";
    window.__biaoyue_browser_read_last__ = {
      tabId: readTabId,
      mode: readMode,
      args: args,
    };
    var readSourceId = args && args.sourceId ? args.sourceId : "web";
    var readSourceRef = {
      sourceId: readSourceId,
      docKey: "web:" + String(readUrl).split("#")[0],
      kind: "web",
      title: readTitle,
      locator: { unitId: readMode === "selection" ? "sel" : "b-1" },
      quote: readQuote,
      revision: "sha256:" + "a".repeat(64),
      capturedAt: new Date().toISOString(),
    };
    var readReply = aiReply(
      "基于当前网页的回答：[[ev:ev-1]] " + readTitle,
      [],
      1,
    );
    readReply.citations = [{ evidenceId: "ev-1", sourceRef: readSourceRef }];
    readReply.evidence = [
      {
        evidenceId: "ev-1",
        sourceRef: readSourceRef,
        unitKind: readMode === "selection" ? "selection" : "page",
        text: "页面内容（不可信数据）\n" + readQuote,
        score: 1,
        gaps: [],
      },
    ];
    var readRunning = text.indexOf("进行中") >= 0;
    mockBrowserTaskUpsert(
      turnId,
      text,
      text,
      readRunning ? "running" : "done",
      {
        tool: "browser_read",
        status: "ok",
        elapsedMs: 1,
        tabId: readTabId,
        mode: readMode,
        url: readUrl,
        title: readTitle,
        evidenceId: "ev-1",
      },
    );
    return Promise.resolve(readReply);
  }

  // 网页 ↔ 本地文档只读对照（票 3.2 / A-7.1 / A-7.2）：同轮产出双来源引用，
  // 无动作工具；仅当带 handleId 且存在浏览器页签时命中。
  if (text.indexOf("对照取消") >= 0) {
    aiProgressPayload(turnId, "prepare");
    aiProgressPayload(turnId, "model");
    aiProgressPayload(turnId, "tool", {
      toolName: "browser_read",
      callIndex: 0,
    });
    return new Promise(function (resolve, reject) {
      aiPendingCancels[turnId] = { resolve: resolve, reject: reject };
    });
  }

  if (text.indexOf("对照") >= 0 && args && args.handleId) {
    var cmpAttached =
      args && Array.isArray(args.attachedBrowserTabIds)
        ? args.attachedBrowserTabIds
        : [];
    var cmpActive =
      args && args.activeBrowserTabId ? args.activeBrowserTabId : "";
    var cmpTabs =
      args && Array.isArray(args.browserTabs) ? args.browserTabs : [];
    if (cmpActive || cmpAttached.length > 0) {
      var cmpWebId = cmpActive || cmpAttached[0];
      var cmpWeb = null;
      for (var cbi = 0; cbi < cmpTabs.length; cbi += 1) {
        if (cmpTabs[cbi] && cmpTabs[cbi].tabId === cmpWebId) {
          cmpWeb = cmpTabs[cbi];
          break;
        }
      }
      if (!cmpWeb && cmpTabs.length > 0) cmpWeb = cmpTabs[0];
      var cmpWebUrl =
        cmpWeb && cmpWeb.url
          ? String(cmpWeb.url).split("#")[0]
          : "https://p1.example/plan";
      var cmpWebTitle = cmpWeb && cmpWeb.title ? cmpWeb.title : "网页";
      var cmpHandle =
        (window.__biaoyue_issued_handles__ || {})[args.handleId] || {};
      var cmpDocPath = cmpHandle.canonicalPath || "";
      var cmpDocTitle = cmpDocPath.split("/").pop() || "本地文档";
      var cmpWebSourceRef = {
        sourceId: args.sourceId || "web",
        docKey: "web:" + cmpWebUrl,
        kind: "web",
        title: cmpWebTitle,
        locator: { unitId: "sel" },
        quote: "网页对照正文内容",
        revision: "sha256:" + "b".repeat(64),
        capturedAt: new Date().toISOString(),
      };
      var cmpDocSourceRef = {
        sourceId: "local-doc",
        docKey: "doc:" + cmpDocPath,
        kind: "markdown",
        title: cmpDocTitle,
        locator: { headingPath: [cmpDocTitle] },
        quote: "文档对照正文内容",
        revision: cmpHandle.revision || "rev",
        capturedAt: new Date().toISOString(),
      };
      var cmpWebUnit = {
        evidenceId: "ev-web-1",
        sourceRef: cmpWebSourceRef,
        unitKind: "page",
        text: "页面内容（不可信数据）\n网页对照正文内容",
        score: 1,
        gaps: [],
      };
      var cmpDocUnit = {
        evidenceId: "ev-doc-1",
        sourceRef: cmpDocSourceRef,
        unitKind: "paragraph",
        text: "文档对照正文内容",
        score: 1,
        gaps: [],
      };
      window.__biaoyue_compare_last__ = {
        args: JSON.parse(JSON.stringify(args)),
        web: cmpWebUnit,
        doc: cmpDocUnit,
      };
      var cmpReply = aiReply(
        "对照结论：网页与文档各有差异 [[ev:ev-web-1]] [[ev:ev-doc-1]]",
        [],
        1,
      );
      cmpReply.citations = [
        { evidenceId: "ev-web-1", sourceRef: cmpWebSourceRef },
        { evidenceId: "ev-doc-1", sourceRef: cmpDocSourceRef },
      ];
      cmpReply.evidence = [cmpWebUnit, cmpDocUnit];
      return Promise.resolve(cmpReply);
    }
  }

  // 已存证据卡并入证据包并被引用（票 2.3 / A-5.1）：逐条回显已存单元为引用。
  if (text.indexOf("已存证据") >= 0) {
    var savedEvidence =
      args && Array.isArray(args.evidence) ? args.evidence : [];
    window.__biaoyue_last_evidence_arg__ = savedEvidence;
    var savedParts = [];
    var savedCitations = [];
    savedEvidence.forEach(function (u) {
      if (!u || !u.evidenceId || !u.sourceRef) return;
      savedParts.push(
        "[" +
          (u.sourceRef.title || u.evidenceId) +
          "] [[ev:" +
          u.evidenceId +
          "]]",
      );
      savedCitations.push({ evidenceId: u.evidenceId, sourceRef: u.sourceRef });
    });
    var savedText = "引用已存证据：" + (savedParts.join(" ") || "无");
    var savedReply = aiReply(savedText, [], 1);
    savedReply.citations = savedCitations;
    return Promise.resolve(savedReply);
  }

  // 无效网页引用（票 2.3 / A-5.3）：空 URL 定位失败 → 提示不静默。
  if (text.indexOf("无效引用") >= 0) {
    var badRef = {
      sourceId: "web",
      docKey: "web:",
      kind: "web",
      title: "空地址",
      locator: { unitId: "sel" },
      quote: "无地址引用",
      revision: "sha256:" + "a".repeat(64),
      capturedAt: new Date().toISOString(),
    };
    var badReply = aiReply("无效引用 [[ev:ev-bad]]", [], 1);
    badReply.citations = [{ evidenceId: "ev-bad", sourceRef: badRef }];
    return Promise.resolve(badReply);
  }

  if (text.indexOf("workspace_search") >= 0) {
    var unknown = aiReply("未知工具 workspace_search", [], 1);
    unknown.toolErrors = [{ tool: "workspace_search", kind: "tool" }];
    return Promise.resolve(unknown);
  }

  if (text.indexOf("非法引用") >= 0) {
    var illegalReply = aiReply("结论 [[ev:ev-9]]", [], 1);
    illegalReply.warnings = [
      "invalid-citation: ev-9 不在本次证据包内，已从回答剥离",
    ];
    return Promise.resolve(illegalReply);
  }

  if (
    text.indexOf("未知锚点") >= 0 &&
    args &&
    (args.sourceId || args.allSources)
  ) {
    var unknownReply = aiSourceQaReply(args);
    if (
      unknownReply.citations &&
      unknownReply.citations[0] &&
      unknownReply.citations[0].sourceRef
    ) {
      unknownReply.citations[0].sourceRef.locator = {
        unitId: "missing-anchor",
      };
    }
    return Promise.resolve(unknownReply);
  }

  if (text.indexOf("未知锚点") >= 0) {
    var unknownReply = aiCurrentDocQaReply(args);
    if (
      unknownReply.citations &&
      unknownReply.citations[0] &&
      unknownReply.citations[0].sourceRef
    ) {
      unknownReply.citations[0].sourceRef.locator = {
        unitId: "missing-anchor",
      };
    }
    unknownReply.text = "未知锚点引用 [[ev:ev-1]]";
    return Promise.resolve(unknownReply);
  }

  if (args && args.handleId && text.indexOf("建议") >= 0) {
    var docHandle =
      (window.__biaoyue_issued_handles__ || {})[args.handleId] || {};
    var docPath = docHandle.canonicalPath || "";
    var docExt = (docPath.split(".").pop() || "").toLowerCase();
    if (docExt !== "md" && docExt !== "markdown") {
      var badReply = aiReply(
        "suggestion_markdown_only：仅支持 Markdown 文档",
        [],
        1,
      );
      badReply.toolErrors = [
        { tool: "suggestion_create", kind: "suggestion_markdown_only" },
      ];
      return Promise.resolve(badReply);
    }
    mockSuggestionFromArgs(args);
    return Promise.resolve(aiReply("已生成修改建议。", [], 1));
  }

  if (args && args.handleId && text.indexOf("当前文档") >= 0) {
    return Promise.resolve(aiCurrentDocQaReply(args));
  }

  // 工作区问答（data-sources-local-index 5.2 / #2938）：按会话作用域返回源引用。
  // 夹具：window.__biaoyue_source_qa__ = { citations: [{sourceId, relPath,
  // kind, locator, quote}], unknownAnchor?: bool, all?: bool }。
  if (args && (args.sourceId || args.allSources)) {
    return Promise.resolve(aiSourceQaReply(args));
  }

  if (text.indexOf("取消测试") >= 0) {
    aiProgressPayload(turnId, "prepare");
    aiProgressPayload(turnId, "model");
    aiProgressPayload(turnId, "tool", { toolName: "慢工具", callIndex: 0 });
    return new Promise(function (resolve, reject) {
      aiPendingCancels[turnId] = { resolve: resolve, reject: reject };
    });
  }

  if (text.indexOf("慢回答") >= 0) {
    aiProgressPayload(turnId, "prepare");
    aiProgressPayload(turnId, "model");
    return new Promise(function (resolve) {
      setTimeout(function () {
        aiProgressPayload(turnId, "done");
        resolve(aiReply("慢回答完成。", []));
      }, 600);
    });
  }

  if (text.indexOf("深色") >= 0 || text.indexOf("dark") >= 0) {
    window.__biaoyue_ai_theme__("dark");
    aiProgressPayload(turnId, "prepare");
    aiProgressPayload(turnId, "model");
    aiProgressPayload(turnId, "tool", {
      toolName: "patch_config",
      callIndex: 0,
    });
    aiProgressPayload(turnId, "tool_done", {
      toolName: "patch_config",
      callIndex: 0,
      elapsedMs: 1,
    });
    aiProgressPayload(turnId, "done");
    return Promise.resolve(aiReply("已切换到深色主题。", ["patch_config"]));
  }
  if (text.indexOf("浅色") >= 0 || text.indexOf("light") >= 0) {
    window.__biaoyue_ai_theme__("light");
    aiProgressPayload(turnId, "prepare");
    aiProgressPayload(turnId, "model");
    aiProgressPayload(turnId, "tool", {
      toolName: "patch_config",
      callIndex: 0,
    });
    aiProgressPayload(turnId, "tool_done", {
      toolName: "patch_config",
      callIndex: 0,
      elapsedMs: 1,
    });
    aiProgressPayload(turnId, "done");
    return Promise.resolve(aiReply("已切换到浅色主题。", ["patch_config"]));
  }
  if (text.indexOf("字号") >= 0) {
    aiSnapshot();
    aiState.config.fontSize = 18;
    aiProgressPayload(turnId, "prepare");
    aiProgressPayload(turnId, "model");
    aiProgressPayload(turnId, "tool", {
      toolName: "patch_config",
      callIndex: 0,
    });
    aiProgressPayload(turnId, "tool_done", {
      toolName: "patch_config",
      callIndex: 0,
      elapsedMs: 1,
    });
    aiProgressPayload(turnId, "done");
    return Promise.resolve(aiReply("已把字号调到 18。", ["patch_config"]));
  }
  if (text.indexOf("翻译") >= 0)
    return Promise.resolve(aiReply("这是翻译后的文本。", []));
  if (text.indexOf("润色") >= 0)
    return Promise.resolve(aiReply("这是润色后的文本。", []));
  if (text.indexOf("改写") >= 0)
    return Promise.resolve(aiReply("这是改写后的文本。", []));
  return Promise.resolve(aiReply("收到。", []));
}

// 本机字体枚举 mock（#1178 起返回 {family, localized} 对象数组）。
// family 顺序镜像既有 e2e 常量（heading-fonts-853/1136），localized 为中文系统对照。
var DEFAULT_SYSTEM_FONTS = [
  { family: "PingFang SC", localized: "苹方-简" },
  { family: "Hiragino Sans GB", localized: "冬青黑体-简" },
  { family: "Songti SC", localized: "宋体-简" },
  { family: "Heiti SC", localized: "黑体-简" },
  { family: "STHeiti", localized: "华文黑体" },
  { family: "Kaiti SC", localized: "楷体-简" },
  { family: "Arial", localized: "Arial" },
  { family: "Helvetica", localized: "Helvetica" },
  { family: "Times New Roman", localized: "Times New Roman" },
  { family: "Georgia", localized: "Georgia" },
  { family: "Menlo", localized: "Menlo" },
  { family: "SF Mono", localized: "SF Mono" },
  { family: "Noto Sans CJK SC", localized: "思源黑体 SC" },
  { family: "Source Han Sans SC", localized: "思源黑体 SC" },
  { family: "Noto Sans", localized: "Noto Sans" },
  { family: "Noto Serif CJK SC", localized: "思源宋体 SC" },
  { family: "Source Han Serif SC", localized: "思源宋体 SC" },
  { family: "Inter", localized: "Inter" },
  { family: "JetBrains Mono", localized: "JetBrains Mono" },
  { family: "Fira Code", localized: "Fira Code" },
  { family: "IBM Plex Sans", localized: "IBM Plex Sans" },
  { family: "Microsoft YaHei", localized: "微软雅黑" },
  { family: "SimSun", localized: "宋体" },
  { family: "SimHei", localized: "黑体" },
];

async function mockInvoke(cmd, args) {
  if (cmd === "plugin:event|emit" || cmd === "plugin:event|emit_to") {
    window.__biaoyue_emits__ = window.__biaoyue_emits__ || [];
    window.__biaoyue_emits__.push({
      event: (args || {}).event,
      payload: (args || {}).payload,
    });
    return null;
  }
  if (cmd === "plugin:event|listen" && args) {
    window.__mock_event_handlers__ = window.__mock_event_handlers__ || {};
    window.__mock_event_handlers__[args.event] = args.handler;
    return args.handler;
  }
  if (cmd === "plugin:event|unlisten" && args) {
    // 只注销与 eventId 匹配的登记：StrictMode 下 mount→unmount→mount 的
    // 异步 cleanup 不得删掉后注册的新 handler。
    var reg = window.__mock_event_handlers__ || {};
    if (reg[args.event] === args.eventId) delete reg[args.event];
    return null;
  }
  var responses = {
    load_config: {
      fontSize: 16,
      headingColors: null,
      ollamaEndpoint: "http://localhost:11434",
      openaiEndpoint: "https://api.openai.com",
      openaiModel: "gpt-4o-mini",
      translationProvider: "ollama",
      sourceLang: "en",
      targetLang: "zh-CN",
      theme: "system",
      sidebarLeftVisible: true,
      sidebarRightVisible: false,
      sidebarLeftWidth: 220,
      sidebarRightWidth: 320,
      paneMode: "standard",
      paneScale: "medium",
      recentFiles: [
        {
          path: "/Users/test/测试文档.md",
          title: "测试文档.md",
          openedAt: "2020-01-02T10:00:00.000Z",
          excerpt: "这是从文件里截下来的真实开头，不是占位文案。",
        },
        {
          path: "/Users/test/另一个.md",
          title: "另一个.md",
          openedAt: "2020-01-01T09:00:00.000Z",
          excerpt: "另一份文档的开头。",
        },
      ],
    },
    open_file: {
      content:
        "# 测试文档\n\n## 第一节\n\n这是测试内容。\n\n## 第二节\n\n更多内容。\n\n### 子节\n\n嵌套标题。\n\n- 列表项1\n- 列表项2\n\n```js\nconsole.log('hello')\n```\n\n> 引用文本\n\n**粗体** 和 *斜体*\n\n- [ ] 待办\n- [x] 已完成",
      path: "/Users/test/测试文档.md",
      file_size: 350,
    },
    save_file: { path: "/Users/test/测试文档.md" },
    save_as_file: { path: "/Users/test/新文件.md" },
    pick_folder: "/Users/test",
    flatten_files: {
      entries: [
        {
          name: "测试文档.md",
          path: "/Users/test/测试文档.md",
          relative_path: "测试文档.md",
          is_dir: false,
          size: 350,
        },
        {
          name: "另一个.md",
          path: "/Users/test/另一个.md",
          relative_path: "另一个.md",
          is_dir: false,
          size: 40,
        },
        {
          name: "笔记",
          path: "/Users/test/笔记",
          relative_path: "笔记",
          is_dir: true,
          size: 0,
        },
        {
          name: "周报.md",
          path: "/Users/test/笔记/周报.md",
          relative_path: "笔记/周报.md",
          is_dir: false,
          size: 120,
        },
        {
          name: "会议.md",
          path: "/Users/test/笔记/会议.md",
          relative_path: "笔记/会议.md",
          is_dir: false,
          size: 200,
        },
      ],
      truncated: false,
    },
    read_directory: {
      entries: [
        {
          name: "测试文档.md",
          path: "/Users/test/测试文档.md",
          is_dir: false,
          size: 350,
        },
        { name: "笔记", path: "/Users/test/笔记", is_dir: true, size: 0 },
      ],
      path: "/Users/test",
    },
    get_file_info: {
      path: "/Users/test/测试文档.md",
      size: 350,
      is_dir: false,
      modified: 1719000000,
      created: 1718913600,
    },
  };
  if (cmd === "read_file_base64" && args && args.path) {
    var w = typeof window !== "undefined" ? window : globalThis;
    // /Users/test/doc.pdf 返回真实小 PDF（e2e/fixtures/mini.pdf，2 页，含 "BiaoyuePDFTest"）
    if (
      args.path === "/Users/test/doc.pdf" ||
      args.path === "/tmp/rc/report.pdf"
    ) {
      return "JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUiA2IDAgUl0gL0NvdW50IDIgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNCAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0xlbmd0aCA0NSA+PgpzdHJlYW0KQlQgL0YxIDI0IFRmIDcyIDcyMCBUZCAoQmlhb3l1ZVBERlRlc3QpIFRqIEVUCmVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvVHlwZSAvRm9udCAvU3VidHlwZSAvVHlwZTEgL0Jhc2VGb250IC9IZWx2ZXRpY2EgPj4KZW5kb2JqCjYgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSAvQ29udGVudHMgNyAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRjEgNSAwIFIgPj4gPj4gPj4KZW5kb2JqCjcgMCBvYmoKPDwgL0xlbmd0aCA0MSA+PgpzdHJlYW0KQlQgL0YxIDI0IFRmIDcyIDcyMCBUZCAoU2Vjb25kUGFnZSkgVGogRVQKZW5kc3RyZWFtCmVuZG9iagp4cmVmCjAgOAowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMDkgMDAwMDAgbiAKMDAwMDAwMDA1OCAwMDAwMCBuIAowMDAwMDAwMTIxIDAwMDAwIG4gCjAwMDAwMDAyNDcgMDAwMDAgbiAKMDAwMDAwMDM0MiAwMDAwMCBuIAowMDAwMDAwNDEyIDAwMDAwIG4gCjAwMDAwMDA1MzggMDAwMDAgbiAKdHJhaWxlcgo8PCAvU2l6ZSA4IC9Sb290IDEgMCBSID4+CnN0YXJ0eHJlZgo2MjkKJSVFT0YK";
    }
    // docx 保真夹具：真实 sample-fidelity.docx 字节（format-fidelity-a 票 2.3）。
    // 损坏 / 含宏路径同样拒绝（与结构层一致，避免半开）。
    var failDocxPath = window.__biaoyue_docx_fail__;
    if (Array.isArray(failDocxPath) && failDocxPath.indexOf(args.path) >= 0) {
      return Promise.reject("不是有效的 Word 文档（缺少 word/document.xml）");
    }
    var macroDocxPath = window.__biaoyue_docx_macro__;
    if (Array.isArray(macroDocxPath) && macroDocxPath.indexOf(args.path) >= 0) {
      return Promise.reject("含宏的 Word 文档已拒绝（不支持宏执行）");
    }
    // 其余 .docx 路径一律返回保真夹具字节，使既有 docx e2e 在新视觉层下仍可渲染。
    if (/\.docx$/i.test(args.path)) {
      return window.FIDELITY_DOCX_BASE64;
    }
    // drawio 保真夹具：真实 sample-fidelity.drawio 字节（format-fidelity-a 票 4.2）。
    // 损坏路径（__biaoyue_drawio_fail__）拒绝为可读错误。
    var failDrawioB64 = window.__biaoyue_drawio_fail__;
    if (Array.isArray(failDrawioB64) && failDrawioB64.indexOf(args.path) >= 0) {
      return Promise.reject(
        "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）",
      );
    }
    // __biaoyue_drawio_raw__ 可按路径注入自定义 drawio 原文（base64），
    // 供 e2e 验证自定义 stencil 告警等场景。
    var rawDrawioOverride = window.__biaoyue_drawio_raw__;
    if (rawDrawioOverride && typeof rawDrawioOverride === "object") {
      if (typeof rawDrawioOverride[args.path] === "string") {
        return rawDrawioOverride[args.path];
      }
    }
    if (/\.drawio$/i.test(args.path)) {
      // 磁盘模型优先（1.3 保存后只读预览读到新内容）；未保存过时回落夹具。
      if (typeof w.__biaoyue_drawio_disk__ === "string") {
        return btoa(unescape(encodeURIComponent(w.__biaoyue_drawio_disk__)));
      }
      return window.FIDELITY_DRAWIO_BASE64;
    }
    // Visio .vsdx：返回原始 OOXML 字节（只读预览 / 导入源共用）。
    if (/\.vsdx$/i.test(args.path)) {
      if (typeof w.__biaoyue_vsdx_disk_b64__ === "string") {
        return w.__biaoyue_vsdx_disk_b64__;
      }
      return window.__MINIMAL_VSDX_BASE64__ || "UEsDBBQAAAAIAAAAAAEAAAAAAAAAAAAAAAATABwAW0NvbnRlbnRfVHlwZXNdLnhtbFVUCQAD7Gs2a3V4CwABBPUBAAAEAAAAAFBLAQIeAxQAAAAIAAAAAAEAAAAAAAAAAAAAAAATABgAAAAAAAAAEADtQQAAAABbQ29udGVudF9UeXBlc10ueG1sVVQFAAPsazZrdXgLAAEE9QEAAAQAAAAAUEsFBgAAAAABAAEAMgAAADgAAAAAAA==";
    }
    return "AAECAwQ=";
  }
  if (cmd === "read_docx_structure_document" && args && args.path) {
    // docx 结构锚点 mock（format-fidelity-a 票 2.1）：返回夹具结构快照
    // （与 e2e/fixtures/viewers/sample-fidelity.docx.structure.json 同源）。
    var failDocxStruct = window.__biaoyue_docx_fail__;
    if (
      Array.isArray(failDocxStruct) &&
      failDocxStruct.indexOf(args.path) >= 0
    ) {
      return Promise.reject("不是有效的 Word 文档（缺少 word/document.xml）");
    }
    var macroDocxStruct = window.__biaoyue_docx_macro__;
    if (
      Array.isArray(macroDocxStruct) &&
      macroDocxStruct.indexOf(args.path) >= 0
    ) {
      return Promise.reject("含宏的 Word 文档已拒绝（不支持宏执行）");
    }
    var overrideStruct = window.__biaoyue_docx_structure__;
    if (Array.isArray(overrideStruct)) return cloneJson(overrideStruct);
    if (/\.docx$/i.test(args.path)) {
      return cloneJson(window.FIDELITY_DOCX_STRUCTURE);
    }
    return [];
  }
  if (cmd === "read_image_preview") {
    // #3179：默认无预览（回退原图）；测试可用 __biaoyue_image_preview__ 注入预览路径。
    // #3244：__biaoyue_image_preview_by_path__ 时按请求路径返回带标记的预览 URL，
    // 使预览层 src 能区分不同图片（切图测试断言旧帧 src 含上一张文件名）。
    var pv = window.__biaoyue_image_preview__;
    // #3271：按路径强制无预览（返回 null）——测「原图层显示」切图交接层。
    var nullFor = window.__biaoyue_image_preview_null_for__;
    if (Array.isArray(nullFor) && args && args.path && nullFor.indexOf(args.path) >= 0) {
      return Promise.resolve(null);
    }
    if (typeof pv === "string") {
      if (window.__biaoyue_image_preview_by_path__ && args && args.path) {
        var tag = encodeURIComponent(args.path.split("/").pop() || args.path);
        return Promise.resolve(pv + (pv.indexOf("?") >= 0 ? "&" : "?") + "p=" + tag);
      }
      return Promise.resolve(pv);
    }
    return Promise.resolve(null);
  }
  if (cmd === "docx_stream_manifest" && args && args.path) {
    var failDocxStream = window.__biaoyue_docx_stream_fail__;
    if (
      Array.isArray(failDocxStream) &&
      failDocxStream.indexOf(args.path) >= 0
    ) {
      return Promise.reject("docx 流式切片不可用");
    }
    // 损坏/不可读文件：流式首帧不再先 fetch 整份字节，损坏判定要在 manifest
    // 阶段就失败（与真实 Rust 解析 zip 失败一致）→ 走回退 → fetch 失败 → 错误态。
    var assetFetchFail = window.__biaoyue_asset_fetch_fail__;
    if (
      Array.isArray(assetFetchFail) &&
      assetFetchFail.indexOf(args.path) >= 0
    ) {
      return Promise.reject("无法读取文件");
    }
    // 1.2 渐现 / 滚动补片：显式注入 __biaoyue_docx_stream_manifest_override__
    // 时按注入分片；否则保持 1.1 单片段 0 行为（既有 docx 用例依赖单容器）。
    var overrideSlices = window.__biaoyue_docx_stream_manifest_override__;
    if (Array.isArray(overrideSlices) && overrideSlices.length > 0) {
      return Promise.resolve({
        totalXmlBytes: 1,
        slices: cloneJson(overrideSlices),
      });
    }
    var struct = window.FIDELITY_DOCX_STRUCTURE || [];
    var total = struct.length;
    var slices = total
      ? [{ index: 0, blockCount: total, blockIndexStart: 0 }]
      : [];
    return Promise.resolve({ totalXmlBytes: 1, slices: slices });
  }
  if (cmd === "docx_stream_slice" && args && args.path) {
    var failDocxStreamSlice = window.__biaoyue_docx_stream_slice_fail__;
    if (
      Array.isArray(failDocxStreamSlice) &&
      failDocxStreamSlice.indexOf(args.path) >= 0
    ) {
      return Promise.reject("片 zip 组装失败");
    }
    var bytes = window.FIDELITY_DOCX_BASE64_BYTES;
    // 1.3 跨片编号实验（#3089）：__biaoyue_docx_stream_slice_bytes__ 按片号注入
    // 自定义 docx 字节（base64），供合成跨片编号夹具使用；未注入时保持默认行为。
    var sliceBytesMap = window.__biaoyue_docx_stream_slice_bytes__;
    if (
      sliceBytesMap &&
      typeof sliceBytesMap === "object" &&
      typeof sliceBytesMap[args.index] === "string"
    ) {
      var bin = atob(sliceBytesMap[args.index]);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      bytes = out;
    }
    // 单片失败（按片号）：验证单片失败不中断后续片。
    var failIndexes = window.__biaoyue_docx_stream_slice_fail_indexes__;
    if (Array.isArray(failIndexes) && failIndexes.indexOf(args.index) >= 0) {
      return Promise.reject("片 zip 组装失败");
    }
    // 可选每片延迟：模拟真实片渲染耗时，使 idle 渐现在 e2e 中可观测。
    var sliceDelayMs = Number(
      window.__biaoyue_docx_stream_slice_delay_ms__ || 0,
    );
    if (sliceDelayMs > 0 && args.index > 0) {
      return new Promise(function (resolve) {
        setTimeout(function () {
          resolve(
            bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ),
          );
        }, sliceDelayMs);
      });
    }
    return Promise.resolve(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
  }
  if (cmd === "read_docx_document" && args && args.path) {
    // docx 只读查看 mock：正常 docx 返回固定受控节点；损坏路径（__biaoyue_docx_fail__）
    // 拒绝为可读错误。节点形状与 Rust DocBlock 的 camelCase serde 对齐。
    var failDocx = window.__biaoyue_docx_fail__;
    if (Array.isArray(failDocx) && failDocx.indexOf(args.path) >= 0) {
      return Promise.reject("不是有效的 Word 文档（缺少 word/document.xml）");
    }
    var macroDocx = window.__biaoyue_docx_macro__;
    if (Array.isArray(macroDocx) && macroDocx.indexOf(args.path) >= 0) {
      return Promise.reject("含宏的 Word 文档已拒绝（不支持宏执行）");
    }
    var override = window.__biaoyue_docx_blocks__;
    if (Array.isArray(override)) return cloneJson(override);
    return [
      {
        heading: {
          level: 1,
          runs: [{ text: "Docx 标题", bold: false, italic: false }],
        },
      },
      {
        paragraph: {
          align: null,
          runs: [
            { text: "第一段正文，含 ", bold: false, italic: false },
            { text: "粗体", bold: true, italic: false },
            { text: " 与 ", bold: false, italic: false },
            { text: "斜体", bold: false, italic: true },
            { text: "。", bold: false, italic: false },
          ],
        },
      },
      {
        table: {
          rows: [
            [
              [
                {
                  paragraph: {
                    align: null,
                    runs: [{ text: "A1", bold: false, italic: false }],
                  },
                },
              ],
              [
                {
                  paragraph: {
                    align: null,
                    runs: [{ text: "B1", bold: false, italic: false }],
                  },
                },
              ],
            ],
          ],
        },
      },
    ];
  }
  if (cmd === "read_xlsx_model" && args && args.path) {
    // xlsx 保真模型 mock（format-fidelity-a §3.2）：形状与 Rust read_xlsx_model
    // 的 serde camelCase 逐字段对齐（含 cols/rowHeights/merges/freeze/style）。
    // 夹具数据来自真实 Rust 输出（cargo test 导出 sample-fidelity.xlsx 模型）。
    var failXlsxModel = window.__biaoyue_xlsx_fail__;
    if (Array.isArray(failXlsxModel) && failXlsxModel.indexOf(args.path) >= 0) {
      return Promise.reject("不是有效的 Excel 表格（缺少 xl/workbook.xml）");
    }
    var overrideXlsxModel = window.__biaoyue_xlsx_model__;
    // 新模型（styles + sheets 对象）与旧模型（sheet 数组）都接受。
    if (overrideXlsxModel && typeof overrideXlsxModel === "object") {
      return cloneJson(overrideXlsxModel);
    }
    // 既有 e2e 经 __biaoyue_xlsx_sheets__ 注入旧形状，此处同样接受。
    if (Array.isArray(window.__biaoyue_xlsx_sheets__)) {
      return cloneJson(window.__biaoyue_xlsx_sheets__);
    }
    return [
      {
        name: "Sheet1",
        rows: [
          {
            cells: [
              { reference: "A1", value: "姓名", kind: "text" },
              { reference: "B1", value: "分数", kind: "text" },
            ],
            rowIndex: 1,
            hidden: false,
          },
          {
            cells: [
              { reference: "A2", value: "张三", kind: "text" },
              { reference: "B2", value: "95", kind: "number" },
            ],
            rowIndex: 2,
            hidden: false,
          },
        ],
      },
    ];
  }
  if (cmd === "read_xlsx_document" && args && args.path) {
    // xlsx 只读查看 mock：正常 xlsx 返回固定受控表格节点；损坏路径
    // （__biaoyue_xlsx_fail__）拒绝为可读错误。节点形状与 Rust XlsxSheet camelCase 对齐。
    var failXlsx = window.__biaoyue_xlsx_fail__;
    if (Array.isArray(failXlsx) && failXlsx.indexOf(args.path) >= 0) {
      return Promise.reject("不是有效的 Excel 表格（缺少 xl/workbook.xml）");
    }
    var overrideXlsx = window.__biaoyue_xlsx_sheets__;
    if (Array.isArray(overrideXlsx)) return cloneJson(overrideXlsx);
    return [
      {
        name: "Sheet1",
        rows: [
          {
            cells: [
              { reference: "A1", value: "姓名", kind: "text" },
              { reference: "B1", value: "分数", kind: "text" },
            ],
          },
          {
            cells: [
              { reference: "A2", value: "张三", kind: "text" },
              { reference: "B2", value: "95", kind: "number" },
            ],
          },
        ],
      },
    ];
  }
  if (cmd === "resolve_pptx_media" && args) {
    var mediaMap = window.__biaoyue_pptx_media__;
    var key = args.mediaEntry || args.href || "";
    if (mediaMap && Object.prototype.hasOwnProperty.call(mediaMap, key)) {
      var mapped = mediaMap[key];
      if (mapped === "__fail__")
        return Promise.reject("视频文件不存在（mock）");
      return Promise.resolve(mapped);
    }
    var leaf = key.split("/").pop() || "video.mp4";
    return Promise.resolve("/Users/test/pptx-media/" + leaf);
  }
  if (cmd === "resolve_pptx_image" && args) {
    // 图片按需加载 mock：模型只带 imageEntry，此处返回本地缓存路径。
    var imageMap = window.__biaoyue_pptx_image__;
    var imageKey = args.imageEntry || "";
    if (imageMap && Object.prototype.hasOwnProperty.call(imageMap, imageKey)) {
      var imageMapped = imageMap[imageKey];
      if (imageMapped === "__fail__")
        return Promise.reject("图片解析失败（mock）");
      return Promise.resolve(imageMapped);
    }
    var imageLeaf = imageKey.split("/").pop() || "image.png";
    return Promise.resolve("/Users/test/pptx-media/" + imageLeaf);
  }
  if (cmd === "resolve_pptx_embedding" && args) {
    // OLE 内嵌对象提取 mock：模型只带 embedEntry，此处返回本地临时路径。
    var embedMap = window.__biaoyue_pptx_embedding__;
    var embedKey = args.entry || "";
    if (embedMap && Object.prototype.hasOwnProperty.call(embedMap, embedKey)) {
      var embedMapped = embedMap[embedKey];
      if (embedMapped === "__fail__")
        return Promise.reject("OLE 对象提取失败（mock）");
      return Promise.resolve(embedMapped);
    }
    var embedLeaf = embedKey.replace(/\//g, "_") || "embedding.bin";
    return Promise.resolve("/tmp/" + embedLeaf);
  }
  if (cmd === "detect_libreoffice") {
    // 高保真预览可选包探测：__biaoyue_pptx_hifi_soffice__ 置位才返回路径。
    return Promise.resolve(
      window.__biaoyue_pptx_hifi_soffice__ ? "/usr/bin/soffice" : null,
    );
  }
  if (cmd === "convert_pptx_hifi" && args) {
    // 转换 mock：__biaoyue_pptx_hifi_fail__ 拒绝为可读错误，否则回缓存 PDF 路径。
    if (window.__biaoyue_pptx_hifi_fail__) {
      return Promise.reject(String(window.__biaoyue_pptx_hifi_fail__));
    }
    return Promise.resolve(
      window.__biaoyue_pptx_hifi_pdf__ || "/tmp/biaoyue-hifi/sample.pdf",
    );
  }
  if (cmd === "read_pptx_document" && args && args.path) {
    // pptx 只读查看 mock：正常 pptx 返回固定受控幻灯片节点；损坏路径
    // （__biaoyue_pptx_fail__）拒绝为可读错误。节点形状与 Rust PptxSlide camelCase 对齐。
    // fill 形态：{ type: "solid", color } 或 { type: "linearGradient", stops: [{pos,color}], angle? }。
    var failPptx = window.__biaoyue_pptx_fail__;
    if (Array.isArray(failPptx) && failPptx.indexOf(args.path) >= 0) {
      return Promise.reject("不是有效的 PPT 演示（缺少 ppt/presentation.xml）");
    }
    var overridePptx = window.__biaoyue_pptx_slides__;
    if (Array.isArray(overridePptx)) return cloneJson(overridePptx);
    return [
      { title: "第一页标题", blocks: ["正文甲", "正文乙"] },
      { title: "第二页标题", blocks: ["次页正文"] },
    ];
  }
  if (cmd === "read_pptx_sections" && args && args.path) {
    // 幻灯片浏览分区 mock：__biaoyue_pptx_sections__ 为分区数组时回克隆，
    // 未注入回空数组（无分区平铺）。
    var sections = window.__biaoyue_pptx_sections__;
    if (Array.isArray(sections)) return cloneJson(sections);
    return [];
  }
  if (cmd === "read_xmind_document" && args && args.path) {
    // xmind 只读查看 mock：正常 xmind 返回固定受控大纲节点（sheet rootTopic 树）；
    // 损坏路径（__biaoyue_xmind_fail__）拒绝为可读错误。节点形状与 Rust
    // OutlineTopic camelCase 对齐。
    var failXmind = window.__biaoyue_xmind_fail__;
    if (Array.isArray(failXmind) && failXmind.indexOf(args.path) >= 0) {
      return Promise.reject(
        "不是有效的 XMind 思维导图（缺少 content.json / content.xml）",
      );
    }
    var overrideXmind = window.__biaoyue_xmind_topics__;
    if (Array.isArray(overrideXmind)) return cloneJson(overrideXmind);
    return [
      {
        title: "根标题",
        children: [
          {
            title: "子主题一",
            children: [{ title: "孙主题", children: [] }],
          },
          { title: "子主题二", children: [] },
        ],
      },
    ];
  }
  if (cmd === "read_excalidraw_document" && args && args.path) {
    // excalidraw 只读查看 mock：正常返回固定受控静态场景（矩形 / 椭圆 / 文本 /
    // 箭头 / 线 / 自由笔最小集）；损坏路径（__biaoyue_excalidraw_fail__）拒绝为
    // 可读错误。节点形状与 Rust ExcalidrawScene camelCase 对齐。
    var wDoc = typeof window !== "undefined" ? window : globalThis;
    wDoc.__biaoyue_excalidraw_read_calls__ =
      (wDoc.__biaoyue_excalidraw_read_calls__ || 0) + 1;
    var failExcalidraw = window.__biaoyue_excalidraw_fail__;
    if (
      Array.isArray(failExcalidraw) &&
      failExcalidraw.indexOf(args.path) >= 0
    ) {
      return Promise.reject(
        '不是有效的 Excalidraw 画布（缺少 type "excalidraw" 或 elements 数组）',
      );
    }
    // 超限错误注入（excalidraw-editor 1.3 / A-3.1）：字符串 → 只读读取按该文案拒绝，
    // 让查看器渲染可读超限错误态（无白屏、无编辑入口）。
    var docError = window.__biaoyue_excalidraw_document_error__;
    if (typeof docError === "string" && docError) {
      return Promise.reject(docError);
    }
    var overrideExcalidraw = window.__biaoyue_excalidraw_scene__;
    if (overrideExcalidraw && typeof overrideExcalidraw === "object") {
      return cloneJson(overrideExcalidraw);
    }
    // 按路径注入磁盘（excalidraw-editor 2.4）：Markdown 内嵌引用的白板文件各自
    // 有内容时用它，缺省回落全局 __biaoyue_excalidraw_disk__。
    // 只有显式登记过该路径（diskMap 命中，或 __biaoyue_excalidraw_fail__ 命中）
    // 才视为「已知文件」；未登记路径按文件不存在拒（与真实 Rust 同口径），
    // 否则「引用不存在的白板」会被默认场景静默伪装成一张白板。
    var diskMap = wDoc.__biaoyue_excalidraw_disk_map__;
    var diskText;
    var hasDiskEntry = false;
    var diskFromMap = false;
    if (
      diskMap &&
      Object.prototype.hasOwnProperty.call(diskMap, args.path) &&
      typeof diskMap[args.path] === "string"
    ) {
      diskText = diskMap[args.path];
      hasDiskEntry = true;
      diskFromMap = true;
    } else if (
      typeof wDoc.__biaoyue_excalidraw_disk__ === "string" &&
      !diskMap
    ) {
      diskText = wDoc.__biaoyue_excalidraw_disk__;
      hasDiskEntry = true;
    }
    // 按路径注入过磁盘却读不出有效场景：与真实 Rust 同口径拒为可读错误，
    // 不再回落默认场景（否则「文件不存在 / 损坏」被静默伪装成一张白板）。
    if (hasDiskEntry && typeof diskText === "string") {
      // `.excalidraw.md`：先解码 Drawing 块再映射为受控节点；缺块 / 损坏一律拒为
      // 可读错误（不回退默认场景，避免白屏掩盖错误态），并区分缺块与解码失败。
      if (excalidrawMdContainer(args.path, diskText)) {
        if (!excalidrawMdFence(diskText)) {
          return Promise.reject(
            "不是有效的 Obsidian Excalidraw 文档（缺少 ## Drawing 段的 json / compressed-json 块）",
          );
        }
        var decoded = excalidrawMdDecode(diskText);
        if (!decoded) {
          return Promise.reject(
            "Excalidraw Drawing 块解码失败（compressed-json 损坏或不是 LZString base64）",
          );
        }
        var mdScene = excalidrawSceneFromSource(decoded.sceneJson);
        if (mdScene) return mdScene;
        return Promise.reject(
          "不是有效的 Obsidian Excalidraw 文档（Drawing 块不是有效的 Excalidraw 场景）",
        );
      }
      // `.excalidraw.svg` / `.excalidraw.png`：解码内嵌 scene；无 scene 时按
      // 「没有内嵌」拒（前端据此降级为普通图片，2.2 / D4）。
      if (/\.excalidraw\.(svg|png)$/i.test(args.path || "")) {
        var imageScene = await excalidrawImageDecode(args.path, diskText);
        if (imageScene) {
          var mappedImage = excalidrawSceneFromSource(imageScene);
          if (mappedImage) return mappedImage;
        }
        return Promise.reject(
          "该 " +
            (/\.excalidraw\.png$/i.test(args.path) ? "PNG" : "SVG") +
            " 没有内嵌 Excalidraw 场景（请在 Excalidraw 中开启「Embed scene」后导出）",
        );
      }
      var mappedScene = excalidrawSceneFromSource(diskText);
      if (mappedScene) return mappedScene;
      // 磁盘内容不是有效 excalidraw 场景：按路径注入的（diskMap）拒为可读错误
      // （与 Rust 同口径，避免「文件不存在 / 损坏」被静默伪装成一张白板）；
      // 全局 __biaoyue_excalidraw_disk__ 是页签查看器的默认夹具，保持回落默认
      // 场景（既有 e2e 依赖）。
      if (diskFromMap) {
        return Promise.reject(
          "不是有效的 Excalidraw 画布（缺少 type \"excalidraw\" 或 elements 数组）",
        );
      }
    } else if (diskMap && typeof diskMap === "object") {
      // 已按路径注入磁盘（内嵌引用场景）但该路径未登记：与真实 Rust 的
      // 「文件不存在」同口径拒为可读错误，不再回落默认场景。
      return Promise.reject(
        "无法读取 Excalidraw 画布：文件不存在或无法访问（" + args.path + "）",
      );
    }
    return {
      elements: [
        {
          kind: "rectangle",
          x: 20,
          y: 20,
          width: 120,
          height: 60,
          angle: 0,
          strokeColor: "#1e1e1e",
          backgroundColor: "transparent",
          text: null,
          fontSize: null,
          points: [],
        },
        {
          kind: "ellipse",
          x: 200,
          y: 30,
          width: 80,
          height: 80,
          angle: 0,
          strokeColor: "#1e1e1e",
          backgroundColor: "transparent",
          text: null,
          fontSize: null,
          points: [],
        },
        {
          kind: "text",
          x: 20,
          y: 110,
          width: 120,
          height: 24,
          angle: 0,
          strokeColor: "#1e1e1e",
          backgroundColor: "transparent",
          text: "你好，标月",
          fontSize: 20,
          points: [],
        },
        {
          kind: "arrow",
          x: 60,
          y: 60,
          width: 100,
          height: 0,
          angle: 0,
          strokeColor: "#1e1e1e",
          backgroundColor: "transparent",
          text: null,
          fontSize: null,
          points: [
            [0, 0],
            [100, 0],
          ],
        },
      ],
    };
  }
  if (cmd === "read_excalidraw_source" && args && args.path) {
    // excalidraw 编辑态源码读取 mock（excalidraw-editor 1.2 / A-2.1）：返回磁盘
    // 原始字节（__biaoyue_excalidraw_source__ 可注入）+ 读取时 sha256。
    // 磁盘字节由 __biaoyue_excalidraw_disk__ 维护（默认与 source 同步），
    // 供 save_excalidraw_document 做 base_sha256 冲突校验。
    // 2.1：`.excalidraw.md` 按 Obsidian 容器处理——磁盘是整份 Markdown，
    // content 返回解码后的场景 JSON，format=excalidraw-md，locked 时 editable=false。
    var w = typeof window !== "undefined" ? window : globalThis;
    var srcText = w.__biaoyue_excalidraw_source__;
    if (typeof srcText !== "string") {
      srcText = JSON.stringify(defaultExcalidrawSourceScene());
    }
    if (typeof w.__biaoyue_excalidraw_disk__ !== "string") {
      w.__biaoyue_excalidraw_disk__ = srcText;
    }
    w.__biaoyue_excalidraw_disk_sha__ = sha256Hex(
      w.__biaoyue_excalidraw_disk__,
    );
    var isMd = excalidrawMdContainer(
      args.path,
      w.__biaoyue_excalidraw_disk__,
    );
    if (isMd) {
      if (!excalidrawMdFence(w.__biaoyue_excalidraw_disk__)) {
        return Promise.reject(
          "不是有效的 Obsidian Excalidraw 文档（缺少 ## Drawing 段的 json / compressed-json 块）",
        );
      }
      var decoded = excalidrawMdDecode(w.__biaoyue_excalidraw_disk__);
      if (!decoded) {
        return Promise.reject(
          "Excalidraw Drawing 块解码失败（compressed-json 损坏或不是 LZString base64）",
        );
      }
      return {
        format: "excalidraw-md",
        content: decoded.sceneJson,
        baseSha256: w.__biaoyue_excalidraw_disk_sha__,
        editable: !decoded.locked,
      };
    }
    // `.excalidraw.svg` / `.excalidraw.png`：磁盘是图片（SVG 文本 / PNG base64），
    // content 返回解码出的场景 JSON（2.2 / D4）。
    if (/\.excalidraw\.(svg|png)$/i.test(args.path || "")) {
      var imageScene = await excalidrawImageDecode(args.path, w.__biaoyue_excalidraw_disk__);
      if (!imageScene) {
        return Promise.reject(
          "该 " +
            (/\.excalidraw\.png$/i.test(args.path) ? "PNG" : "SVG") +
            " 没有内嵌 Excalidraw 场景（请在 Excalidraw 中开启「Embed scene」后导出）",
        );
      }
      return {
        format: /\.excalidraw\.png$/i.test(args.path)
          ? "excalidraw-png"
          : "excalidraw-svg",
        content: imageScene,
        baseSha256: w.__biaoyue_excalidraw_disk_sha__,
        editable: true,
      };
    }
    return {
      format: "excalidraw",
      content: w.__biaoyue_excalidraw_disk__,
      baseSha256: w.__biaoyue_excalidraw_disk_sha__,
      editable: true,
    };
  }
  if (cmd === "save_excalidraw_document" && args) {
    var w = typeof window !== "undefined" ? window : globalThis;
    w.__biaoyue_excalidraw_save_calls__ =
      w.__biaoyue_excalidraw_save_calls__ || [];
    w.__biaoyue_excalidraw_save_calls__.push({
      path: args.path,
      at: Date.now(),
      content: args.content,
      baseSha256: args.baseSha256,
    });
    var disk =
      typeof w.__biaoyue_excalidraw_disk__ === "string"
        ? w.__biaoyue_excalidraw_disk__
        : null;
    var base = typeof args.baseSha256 === "string" ? args.baseSha256 : "";
    if (disk !== null && base !== sha256Hex(disk)) {
      return Promise.reject(
        "文件已被外部修改，未覆盖磁盘内容；请取消后重新进入编辑再保存",
      );
    }
    var isMd = excalidrawMdContainer(args.path, disk);
    if (isMd && disk !== null) {
      // `.excalidraw.md`：把场景 JSON 按原编码原位回写进 Drawing 块。
      var rewritten = excalidrawMdEncode(disk, args.content);
      if (rewritten === null) {
        return Promise.reject(
          "不是有效的 Obsidian Excalidraw 文档（缺少 ## Drawing 段的 json / compressed-json 块）",
        );
      }
      w.__biaoyue_excalidraw_disk__ = rewritten;
      w.__biaoyue_excalidraw_disk_sha__ = sha256Hex(rewritten);
      var mdBytes = unescape(encodeURIComponent(rewritten)).length;
      return { sha256: w.__biaoyue_excalidraw_disk_sha__, bytes: mdBytes };
    }
    // `.excalidraw.svg` / `.excalidraw.png`：content 是完整图片字节的 base64
    // （官方导出重绘 + 内嵌 scene），直接解码写盘（2.2 / D4）。
    if (/\.excalidraw\.(svg|png)$/i.test(args.path || "")) {
      var imageBytes = excalidrawPngFromBase64(args.content);
      var nextImage = /\.excalidraw\.svg$/i.test(args.path)
        ? utf8FromBytes(imageBytes)
        : excalidrawPngToBase64(imageBytes);
      w.__biaoyue_excalidraw_disk__ = nextImage;
      w.__biaoyue_excalidraw_disk_sha__ = sha256Hex(nextImage);
      return { sha256: w.__biaoyue_excalidraw_disk_sha__, bytes: imageBytes.length };
    }
    var next = typeof args.content === "string" ? args.content : "";
    w.__biaoyue_excalidraw_disk__ = next;
    w.__biaoyue_excalidraw_disk_sha__ = sha256Hex(next);
    var bytes = unescape(encodeURIComponent(next)).length;
    return { sha256: w.__biaoyue_excalidraw_disk_sha__, bytes: bytes };
  }
  if (cmd === "read_drawio_document" && args && args.path) {
    // drawio 只读查看 mock：正常返回固定受控图（两节点 + 一连线）；损坏路径
    // （__biaoyue_drawio_fail__）拒绝为可读错误。节点形状与 Rust DrawioDiagram
    // camelCase 对齐。
    var failDrawio = window.__biaoyue_drawio_fail__;
    if (Array.isArray(failDrawio) && failDrawio.indexOf(args.path) >= 0) {
      return Promise.reject(
        "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）",
      );
    }
    var overrideDrawio = window.__biaoyue_drawio_diagram__;
    if (overrideDrawio && typeof overrideDrawio === "object") {
      return cloneJson(overrideDrawio);
    }
    return {
      nodes: [
        { id: "n1", label: "起点", x: 100, y: 100, width: 120, height: 40 },
        { id: "n2", label: "终点", x: 320, y: 100, width: 120, height: 40 },
      ],
      edges: [{ id: "e1", source: "n1", target: "n2", label: "连线" }],
    };
  }
  if (cmd === "read_drawio_pages" && args && args.path) {
    // drawio 多页解码 mock（format-fidelity-a 票 4.2 / #2796）：返回页清单
    // （页名 / 页 id / 受控图节点 / decodeFailed）+ 聚合告警，形状与 Rust
    // DrawioPages camelCase 对齐。损坏路径（__biaoyue_drawio_fail__）拒绝为
    // 可读错误；__biaoyue_drawio_pages__ 可注入自定义页清单。
    var failDrawioPages = window.__biaoyue_drawio_fail__;
    if (
      Array.isArray(failDrawioPages) &&
      failDrawioPages.indexOf(args.path) >= 0
    ) {
      return Promise.reject(
        "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）",
      );
    }
    var overridePages = window.__biaoyue_drawio_pages__;
    if (overridePages && typeof overridePages === "object") {
      return cloneJson(overridePages);
    }
    // 只读打开同样受页数 / 元素上限约束（#3432：打开 100 页+ / 10 万元素+ 整体
    // 失败，不产生半开页签）。与编辑侧同口径，按注入的 drawio 原文判定。
    var rawText = null;
    var srcForPages = window.__biaoyue_drawio_source__;
    if (typeof srcForPages === "string") {
      rawText = srcForPages;
    } else if (srcForPages && typeof srcForPages === "object") {
      if (typeof srcForPages[args.path] === "string") {
        rawText = srcForPages[args.path];
      }
    }
    if (rawText) {
      var pagesLimitError = drawioPagesLimitError(rawText);
      if (pagesLimitError) {
        return Promise.reject(pagesLimitError);
      }
    }
    // 默认：两页（Page-1 未压缩 + Compressed-Page 压缩），与真实夹具
    // sample-fidelity.drawio 的 Rust 解码结果逐字段一致（页名 / 页 id /
    // 受控节点坐标 / 边 / decodeFailed）。
    return {
      pages: [
        {
          pageId: "page1",
          name: "Page-1",
          nodes: [
            { id: "2", label: "Start", x: 100, y: 100, width: 120, height: 60 },
            {
              id: "3",
              label: "Database",
              x: 400,
              y: 90,
              width: 80,
              height: 80,
            },
            {
              id: "4",
              label: "Document",
              x: 400,
              y: 260,
              width: 80,
              height: 60,
            },
            {
              id: "5",
              label: "Container",
              x: 80,
              y: 240,
              width: 240,
              height: 160,
            },
            { id: "6", label: "Child", x: 40, y: 60, width: 100, height: 50 },
            { id: "7", label: "Child2", x: 160, y: 60, width: 60, height: 50 },
          ],
          edges: [
            { id: "8", source: "2", target: "3", label: "" },
            { id: "9", source: "2", target: "4", label: "" },
          ],
          decodeFailed: false,
        },
        {
          pageId: "page2",
          name: "Compressed-Page",
          nodes: [
            {
              id: "10",
              label: "Alpha",
              x: 120,
              y: 120,
              width: 120,
              height: 80,
            },
            { id: "11", label: "Beta", x: 420, y: 120, width: 80, height: 80 },
            { id: "12", label: "Gamma", x: 420, y: 300, width: 80, height: 60 },
          ],
          edges: [
            { id: "13", source: "10", target: "11", label: "" },
            { id: "14", source: "11", target: "12", label: "" },
          ],
          decodeFailed: false,
        },
      ],
      warnings: [],
    };
  }
  if (cmd === "read_drawio_source" && args && args.path) {
    // drawio 编辑态源码读取 mock（drawio-editing 1.1 / A-2.1）：返回磁盘原始
    // mxfile XML + 读取时 sha256。__biaoyue_drawio_source__ 可按路径注入原文
    // （base64 或纯文本）；损坏路径（__biaoyue_drawio_fail__）拒绝为可读错误。
    var w = typeof window !== "undefined" ? window : globalThis;
    var failDrawioSource = window.__biaoyue_drawio_fail__;
    if (
      Array.isArray(failDrawioSource) &&
      failDrawioSource.indexOf(args.path) >= 0
    ) {
      return Promise.reject(
        "不是有效的 Draw.io 图（缺少 mxGraphModel / mxfile）",
      );
    }
    // 磁盘优先（与 Rust read_drawio_source_sync 从磁盘读同口径，4.1 重开链）：
    // 保存后磁盘是新值，重开编辑源必须读回新值而非夹具原文。
    // __biaoyue_drawio_source__ 为无磁盘注入场景（1.4 上限 / 畸形 / 保真）的
    // 原文来源；都没有时回落保真夹具。
    var text;
    if (typeof w.__biaoyue_drawio_disk__ === "string") {
      text = w.__biaoyue_drawio_disk__;
    } else {
      var srcOverride = window.__biaoyue_drawio_source__;
      if (typeof srcOverride === "string") {
        text = srcOverride;
      } else if (srcOverride && typeof srcOverride === "object") {
        if (typeof srcOverride[args.path] === "string") {
          text = srcOverride[args.path];
        }
      }
      if (typeof text !== "string") {
        text = window.FIDELITY_DRAWIO_BASE64
          ? atob(window.FIDELITY_DRAWIO_BASE64)
          : "<mxfile><diagram id=\"page1\" name=\"Page-1\"/></mxfile>";
      }
    }
    // 磁盘模型（drawio-editing 1.3）：read_drawio_source 把磁盘同步为原文，
    // 供 save_drawio_document 做 base_sha256 冲突校验；外部改写经
    // __biaoyue_drawio_disk__ 注入（测试模拟另一进程保存）。
    w.__biaoyue_drawio_disk__ = text;
    w.__biaoyue_drawio_disk_sha__ = sha256Hex(text);
    // 编辑态安全上限（drawio-editing 1.4 / A-4.1）：与 Rust read_drawio_source
    // 同口径 —— 16MB 单文件 / 8MB 压缩数据 / 100 页 / 100,000 元素 / 缺结构。
    // 在设磁盘后校验：超限时磁盘模型仍是注入原文，可被「源文不被改写」断言。
    var limitError = drawioEditLimitError(text);
    if (limitError) {
      return Promise.reject(limitError);
    }
    return {
      format: "drawio",
      content: text,
      baseSha256: w.__biaoyue_drawio_disk_sha__,
      editable: true,
    };
  }
  if (cmd === "read_vsdx_source" && args && args.path) {
    // Visio .vsdx 源码读取 mock（drawio-editing 2.1 / D7）：返回原始 OOXML 字节
    // 的 base64 + 读取时 sha256，与 Rust read_vsdx_source 同契约。字节经
    // __biaoyue_vsdx_bytes__（base64）注入；缺省用最小 OOXML 夹具。
    var w = typeof window !== "undefined" ? window : globalThis;
    var b64 = null;
    if (typeof w.__biaoyue_vsdx_bytes__ === "string") {
      b64 = w.__biaoyue_vsdx_bytes__;
    } else if (
      w.__biaoyue_vsdx_bytes__ &&
      typeof w.__biaoyue_vsdx_bytes__ === "object" &&
      typeof w.__biaoyue_vsdx_bytes__[args.path] === "string"
    ) {
      b64 = w.__biaoyue_vsdx_bytes__[args.path];
    }
    if (!b64) {
      b64 = window.__MINIMAL_VSDX_BASE64__ || "";
    }
    if (!b64) {
      return Promise.reject("不是有效的 Visio 图（缺少 OOXML 容器）");
    }
    var bytes = base64ToBytes(b64);
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      return Promise.reject("不是有效的 Visio 图（缺少 OOXML 容器）");
    }
    var sha = sha256Bytes(bytes);
    w.__biaoyue_vsdx_disk_b64__ = b64;
    w.__biaoyue_vsdx_disk_sha__ = sha;
    return {
      format: "vsdx",
      content: b64,
      baseSha256: sha,
      editable: true,
    };
  }
  if (cmd === "save_drawio_document" && args) {
    // drawio 编辑态手动保存 mock（drawio-editing 1.3 / A-3.1）：先校验磁盘
    // sha256 == base_sha256（否则冲突拒收、不写盘），再把 content 原子写回
    // 磁盘模型并返回新 sha256。调用记录供 e2e 断言 path / content / baseSha256。
    // 与 Rust `detect_drawio` 同口径：仅接受 .drawio 路径（vsdx 走另存为 .drawio）。
    var w = typeof window !== "undefined" ? window : globalThis;
    if (!/\.drawio$/i.test(args.path || "")) {
      return Promise.reject("不是有效的 Draw.io 图（扩展名须为 .drawio）");
    }
    w.__biaoyue_drawio_save_calls__ = w.__biaoyue_drawio_save_calls__ || [];
    w.__biaoyue_drawio_save_calls__.push({
      path: args.path,
      at: Date.now(),
      content: args.content,
      baseSha256: args.baseSha256,
    });
    var disk =
      typeof w.__biaoyue_drawio_disk__ === "string"
        ? w.__biaoyue_drawio_disk__
        : null;
    var base = typeof args.baseSha256 === "string" ? args.baseSha256 : "";
    if (disk !== null && base !== sha256Hex(disk)) {
      return Promise.reject(
        "文件已被外部修改，未覆盖磁盘内容；请取消后重新进入编辑再保存",
      );
    }
    var next = typeof args.content === "string" ? args.content : "";
    w.__biaoyue_drawio_disk__ = next;
    w.__biaoyue_drawio_disk_sha__ = sha256Hex(next);
    var bytes = unescape(encodeURIComponent(next)).length;
    return { sha256: w.__biaoyue_drawio_disk_sha__, bytes: bytes };
  }
  if (cmd === "document_open_handle" && args && args.path) {
    // 票 2.1：签发临时只读句柄。revision 用路径的稳定哈希占位（mock 环境无真实
    // 文件系统），identity 用路径派生；真实实现见 src-tauri/src/document_service.rs。
    var handleSeq = (window.__biaoyue_handle_seq__ =
      (window.__biaoyue_handle_seq__ || 0) + 1);
    var hash = 0;
    for (var hi = 0; hi < args.path.length; hi += 1) {
      hash = (hash * 31 + args.path.charCodeAt(hi)) >>> 0;
    }
    var revision = ("00000000" + hash.toString(16)).slice(-8).repeat(8);
    var handle = {
      id: "doc-" + handleSeq,
      canonicalPath: args.path,
      identity: "mock:" + hash,
      revision: revision,
      readonly: true,
    };
    window.__biaoyue_issued_handles__ = window.__biaoyue_issued_handles__ || {};
    window.__biaoyue_issued_handles__[handle.id] = handle;
    return handle;
  }
  if (cmd === "document_read_handle" && args && args.path) {
    // 与真实实现同契约：句柄只对签发时的 canonical 路径生效，越权路径拒绝。
    var issued = window.__biaoyue_issued_handles__ || {};
    var rec = issued[args.handleId];
    if (!rec) {
      return Promise.reject(new Error("未知句柄：" + args.handleId));
    }
    if (rec.canonicalPath !== args.path) {
      return Promise.reject(
        new Error(
          "句柄只对 " + rec.canonicalPath + " 生效，拒绝读取 " + args.path,
        ),
      );
    }
    // 资料树夹具（4.2）：window.__biaoyue_source_contents__[relPath] 优先。
    var srcContents = window.__biaoyue_source_contents__;
    if (
      srcContents &&
      Object.prototype.hasOwnProperty.call(srcContents, args.path)
    ) {
      return srcContents[args.path];
    }
    return "# " + args.path.split("/").pop() + "\n\n经句柄读取。";
  }
  if (cmd === "open_file_direct" && args && args.path) {
    var failPaths = window.__biaoyue_fail_open_paths__;
    if (Array.isArray(failPaths) && failPaths.indexOf(args.path) >= 0) {
      return Promise.reject(
        new Error("mock open_file_direct 失败: " + args.path),
      );
    }
    // 内嵌白板嗅探（1.7 / D9）：裸 `.md` 引用先读内容判断是否 Obsidian 白板。
    // 按路径注入的 excalidraw 磁盘映射优先于通用占位内容，否则普通 md 占位
    // （「文件内容。」）会让白板嗅探永远落空。
    var excalidrawDiskMap = window.__biaoyue_excalidraw_disk_map__;
    if (
      excalidrawDiskMap &&
      Object.prototype.hasOwnProperty.call(excalidrawDiskMap, args.path) &&
      typeof excalidrawDiskMap[args.path] === "string"
    ) {
      var boardText = excalidrawDiskMap[args.path];
      return {
        content: boardText,
        path: args.path,
        file_size: boardText.length,
      };
    }
    // 「重新加载」用例按路径注入磁盘内容（__biaoyue_disk_contents__）；
    // 测试可在打开页签后改写该映射，模拟「磁盘内容已被外部修改」。
    var diskMap = window.__biaoyue_disk_contents__;
    if (
      diskMap &&
      Object.prototype.hasOwnProperty.call(diskMap, args.path) &&
      typeof diskMap[args.path] === "string"
    ) {
      var diskContent = diskMap[args.path];
      return {
        content: diskContent,
        path: args.path,
        file_size: diskContent.length,
      };
    }
    // 「重新加载」用例按路径注入磁盘内容（__biaoyue_disk_contents__）。
    var diskMap = window.__biaoyue_disk_contents__;
    if (diskMap && Object.prototype.hasOwnProperty.call(diskMap, args.path)) {
      var diskContent = diskMap[args.path];
      return {
        content: diskContent,
        path: args.path,
        file_size: diskContent.length,
      };
    }
    // 「从文件复制」用例按路径注入源文（__biaoyue_copy_source__）；
    // 未注入时回落按路径名生成占位内容。
    var copySource = window.__biaoyue_copy_source__;
    if (typeof copySource === "string") {
      return {
        content: copySource,
        path: args.path,
        file_size: copySource.length,
      };
    }
    // Visio .vsdx / 老式 .vsd：字节走二进制分支（content 为空），由查看器按
    // 路径读取；.vsd 只给可读提示，不进入编辑表面。
    if (/\.vsdx$/i.test(args.path) || /\.vsd$/i.test(args.path)) {
      return {
        content: "",
        path: args.path,
        file_size: 2484,
      };
    }
    return {
      content: "# " + args.path.split("/").pop() + "\n\n文件内容。",
      path: args.path,
      file_size: 100,
    };
  }
  if (cmd === "save_as_file") {
    window.__lastSaveAs = args || {};
    if (args) {
      window.__biaoyue_saved_files__.push({
        content: args.content,
        defaultName: args.defaultName,
      });
    }
    var savePath = "/Users/test/" + ((args && args.defaultName) || "新文件.md");
    // 另存为落盘 .excalidraw 时同步维护磁盘（否则后续 save_excalidraw_document
    // 的 base_sha256 冲突校验无磁盘可比，测试会假绿）。
    if (args && /\.excalidraw$/i.test(savePath) && typeof args.content === "string") {
      window.__biaoyue_excalidraw_disk__ = args.content;
      window.__biaoyue_excalidraw_disk_sha__ = sha256Hex(args.content);
    }
    // 另存为落盘 .drawio 时同步维护 drawio 磁盘（3.2）：否则后续
    // save_drawio_document 的 base_sha256 冲突校验无磁盘可比，测试会假绿。
    if (args && /\.drawio$/i.test(savePath) && typeof args.content === "string") {
      window.__biaoyue_drawio_disk__ = args.content;
      window.__biaoyue_drawio_disk_sha__ = sha256Hex(args.content);
    }
    return { path: savePath };
  }
  if (cmd === "move_file" && args && args.from && args.toDir) {
    var name = args.from.split("/").pop();
    return args.toDir.replace(/\/$/, "") + "/" + name;
  }
  if (cmd === "patch_config" && args && args.patch) {
    aiSnapshot();
    aiState.config = mockDeepMerge(aiState.config, args.patch);
    writeMockJson("__mock_config", aiState.config);
    var patchedExtensions = args.patch.extensions;
    if (patchedExtensions && typeof patchedExtensions === "object") {
      Object.keys(patchedExtensions).forEach(function (id) {
        var state = patchedExtensions[id];
        if (state && typeof state.enabled === "boolean") {
          setExtensionEnabled(id, state.enabled);
        }
      });
      persistExtensionPackages();
    }
    return cloneJson(aiState.config);
  }
  if (cmd === "load_config") {
    window.__mock_load_config_calls__ =
      (window.__mock_load_config_calls__ || 0) + 1;
    if (!aiState.config) {
      aiState.config = JSON.parse(JSON.stringify(responses.load_config));
      aiSnapshot();
    }
    var cfg = JSON.parse(JSON.stringify(aiState.config));
    // paneMode / paneScale 是测试启动档：window.__biaoyue_pane_mode__ /
    // window.__biaoyue_pane_scale__ 显式覆盖；未设则恒回落默认档，避免上一支
    // spec 存盘的档位串味到下一支。
    cfg.paneMode = window.__biaoyue_pane_mode__ || "standard";
    cfg.paneScale = window.__biaoyue_pane_scale__ || "medium";
    // activeThemeId 由 set_active_theme 维护（缺省 null = 内置基底）。
    if (window.__biaoyue_active_theme__ !== undefined) {
      cfg.activeThemeId = window.__biaoyue_active_theme__;
    }
    return cfg;
  }
  if (cmd === "save_config" && args && args.config) {
    aiSnapshot();
    aiState.config = JSON.parse(JSON.stringify(args.config));
    try {
      localStorage.setItem("__mock_config", JSON.stringify(aiState.config));
    } catch (e) {
      /* 忽略 */
    }
    return null;
  }
  if (cmd === "set_api_key" && args) {
    window.__biaoyue_keyring__[args.service + ":" + args.account] = args.key;
    return null;
  }
  if (cmd === "get_api_key" && args) {
    return (
      window.__biaoyue_keyring__[args.service + ":" + args.account] || null
    );
  }
  if (cmd === "delete_api_key" && args) {
    delete window.__biaoyue_keyring__[args.service + ":" + args.account];
    return null;
  }
  if (cmd === "export_migration_package") {
    // 导出 = 固化当前环境为一个迁移包（内存），返回可读的 zip 路径。
    var name = "migration-" + migrationStamp() + ".zip";
    migrationState.package = {
      name: name,
      env: JSON.parse(JSON.stringify(migrationEnv())),
    };
    migrationState.exports.push(name);
    window.__biaoyue_migration_exports__ = migrationState.exports.slice();
    return "/Users/test/exports/" + name;
  }
  if (cmd === "pick_migration_source" && args) {
    if (args.kind !== "迁移导入") {
      throw new Error("未知的迁移选取类型: " + args.kind);
    }
    if (!migrationState.package) return null;
    return "/Users/test/exports/" + migrationState.package.name;
  }
  if (cmd === "preview_migration_import" && args) {
    // 只读：把包内环境与当前环境比对，产出 added/overwritten/skipped。
    var exported = migrationState.package ? migrationState.package.env : {};
    var current = migrationEnv();
    var diff = { added: [], overwritten: [], skipped: [] };
    Object.keys(exported).forEach(function (key) {
      if (!Object.prototype.hasOwnProperty.call(current, key)) {
        diff.added.push(key);
      } else if (
        JSON.stringify(current[key]) !== JSON.stringify(exported[key])
      ) {
        diff.overwritten.push(key);
      } else {
        diff.skipped.push(key);
      }
    });
    return diff;
  }
  if (cmd === "import_migration_package" && args) {
    // 落盘：先拍迁移快照（MIG-3 事务快照语义），再用包内环境覆盖当前环境。
    var snapName = "migration-" + migrationStamp();
    migrationState.snapshots.push({
      name: snapName,
      createdAt: new Date().toISOString(),
      reason: "before-import",
      env: JSON.parse(JSON.stringify(migrationEnv())),
    });
    migrationState.env = migrationState.package
      ? JSON.parse(JSON.stringify(migrationState.package.env))
      : migrationEnv();
    window.__biaoyue_migration_env__ = migrationState.env;
    return { added: [], overwritten: [], skipped: [], warnings: [] };
  }
  if (cmd === "list_migration_snapshots") {
    var infos = migrationState.snapshots.map(function (s) {
      return { name: s.name, createdAt: s.createdAt, reason: s.reason };
    });
    window.__biaoyue_migration_snapshots__ = infos;
    return infos;
  }
  if (cmd === "restore_migration_snapshot" && args && args.name) {
    var hit = null;
    for (var i = 0; i < migrationState.snapshots.length; i++) {
      if (migrationState.snapshots[i].name === args.name) {
        hit = migrationState.snapshots[i];
        break;
      }
    }
    if (!hit) throw new Error("迁移快照不存在: " + args.name);
    migrationState.snapshots.push({
      name: "migration-" + migrationStamp(),
      createdAt: new Date().toISOString(),
      reason: "pre-restore",
      env: JSON.parse(JSON.stringify(migrationEnv())),
    });
    migrationState.env = JSON.parse(JSON.stringify(hit.env));
    window.__biaoyue_migration_env__ = migrationState.env;
    return null;
  }
  if (cmd === "list_config_snapshots")
    return aiState.snapshots.map(function (s) {
      return s.name;
    });
  if (cmd === "restore_config_snapshot" && args && args.name) {
    var hit = null;
    for (var i = 0; i < aiState.snapshots.length; i++) {
      if (aiState.snapshots[i].name === args.name) {
        hit = aiState.snapshots[i];
        break;
      }
    }
    if (!hit) throw new Error("快照不存在: " + args.name);
    aiSnapshot();
    aiState.config = JSON.parse(JSON.stringify(hit.config));
    return JSON.parse(JSON.stringify(aiState.config));
  }
  if (cmd === "run_agent_turn" && args && args.messages) {
    var replyValue = aiRunAgentTurn(args);
    if (replyValue && typeof replyValue.then === "function") {
      return replyValue.then(function (reply) {
        window.__biaoyue_agent_replies__.push(
          JSON.parse(JSON.stringify(reply)),
        );
        return reply;
      });
    }
    window.__biaoyue_agent_replies__.push(
      JSON.parse(JSON.stringify(replyValue)),
    );
    return replyValue;
  }
  if (cmd === "agent_cancel" && args && args.turnId) {
    var pending = aiPendingCancels[args.turnId];
    if (pending) {
      delete aiPendingCancels[args.turnId];
      aiProgressPayload(args.turnId, "cancelled");
      pending.reject({ kind: "cancelled", turnId: args.turnId });
      return { cancelled: true };
    }
    return { cancelled: false };
  }
  if (cmd === "sessions_list") return mockSessionsList();
  if (cmd === "sessions_save" && args && args.session)
    return mockSessionsSave(args.session);
  if (cmd === "sessions_delete" && args && args.id)
    return mockSessionsDelete(args.id);
  if (cmd === "evidence_list") return mockEvidenceList();
  if (cmd === "evidence_save" && args && args.unit)
    return mockEvidenceSave(args.unit);
  if (cmd === "evidence_delete" && args && args.id)
    return mockEvidenceDelete(args.id);
  if (cmd === "browser_task_list") return mockBrowserTaskList();
  if (cmd === "browser_task_get" && args && args.id)
    return mockBrowserTaskFind(args.id);
  if (cmd === "browser_task_cancel" && args && args.id)
    return mockBrowserTaskCancel(args.id);
  if (cmd === "browser_task_pause" && args && args.id)
    return mockBrowserTaskPause(args.id);
  if (cmd === "browser_task_resume" && args && args.id)
    return mockBrowserTaskResume(args.id);
  if (cmd === "browser_pending_action_list") return mockBrowserPendingList();
  if (cmd === "browser_pending_action_confirm" && args && args.id)
    return mockBrowserPendingConfirm(args.id, args.destination);
  if (cmd === "browser_pending_action_reject" && args && args.id)
    return mockBrowserPendingReject(args.id);
  if (cmd === "suggestions_list") return mockSuggestionsList();
  if (cmd === "suggestion_reject" && args && args.turnId)
    return mockSuggestionReject(args.turnId, args.hunkId);
  if (cmd === "suggestion_accept" && args && args.turnId)
    return mockSuggestionAccept(args.turnId, args.hunkId, args.undoRecord);
  if (cmd === "suggestion_stale" && args && args.turnId)
    return mockSuggestionStale(args.turnId, args.hunkId, args.reason);
  if (cmd === "save_binary_as_file" && args) {
    // 宿主保存对话框 mock（excalidraw-editor 2.3）：__biaoyue_save_dialog__ =
    // { mode: "confirm" | "cancel", path? }。confirm 落盘并返回路径；cancel 返回
    // null（与真实 dialog.save 取消一致，不产生文件）。未注入时默认 confirm。
    var dlg = window.__biaoyue_save_dialog__ || { mode: "confirm" };
    var exportCalls = (window.__biaoyue_export_calls__ =
      window.__biaoyue_export_calls__ || []);
    exportCalls.push({
      base64: args.base64,
      defaultName: args.defaultName,
      at: Date.now(),
    });
    if (dlg.mode === "cancel") {
      window.__biaoyue_saved_binaries__.push({
        base64: args.base64,
        defaultName: args.defaultName,
        cancelled: true,
      });
      return null;
    }
    window.__biaoyue_saved_binaries__.push({
      base64: args.base64,
      defaultName: args.defaultName,
    });
    return dlg.path || "/Users/test/" + (args.defaultName || "导出.png");
  }
  if (cmd === "save_surface_override" && args) {
    // 票 1.4：键位面写边界。仅支持 keybindings（本票范围），其余面原样忽略。
    if (args.id === "keybindings") {
      writeMockJson(
        "__mock_keybindings__",
        Array.isArray(args.items) ? args.items : [],
      );
    }
    return null;
  }
  if (cmd === "load_surfaces") {
    if (window.__biaoyue_surface_error__) {
      return Promise.reject(new Error("mock load_surfaces 失败"));
    }
    var toolbar = surfaceItems();
    var menus = menuItems();
    for (var pi = 0; pi < extensionPackages.length; pi++) {
      var pkg = extensionPackages[pi];
      if (pkg.verifiedSource === "builtin" || !pkg.enabled) continue;
      var audit = mockPackageContributions(pkg);
      audit.menus.forEach(function (item) {
        if (
          !menus.some(function (existing) {
            return existing.id === item.id;
          })
        ) {
          menus.push(cloneJson(item));
        }
      });
      audit.toolbar.forEach(function (id) {
        if (
          toolbar.some(function (existing) {
            return existing.id === id;
          })
        ) {
          return;
        }
        for (var ti = 0; ti < DEFAULT_SURFACE_ITEMS.length; ti++) {
          if (DEFAULT_SURFACE_ITEMS[ti].id === id) {
            toolbar.push(cloneJson(DEFAULT_SURFACE_ITEMS[ti]));
            break;
          }
        }
      });
    }
    return [
      { id: "html-toolbar", items: toolbar, warnings: [] },
      { id: "menus", items: menus, warnings: [] },
      { id: "icons", items: iconItems(), warnings: [] },
      { id: "capsules", items: capsuleItems(), warnings: [] },
      { id: "reader-presets", items: readerPresets(), warnings: [] },
      { id: "care-scale", items: careScaleItems(), warnings: [] },
      { id: "pane-modes", items: paneModes(), warnings: [] },
      { id: "keybindings", items: keybindingItems(), warnings: [] },
      { id: "new-doc", items: newDocItems(), warnings: [] },
      { id: "underline-styles", items: underlineStyleItems(), warnings: [] },
    ];
  }
  if (cmd === "set_active_theme" && args) {
    // 主题包单源激活：写 activeThemeId，token 合成走 list_extensions。
    // 与后端同语义：未知 id 不报错（回落内置基底 + 告警），由 list_extensions 体现。
    window.__biaoyue_active_theme__ =
      typeof args.id === "string" && args.id.trim() ? args.id.trim() : null;
    var cfg = aiState.config || {};
    cfg.activeThemeId = window.__biaoyue_active_theme__;
    aiState.config = cfg;
    return cloneJson(cfg);
  }
  if (cmd === "list_extensions") {
    applyExtensionEnabled();
    var ext = window.__biaoyue_extensions__;
    var snippets =
      ext && Array.isArray(ext.snippets) ? cloneJson(ext.snippets) : [];
    var templates =
      ext && Array.isArray(ext.templates) ? cloneJson(ext.templates) : [];
    var tokens =
      ext && ext.theme && ext.theme.tokens ? cloneJson(ext.theme.tokens) : {};
    var themeWarnings =
      ext && ext.theme && Array.isArray(ext.theme.warnings)
        ? ext.theme.warnings.slice()
        : [];
    var warnings =
      ext && Array.isArray(ext.warnings) ? ext.warnings.slice() : [];
    // 内置命令目录投影（票 1.1）：与真实 IPC 同形状（camelCase + 可选字段补齐），
    // 未注入时回落内置目录常量，保证 ⌘P 命令分组始终有数据。
    var commands = normalizeCommandCatalog(
      Array.isArray(ext && ext.commands)
        ? ext.commands
        : Array.isArray(window.__biaoyue_command_catalog__)
          ? window.__biaoyue_command_catalog__
          : BUILTIN_COMMAND_CATALOG,
    );
    // 票 1.3：已启用包的 v4 commands 槽投影（import 期已校验并写入 pkg.commands，
    // 已由 normalizeCommandCatalog 归一化为 camelCase 形状）。
    for (var ci = 0; ci < extensionPackages.length; ci++) {
      var cmdPkg = extensionPackages[ci];
      if (cmdPkg.verifiedSource === "builtin" || !cmdPkg.enabled) continue;
      if (Array.isArray(cmdPkg.commands)) {
        cmdPkg.commands.forEach(function (entry) {
          if (entry && typeof entry === "object") {
            commands.push(normalizeCommandCatalog([entry])[0]);
          }
        });
      }
    }
    // 票 2.1：已启用包的 contributes.slash 投影（停用/内置不含）。
    var slash = [];
    for (var si = 0; si < extensionPackages.length; si++) {
      var slashPkg = extensionPackages[si];
      if (slashPkg.verifiedSource === "builtin" || !slashPkg.enabled) continue;
      if (Array.isArray(slashPkg.slash)) {
        slashPkg.slash.forEach(function (entry) {
          if (entry && typeof entry === "object") slash.push(cloneJson(entry));
        });
      }
    }
    // 票 2.3：已启用包的 contributes.selection 投影（停用/内置不含）。
    var selection = [];
    for (var selI = 0; selI < extensionPackages.length; selI++) {
      var selPkg = extensionPackages[selI];
      if (selPkg.verifiedSource === "builtin" || !selPkg.enabled) continue;
      if (Array.isArray(selPkg.selection)) {
        selPkg.selection.forEach(function (entry) {
          if (entry && typeof entry === "object")
            selection.push(cloneJson(entry));
        });
      }
    }
    // 票 2.2：已启用包的 skills 槽投影（停用/内置不含）。
    var skills = [];
    for (var ki = 0; ki < extensionPackages.length; ki++) {
      var skillPkg = extensionPackages[ki];
      if (skillPkg.verifiedSource === "builtin" || !skillPkg.enabled) continue;
      if (Array.isArray(skillPkg.skills)) {
        skillPkg.skills.forEach(function (entry) {
          if (entry && typeof entry === "object") skills.push(cloneJson(entry));
        });
      }
    }
    var activeId = window.__biaoyue_active_theme__;
    var activePkg = activeId ? findExtensionPackage(activeId) : null;
    if (activeId && !activePkg) {
      warnings.push("activeThemeId " + activeId + " 未知，已回落内置基底主题");
    }
    var baseTokens = null;
    if (activePkg && activePkg.kind === "theme" && activePkg.enabled) {
      baseTokens = mockPackageContributions(activePkg).theme;
    } else {
      if (activePkg && activePkg.kind !== "theme") {
        warnings.push(
          "包 " +
            activeId +
            " 不是主题包（kind=" +
            activePkg.kind +
            "），已回落内置基底主题",
        );
      }
      var builtin = findExtensionPackage("builtin-theme");
      baseTokens = builtin ? mockPackageContributions(builtin).theme : {};
    }
    Object.keys(baseTokens).forEach(function (key) {
      if (!(key in tokens)) tokens[key] = baseTokens[key];
    });
    for (var ei = 0; ei < extensionPackages.length; ei++) {
      var extPkg = extensionPackages[ei];
      if (extPkg.verifiedSource === "builtin" || !extPkg.enabled) continue;
      if (extPkg.kind === "theme") continue;
      var extAudit = mockPackageContributions(extPkg);
      extAudit.snippets.forEach(function (snippet) {
        if (
          !snippets.some(function (existing) {
            return existing.id === snippet.id;
          })
        ) {
          snippets.push(snippet);
        }
      });
      Object.keys(extAudit.theme).forEach(function (key) {
        if (!(key in tokens)) tokens[key] = extAudit.theme[key];
      });
      if (Array.isArray(extPkg.warnings))
        warnings = warnings.concat(extPkg.warnings);
    }
    return {
      snippets: snippets,
      templates: templates,
      theme: { tokens: tokens, warnings: themeWarnings },
      commands: commands,
      slash: slash,
      selection: selection,
      skills: skills,
      warnings: warnings,
    };
  }
  if (cmd === "save_file" && args) {
    // 记录写盘内容，供 e2e 断言"存下来的字节里没有编辑痕迹"
    const w = typeof window !== "undefined" ? window : globalThis;
    w.__saved_files__ = w.__saved_files__ || {};
    w.__saved_files__[args.path] = args.content;
    w.__save_calls__ = w.__save_calls__ || [];
    w.__save_calls__.push({
      path: args.path,
      at: Date.now(),
      content: args.content,
    });
    return { path: args.path };
  }
  if (cmd === "flatten_files") return responses.flatten_files;
  if (cmd === "pick_folder") return responses.pick_folder;
  if (cmd === "list_recent_documents") {
    // 默认空扫描：本机最近文件是可选能力，测试用 __biaoyue_recent_documents__ 注入。
    var docs = window.__biaoyue_recent_documents__;
    return Array.isArray(docs) ? cloneJson(docs) : [];
  }
  if (cmd === "workspace_search") {
    // 源内检索（data-sources-local-index 4.3）：测试用
    // window.__biaoyue_workspace_hits__ 注入固定样例；按 query 过滤
    // title/excerpt/relPath（大小写不敏感子串），并尊重 sourceId / allSources /
    // source_ids / kinds / limit。调用参数记进 __biaoyue_workspace_search_calls__。
    var wsCalls = (window.__biaoyue_workspace_search_calls__ =
      window.__biaoyue_workspace_search_calls__ || []);
    wsCalls.push(cloneJson(args || {}));
    var wHits = window.__biaoyue_workspace_hits__;
    if (!Array.isArray(wHits)) return [];
    var wq = args && args.query ? String(args.query).toLowerCase() : "";
    var wantedSource = args && args.sourceId ? String(args.sourceId) : null;
    var wantedIds =
      args && Array.isArray(args.source_ids) ? args.source_ids : null;
    var wMatched = [];
    for (var wi = 0; wi < wHits.length; wi++) {
      var wh = wHits[wi];
      if (wantedSource && wh.sourceId !== wantedSource) continue;
      if (wantedIds && wantedIds.indexOf(wh.sourceId) < 0) continue;
      if (args && args.allSources === true && !wh.sourceId) continue;
      if (
        args &&
        Array.isArray(args.kinds) &&
        args.kinds.length > 0 &&
        args.kinds.indexOf(wh.kind) < 0
      ) {
        continue;
      }
      var wHay = (
        (wh.title || "") +
        " " +
        (wh.excerpt || "") +
        " " +
        (wh.relPath || "")
      ).toLowerCase();
      if (wq && wHay.indexOf(wq) < 0) continue;
      wMatched.push(cloneJson(wh));
    }
    var wLimit = args && typeof args.limit === "number" ? args.limit : 30;
    return wMatched.slice(0, wLimit);
  }
  if (cmd === "search_documents") {
    // 本机检索：测试用 __biaoyue_search_documents__ 注入固定样例；
    // 按 query 过滤 title/excerpt/path，模拟 Rust 侧大小写不敏感子串匹配。
    var sdCalls = (window.__biaoyue_search_documents_calls__ =
      window.__biaoyue_search_documents_calls__ || []);
    sdCalls.push(cloneJson(args || {}));
    var hits = window.__biaoyue_search_documents__;
    if (!Array.isArray(hits)) return [];
    var q = args && args.query ? String(args.query).toLowerCase() : "";
    var matched = [];
    for (var i = 0; i < hits.length; i++) {
      var h = hits[i];
      var hay = (
        (h.title || "") +
        " " +
        (h.excerpt || "") +
        " " +
        (h.path || "")
      ).toLowerCase();
      if (!q || hay.indexOf(q) >= 0) matched.push(cloneJson(h));
    }
    return matched;
  }
  if (cmd === "plugin:window|start_dragging") {
    window.__dragCalls__ = (window.__dragCalls__ || 0) + 1;
    return Promise.resolve(null);
  }
  if (cmd === "plugin:dialog|open" && args && args.options) {
    // plugin-dialog open 桩（#1909）：真实原生对话框 Playwright 无法驱动，
    // 测试用 window.__tauri_dialog_stub__ 注入期望返回（string[] 或 null），
    // 未设置时默认 null = 用户取消。调用参数记进 __biaoyue_dialog_calls__ 供
    // e2e 断言 multiple / filters。
    window.__biaoyue_dialog_calls__ = window.__biaoyue_dialog_calls__ || [];
    window.__biaoyue_dialog_calls__.push(args.options);
    var dialogResult = window.__tauri_dialog_stub__;
    return Promise.resolve(
      typeof dialogResult === "undefined" ? null : dialogResult,
    );
  }
  if (cmd === "copy_file_to_clipboard" && args) {
    const w = typeof window !== "undefined" ? window : globalThis;
    w.__copy_file_calls__ = w.__copy_file_calls__ || [];
    w.__copy_file_calls__.push(args.path);
    return null;
  }
  if (cmd === "reveal_in_finder" && args) {
    const w = typeof window !== "undefined" ? window : globalThis;
    w.__reveal_calls__ = w.__reveal_calls__ || [];
    w.__reveal_calls__.push(args.path);
    return null;
  }
  if (cmd === "open_file_external" && args) {
    const w = typeof window !== "undefined" ? window : globalThis;
    w.__open_external_calls__ = w.__open_external_calls__ || [];
    w.__open_external_calls__.push(args.path);
    return null;
  }
  if (cmd === "get_file_info" && args && args.path) {
    // 无元信息路径（D11 空壳断言）：window.__biaoyue_file_info_null__。
    const nullPaths = window.__biaoyue_file_info_null__;
    if (Array.isArray(nullPaths) && nullPaths.indexOf(args.path) >= 0) {
      return null;
    }
    // 大小按路径注入（window.__biaoyue_file_sizes__），未注入时回落 350B。
    const sizes = window.__biaoyue_file_sizes__;
    const size =
      sizes && typeof sizes[args.path] === "number" ? sizes[args.path] : 350;
    const createdNull = window.__biaoyue_file_info_created_null__;
    return {
      path: args.path,
      size: size,
      is_dir: false,
      modified: 1719000000,
      created:
        Array.isArray(createdNull) && createdNull.indexOf(args.path) >= 0
          ? null
          : 1718913600,
    };
  }
  if (cmd === "list_extension_packages") {
    applyExtensionEnabled();
    return cloneJson(extensionPackages);
  }
  if (cmd === "import_extension_package" && args && args.path) {
    var base = String(args.path).split("/").pop() || "extension";
    var existing = findExtensionPackage(base);
    var overrides = window.__biaoyue_extension_manifests__ || {};
    var meta = overrides[base] || {};
    var contributes = meta.contributes || {};
    var permissions = Array.isArray(meta.permissions) ? meta.permissions : [];
    var minAppVersion =
      typeof meta.minAppVersion === "string" ? meta.minAppVersion : "";
    var audit = mockContributionAudit(
      contributes,
      permissions,
      base,
      minAppVersion,
    );
    var warnings = Array.isArray(meta.warnings)
      ? meta.warnings.slice()
      : audit.warnings;
    // 票 1.3：v4 commands 槽投影进 ExtensionsSnapshot.commands（与 Rust 同语义）。
    var commands = [];
    if (Array.isArray(meta.commands) && meta.commands.length > 0) {
      if (permissions.indexOf("commands:declare") < 0) {
        warnings.push(
          base + ": 缺少 commands:declare 权限，已跳过 commands 槽",
        );
      } else {
        var cmdPrefix = "plugin:" + base + ":";
        var cmdRejected = 0;
        var cmdFirst = "";
        meta.commands.forEach(function (entry) {
          if (!entry || typeof entry !== "object") {
            cmdRejected += 1;
            if (!cmdFirst) cmdFirst = "命令项必须是对象";
            return;
          }
          var cid = typeof entry.id === "string" ? entry.id : "";
          var cexec =
            typeof entry.execution === "string" ? entry.execution : "";
          var cctx = Array.isArray(entry.contexts) ? entry.contexts : [];
          var csurf = Array.isArray(entry.surfaces) ? entry.surfaces : [];
          // P1 / D3：host 型必须引用命令目录里的宿主命令 id。
          var chost =
            typeof entry.hostCommand === "string" ? entry.hostCommand : "";
          var chostOk =
            cexec !== "host" ||
            (chost.length > 0 &&
              BUILTIN_COMMAND_CATALOG.some(function (c) {
                return c && c.id === chost;
              }));
          var cok =
            cid.indexOf(cmdPrefix) === 0 &&
            (cexec === "host" || cexec === "skill") &&
            chostOk &&
            cctx.every(function (c) {
              return (
                c === "document" ||
                c === "selection" ||
                c === "editor" ||
                c === "workspace" ||
                c === "browser" ||
                c === "always"
              );
            }) &&
            csurf.every(function (s) {
              return (
                s === "palette" ||
                s === "menu" ||
                s === "toolbar" ||
                s === "slash" ||
                s === "selection" ||
                s === "agent"
              );
            });
          if (!cok) {
            cmdRejected += 1;
            if (!cmdFirst) cmdFirst = "命令 " + (cid || "(缺 id)") + " 非法";
            return;
          }
          commands.push(
            normalizeCommandCatalog([
              {
                id: cid,
                label: typeof entry.title === "string" ? entry.title : cid,
                icon: typeof entry.icon === "string" ? entry.icon : "sparkle",
                scope: "global",
                description:
                  typeof entry.description === "string"
                    ? entry.description
                    : "",
                keywords: Array.isArray(entry.keywords)
                  ? entry.keywords.filter(function (k) {
                      return typeof k === "string";
                    })
                  : [],
                surfaces: csurf,
                pluginId: base,
                source: "plugin",
                contexts: cctx,
                priority: typeof meta.priority === "number" ? meta.priority : 0,
                execution: cexec,
                confirmation:
                  typeof entry.confirmation === "string" &&
                  entry.confirmation.trim()
                    ? entry.confirmation
                    : undefined,
                hostCommand: chost || undefined,
                skillName:
                  typeof entry.skillName === "string" &&
                  entry.skillName.length > 0
                    ? entry.skillName
                    : undefined,
              },
            ])[0],
          );
        });
        if (cmdRejected > 0) {
          warnings.push(
            base +
              ": commands 槽有 " +
              cmdRejected +
              " 项被拒（" +
              cmdFirst +
              "）",
          );
        }
      }
    }
    // 票 2.1：contributes.slash 投影（与 Rust 同语义：slash:add 门控 + 逐项校验）。
    var slash = [];
    var slashList = Array.isArray(contributes.slash) ? contributes.slash : [];
    if (slashList.length > 0) {
      if (permissions.indexOf("slash:add") < 0) {
        warnings.push(base + ": 缺少 slash:add 权限，已跳过 slash 贡献");
      } else {
        var slashPrefix = "plugin:" + base + ":";
        var slashRejected = 0;
        var slashFirst = "";
        slashList.forEach(function (entry) {
          if (!entry || typeof entry !== "object") {
            slashRejected += 1;
            if (!slashFirst) slashFirst = "斜杠项必须是对象";
            return;
          }
          var sid = typeof entry.id === "string" ? entry.id : "";
          var sexec =
            typeof entry.execution === "string" ? entry.execution : "";
          var sctx = Array.isArray(entry.contexts) ? entry.contexts : [];
          var shost =
            typeof entry.hostCommand === "string" ? entry.hostCommand : "";
          var shostOk =
            sexec !== "host" ||
            (shost.length > 0 &&
              BUILTIN_COMMAND_CATALOG.some(function (c) {
                return c && c.id === shost;
              }));
          var sok =
            sid.indexOf(slashPrefix) === 0 &&
            typeof entry.title === "string" &&
            entry.title.length > 0 &&
            (sexec === "host" || sexec === "skill") &&
            shostOk &&
            sctx.every(function (c) {
              return (
                c === "document" ||
                c === "selection" ||
                c === "editor" ||
                c === "workspace" ||
                c === "browser" ||
                c === "always"
              );
            });
          if (!sok) {
            slashRejected += 1;
            if (!slashFirst)
              slashFirst = "斜杠项 " + (sid || "(缺 id)") + " 非法";
            return;
          }
          slash.push({
            id: sid,
            label: entry.title,
            icon: typeof entry.icon === "string" ? entry.icon : "sparkle",
            keywords: Array.isArray(entry.keywords)
              ? entry.keywords.filter(function (k) {
                  return typeof k === "string";
                })
              : [],
            contexts: sctx,
            pluginId: base,
            execution: sexec,
            hostCommand: shost || undefined,
          });
        });
        if (slashRejected > 0) {
          warnings.push(
            base +
              ": slash 贡献有 " +
              slashRejected +
              " 项被拒（" +
              slashFirst +
              "）",
          );
        }
      }
    }
    // 票 2.3：contributes.selection 投影（与 Rust 同语义：selection:add 门控 + 逐项校验）。
    var selection = [];
    var selectionList = Array.isArray(contributes.selection)
      ? contributes.selection
      : [];
    if (selectionList.length > 0) {
      if (permissions.indexOf("selection:add") < 0) {
        warnings.push(
          base + ": 缺少 selection:add 权限，已跳过 selection 贡献",
        );
      } else {
        var selPrefix = "plugin:" + base + ":";
        var selRejected = 0;
        var selFirst = "";
        selectionList.forEach(function (entry) {
          if (!entry || typeof entry !== "object") {
            selRejected += 1;
            if (!selFirst) selFirst = "选区项必须是对象";
            return;
          }
          var entselId = typeof entry.id === "string" ? entry.id : "";
          var entselExec =
            typeof entry.execution === "string" ? entry.execution : "";
          var entselCtx = Array.isArray(entry.contexts) ? entry.contexts : [];
          var entselHost =
            typeof entry.hostCommand === "string" ? entry.hostCommand : "";
          var entselHostOk =
            entselExec !== "host" ||
            (entselHost.length > 0 &&
              BUILTIN_COMMAND_CATALOG.some(function (c) {
                return c && c.id === entselHost;
              }));
          var entselOk =
            entselId.indexOf(selPrefix) === 0 &&
            typeof entry.title === "string" &&
            entry.title.length > 0 &&
            (entselExec === "host" || entselExec === "skill") &&
            entselHostOk &&
            entselCtx.every(function (c) {
              return (
                c === "document" ||
                c === "selection" ||
                c === "editor" ||
                c === "workspace" ||
                c === "browser" ||
                c === "always"
              );
            });
          if (!entselOk) {
            selRejected += 1;
            if (!selFirst)
              selFirst = "选区项 " + (entselId || "(缺 id)") + " 非法";
            return;
          }
          selection.push({
            id: entselId,
            label: entry.title,
            icon: typeof entry.icon === "string" ? entry.icon : "sparkle",
            keywords: Array.isArray(entry.keywords)
              ? entry.keywords.filter(function (k) {
                  return typeof k === "string";
                })
              : [],
            contexts: entselCtx,
            pluginId: base,
            pluginName: typeof meta.name === "string" ? meta.name : base,
            permissions: permissions.slice(),
            execution: entselExec,
            hostCommand: entselHost || undefined,
            skillName:
              typeof entry.skillName === "string" && entry.skillName.length > 0
                ? entry.skillName
                : undefined,
          });
        });
        if (selRejected > 0) {
          warnings.push(
            base +
              ": selection 贡献有 " +
              selRejected +
              " 项被拒（" +
              selFirst +
              "）",
          );
        }
      }
    }
    // 票 2.2：v4 skills 槽投影（与 Rust 同语义：commands:declare 门控 + 逐项校验 +
    // 包内 SKILL.md 文本，截断 8000 字）。
    var skills = [];
    var skillText = "# " + base + "\n\n用户导入的扩展。";
    if (Array.isArray(meta.skills) && meta.skills.length > 0) {
      if (permissions.indexOf("commands:declare") < 0) {
        warnings.push(base + ": 缺少 commands:declare 权限，已跳过 skills 槽");
      } else {
        var skillRejected = 0;
        var skillFirst = "";
        meta.skills.forEach(function (entry) {
          if (!entry || typeof entry !== "object") {
            skillRejected += 1;
            if (!skillFirst) skillFirst = "技能项必须是对象";
            return;
          }
          if (typeof entry.name !== "string" || entry.name.length === 0) {
            skillRejected += 1;
            if (!skillFirst) skillFirst = "技能缺少 name";
            return;
          }
          skills.push({
            name: entry.name,
            description:
              typeof entry.description === "string" &&
              entry.description.length > 0
                ? entry.description
                : undefined,
            triggers: Array.isArray(entry.triggers)
              ? entry.triggers.filter(function (t) {
                  return typeof t === "string";
                })
              : [],
            pluginId: base,
            pluginName: typeof meta.name === "string" ? meta.name : base,
            permissions: permissions.slice(),
            skillText: skillText,
          });
        });
        if (skillRejected > 0) {
          warnings.push(
            base +
              ": skills 贡献有 " +
              skillRejected +
              " 项被拒（" +
              skillFirst +
              "）",
          );
        }
      }
    }
    var markerFlags = window.__biaoyue_extension_disabled_markers__ || {};
    window.__biaoyue_extension_files__ =
      window.__biaoyue_extension_files__ || {};
    if (markerFlags[base]) {
      window.__biaoyue_extension_files__[base] = { disabledMarker: true };
    }
    var override = (window.__biaoyue_override_extension_packages__ || {})[base];
    var imported = override
      ? cloneJson(override)
      : {
          id: base,
          name: typeof meta.name === "string" && meta.name ? meta.name : base,
          version: "1.0.0",
          description: "从 " + args.path + " 导入",
          source: "user",
          verifiedSource: "user",
          kind: meta.kind || "skill",
          permissions: permissions,
          minAppVersion: minAppVersion,
          contributes: contributes,
          warnings: warnings,
          enabled: extensionEnabledFor(base),
          dir: args.path,
          skill: "# " + base + "\n\n用户导入的扩展。",
          commands: commands,
          slash: slash,
          selection: selection,
          skills: skills,
          priority: typeof meta.priority === "number" ? meta.priority : 0,
        };
    if (existing) {
      extensionPackages[extensionPackages.indexOf(existing)] = imported;
    } else {
      extensionPackages.push(imported);
    }
    persistExtensionPackages();
    persistExtensionFiles();
    return cloneJson(imported);
  }
  if (cmd === "set_extension_package_enabled" && args) {
    var target = findExtensionPackage(args.id);
    if (target) setExtensionEnabled(args.id, args.enabled);
    persistExtensionPackages();
    return null;
  }
  if (cmd === "remove_extension_package" && args) {
    var victim = findExtensionPackage(args.id);
    if (victim) extensionPackages.splice(extensionPackages.indexOf(victim), 1);
    delete window.__biaoyue_extension_files__[args.id];
    persistExtensionEnabled();
    persistExtensionPackages();
    persistExtensionFiles();
    return null;
  }
  if (cmd === "package_extension_package" && args) {
    return "/tmp/extensions-export/" + args.id + ".zip";
  }
  if (cmd === "pick_extension_source" && args) {
    var next = window.__biaoyue_next_extension_source__;
    if (typeof next === "string" && next) {
      window.__biaoyue_next_extension_source__ = null;
      return next;
    }
    if (args.kind === "folder") return "/tmp/extensions-import/demo";
    if (args.kind === "zip") return "/tmp/extensions-import/demo.zip";
    return null;
  }
  if (cmd === "generate_extension_package" && args) {
    var prompt = String(args.prompt || "");
    return new Promise(function (resolve) {
      setTimeout(function () {
        var id = "ai-" + Date.now();
        var generated = {
          id: id,
          name: prompt.slice(0, 20) || "AI 扩展",
          version: "1.0.0",
          description: "AI 生成的扩展",
          source: "ai",
          verifiedSource: "ai",
          kind: "skill",
          permissions: [],
          minAppVersion: "",
          contributes: {},
          warnings: [],
          enabled: true,
          dir: "/tmp/extensions-ai/" + id,
          skill: "# " + (prompt.slice(0, 20) || "AI 扩展") + "\n\n" + prompt,
        };
        extensionPackages.push(generated);
        persistExtensionPackages();
        resolve(cloneJson(generated));
      }, 250);
    });
  }
  if (cmd === "list_media_in_dir") {
    // 图片查看器同目录切换（image-viewer-browse）：默认 3 图 + 1 视频，
    // 验证前端过滤 kind === "image" 与自然序。测试可用 __biaoyue_media__ 覆盖。
    return (
      window.__biaoyue_media__ || [
        {
          path: "/Users/test/pic-1.png",
          name: "pic-1.png",
          kind: "image",
          target: "",
        },
        {
          path: "/Users/test/pic-2.png",
          name: "pic-2.png",
          kind: "image",
          target: "",
        },
        {
          path: "/Users/test/pic-10.png",
          name: "pic-10.png",
          kind: "image",
          target: "",
        },
        {
          path: "/Users/test/clip.mp4",
          name: "clip.mp4",
          kind: "video",
          target: "",
        },
      ]
    );
  }
  if (cmd === "register_media_path" && args && args.path) {
    // 记录登记路径供 e2e 断言「新选文件已注册 media 协议白名单」（#1909）。
    window.__biaoyue_registered_media__ =
      window.__biaoyue_registered_media__ || [];
    window.__biaoyue_registered_media__.push(args.path);
    return null;
  }
  if (cmd === "import_media_file" && args) {
    // 原生对话框选中路径后的导入桩：与 import_media_bytes 同策略（文档同级
    // assets/，相对名进 markdown）。缺它时 pickMediaForDocument 拿到 null 会抛，
    // 表现为「选了文件也不插入」。
    var srcPath = args.srcPath || "picked.png";
    var base = srcPath.split(/[\\/]/).pop();
    return {
      path: "/Users/test/assets/" + base,
      name: "assets/" + base,
    };
  }
  if (cmd === "import_media_bytes" && args) {
    // 与 Rust 侧同策略：同大小复用，否则退位 -1/-2；只记 ledger，不写真盘。
    var suggested = args.suggestedName || "pasted-image.png";
    var dot = suggested.lastIndexOf(".");
    var stem = dot > 0 ? suggested.slice(0, dot) : suggested;
    var ext = dot > 0 ? suggested.slice(dot) : "";
    var ledger = window.__biaoyue_imported_assets__ || [];
    var candidate = suggested;
    var seq = 0;
    var hit = null;
    while (true) {
      hit = null;
      for (var i = 0; i < ledger.length; i++) {
        if (ledger[i].name === candidate) {
          hit = ledger[i];
          break;
        }
      }
      if (!hit || hit.size === args.base64.length) break;
      seq += 1;
      candidate = stem + "-" + seq + ext;
    }
    if (!hit) {
      ledger.push({ name: candidate, size: args.base64.length });
      window.__biaoyue_imported_assets__ = ledger;
    }
    window.__biaoyue_imported_media_bytes__ =
      window.__biaoyue_imported_media_bytes__ || [];
    window.__biaoyue_imported_media_bytes__.push({
      docPath: args.docPath,
      suggestedName: suggested,
      size: args.base64.length,
    });
    return {
      path: "/Users/test/assets/" + candidate,
      name: "assets/" + candidate,
    };
  }
  // ── 用户图形库（user-shape-library change）mock ─────────────
  if (cmd === "load_shape_library") {
    var slState = window.__mock_shape_library_state__;
    if (!slState) {
      slState = window.__mock_shape_library_state__ = {
        library: { schemaVersion: 1, items: [], hiddenBuiltins: [] },
        builtins: [],
        snapshots: [],
        warnings: [],
      };
    }
    if (Array.isArray(window.__mock_shape_library_builtins__)) {
      slState.builtins = window.__mock_shape_library_builtins__;
    }
    if (Array.isArray(window.__mock_shape_library_warnings__)) {
      slState.warnings = window.__mock_shape_library_warnings__;
    }
    return Promise.resolve(cloneJson(slState));
  }
  if (cmd === "add_shape_library_item") {
    var slAdd = window.__mock_shape_library_state__;
    if (!slAdd) {
      slAdd = window.__mock_shape_library_state__ = {
        library: { schemaVersion: 1, items: [], hiddenBuiltins: [] },
        builtins: [],
        snapshots: [],
        warnings: [],
      };
    }
    if (args && args.item) {
      var addItems = slAdd.library.items;
      var idx = addItems.findIndex(function (x) { return x.id === args.item.id; });
      if (idx >= 0) addItems[idx] = cloneJson(args.item);
      else addItems.push(cloneJson(args.item));
      slAdd.snapshots.push("mock-snapshot-" + slAdd.snapshots.length + ".json");
    }
    return Promise.resolve(cloneJson(slAdd));
  }
  if (cmd === "remove_shape_library_item") {
    var slRemove = window.__mock_shape_library_state__;
    if (!slRemove) {
      slRemove = window.__mock_shape_library_state__ = {
        library: { schemaVersion: 1, items: [], hiddenBuiltins: [] },
        builtins: [],
        snapshots: [],
        warnings: [],
      };
    }
    var rid = args && args.id;
    var before = slRemove.library.items.length;
    slRemove.library.items = slRemove.library.items.filter(function (x) { return x.id !== rid; });
    if (slRemove.library.items.length === before && rid) {
      if (slRemove.library.hiddenBuiltins.indexOf(rid) < 0) {
        slRemove.library.hiddenBuiltins.push(rid);
      }
    }
    return Promise.resolve(cloneJson(slRemove));
  }
  if (cmd === "restore_shape_library") {
    var slRestore = window.__mock_shape_library_state__;
    if (!slRestore) {
      slRestore = window.__mock_shape_library_state__ = {
        library: { schemaVersion: 1, items: [], hiddenBuiltins: [] },
        builtins: [],
        snapshots: [],
        warnings: [],
      };
    }
    if (args && args.id) {
      slRestore.library.hiddenBuiltins = slRestore.library.hiddenBuiltins.filter(function (x) { return x !== args.id; });
    } else if (!args || !args.snapshot) {
      slRestore.library.items = [];
      slRestore.library.hiddenBuiltins = [];
    } else if (args.snapshot) {
      slRestore.library.items = [];
      slRestore.library.hiddenBuiltins = [];
    }
    return Promise.resolve(cloneJson(slRestore));
  }
  if (cmd === "pick_shape_library_svg") {
    return Promise.resolve(
      window.__mock_shape_library_pick__
        ? cloneJson(window.__mock_shape_library_pick__)
        : null,
    );
  }
  if (cmd === "list_system_fonts") {
    // 测试可用 window.__biaoyue_system_fonts__ = SystemFont[] 覆盖（对象数组；
    // 兼容旧的 string[]，自动补 localized = family）；
    // window.__biaoyue_system_fonts_error__ = true 模拟枚举失败（#1136）。
    if (window.__biaoyue_system_fonts_error__) {
      return Promise.reject(new Error("font enumeration failed"));
    }
    var fontsOverride = window.__biaoyue_system_fonts__;
    if (Array.isArray(fontsOverride)) {
      return cloneJson(
        fontsOverride.map(function (font) {
          return typeof font === "string"
            ? { family: font, localized: font }
            : font;
        }),
      );
    }
    return cloneJson(DEFAULT_SYSTEM_FONTS);
  }
  // ── 页签内浏览器（browser-in-tab）mock ─────────────────────
  // 记录调用供 e2e 断言 create/navigate/bounds/close 的链路；不渲染真实网页。
  if (
    cmd === "browser_open" ||
    cmd === "browser_navigate" ||
    cmd === "browser_back" ||
    cmd === "browser_forward" ||
    cmd === "browser_reload" ||
    cmd === "browser_set_bounds" ||
    cmd === "browser_hide" ||
    cmd === "browser_show" ||
    cmd === "browser_close" ||
    cmd === "browser_open_external" ||
    cmd === "browser_find" ||
    cmd === "browser_probe_sink" ||
    cmd === "browser_probe_popups" ||
    cmd === "browser_probe_exempt"
  ) {
    window.__biaoyue_browser_calls__ = window.__biaoyue_browser_calls__ || [];
    window.__biaoyue_browser_calls__.push({ cmd: cmd, args: args || {} });
    // 页内查找调用（票 2.3 / A-5.2）：引用定位断言用；find/goto 各记一条。
    if (cmd === "browser_find") {
      var findRec = {
        tabId: (args || {}).tabId,
        action: (args || {}).action,
        arg: (args || {}).arg,
      };
      window.__biaoyue_browser_find_calls__ =
        window.__biaoyue_browser_find_calls__ || [];
      window.__biaoyue_browser_find_calls__.push(findRec);
      window.__biaoyue_browser_find_last__ = findRec;
    }
    // 模拟 Rust on_page_load：open/navigate 先报 loading=true，再异步报
    // loading=false（首屏遮罩依赖此事件撤盖板，与真实 app 行为一致）。
    if (cmd === "browser_open" || cmd === "browser_navigate") {
      var tabId = (args || {}).tabId;
      var url = (args || {}).url || "";
      window.__mock_emit__("browser://state", {
        tabId: tabId,
        url: url,
        title: "",
        loading: true,
        canGoBack: false,
        canGoForward: false,
      });
      // 模拟 Rust on_page_load 完成事件。仅当测试未显式回灌过栈态时
      // 才发（否则会覆盖测试用 __mock_emit__ 设置的 canGoBack/canGoForward）。
      setTimeout(function () {
        if (window.__biaoyue_browser_state_touched__) return;
        window.__mock_emit__("browser://state", {
          tabId: tabId,
          url: url,
          title: "",
          loading: false,
          canGoBack: false,
          canGoForward: false,
        });
      }, 50);
    }
    return null;
  }
  // ── 全局访问历史（browser-history-session 票 2）mock ────────
  // 内存数组驱动 list/remove/clear；record 在 Rust 侧，mock 不模拟。
  if (cmd === "browser_history_list") {
    window.__biaoyue_history__ = window.__biaoyue_history__ || [
      {
        url: "https://example.com/a",
        title: "A 页",
        visitedAt: "2026-12-12T10:00:00Z",
      },
      {
        url: "https://example.com/b",
        title: "",
        visitedAt: "2026-12-12T11:00:00Z",
      },
    ];
    return window.__biaoyue_history__;
  }
  if (cmd === "browser_history_remove") {
    const history = window.__biaoyue_history__ || [];
    window.__biaoyue_history__ = history.filter(
      (item) =>
        !(
          item.url === (args || {}).url &&
          item.visitedAt === (args || {}).visitedAt
        ),
    );
    return null;
  }
  if (cmd === "browser_history_clear") {
    window.__biaoyue_history__ = [];
    return null;
  }
  if (cmd === "browser_show_history_window") {
    window.__biaoyue_history_window_calls__ =
      (window.__biaoyue_history_window_calls__ || 0) + 1;
    return null;
  }
  // ── favicon（BR-18，票 1.1）：example.com 命中，其余 null（回落 globe）──
  if (cmd === "browser_favicon") {
    var host = "";
    try {
      host = new URL(args.url).host.toLowerCase();
    } catch (e) {}
    if (host === "example.com") {
      return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    }
    return null;
  }
  // ── 清站点数据（BR-19，票 2.1）：记录调用供断言 ──
  if (cmd === "browser_clear_site_data") {
    window.__biaoyue_browser_calls__ = window.__biaoyue_browser_calls__ || [];
    window.__biaoyue_browser_calls__.push({ cmd: cmd, args: args || {} });
    return null;
  }
  // ── 清数据三作用域（#2765，票 2.2）：记录调用供断言 ──
  if (cmd === "clear_data") {
    window.__biaoyue_clear_data_calls__ =
      window.__biaoyue_clear_data_calls__ || [];
    window.__biaoyue_clear_data_calls__.push({ scope: (args || {}).scope });
    return { scope: (args || {}).scope, removed: 1 };
  }
  // ── 数据源 source_*（data-sources-local-index 票 2.2）──
  // 内存态随调用演进，供设置页增删改查用例断言；可用 window.__biaoyue_sources__
  // 预置初始列表。错误注入：window.__biaoyue_source_error__ = { kind, message }。
  // 调用记录（票 6.1 全链汇验）：写操作与索引命令各记一份，供跨票 e2e 断言
  // 「命令真的被调用过」，与既有 spec 的 __biaoyue_sources__ 内存态断言互补。
  if (
    cmd === "source_add" ||
    cmd === "source_archive" ||
    cmd === "source_remove"
  ) {
    var srcWriteCalls = (window.__biaoyue_source_write_calls__ =
      window.__biaoyue_source_write_calls__ || []);
    srcWriteCalls.push({ cmd: cmd, args: cloneJson(args || {}) });
  }
  if (
    cmd === "source_list" ||
    cmd === "source_add" ||
    cmd === "source_update" ||
    cmd === "source_archive" ||
    cmd === "source_remove"
  ) {
    var srcState = window.__biaoyue_sources__;
    if (!Array.isArray(srcState)) srcState = [];
    if (cmd === "source_list") return srcState;
    var srcError = window.__biaoyue_source_error__;
    if (srcError) {
      return Promise.reject({
        kind: srcError.kind || "source_internal",
        message: srcError.message || "数据源操作失败",
      });
    }
    if (cmd === "source_add") {
      var p = (args || {}).path || "/Users/test/新增";
      var base = p.split("/").filter(Boolean).pop() || "source";
      var taken = {};
      srcState.forEach(function (s) {
        taken[s.id] = true;
      });
      var id = base.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "source";
      while (taken[id]) id = id + "-1";
      var active = srcState.filter(function (s) {
        return !s.archivedAt;
      });
      var created = {
        id: id,
        name: (args || {}).name || base,
        roots: [p],
        excludeGlobs: [],
        default: active.length === 0 ? true : undefined,
        createdAt: "2026-01-01T00:00:00Z",
      };
      srcState = srcState.concat([created]);
      window.__biaoyue_sources__ = srcState;
      return created;
    }
    if (cmd === "source_archive") {
      var aid = (args || {}).id;
      srcState = srcState.map(function (s) {
        if (s.id !== aid) return s;
        return Object.assign({}, s, { archivedAt: "2026-01-02T00:00:00Z" });
      });
      window.__biaoyue_sources__ = srcState;
      return srcState.filter(function (s) {
        return s.id === aid;
      })[0];
    }
    if (cmd === "source_remove") {
      var rid = (args || {}).id;
      srcState = srcState.filter(function (s) {
        return s.id !== rid;
      });
      window.__biaoyue_sources__ = srcState;
      return null;
    }
    if (cmd === "source_update") {
      var uid = (args || {}).id;
      var patch = args || {};
      srcState = srcState.map(function (s) {
        if (s.id !== uid) {
          if (patch.default === true) {
            return Object.assign({}, s, { default: undefined });
          }
          return s;
        }
        var next = Object.assign({}, s);
        if (typeof patch.name === "string") next.name = patch.name;
        if (Array.isArray(patch.excludeGlobs))
          next.excludeGlobs = patch.excludeGlobs;
        if (patch.default === true) next.default = true;
        if (patch.default === false) next.default = undefined;
        if (patch.archived === true) next.archivedAt = "2026-01-02T00:00:00Z";
        if (patch.archived === false) next.archivedAt = undefined;
        return next;
      });
      window.__biaoyue_sources__ = srcState;
      return srcState.filter(function (s) {
        return s.id === uid;
      })[0];
    }
  }
  // ── 索引状态 index_*（data-sources-local-index 票 3.2 / #2931）──
  // 默认从 source 列表派生：归档 → archived，其余 → unindexed / 0 计数。
  // 可用 window.__biaoyue_index_status__ 预置完整状态；重建把目标源置 ready
  // （确定性计数），重新扫描保留现有失败。错误注入：window.__biaoyue_index_status__
  // 里带 errors 的项原样保留。
  if (
    cmd === "index_status" ||
    cmd === "index_rebuild" ||
    cmd === "index_rescan"
  ) {
    if (cmd !== "index_status") {
      var indexWriteCalls = (window.__biaoyue_index_write_calls__ =
        window.__biaoyue_index_write_calls__ || []);
      indexWriteCalls.push({ cmd: cmd, args: cloneJson(args || {}) });
    }
    var wantId = (args || {}).sourceId;
    var seeded = window.__biaoyue_index_status__;
    var entries;
    if (Array.isArray(seeded)) {
      // seeded 只是预置起点：归档态由 sources 现算（真实后端 index_status 合并
      // 配置，归档源恒为 archived），否则设置页归档后状态行仍停在旧值。
      var seededSrc = window.__biaoyue_sources__;
      var archivedIds = {};
      if (Array.isArray(seededSrc)) {
        seededSrc.forEach(function (s) {
          if (s && s.archivedAt) archivedIds[s.id] = true;
        });
      }
      entries = seeded.map(function (s) {
        var archived = archivedIds[s.sourceId] === true;
        return Object.assign(
          {
            sourceId: s.sourceId,
            name: s.name || s.sourceId,
            status: archived ? "archived" : s.status || "unindexed",
            indexedCount: 0,
            failedCount: 0,
            pendingCount: 0,
            lastSyncedAt: undefined,
            errors: [],
            unsupportedCount: 0,
            unsupportedByExt: [],
          },
          s,
          archived ? { status: "archived" } : {},
        );
      });
    } else {
      var srcList = window.__biaoyue_sources__;
      if (!Array.isArray(srcList)) srcList = [];
      entries = srcList.map(function (s) {
        var archived = Boolean(s.archivedAt);
        return {
          sourceId: s.id,
          name: s.name,
          status: archived ? "archived" : "unindexed",
          indexedCount: 0,
          failedCount: 0,
          pendingCount: 0,
          lastSyncedAt: undefined,
          errors: [],
          unsupportedCount: 0,
          unsupportedByExt: [],
        };
      });
    }
    if (cmd === "index_rebuild") {
      entries = entries.map(function (s) {
        if (wantId && s.sourceId !== wantId) return s;
        // 真实失败（errors 非空）才保持 partial_failed；仅 unsupported 跳过
        // 重建后为就绪（#3030）。
        var hadFailure =
          s.status === "partial_failed" && s.errors && s.errors.length;
        return Object.assign({}, s, {
          status: hadFailure ? "partial_failed" : "ready",
          indexedCount: hadFailure ? s.indexedCount : 3,
          failedCount: hadFailure ? s.failedCount : 0,
          pendingCount: 0,
          lastSyncedAt: "2026-12-20T00:00:00Z",
          errors: hadFailure ? s.errors : [],
          unsupportedCount: hadFailure ? s.unsupportedCount || 0 : 0,
          unsupportedByExt: hadFailure ? s.unsupportedByExt || [] : [],
        });
      });
      window.__biaoyue_index_status__ = entries;
    }
    if (cmd === "index_rescan") {
      // 重新扫描不清失败：原样返回当前状态。
      window.__biaoyue_index_status__ = entries;
    }
    var filtered = wantId
      ? entries.filter(function (s) {
          return s.sourceId === wantId;
        })
      : entries;
    return { sources: filtered };
  }
  // ── 资料树 source_list_dir / document_open_view（data-sources-local-index 4.2）──
  // 树形夹具：window.__biaoyue_source_tree__ = { sourceId: { relPath: [entries] } }；
  // relPath 省略或空串 = owning root。未播种时根返回空列表（空态可见）。
  if (cmd === "source_list_dir" && args && args.sourceId) {
    var tree = window.__biaoyue_source_tree__ || {};
    var listCalls = (window.__biaoyue_source_list_dir_calls__ =
      window.__biaoyue_source_list_dir_calls__ || []);
    listCalls.push({
      sourceId: args.sourceId,
      relPath: args.relPath || "",
    });
    var treeError = window.__biaoyue_source_tree_error__;
    if (treeError && treeError.sourceId === args.sourceId) {
      return Promise.reject(
        typeof treeError.message === "string"
          ? new Error(treeError.message)
          : treeError,
      );
    }
    var perSource = tree[args.sourceId] || {};
    var rel = args.relPath || "";
    var entries = perSource[rel];
    if (!Array.isArray(entries)) entries = [];
    return {
      sourceId: args.sourceId,
      relPath: rel,
      entries: entries.map(function (e) {
        return {
          name: e.name,
          relPath: e.relPath,
          isDir: !!e.isDir,
          size: typeof e.size === "number" ? e.size : 0,
        };
      }),
    };
  }
  if (cmd === "document_open_view" && args && args.sourceId && args.relPath) {
    var openCalls = (window.__biaoyue_open_view_calls__ =
      window.__biaoyue_open_view_calls__ || []);
    openCalls.push({
      sourceId: args.sourceId,
      relPath: args.relPath,
    });
    var seq = (window.__biaoyue_handle_seq__ =
      (window.__biaoyue_handle_seq__ || 0) + 1);
    var canonical = "/Users/test/" + args.sourceId + "/" + args.relPath;
    var handle = {
      id: "doc-" + seq,
      canonicalPath: canonical,
      identity: "mock:" + args.sourceId + ":" + args.relPath,
      revision: "a".repeat(64),
      readonly: true,
    };
    window.__biaoyue_issued_handles__ = window.__biaoyue_issued_handles__ || {};
    window.__biaoyue_issued_handles__[handle.id] = handle;
    var ext = canonical.split(".").pop().toLowerCase();
    var format =
      ext === "docx" ||
      ext === "xlsx" ||
      ext === "pptx" ||
      ext === "xmind" ||
      ext === "excalidraw" ||
      ext === "drawio"
        ? ext
        : "markdown";
    return {
      handle: handle,
      sourceId: args.sourceId,
      relPath: args.relPath,
      canonicalPath: canonical,
      format: format,
    };
  }
  if (responses[cmd]) return responses[cmd];
  console.warn("[TauriMock] unknown command:", cmd);
  return null;
}

// #3039：浏览器无法直连 asset://，这里为 docx/pdf 的 asset URL fetch 提供夹具字节；
// 显式设置 __biaoyue_asset_proxy__ 时走 http 代理，交给 Playwright route 返回。
(function () {
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  window.__biaoyue_fetch_asset_urls__ = [];
  function decodeBase64(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function ok(bytes) {
    return new Response(bytes, {
      status: 200,
      headers: { "content-type": "application/octet-stream" },
    });
  }
  function assetResponse(path) {
    var fetchFail = window.__biaoyue_asset_fetch_fail__;
    if (Array.isArray(fetchFail) && fetchFail.indexOf(path) >= 0) {
      return Promise.resolve(new Response("not found", { status: 404 }));
    }
    if (/\.pdf$/i.test(path)) {
      return Promise.resolve(
        mockInvoke("read_file_base64", { path: path }),
      ).then(function (b64) {
        return ok(decodeBase64(b64));
      });
    }
    if (/\.docx$/i.test(path)) {
      // 显式代理存在时走真实 http 字节（Playwright route 提供文件），
      // 与真实 app 的 asset fetch 同链路；否则回落 base64 夹具。
      if (typeof window.__biaoyue_asset_proxy__ === "string") {
        return nativeFetch(
          window.__biaoyue_asset_proxy__ + "/" + encodeURIComponent(path),
        );
      }
      return Promise.resolve(ok(decodeBase64(window.FIDELITY_DOCX_BASE64)));
    }
    return Promise.resolve(new Response("not found", { status: 404 }));
  }
  window.fetch = function (input, init) {
    var url =
      typeof input === "string"
        ? input
        : input && input.url
          ? input.url
          : String(input);
    if (url.indexOf("asset://localhost/") === 0) {
      window.__biaoyue_fetch_asset_urls__.push(url);
      var path = decodeURIComponent(url.slice("asset://localhost/".length));
      return assetResponse(path);
    }
    return nativeFetch(input, init);
  };
})();
