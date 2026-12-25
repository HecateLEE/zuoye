/* ===========================================================
   xlsx-lite.js · 本地内置 XLSX 只读解析器（零第三方依赖、不走 CDN）
   仅解析常见 XLSX（ZIP + SpreadsheetML）的首个工作表；
   老版二进制 .xls 不在支持范围内，提示另存为 UTF-8 CSV。
   =========================================================== */
(function (global) {
  "use strict";

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("浏览器不支持 DecompressionStream，请将 XLSX 另存为 UTF-8 CSV 导入");
    }
    var ds = new DecompressionStream("deflate-raw");
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    var buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  function decodeXml(bytes) {
    return new TextDecoder("utf-8").decode(bytes);
  }

  /** 读取 ZIP 中央目录，返回文件名 → 解压后 Uint8Array 的映射 */
  async function readZip(buf) {
    var u8 = new Uint8Array(buf);
    var dv = new DataView(buf);
    var eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("不是有效的 XLSX（ZIP）文件");
    var count = dv.getUint16(eocd + 10, true);
    var cdOffset = dv.getUint32(eocd + 16, true);
    var files = {};
    var p = cdOffset;
    for (var n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true);
      var compSize = dv.getUint32(p + 20, true);
      var nameLen = dv.getUint16(p + 28, true);
      var extraLen = dv.getUint16(p + 30, true);
      var commentLen = dv.getUint16(p + 32, true);
      var localOff = dv.getUint32(p + 42, true);
      var name = decodeXml(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;
      if (localOff + 30 > u8.length) continue;
      var lNameLen = dv.getUint16(localOff + 26, true);
      var lExtraLen = dv.getUint16(localOff + 28, true);
      var dataStart = localOff + 30 + lNameLen + lExtraLen;
      var raw = u8.subarray(dataStart, dataStart + compSize);
      if (!/^xl\/(sharedStrings\.xml|worksheets\/sheet1\.xml)$/.test(name)) continue;
      files[name] = method === 8 ? await inflateRaw(raw) : raw;
    }
    return files;
  }

  function parseSharedStrings(xml) {
    if (!xml) return [];
    var doc = new DOMParser().parseFromString(xml, "application/xml");
    return Array.from(doc.getElementsByTagName("si")).map(function (si) {
      return Array.from(si.getElementsByTagName("t")).map(function (t) { return t.textContent || ""; }).join("");
    });
  }

  function parseSheet(xml, shared) {
    var doc = new DOMParser().parseFromString(xml, "application/xml");
    var rows = [];
    var rowEls = doc.getElementsByTagName("row");
    for (var i = 0; i < rowEls.length; i++) {
      var cells = rowEls[i].getElementsByTagName("c");
      var arr = [];
      for (var j = 0; j < cells.length; j++) {
        var c = cells[j];
        var ref = c.getAttribute("r") || "";
        var col = ref.replace(/[0-9]/g, "");
        var idx = 0;
        for (var k = 0; k < col.length; k++) idx = idx * 26 + (col.charCodeAt(k) - 64);
        idx = Math.max(0, idx - 1);
        var type = c.getAttribute("t");
        var v = c.getElementsByTagName("v")[0];
        var is = c.getElementsByTagName("is")[0];
        var val = "";
        if (type === "s" && v) val = shared[Number(v.textContent)] || "";
        else if (type === "inlineStr" && is) val = Array.from(is.getElementsByTagName("t")).map(function (t) { return t.textContent || ""; }).join("");
        else if (v) val = v.textContent || "";
        arr[idx] = val;
      }
      for (var m = 0; m < arr.length; m++) if (arr[m] === undefined) arr[m] = "";
      rows.push(arr);
    }
    return rows;
  }

  async function parse(arrayBuffer) {
    var files = await readZip(arrayBuffer);
    if (!files["xl/worksheets/sheet1.xml"]) {
      throw new Error("未找到首个表单（xl/worksheets/sheet1.xml），请另存为 UTF-8 CSV 导入");
    }
    var shared = parseSharedStrings(decodeXml(files["xl/sharedStrings.xml"] || ""));
    return parseSheet(decodeXml(files["xl/worksheets/sheet1.xml"]), shared);
  }

  global.XlsxLite = { parse: parse, readZip: readZip };
})(typeof window !== "undefined" ? window : globalThis);
