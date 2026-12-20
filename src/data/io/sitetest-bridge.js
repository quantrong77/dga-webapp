/* sitetest-bridge.js — Phần THUẦN của cầu nối DGA → Site Test Report (không chạm DOM, không gọi Storage).
   Site Test Report mở DGA ở cửa sổ riêng với ?bridge=sitetest; người dùng đăng nhập DGA như thường, chọn
   Trạm/Thiết bị/Pha và biên bản rồi bấm "Gửi sang SiteTest". DGA tự đánh giá (đúng các hàm đang dùng ở các
   tab) và gửi kết quả + file BBTN .docx qua postMessage. Phần giao diện và postMessage nằm ở
   src/presentation/tabs/ui-sitetest-bridge.js.

   Giao thức (BRIDGE_PROTOCOL):
     DGA → opener   { type: "dga-bridge:ready", protocol }          gửi targetOrigin "*" nhưng KHÔNG chứa dữ liệu
     opener → DGA   { type: "sitetest:hello", protocol, hint }       hint = { tram, thietBi, pha } để chọn sẵn
     DGA → opener   { type: "dga-bridge:result", protocol, reports } chỉ gửi tới origin đã chào hỏi hợp lệ
     opener → DGA   { type: "sitetest:ack", protocol, count }
   Hai bên đều kiểm tra event.origin VÀ event.source (DGA và SiteTest cùng origin quantrong77.github.io). */

const BRIDGE_PROTOCOL = "sitetest-dga/1";

// Nơi được phép mở DGA làm cầu nối. localhost/127.0.0.1 mọi cổng để thử nghiệm.
const BRIDGE_ALLOWED_ORIGINS = ["https://quantrong77.github.io", "https://sitetest.ptc3.workers.dev"];
const BRIDGE_LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

const BRIDGE_KINDS = {
  dga: "Khí hòa tan (DGA)",
  "oil-mba": "Lý-hóa dầu MBA/Kháng (thùng chính + OLTC)",
  "oil-ti": "Dầu TI/TU (3 pha)",
};

function bridgeOriginAllowed(origin) {
  const o = String(origin || "");
  return BRIDGE_ALLOWED_ORIGINS.includes(o) || BRIDGE_LOCAL_ORIGIN_RE.test(o);
}

function bridgeNorm(s) {
  return String(s === null || s === undefined ? "" : s).trim().toLowerCase();
}

function bridgeDate(v) {
  return String(v || "").slice(0, 10);
}

/** Pha ở dạng chuẩn: "A" | "B" | "C" | "" (chung / không ghi pha). */
function bridgePhase(v) {
  const p = String(v || "").trim().toUpperCase();
  return p === "A" || p === "B" || p === "C" ? p : "";
}

/** Kiểm tra tin "sitetest:hello"; trả về hint đã làm sạch hoặc null nếu tin không hợp lệ. */
function bridgeParseHello(msg) {
  if (!msg || typeof msg !== "object" || msg.type !== "sitetest:hello" || msg.protocol !== BRIDGE_PROTOCOL) return null;
  const h = msg.hint && typeof msg.hint === "object" ? msg.hint : {};
  const text = (v) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
  return { tram: text(h.tram), thietBi: text(h.thietBi), pha: bridgePhase(h.pha) };
}

/** Gom 4 bảng dữ liệu → danh mục Trạm → Thiết bị (kèm các pha và loại dữ liệu có sẵn). */
function bridgeCatalog(data) {
  const stations = new Map();
  const add = (rec, kind) => {
    const tram = String(rec.tram || "").trim();
    const thietBi = String(rec.thiet_bi || "").trim();
    if (!thietBi) return;
    const sKey = bridgeNorm(tram);
    if (!stations.has(sKey)) stations.set(sKey, { tram, devices: new Map() });
    const devices = stations.get(sKey).devices;
    const dKey = bridgeNorm(thietBi);
    if (!devices.has(dKey)) devices.set(dKey, { thietBi, phases: new Set(), kinds: new Set() });
    const d = devices.get(dKey);
    const ph = bridgePhase(kind === "dga" ? rec.pha : rec.phase);
    if (ph) d.phases.add(ph);
    d.kinds.add(kind);
  };
  (data.measurements || []).forEach((r) => add(r, "dga"));
  (data.oilTests || []).forEach((r) => add(r, "oil-mba"));
  (data.oltcOilTests || []).forEach((r) => add(r, "oil-mba"));
  (data.instrumentOilTests || []).forEach((r) => add(r, "oil-ti"));
  const byName = (a, b) => a.localeCompare(b, "vi");
  return [...stations.values()]
    .map((s) => ({
      tram: s.tram,
      devices: [...s.devices.values()]
        .map((d) => ({ thietBi: d.thietBi, phases: [...d.phases].sort(), kinds: [...d.kinds].sort() }))
        .sort((a, b) => byName(a.thietBi, b.thietBi)),
    }))
    .sort((a, b) => byName(a.tram, b.tram));
}

/** Các biên bản xuất được cho 1 thiết bị. pha "" = mọi pha; pha A/B/C = biên bản có pha đó hoặc mẫu chung. */
function bridgeReports(data, sel) {
  const tram = bridgeNorm(sel && sel.tram);
  const thietBi = bridgeNorm(sel && sel.thietBi);
  const pha = bridgePhase(sel && sel.pha);
  const mine = (r) => bridgeNorm(r.thiet_bi) === thietBi && (!tram || bridgeNorm(r.tram) === tram);
  const phaseOk = (p) => !pha || !bridgePhase(p) || bridgePhase(p) === pha;
  const out = [];

  (data.measurements || []).filter((r) => mine(r) && phaseOk(r.pha)).forEach((r) => {
    out.push({
      key: "dga|" + (r.id || [r.tram, r.thiet_bi, r.pha, r.sample_date].join("|")),
      kind: "dga", tram: r.tram || "", thietBi: r.thiet_bi || "", sampleDate: bridgeDate(r.sample_date),
      phases: bridgePhase(r.pha) ? [bridgePhase(r.pha)] : [], records: { measurement: r },
    });
  });

  const oilGroups = new Map();
  const oilGroup = (r) => {
    const k = bridgeDate(r.sample_date);
    if (!oilGroups.has(k)) oilGroups.set(k, { main: [], oltc: [] });
    return oilGroups.get(k);
  };
  (data.oilTests || []).filter(mine).forEach((r) => oilGroup(r).main.push(r));
  (data.oltcOilTests || []).filter(mine).forEach((r) => oilGroup(r).oltc.push(r));
  oilGroups.forEach((g, date) => {
    const all = g.main.concat(g.oltc);
    if (!all.some((r) => phaseOk(r.phase))) return;
    const byPhase = (a, b) => bridgePhase(a.phase).localeCompare(bridgePhase(b.phase));
    out.push({
      key: "oil-mba|" + bridgeNorm(all[0].tram) + "|" + bridgeNorm(all[0].thiet_bi) + "|" + date,
      kind: "oil-mba", tram: all[0].tram || "", thietBi: all[0].thiet_bi || "", sampleDate: date,
      phases: [...new Set(all.map((r) => bridgePhase(r.phase)).filter(Boolean))].sort(),
      records: { main: g.main.slice().sort(byPhase), oltc: g.oltc.slice().sort(byPhase) },
    });
  });

  const tiGroups = new Map();
  (data.instrumentOilTests || []).filter(mine).forEach((r) => {
    const k = r.bbtn_group_id || "ngay|" + bridgeDate(r.sample_date);
    if (!tiGroups.has(k)) tiGroups.set(k, []);
    tiGroups.get(k).push(r);
  });
  tiGroups.forEach((recs, k) => {
    if (!recs.some((r) => phaseOk(r.phase))) return;
    out.push({
      key: "oil-ti|" + k, kind: "oil-ti", tram: recs[0].tram || "", thietBi: recs[0].thiet_bi || "",
      sampleDate: bridgeDate(recs[0].sample_date),
      phases: [...new Set(recs.map((r) => bridgePhase(r.phase)).filter(Boolean))].sort(),
      records: { instrument: recs },
    });
  });

  const order = { dga: 0, "oil-mba": 1, "oil-ti": 2 };
  return out.sort((a, b) => b.sampleDate.localeCompare(a.sampleDate) || order[a.kind] - order[b.kind] ||
    a.phases.join().localeCompare(b.phases.join()));
}

function bridgeParseJson(v) {
  if (!v) return {};
  if (typeof v === "object") return v;
  try { return JSON.parse(v) || {}; } catch (e) { return {}; }
}

/** Thông số thiết bị cho BBTN dầu MBA: device_info đã lưu kèm bản ghi dầu → lần đo DGA mới nhất cùng thiết bị. */
function bridgeMbaOilInfo(report, measurements) {
  const recs = report.records.main.concat(report.records.oltc);
  const dev = recs.map((r) => bridgeParseJson(r.device_info)).find((o) => Object.keys(o).length) || {};
  const m = (measurements || [])
    .filter((x) => bridgeNorm(x.thiet_bi) === bridgeNorm(report.thietBi) && bridgeNorm(x.tram) === bridgeNorm(report.tram))
    .sort((a, b) => String(b.sample_date || "").localeCompare(String(a.sample_date || "")))
    .find((x) => x.nam_sx || x.so_che_tao || x.dien_ap_dm || x.loai_dau || x.nam_van_hanh) || {};
  const pick = (a, b) => (a !== undefined && a !== null && String(a).trim() !== "" ? String(a) : b ? String(b) : "");
  const where = [];
  if (report.records.main.length) where.push("van thùng chính");
  if (report.records.oltc.length) {
    const ph = report.records.oltc.map((r) => bridgePhase(r.phase)).filter(Boolean);
    where.push(ph.length ? `van OLTC pha ${ph.join(",")}` : "van OLTC");
  }
  const first = recs[0] || {};
  return {
    tram: report.tram, thietBi: report.thietBi, ngayLayMau: report.sampleDate, ghiChu: first.ghi_chu || "",
    viTriLayMau: where.length ? `${where.join(", ").replace(/^./, (c) => c.toUpperCase())} ${report.thietBi}`.trim() : "",
    hangSx: pick(dev.hang_sx, first.manufacturer), namSx: pick(dev.nam_sx, m.nam_sx),
    dienApDm: pick(dev.dien_ap_dm, m.dien_ap_dm), congSuat: pick(dev.cong_suat),
    soCheTao: pick(dev.so_che_tao, m.so_che_tao), namVanHanh: pick(dev.nam_van_hanh, m.nam_van_hanh),
    loaiDau: pick(dev.loai_dau, m.loai_dau), lyDo: first.oil_state === "new" ? "Sau lắp đặt" : "Định kỳ",
    nhietDo: "", doAm: "", ketLuan: "",
  };
}

function bridgeVerdictWorst(list) {
  const order = ["Không đạt", "Cảnh báo", "Chưa có tiêu chuẩn nhà sản xuất", "Đạt"];
  for (const v of order) if (list.includes(v)) return v;
  return list.length ? list[0] : "";
}

/**
 * Đánh giá 1 biên bản bằng đúng các hàm DGA đang dùng ở tab tương ứng.
 * deps: { DGA, DgaAnalysis, BbtnExport, MbaOilBbtnExport, OilBbtn }
 * ctx:  { gasStandards, oilStandards, measurements, oilTests, oltcOilTests }
 * Trả về { summary (gửi cho SiteTest), exportKind, exportInput (để dựng .docx) }.
 */
function bridgeBuildReport(deps, report, ctx) {
  const { DGA } = deps;
  const base = {
    protocol: BRIDGE_PROTOCOL, key: report.key, kind: report.kind, kindLabel: BRIDGE_KINDS[report.kind],
    tram: report.tram, thietBi: report.thietBi, sampleDate: report.sampleDate, phases: report.phases.slice(),
  };

  if (report.kind === "dga") {
    const m = report.records.measurement;
    const analysis = deps.DgaAnalysis.analyzeGasMeasurement(DGA, {
      measurement: m, standards: ctx.gasStandards || [], history: ctx.measurements || [],
    });
    const data = deps.BbtnExport.buildBbtnExportData(analysis);
    const rateByGas = {};
    (analysis.rateRows || []).forEach((r) => { rateByGas[r.gas] = r; });
    return {
      summary: {
        ...base,
        standard: (analysis.standard && analysis.standard.sourceLabel) || "",
        overall: analysis.overall,
        status: analysis.overallStatus ? analysis.overallStatus.label || "" : "",
        diagnosis: analysis.diagnosis || "",
        duval: analysis.duval ? `${analysis.duval.zone} – ${analysis.duval.label}` : "",
        tcg: Number.isFinite(analysis.tcg) ? Number(analysis.tcg.toFixed(1)) : null,
        priorDate: analysis.prior ? bridgeDate(analysis.prior.sample_date) : "",
        conclusion: data.ket_luan,
        sections: [{
          title: "Khí hòa tan trong dầu" + (report.phases.length ? " pha " + report.phases.join(",") : ""),
          rows: (analysis.evalRows || []).map((r) => ({
            item: r.gas, unit: "ppm", value: r.isKph ? "KPH" : r.value,
            limit: r.limit === null || r.limit === undefined ? "" : "< " + r.limit,
            rate: rateByGas[r.gas] && rateByGas[r.gas].ratePerMonth !== null && rateByGas[r.gas].ratePerMonth !== undefined
              ? rateByGas[r.gas].ratePerMonth + "%/tháng" : "",
            verdict: r.verdict,
          })),
        }],
        recommendations: (analysis.recs || []).map((x) => (typeof x === "string" ? x : x && (x.text || x.label) || "")).filter(Boolean),
      },
      exportKind: "dga",
      exportInput: analysis,
    };
  }

  if (report.kind === "oil-mba") {
    const stds = ctx.oilStandards || [];
    const main = report.records.main.map((rec) => {
      const col = bridgePhase(rec.phase);
      return {
        title: col ? "Pha " + col : "", label: col ? "thùng chính pha " + col : "thùng chính", record: rec,
        qd: DGA.evaluateOilRecord(rec, stds, ctx.oilTests || []), iec: DGA.evaluateIec60422OilRecord(rec, ctx.oilTests || []),
      };
    });
    const oltc = report.records.oltc.map((rec) => {
      const col = bridgePhase(rec.phase);
      return {
        title: col ? "OLTC pha " + col : "", label: col ? "OLTC pha " + col : "OLTC", record: rec,
        qd: DGA.evaluateOltcRecord(rec, stds, ctx.oltcOilTests || []),
      };
    });
    const vcRec = report.records.oltc[0] || report.records.main[0] || {};
    const input = {
      info: bridgeMbaOilInfo(report, ctx.measurements), main, oltc,
      oltcVoltageLabel: vcRec.voltage_class ? DGA.oilVoltageClassName(vcRec.voltage_class) : "",
    };
    const data = deps.MbaOilBbtnExport.buildMbaOilBbtnExportData(DGA, input);
    const toRows = (s) => s.rows.map((r) => ({ item: r.ten, unit: r.don_vi, value: r.ket_qua, limit: r.tieu_chuan, verdict: r.danh_gia }));
    const sections = data.chinh.map((s) => ({ title: "Dầu thùng chính" + (s.tieu_de ? " — " + s.tieu_de : ""), rows: toRows(s) }))
      .concat(data.oltc.map((s) => ({ title: "Dầu OLTC" + (s.tieu_de ? " — " + s.tieu_de : ""), rows: toRows(s) })));
    return {
      summary: {
        ...base, overall: bridgeVerdictWorst(data.hang_muc.map((h) => h.dg)), conclusion: data.ket_luan, sections,
        device: { hangSx: input.info.hangSx, soCheTao: input.info.soCheTao, loaiDau: input.info.loaiDau },
      },
      exportKind: "oil-mba",
      exportInput: input,
    };
  }

  if (report.kind === "oil-ti") {
    const OilBbtn = deps.OilBbtn;
    const form = OilBbtn.oilBbtnFormFromRecords(report.records.instrument);
    const evaluation = OilBbtn.evaluateOilBbtn(DGA, {
      equipmentType: form.equipmentType, manufacturer: form.manufacturer,
      standards: ctx.oilStandards || [], umKv: form.uDm, phases: form.phases,
    });
    const conclusion = form.ketLuan || OilBbtn.buildOilBbtnConclusion(evaluation, form.phases, form.manufacturer);
    const rows = [];
    OilBbtn.ITEMS.filter((k) => evaluation.items[k]).forEach((k) => {
      const item = evaluation.items[k];
      const { name, unit } = OilBbtn.ITEM_LABELS[k];
      OilBbtn.PHASES.forEach((ph) => {
        const v = (form.phases[ph] || {})[k];
        if (v === null || v === undefined || v === "") return;
        rows.push({ item: name + " pha " + ph, unit, value: v, limit: item.limit || "", verdict: item.verdicts[ph] || "" });
      });
    });
    return {
      summary: { ...base, overall: evaluation.overall, conclusion, sections: [{ title: "Dầu cách điện TI/TU", rows }] },
      exportKind: "oil-ti",
      exportInput: { form: { ...form, ketLuan: conclusion }, evaluation },
    };
  }
  throw new Error("Loại biên bản không hỗ trợ: " + report.kind);
}

const SiteTestBridge = {
  BRIDGE_PROTOCOL, BRIDGE_ALLOWED_ORIGINS, BRIDGE_KINDS,
  bridgeOriginAllowed, bridgeParseHello, bridgePhase, bridgeCatalog, bridgeReports, bridgeMbaOilInfo, bridgeBuildReport,
};
if (typeof window !== "undefined") window.SiteTestBridge = SiteTestBridge;
if (typeof module !== "undefined" && module.exports) module.exports = SiteTestBridge;
