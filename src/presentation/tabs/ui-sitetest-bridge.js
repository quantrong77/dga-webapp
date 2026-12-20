/* ui-sitetest-bridge.js — Khối "Gửi sang Site Test Report" khi DGA được mở với ?bridge=sitetest (từ nút "Lấy từ app DGA"
   ở Phụ lục của Site Test Report). Người dùng đăng nhập DGA như thường, chọn Trạm/Thiết bị/Pha và biên bản; DGA đánh
   giá bằng đúng các hàm ở các tab (src/data/io/sitetest-bridge.js), dựng file BBTN .docx rồi gửi qua postMessage cho
   cửa sổ đã mở nó. Không ghi gì vào dữ liệu DGA. Giao thức: xem đầu file sitetest-bridge.js. */

let _stBridge = null; // { origin, hint, data, reports, panel } — null khi không ở chế độ cầu nối

function stBridgeRequested() {
  try {
    return new URLSearchParams(location.search).get("bridge") === "sitetest";
  } catch (e) {
    return false;
  }
}

function stBridgeEl(tag, attrs, text) {
  const el = document.createElement(tag);
  Object.entries(attrs || {}).forEach(([k, v]) => {
    if (k === "className") el.className = v;
    else el.setAttribute(k, v);
  });
  if (text !== undefined) el.textContent = text;
  return el;
}

function stBridgeStatus(text, tone) {
  const el = $("stbStatus");
  if (!el) return;
  el.textContent = text;
  el.dataset.tone = tone || "";
}

function stBridgeBuildPanel() {
  const panel = stBridgeEl("section", { id: "stBridgePanel", className: "stb-panel", "aria-labelledby": "stbTitle" });
  panel.innerHTML = `
    <h2 id="stbTitle" class="stb-title">Gửi kết quả dầu sang Site Test Report</h2>
    <p class="stb-lead">Chọn thiết bị và biên bản. App đánh giá theo đúng tiêu chuẩn đang dùng ở DGA, rồi gửi bảng kết quả kèm file BBTN (.docx) về Phụ lục của biên bản hiện trường. Dữ liệu DGA không bị thay đổi.</p>
    <div class="stb-pick">
      <label>Trạm<select id="stbTram"></select></label>
      <label>Thiết bị<select id="stbThietBi"></select></label>
      <label>Pha<select id="stbPha">
        <option value="">Mọi pha</option><option value="A">Pha A</option><option value="B">Pha B</option><option value="C">Pha C</option>
      </select></label>
    </div>
    <fieldset class="stb-list"><legend>Biên bản</legend><div id="stbReports"></div></fieldset>
    <div class="stb-actions">
      <button type="button" id="stbSend" class="btn primary" disabled>Gửi sang SiteTest</button>
      <button type="button" id="stbClose" class="btn ghost">Đóng cửa sổ</button>
    </div>
    <p id="stbStatus" class="stb-status" role="status" aria-live="polite"></p>`;
  return panel;
}

function stBridgeFillSelect(sel, values, current, emptyLabel) {
  sel.replaceChildren();
  if (emptyLabel) sel.appendChild(stBridgeEl("option", { value: "" }, emptyLabel));
  values.forEach((v) => sel.appendChild(stBridgeEl("option", { value: v }, v)));
  const match = values.find((v) => v.trim().toLowerCase() === String(current || "").trim().toLowerCase());
  sel.value = match !== undefined ? match : values.length === 1 && !emptyLabel ? values[0] : "";
}

function stBridgeRenderPick() {
  const b = _stBridge;
  const catalog = SiteTestBridge.bridgeCatalog(b.data);
  const tramSel = $("stbTram");
  const devSel = $("stbThietBi");
  const prevTram = tramSel.value || b.hint.tram;
  stBridgeFillSelect(tramSel, catalog.map((s) => s.tram), prevTram, "— Chọn trạm —");
  const station = catalog.find((s) => s.tram === tramSel.value);
  const prevDev = devSel.value || b.hint.thietBi;
  stBridgeFillSelect(devSel, station ? station.devices.map((d) => d.thietBi) : [], prevDev, "— Chọn thiết bị —");
  if (!$("stbPha").dataset.touched) $("stbPha").value = b.hint.pha || "";
  stBridgeRenderReports();
}

function stBridgeRenderReports() {
  const b = _stBridge;
  const box = $("stbReports");
  box.replaceChildren();
  const sel = { tram: $("stbTram").value, thietBi: $("stbThietBi").value, pha: $("stbPha").value };
  b.reports = sel.thietBi ? SiteTestBridge.bridgeReports(b.data, sel) : [];
  if (!sel.thietBi) {
    box.appendChild(stBridgeEl("p", { className: "stb-empty" }, "Chọn trạm và thiết bị để xem các biên bản có trong DGA."));
  } else if (!b.reports.length) {
    box.appendChild(stBridgeEl("p", { className: "stb-empty" }, "Thiết bị này chưa có số liệu khí hoặc dầu ở pha đã chọn."));
  }
  b.reports.forEach((r, i) => {
    const id = "stbRep" + i;
    const row = stBridgeEl("div", { className: "stb-rep" });
    const cb = stBridgeEl("input", { type: "checkbox", id, value: r.key });
    // Chọn sẵn biên bản mới nhất của từng loại
    cb.checked = b.reports.findIndex((x) => x.kind === r.kind) === i;
    const date = DGA.formatSampleDate(r.sampleDate);
    const label = stBridgeEl("label", { for: id });
    label.appendChild(stBridgeEl("strong", {}, SiteTestBridge.BRIDGE_KINDS[r.kind]));
    label.appendChild(document.createTextNode(
      ` — ngày lấy mẫu ${MbaOilBbtnExport.mobDateVN(date) || date || "?"}` + (r.phases.length ? `, pha ${r.phases.join(", ")}` : ", mẫu chung")
    ));
    row.append(cb, label);
    box.appendChild(row);
  });
  box.querySelectorAll("input[type=checkbox]").forEach((cb) => cb.addEventListener("change", stBridgeUpdateSend));
  stBridgeUpdateSend();
}

function stBridgeSelected() {
  const keys = new Set([...document.querySelectorAll("#stbReports input:checked")].map((cb) => cb.value));
  return _stBridge.reports.filter((r) => keys.has(r.key));
}

function stBridgeUpdateSend() {
  const n = stBridgeSelected().length;
  const btn = $("stbSend");
  btn.disabled = n === 0 || !_stBridge.origin;
  btn.textContent = n > 1 ? `Gửi ${n} biên bản sang SiteTest` : "Gửi sang SiteTest";
  if (!_stBridge.origin) {
    stBridgeStatus(window.opener
      ? "Đang chờ Site Test Report kết nối… Giữ nguyên cửa sổ biên bản hiện trường đang mở."
      : "Cửa sổ này không được mở từ Site Test Report. Mở lại từ nút \"Lấy từ app DGA\" ở Phụ lục để gửi kết quả.", "warn");
  }
}

async function stBridgeTiDocx(exportInput) {
  const url = typeof TIO3_TEMPLATE_URL !== "undefined" ? TIO3_TEMPLATE_URL : "assets/template/template-bbtn-dau-3pha.docx";
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không tải được mẫu BBTN (${url}) — mã lỗi ${res.status}`);
  const Ctor = typeof window.docxtemplater === "function" ? window.docxtemplater : window.docxtemplater.default;
  const doc = new Ctor(new window.PizZip(await res.arrayBuffer()), { paragraphLoop: true, linebreaks: true });
  doc.render(OilBbtn.buildOilBbtnExportData(exportInput.form, exportInput.evaluation));
  const blob = doc.getZip().generate({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const f = exportInput.form;
  const namePart = [f.thietBi, f.ngayLayMau].filter(Boolean).join("_").replace(/[\\/:*?"<>|\s]+/g, "-");
  return { blob, fileName: `BBTN_Dau_3pha${namePart ? "_" + namePart : ""}.docx` };
}

async function stBridgeDocx(built) {
  if (built.exportKind === "dga") return BbtnExport.renderBbtnDocx(built.exportInput);
  if (built.exportKind === "oil-mba") return MbaOilBbtnExport.renderMbaOilBbtnDocx(DGA, built.exportInput);
  return stBridgeTiDocx(built.exportInput);
}

async function stBridgeSend() {
  const b = _stBridge;
  const chosen = stBridgeSelected();
  if (!chosen.length || !b.origin || !window.opener || window.opener.closed) {
    stBridgeStatus("Không còn kết nối với Site Test Report. Mở lại từ nút \"Lấy từ app DGA\" ở Phụ lục.", "bad");
    return;
  }
  if (!window.docxtemplater || !window.PizZip) {
    stBridgeStatus("Thư viện xuất Word chưa tải xong. Thử lại sau vài giây.", "warn");
    return;
  }
  const btn = $("stbSend");
  btn.disabled = true;
  stBridgeStatus("Đang đánh giá và dựng file BBTN…", "");
  try {
    const deps = { DGA, DgaAnalysis, BbtnExport, MbaOilBbtnExport, OilBbtn };
    const ctx = {
      gasStandards: toManufacturerStandardsForLogic(_allStandards), oilStandards: toOilStandardsForLogic(_allStandards),
      measurements: b.data.measurements, oilTests: b.data.oilTests, oltcOilTests: b.data.oltcOilTests,
    };
    const reports = [];
    const buffers = [];
    for (const r of chosen) {
      const built = SiteTestBridge.bridgeBuildReport(deps, r, ctx);
      const { blob, fileName } = await stBridgeDocx(built);
      const bytes = await blob.arrayBuffer();
      buffers.push(bytes);
      reports.push({ ...built.summary, file: { name: fileName, mime: blob.type, size: bytes.byteLength, bytes } });
    }
    window.opener.postMessage({ type: "dga-bridge:result", protocol: SiteTestBridge.BRIDGE_PROTOCOL, reports }, b.origin, buffers);
    stBridgeStatus(`Đã gửi ${reports.length} biên bản. Đang chờ Site Test Report xác nhận…`, "");
  } catch (err) {
    stBridgeStatus("Không gửi được: " + ((err && err.message) || err), "bad");
  } finally {
    stBridgeUpdateSend();
  }
}

function stBridgeOnMessage(event) {
  const b = _stBridge;
  if (!b || !window.opener || event.source !== window.opener || !SiteTestBridge.bridgeOriginAllowed(event.origin)) return;
  const msg = event.data;
  if (msg && msg.type === "sitetest:ack" && msg.protocol === SiteTestBridge.BRIDGE_PROTOCOL && event.origin === b.origin) {
    stBridgeStatus(`Site Test Report đã nhận ${Number(msg.count) || 0} biên bản. Có thể đóng cửa sổ này.`, "ok");
    return;
  }
  const hint = SiteTestBridge.bridgeParseHello(msg);
  if (!hint) return;
  b.origin = event.origin;
  b.hint = hint;
  if (b.data) stBridgeRenderPick();
  stBridgeStatus("Đã kết nối với Site Test Report.", "ok");
  stBridgeUpdateSend();
}

async function stBridgeLoadData() {
  const pick = (r) => (r.status === "fulfilled" && Array.isArray(r.value) ? r.value : []);
  const res = await Promise.allSettled([
    Storage.listMeasurements(), Storage.listOilTests(), Storage.listOltcOilTests(), Storage.listInstrumentOilTests(),
  ]);
  if (res.every((r) => r.status === "rejected")) throw res[0].reason;
  return { measurements: pick(res[0]), oilTests: pick(res[1]), oltcOilTests: pick(res[2]), instrumentOilTests: pick(res[3]) };
}

/** Gọi cuối initApp() (app-core.js). Chỉ chạy khi URL có ?bridge=sitetest; gọi lại nhiều lần không sao. */
async function setupSiteTestBridge() {
  if (!stBridgeRequested() || !window.SiteTestBridge) return;
  if (!_stBridge) {
    _stBridge = { origin: "", hint: { tram: "", thietBi: "", pha: "" }, data: null, reports: [] };
    window.addEventListener("message", stBridgeOnMessage);
    const panel = stBridgeBuildPanel();
    const main = $("mainContent") || document.body;
    main.insertBefore(panel, main.firstChild);
    $("stbTram").addEventListener("change", () => { $("stbThietBi").value = ""; stBridgeRenderPick(); });
    $("stbThietBi").addEventListener("change", stBridgeRenderReports);
    $("stbPha").addEventListener("change", () => { $("stbPha").dataset.touched = "1"; stBridgeRenderReports(); });
    $("stbSend").addEventListener("click", stBridgeSend);
    $("stbClose").addEventListener("click", () => window.close());
  }
  stBridgeStatus("Đang tải danh sách thiết bị…", "");
  try {
    _stBridge.data = await stBridgeLoadData();
    stBridgeRenderPick();
  } catch (err) {
    stBridgeStatus(storageErrorMessage(err), "bad");
    return;
  }
  // Báo cho cửa sổ mở mình biết đã sẵn sàng; tin này KHÔNG chứa dữ liệu nên gửi "*" được.
  // Dữ liệu chỉ gửi tới origin đã chào hỏi hợp lệ (stBridgeOnMessage).
  if (window.opener && !window.opener.closed) {
    window.opener.postMessage({ type: "dga-bridge:ready", protocol: SiteTestBridge.BRIDGE_PROTOCOL }, "*");
  }
  stBridgeUpdateSend();
  $("stBridgePanel").scrollIntoView({ block: "start" });
}
