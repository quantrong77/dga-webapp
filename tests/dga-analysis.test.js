// dga-analysis.js — hàm thuần tách từ onAnalyze() (ui-dga.js). Test đối chiếu: chạy lại ĐÚNG trình tự tính cũ
// (chép nguyên văn từ onAnalyze() trước khi tách, bước 1 → 5bis) và so với analyzeGasMeasurement() trên nhiều bộ số
// liệu giả — kết quả phải giống hệt. Tên trạm / thiết bị là giả.
const DGA = require("../src/domain/dga-logic.js");
const A = require("../src/data/io/dga-analysis.js");

const T = DGA.EQUIPMENT_TYPES;

// Trình tự cũ của onAnalyze() (trước khi tách) — giữ nguyên để làm chuẩn so sánh
function legacyAnalyze(measurement, gases, kphGases, n2, o2, bang63VoltageClass, bang63Applicable, standards, all) {
  const recordGases = (rec) => ({
    H2: rec.H2 ?? rec.h2, CH4: rec.CH4 ?? rec.ch4, C2H6: rec.C2H6 ?? rec.c2h6,
    C2H4: rec.C2H4 ?? rec.c2h4, C2H2: rec.C2H2 ?? rec.c2h2, CO: rec.CO ?? rec.co, CO2: rec.CO2 ?? rec.co2,
  });
  const mbaSubtype = measurement.equipment_type === T.MBA ? measurement.mba_subtype : null;
  const logicMeasurement = { equipmentType: measurement.equipment_type, manufacturer: measurement.manufacturer, mbaSubtype };
  const standard = DGA.resolveStandard(logicMeasurement, standards);
  const tcg = DGA.computeTCG(gases);
  const evalRows = DGA.evaluateAbsolute(gases, standard.limits, kphGases);
  const overall = DGA.overallVerdict(evalRows);
  const exceedCount = DGA.countExceedTypical(gases, measurement.equipment_type, logicMeasurement);
  const ratios = DGA.computeRatios(gases);
  const diagnosis = DGA.diagnoseGasFault(gases, measurement.equipment_type, standard.pdThreshold, kphGases);
  const bushingCodes = measurement.equipment_type === T.BUSHING ? DGA.diagnoseBushingRatios(ratios) : [];
  let applicability = DGA.ratioApplicability(exceedCount);
  if (Object.keys(kphGases).length > 0 && exceedCount === 0) {
    applicability = "Không có hiệu lực — các khí đều dưới ngưỡng phát hiện (KPH) hoặc trong khoảng điển hình (Điều 54 QĐ1901 & IEC 60599)";
  }
  const duval = DGA.diagnoseDuval1(gases, kphGases);
  const condemningRows = DGA.evaluateCondemning(gases, standard.condemning);
  const additionalRatios = DGA.diagnoseAdditionalRatios(gases, n2, o2);
  const bang63Percent = DGA.computeTotalDissolvedGasPercent(gases, n2, o2);
  const bang63 = DGA.evaluateBang63(bang63Percent, bang63VoltageClass, bang63Applicable);
  bang63.value = bang63Percent;
  const prior = all
    .filter((r) => r.tram === measurement.tram && r.thiet_bi === measurement.thiet_bi && r.pha === measurement.pha)
    .filter((r) => new Date(r.sample_date) < new Date(measurement.sample_date))
    .sort((a, b) => new Date(b.sample_date) - new Date(a.sample_date))[0];
  let rateRows = null;
  let priorDiagnosis = null;
  let tcgRate = null;
  if (prior) {
    const priorGases = recordGases(prior);
    const deltaDays = Math.round((new Date(measurement.sample_date) - new Date(prior.sample_date)) / 86400000);
    rateRows = DGA.computeRateOfChange(priorGases, gases, deltaDays, standard.rate, measurement.equipment_type, kphGases);
    const priorKph = {};
    for (const g of DGA.GASES) if (priorGases[g] === 0) priorKph[g] = true;
    priorDiagnosis = DGA.diagnoseGasFault(priorGases, measurement.equipment_type, standard.pdThreshold, priorKph);
    tcgRate = DGA.computeTcgRateOfChange(DGA.computeTCG(priorGases), tcg, deltaDays);
  }
  const recs = DGA.buildRecommendations({ overallOk: overall === "Đạt", exceedCount, diagnosis, duval, rateRows, condemningRows, additionalRatios, bang63, equipmentType: measurement.equipment_type, bushingCodes, gases });
  const overallStatus = DGA.computeOverallStatus({ overallOk: overall === "Đạt", exceedCount, diagnosis, priorDiagnosis, rateRows, condemningRows });
  return { tcg, evalRows, overall, diagnosis, bushingCodes, standard, ratios, applicability, duval, rateRows, tcgRate, prior: prior || null, recs, condemningRows, overallStatus, additionalRatios, bang63 };
}

const base = { tram: "Trạm Thử", thiet_bi: "T1", pha: "", lan_do: 1 };
const rec = (o) => ({ ...base, equipment_type: T.MBA, mba_subtype: DGA.MBA_SUBTYPES.NO_OLTC, manufacturer: null, ...o });
const g = (h2, ch4, c2h6, c2h4, c2h2, co, co2) => ({ H2: h2, CH4: ch4, C2H6: c2h6, C2H4: c2h4, C2H2: c2h2, CO: co, CO2: co2 });
const lower = (gases) => Object.fromEntries(Object.entries(gases).map(([k, v]) => [k.toLowerCase(), v]));

// Lịch sử: lưu khóa chữ thường như Storage.listMeasurements()
const HISTORY = [
  { ...base, pha: "", sample_date: "2025-01-10", ...lower(g(20, 10, 5, 3, 0, 300, 2500)) },
  { ...base, pha: "", sample_date: "2025-07-10", ...lower(g(40, 25, 8, 12, 0, 420, 3100)) },
  { ...base, pha: "A", thiet_bi: "TI-1", sample_date: "2025-06-01", ...lower(g(100, 5, 2, 1, 0, 50, 400)) },
  { ...base, pha: "", thiet_bi: "T2", sample_date: "2025-06-01", ...lower(g(5, 5, 5, 5, 5, 5, 5)) },
];
const NSX = [{
  manufacturer: "Hãng Giả", equipmentType: T.MBA, source: "NSX",
  limits: { H2: 50, CH4: 40, C2H6: 30, C2H4: 30, C2H2: 1, CO: 500, CO2: 4000 },
  rate: { H2: [10, 20], CH4: [10, 20], C2H6: [10, 20], C2H4: [10, 20], C2H2: [0, 1], CO: [10, 20], CO2: [10, 20] },
  condemning: { H2: 500, C2H2: 10 },
}];

const CASES = [
  ["MBA bình thường, có lần trước", rec({ sample_date: "2026-01-10" }), g(45, 30, 10, 15, 0, 450, 3300), {}, null, null, "110-220", false, [], HISTORY],
  ["MBA hồ quang, có C2H2 cao, CPC thông dầu", rec({ sample_date: "2026-01-10", mba_subtype: DGA.MBA_SUBTYPES.COMM_OLTC }), g(300, 120, 30, 200, 80, 600, 4000), {}, null, null, "110-220", false, [], HISTORY],
  ["MBA không có lần trước", rec({ thiet_bi: "T9", sample_date: "2026-01-10" }), g(10, 5, 3, 2, 0, 200, 1500), {}, null, null, "110-220", false, [], HISTORY],
  ["MBA có KPH", rec({ sample_date: "2026-01-10" }), g(0, 0, 3, 2, 0, 200, 1500), { H2: true, CH4: true, C2H2: true }, null, null, "110-220", false, [], HISTORY],
  ["MBA có N2, O2, Bảng 63 áp dụng 500 kV", rec({ sample_date: "2026-01-10" }), g(45, 30, 10, 15, 0, 450, 3300), {}, 50000, 20000, "500", true, [], HISTORY],
  ["MBA theo tiêu chuẩn NSX (có ngưỡng loại bỏ)", rec({ sample_date: "2026-01-10", manufacturer: "Hãng Giả" }), g(600, 60, 20, 40, 12, 450, 3300), {}, null, null, "110-220", false, NSX, HISTORY],
  ["TI pha A, có lần trước", rec({ equipment_type: T.TI, mba_subtype: null, thiet_bi: "TI-1", pha: "A", sample_date: "2026-02-01" }), g(400, 20, 3, 1, 0, 80, 500), {}, null, null, "110-220", false, [], HISTORY],
  ["Sứ xuyên", rec({ equipment_type: T.BUSHING, mba_subtype: null, thiet_bi: "Sứ HV", sample_date: "2026-02-01" }), g(500, 40, 20, 5, 1, 300, 2000), {}, null, null, "110-220", false, [], HISTORY],
  ["Lịch sử rỗng", rec({ sample_date: "2026-01-10" }), g(45, 30, 10, 15, 0, 450, 3300), {}, null, null, "110-220", false, [], []],
];

describe("analyzeGasMeasurement — giống hệt trình tự cũ của onAnalyze()", () => {
  test.each(CASES)("%s", (_name, m, gases, kph, n2, o2, vc, applicable, stds, all) => {
    const measurement = { ...m, n2, o2, bang63_voltage_class: vc, bang63_applicable: applicable, ...gases };
    const expected = legacyAnalyze(measurement, gases, kph, n2, o2, vc, applicable, stds, all);
    const got = A.analyzeGasMeasurement(DGA, {
      measurement, gases, kphGases: kph, n2, o2, bang63VoltageClass: vc, bang63Applicable: applicable, standards: stds, history: all,
    });
    Object.keys(expected).forEach((k) => expect([k, got[k]]).toEqual([k, expected[k]]));
  });
});

describe("analyzeGasMeasurement — bản ghi đã lưu (khóa chữ thường, KPH lưu = 0)", () => {
  test("đọc khí khóa thường, khí = 0 coi là KPH, N2/O2 + Bảng 63 lấy từ bản ghi", () => {
    // Arrange
    const saved = { ...rec({ sample_date: "2026-01-10" }), ...lower(g(0, 30, 10, 15, 0, 450, 3300)), n2: 50000, o2: 20000, bang63_voltage_class: "500", bang63_applicable: true };
    // Act
    const got = A.analyzeGasMeasurement(DGA, { measurement: saved, standards: [], history: HISTORY });
    const expected = legacyAnalyze(saved, g(0, 30, 10, 15, 0, 450, 3300), { H2: true, C2H2: true }, 50000, 20000, "500", true, [], HISTORY);
    // Assert
    expect(got.kphGases).toEqual({ H2: true, C2H2: true });
    expect(got.evalRows).toEqual(expected.evalRows);
    expect(got.rateRows).toEqual(expected.rateRows);
    expect(got.bang63).toEqual(expected.bang63);
    expect(got.overallStatus).toEqual(expected.overallStatus);
  });

  test("history = null: không tính tốc độ sinh khí (như xem lại từ Lịch sử)", () => {
    const got = A.analyzeGasMeasurement(DGA, { measurement: { ...rec({ sample_date: "2026-01-10" }), ...lower(g(45, 30, 10, 15, 0, 450, 3300)) }, history: null });
    expect(got.prior).toBeNull();
    expect(got.rateRows).toBeNull();
    expect(got.tcgRate).toBeNull();
  });

  test("thiếu bang63_voltage_class: mặc định 110-220, không áp dụng", () => {
    const got = A.analyzeGasMeasurement(DGA, { measurement: { ...rec({ sample_date: "2026-01-10" }), ...lower(g(45, 30, 10, 15, 0, 450, 3300)) } });
    const ref = DGA.evaluateBang63(null, "110-220", false);
    expect(got.bang63.limit).toBe(ref.limit);
    expect(got.bang63.applicable).toBe(false);
  });

  test("dgaAnalysisPrior: chọn lần liền trước cùng trạm + thiết bị + pha, bỏ lần sau và thiết bị khác", () => {
    const m = { ...base, pha: "", sample_date: "2025-12-31" };
    expect(A.dgaAnalysisPrior(m, HISTORY).sample_date).toBe("2025-07-10");
    expect(A.dgaAnalysisPrior({ ...m, sample_date: "2025-01-10" }, HISTORY)).toBeNull();
    expect(A.dgaAnalysisPrior(m, null)).toBeNull();
  });
});
