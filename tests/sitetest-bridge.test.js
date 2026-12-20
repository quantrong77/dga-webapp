// sitetest-bridge.js — phần thuần của cầu nối DGA → Site Test Report. Dữ liệu giả: trạm/thiết bị không có thật.
global.DGA = require("../src/domain/dga-logic.js");
const DGA = global.DGA;
const DgaAnalysis = require("../src/data/io/dga-analysis.js");
const BbtnExport = require("../src/data/io/bbtn-export.js");
const MbaOilBbtnExport = require("../src/data/io/mba-oil-bbtn-export.js");
const OilBbtn = require("../src/data/io/oil-bbtn.js");
const B = require("../src/data/io/sitetest-bridge.js");

const T = DGA.EQUIPMENT_TYPES;
const deps = { DGA, DgaAnalysis, BbtnExport, MbaOilBbtnExport, OilBbtn };

const gas = (h2, ch4, c2h6, c2h4, c2h2, co, co2) => ({ h2, ch4, c2h6, c2h4, c2h2, co, co2 });
const measurements = [
  { id: "m1", tram: "Trạm Thử 1", thiet_bi: "MBA-T1", pha: "", sample_date: "2025-06-01", equipment_type: T.MBA, ...gas(20, 10, 5, 3, 0, 300, 2500) },
  { id: "m2", tram: "Trạm Thử 1", thiet_bi: "MBA-T1", pha: "", sample_date: "2026-06-01", equipment_type: T.MBA, nam_sx: "2010", ...gas(40, 15, 8, 4, 0, 350, 2800) },
  { id: "m3", tram: "Trạm Thử 1", thiet_bi: "TI-X01", pha: "A", sample_date: "2026-05-02", equipment_type: T.TI, ...gas(50, 5, 2, 1, 0, 200, 900) },
  { id: "m4", tram: "Trạm Thử 1", thiet_bi: "TI-X01", pha: "B", sample_date: "2026-05-02", equipment_type: T.TI, ...gas(55, 5, 2, 1, 0, 210, 950) },
  { id: "m5", tram: "Trạm Thử 2", thiet_bi: "MBA-T1", pha: "", sample_date: "2026-01-10", equipment_type: T.MBA, ...gas(10, 2, 1, 1, 0, 100, 800) },
];
const oilMain = {
  tram: "Trạm Thử 1", thiet_bi: "MBA-T1", sample_date: "2026-06-01", voltage_class: "220", oil_state: "inservice",
  oil_sample_point: "chung", phase: "", bdv_kv: 70, tgd_90c_percent: 0.05, moisture_ppm: 9,
  device_info: JSON.stringify({ hang_sx: "Hãng Giả", so_che_tao: "SN-0001" }),
};
const oltc = (phase, bdv) => ({
  tram: "Trạm Thử 1", thiet_bi: "MBA-T1", sample_date: "2026-06-01", voltage_class: "220", oil_state: "inservice",
  oltc_sample_point: "pharieng", phase, bdv_kv: bdv, tgd_90c_percent: 0.2, moisture_ppm: 12,
});
const ti = (phase, bdv, moisture) => ({
  tram: "Trạm Thử 1", thiet_bi: "TI-X01", phase, equipment_type: T.TI, manufacturer: "", um_kv: 245, sample_date: "2026-05-02",
  bdv_kv: bdv, moisture_ppm: moisture, tgd_90c_percent: null, tgd_20c_percent: null, bbtn_group_id: "g-1",
  bbtn_info: JSON.stringify({ hang_sx: "Hãng Giả" }),
});
const data = {
  measurements,
  oilTests: [oilMain],
  oltcOilTests: [oltc("A", 65), oltc("B", 62), oltc("C", 30)],
  instrumentOilTests: [ti("A", 70, 8), ti("B", 72, 9), ti("C", 71, 7)],
};
const ctx = { gasStandards: [], oilStandards: [], ...data };

describe("Nguồn được phép mở cầu nối", () => {
  test.each([
    ["https://quantrong77.github.io", true],
    ["https://sitetest.ptc3.workers.dev", true],
    ["http://localhost:8080", true],
    ["http://127.0.0.1:5173", true],
    ["http://localhost", true],
    ["https://evil.example", false],
    ["https://quantrong77.github.io.evil.example", false],
    ["http://localhost.evil.example", false],
    ["null", false],
    ["", false],
  ])("%s → %s", (origin, expected) => {
    // Act / Assert
    expect(B.bridgeOriginAllowed(origin)).toBe(expected);
  });
});

describe("Tin chào hỏi từ SiteTest", () => {
  test("hợp lệ: làm sạch gợi ý chọn sẵn", () => {
    // Arrange
    const msg = { type: "sitetest:hello", protocol: B.BRIDGE_PROTOCOL, hint: { tram: "  Trạm Thử 1 ", thietBi: "MBA-T1", pha: "b" } };
    // Act
    const hint = B.bridgeParseHello(msg);
    // Assert
    expect(hint).toEqual({ tram: "Trạm Thử 1", thietBi: "MBA-T1", pha: "B" });
  });

  test.each([
    [null],
    ["chuỗi"],
    [{ type: "sitetest:hello", protocol: "khác/9" }],
    [{ type: "khác", protocol: B.BRIDGE_PROTOCOL }],
  ])("không hợp lệ: %p", (msg) => {
    expect(B.bridgeParseHello(msg)).toBeNull();
  });

  test("gợi ý sai kiểu bị bỏ, pha lạ thành rỗng", () => {
    const hint = B.bridgeParseHello({ type: "sitetest:hello", protocol: B.BRIDGE_PROTOCOL, hint: { tram: 5, thietBi: {}, pha: "X" } });
    expect(hint).toEqual({ tram: "", thietBi: "", pha: "" });
  });
});

describe("Danh mục Trạm → Thiết bị", () => {
  test("gom 4 bảng, thiết bị trùng tên ở 2 trạm tách riêng", () => {
    // Act
    const cat = B.bridgeCatalog(data);
    // Assert
    expect(cat.map((s) => s.tram)).toEqual(["Trạm Thử 1", "Trạm Thử 2"]);
    const s1 = cat[0].devices;
    expect(s1.map((d) => d.thietBi)).toEqual(["MBA-T1", "TI-X01"]);
    expect(s1[0]).toEqual({ thietBi: "MBA-T1", phases: ["A", "B", "C"], kinds: ["dga", "oil-mba"] });
    expect(s1[1]).toEqual({ thietBi: "TI-X01", phases: ["A", "B", "C"], kinds: ["dga", "oil-ti"] });
    expect(cat[1].devices).toEqual([{ thietBi: "MBA-T1", phases: [], kinds: ["dga"] }]);
  });
});

describe("Danh sách biên bản của 1 thiết bị", () => {
  test("MBA: DGA từng lần + 1 biên bản dầu gộp thùng chính và OLTC cùng ngày", () => {
    // Act
    const reports = B.bridgeReports(data, { tram: "Trạm Thử 1", thietBi: "MBA-T1", pha: "" });
    // Assert
    expect(reports.map((r) => [r.kind, r.sampleDate])).toEqual([
      ["dga", "2026-06-01"], ["oil-mba", "2026-06-01"], ["dga", "2025-06-01"],
    ]);
    expect(reports[1].records.main).toHaveLength(1);
    expect(reports[1].records.oltc.map((r) => r.phase)).toEqual(["A", "B", "C"]);
  });

  test("lọc pha: giữ mẫu chung và đúng pha", () => {
    const reports = B.bridgeReports(data, { tram: "Trạm Thử 1", thietBi: "TI-X01", pha: "A" });
    expect(reports.map((r) => [r.kind, r.phases])).toEqual([["dga", ["A"]], ["oil-ti", ["A", "B", "C"]]]);
  });

  test("không ghi trạm: vẫn tìm theo thiết bị ở mọi trạm", () => {
    const reports = B.bridgeReports(data, { tram: "", thietBi: "mba-t1", pha: "" });
    expect(reports.filter((r) => r.kind === "dga")).toHaveLength(3);
  });
});

describe("Đánh giá biên bản bằng đúng hàm của DGA", () => {
  const reports = B.bridgeReports(data, { tram: "Trạm Thử 1", thietBi: "MBA-T1", pha: "" });

  test("DGA: trùng kết quả analyzeGasMeasurement + kết luận BBTN, có tốc độ so với lần trước", () => {
    // Arrange
    const report = reports.find((r) => r.kind === "dga" && r.sampleDate === "2026-06-01");
    const expected = DgaAnalysis.analyzeGasMeasurement(DGA, { measurement: measurements[1], standards: [], history: measurements });
    // Act
    const out = B.bridgeBuildReport(deps, report, ctx);
    // Assert
    expect(out.exportKind).toBe("dga");
    expect(out.summary.overall).toBe(expected.overall);
    expect(out.summary.conclusion).toBe(BbtnExport.buildBbtnExportData(expected).ket_luan);
    expect(out.summary.priorDate).toBe("2025-06-01");
    expect(out.summary.sections[0].rows.map((r) => r.item)).toEqual(expected.evalRows.map((r) => r.gas));
    expect(out.summary.sections[0].rows.find((r) => r.item === "H2").rate).toMatch(/%\/tháng$/);
    expect(out.summary.recommendations.length).toBeGreaterThan(0);
    expect(() => JSON.stringify(out.summary)).not.toThrow();
  });

  test("Dầu MBA: bảng giống hệt dữ liệu điền BBTN, OLTC pha C không đạt", () => {
    // Arrange
    const report = reports.find((r) => r.kind === "oil-mba");
    // Act
    const out = B.bridgeBuildReport(deps, report, ctx);
    const docData = MbaOilBbtnExport.buildMbaOilBbtnExportData(DGA, out.exportInput);
    // Assert
    expect(out.summary.conclusion).toBe(docData.ket_luan);
    expect(out.summary.sections.map((s) => s.title)).toEqual([
      "Dầu thùng chính", "Dầu OLTC — OLTC pha A", "Dầu OLTC — OLTC pha B", "Dầu OLTC — OLTC pha C",
    ]);
    expect(out.summary.sections[0].rows[0]).toMatchObject({ item: "Điện áp chọc thủng", unit: "kV", value: "70" });
    expect(out.summary.overall).toBe("Không đạt");
    expect(out.exportInput.info).toMatchObject({
      tram: "Trạm Thử 1", thietBi: "MBA-T1", ngayLayMau: "2026-06-01", hangSx: "Hãng Giả", soCheTao: "SN-0001",
      namSx: "2010", lyDo: "Định kỳ", viTriLayMau: "Van thùng chính, van OLTC pha A,B,C MBA-T1",
    });
  });

  test("Dầu TI/TU: đánh giá như tab 3 pha, mỗi pha 1 dòng", () => {
    // Arrange
    const report = B.bridgeReports(data, { tram: "Trạm Thử 1", thietBi: "TI-X01", pha: "" }).find((r) => r.kind === "oil-ti");
    const form = OilBbtn.oilBbtnFormFromRecords(report.records.instrument);
    const expected = OilBbtn.evaluateOilBbtn(DGA, { equipmentType: form.equipmentType, manufacturer: form.manufacturer, standards: [], umKv: form.uDm, phases: form.phases });
    // Act
    const out = B.bridgeBuildReport(deps, report, ctx);
    // Assert
    expect(out.summary.overall).toBe(expected.overall);
    expect(out.summary.sections[0].rows.map((r) => r.item)).toEqual([
      "Điện áp chọc thủng pha A", "Điện áp chọc thủng pha B", "Điện áp chọc thủng pha C",
      "Độ ẩm dầu pha A", "Độ ẩm dầu pha B", "Độ ẩm dầu pha C",
    ]);
    expect(out.exportInput.form.ketLuan).toBe(out.summary.conclusion);
  });

  test("loại lạ: báo lỗi", () => {
    expect(() => B.bridgeBuildReport(deps, { kind: "x", phases: [], records: {} }, ctx)).toThrow(/không hỗ trợ/);
  });
});
