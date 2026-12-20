/* dga-analysis.js — Phân tích MỘT lần đo khí hòa tan (DGA) thành đúng bộ kết quả mà tab "Nhập & đánh giá DGA" hiển
   thị và bbtn-export.js điền vào BBTN: tiêu chuẩn áp dụng, đánh giá tuyệt đối, TCG, tỷ số khí + chẩn đoán, Duval,
   ngưỡng loại bỏ, tỷ lệ bổ sung + Bảng 63, tốc độ sinh khí so với lần đo liền trước cùng Trạm + Thiết bị + Pha,
   khuyến cáo và trạng thái tổng thể.

   Tách từ onAnalyze() (ui-dga.js) thành hàm THUẦN (không DOM, không Storage) để 3 nơi dùng chung một cách tính:
   onAnalyze() (số liệu vừa nhập), xem lại lần đo từ Lịch sử (ui-dga.js) và cầu nối SiteTest (ui-sitetest-bridge.js)
   — kết quả đánh giá và BBTN xuất ra không lệch nhau giữa các nơi. Các phần chỉ để HIỂN THỊ tham khảo
   ("So với đàn", "Ca tương tự") vẫn ở ui-dga.js vì không vào BBTN. */

const DGA_ANALYSIS_GAS_KEYS = ["H2", "CH4", "C2H6", "C2H4", "C2H2", "CO", "CO2"];

/** 7 khí của 1 bản ghi đã lưu: Storage trả khóa chữ THƯỜNG (h2, ch4…), số liệu vừa nhập dùng chữ HOA (H2, CH4…). */
function dgaAnalysisGases(rec) {
  const out = {};
  DGA_ANALYSIS_GAS_KEYS.forEach((g) => {
    out[g] = rec ? rec[g] ?? rec[g.toLowerCase()] : undefined;
  });
  return out;
}

/** Khí KPH (dưới ngưỡng phát hiện) của bản ghi đã lưu: lưu dạng 0 — cùng quy ước với xem lại từ Lịch sử. */
function dgaAnalysisKphFromZero(gases) {
  const kph = {};
  DGA_ANALYSIS_GAS_KEYS.forEach((g) => {
    if (gases[g] === 0) kph[g] = true;
  });
  return kph;
}

/** Lần đo liền trước cùng Trạm + Thiết bị + Pha (ngày lấy mẫu nhỏ hơn), null nếu không có. */
function dgaAnalysisPrior(measurement, history) {
  if (!Array.isArray(history) || !measurement) return null;
  const at = new Date(measurement.sample_date);
  return (
    history
      .filter((r) => r.tram === measurement.tram && r.thiet_bi === measurement.thiet_bi && r.pha === measurement.pha)
      .filter((r) => new Date(r.sample_date) < at)
      .sort((a, b) => new Date(b.sample_date) - new Date(a.sample_date))[0] || null
  );
}

/**
 * @param {object} DGA  facade domain (window.DGA / require("src/domain/dga-logic.js"))
 * @param {object} input
 *   measurement   bản ghi lần đo (tram, thiet_bi, pha, sample_date, equipment_type, mba_subtype, manufacturer, n2, o2,
 *                 bang63_voltage_class, bang63_applicable…)
 *   gases         { H2…CO2 } — không truyền: đọc từ measurement (khóa hoa hoặc thường)
 *   kphGases      { H2: true… } — không truyền: khí bằng 0 coi là KPH (bản ghi đã lưu)
 *   n2, o2        không truyền: lấy measurement.n2 / measurement.o2
 *   bang63VoltageClass, bang63Applicable — không truyền: lấy từ measurement (mặc định "110-220", false)
 *   standards     tiêu chuẩn NSX dạng logic (toManufacturerStandardsForLogic) — [] nếu chưa tải
 *   history       mọi lần đo đã lưu (để tìm lần liền trước); null = không tính tốc độ sinh khí
 * @returns kết quả phân tích — cùng cấu trúc _lastAnalysis (ui-dga.js) trừ peerAnomaly / similarCases / kphGases.
 */
function analyzeGasMeasurement(DGA, input) {
  const measurement = input.measurement || {};
  const gases = input.gases || dgaAnalysisGases(measurement);
  const kphGases = input.kphGases || dgaAnalysisKphFromZero(gases);
  const n2 = input.n2 !== undefined ? input.n2 : measurement.n2 ?? measurement.N2 ?? null;
  const o2 = input.o2 !== undefined ? input.o2 : measurement.o2 ?? measurement.O2 ?? null;
  const bang63VoltageClass = input.bang63VoltageClass || measurement.bang63_voltage_class || "110-220";
  const bang63Applicable = input.bang63Applicable !== undefined ? !!input.bang63Applicable : !!measurement.bang63_applicable;
  const equipmentType = measurement.equipment_type;
  const mbaSubtype =
    equipmentType === DGA.EQUIPMENT_TYPES.MBA
      ? measurement.mba_subtype === DGA.MBA_SUBTYPES.COMM_OLTC
        ? DGA.MBA_SUBTYPES.COMM_OLTC
        : DGA.MBA_SUBTYPES.NO_OLTC
      : null;

  // 1) Tiêu chuẩn áp dụng: NSX nếu có cấu hình đầy đủ, ngược lại tiêu chuẩn chặt hơn giữa QĐ1901 và IEC 60599 Annex A
  const logicMeasurement = { equipmentType, manufacturer: measurement.manufacturer, mbaSubtype };
  const standard = DGA.resolveStandard(logicMeasurement, input.standards || []);

  // 2) TCG + đánh giá tuyệt đối
  const tcg = DGA.computeTCG(gases);
  const evalRows = DGA.evaluateAbsolute(gases, standard.limits, kphGases);
  const overall = DGA.overallVerdict(evalRows);
  const exceedCount = DGA.countExceedTypical(gases, equipmentType, logicMeasurement);

  // 3) Tỷ số khí + chẩn đoán (bảng theo loại thiết bị), Duval 1, ngưỡng loại bỏ, tỷ lệ bổ sung + Bảng 63
  const ratios = DGA.computeRatios(gases);
  const diagnosis = DGA.diagnoseGasFault(gases, equipmentType, standard.pdThreshold, kphGases);
  const bushingCodes = equipmentType === DGA.EQUIPMENT_TYPES.BUSHING ? DGA.diagnoseBushingRatios(ratios) : [];
  let applicability = DGA.ratioApplicability(exceedCount);
  if (Object.keys(kphGases).length > 0 && exceedCount === 0) {
    applicability =
      "Không có hiệu lực — các khí đều dưới ngưỡng phát hiện (KPH) hoặc trong khoảng điển hình (Điều 54 QĐ1901 & IEC 60599)";
  }
  const duval = DGA.diagnoseDuval1(gases, kphGases);
  const condemningRows = DGA.evaluateCondemning(gases, standard.condemning);
  const additionalRatios = DGA.diagnoseAdditionalRatios(gases, n2, o2);
  const bang63Percent = DGA.computeTotalDissolvedGasPercent(gases, n2, o2);
  const bang63 = DGA.evaluateBang63(bang63Percent, bang63VoltageClass, bang63Applicable);
  bang63.value = bang63Percent;

  // 4) Tốc độ sinh khí so với lần đo liền trước cùng Trạm + Thiết bị + Pha; chẩn đoán lần trước (phát hiện đổi loại lỗi)
  const prior = input.history ? dgaAnalysisPrior(measurement, input.history) : null;
  let rateRows = null;
  let priorDiagnosis = null;
  let tcgRate = null;
  if (prior) {
    const priorGases = dgaAnalysisGases(prior);
    const deltaDays = Math.round((new Date(measurement.sample_date) - new Date(prior.sample_date)) / 86400000);
    rateRows = DGA.computeRateOfChange(priorGases, gases, deltaDays, standard.rate, equipmentType, kphGases);
    priorDiagnosis = DGA.diagnoseGasFault(priorGases, equipmentType, standard.pdThreshold, dgaAnalysisKphFromZero(priorGases));
    tcgRate = DGA.computeTcgRateOfChange(DGA.computeTCG(priorGases), tcg, deltaDays);
  }

  // 5) Khuyến cáo + trạng thái tổng thể (lưu đồ Hình 1 IEC 60599:2022)
  const recs = DGA.buildRecommendations({
    overallOk: overall === "Đạt", exceedCount, diagnosis, duval, rateRows, condemningRows, additionalRatios, bang63,
    equipmentType, bushingCodes, gases,
  });
  const overallStatus = DGA.computeOverallStatus({
    overallOk: overall === "Đạt", exceedCount, diagnosis, priorDiagnosis, rateRows, condemningRows,
  });

  return {
    measurement, gases, kphGases, tcg, evalRows, overall, exceedCount, diagnosis, bushingCodes, standard, ratios,
    applicability, duval, condemningRows, additionalRatios, bang63, rateRows, tcgRate, prior, priorDiagnosis, recs,
    overallStatus,
  };
}

const DgaAnalysis = { analyzeGasMeasurement, dgaAnalysisGases, dgaAnalysisKphFromZero, dgaAnalysisPrior, DGA_ANALYSIS_GAS_KEYS };
if (typeof window !== "undefined") window.DgaAnalysis = DgaAnalysis;
if (typeof module !== "undefined" && module.exports) module.exports = DgaAnalysis;
