/* dga-logic-gas.js — Phần 2/6 của dga-logic.js sau khi tách theo miền (xem
   dga-logic.js). Toàn bộ pipeline đánh giá 1 lần đo khí hòa tan: chọn tiêu chuẩn áp
   dụng (resolveStandard), đánh giá giá trị tuyệt đối/ngưỡng loại bỏ, chẩn đoán tỷ số
   khí (Bảng 66 + Table A.10 sứ xuyên), Tam giác Duval 1, tốc độ tăng khí (Bảng 65),
   tỷ lệ bổ sung/Tổng hàm lượng khí hòa tan (Điều 54/Bảng 63), khuyến cáo tổng hợp, và
   trạng thái tổng thể (Bình thường/Cảnh báo/Báo động). Dùng các bảng hằng số từ
   dga-logic-core.js. */

function elementWiseMin(a, b) {
  const out = {};
  GASES.forEach((g) => {
    const av = a ? a[g] : undefined;
    const bv = b ? b[g] : undefined;
    const hasA = av !== undefined && av !== null;
    const hasB = bv !== undefined && bv !== null;
    if (hasA && hasB) out[g] = Math.min(av, bv);
    else if (hasA) out[g] = av;
    else if (hasB) out[g] = bv;
    else out[g] = null;
  });
  return out;
}

function defaultAbsoluteStandard(equipmentType) {
  return equipmentType === EQUIPMENT_TYPES.MBA
    ? { ...QD1901_BANG64_MBA }
    : { ...QD1901_BANG12_TI };
}

/**
 * Ngưỡng "điển hình" tham khảo chính xác nhất hiện có theo loại thiết bị/phân nhóm —
 * dùng cho countExceedTypical() (điều kiện áp dụng tỷ lệ khí, Điều 54 QĐ1901/6.1(c) IEC60599).
 */
function typicalReferenceStandard(equipmentType, subtype) {
  if (equipmentType === EQUIPMENT_TYPES.MBA) {
    return { ...QD1901_BANG64_MBA };
  }
  if (equipmentType === EQUIPMENT_TYPES.TI) {
    return { ...IEC_A7_INSTRUMENT_TYPICAL[INSTRUMENT_SUBTYPES.CT] };
  }
  if (equipmentType === EQUIPMENT_TYPES.TU) {
    // Bù các khí VT không có số liệu riêng bằng số liệu CT (cùng Annex A.4.4)
    return { ...IEC_A7_INSTRUMENT_TYPICAL[INSTRUMENT_SUBTYPES.CT], ...pickNonNull(IEC_A7_INSTRUMENT_TYPICAL[INSTRUMENT_SUBTYPES.VT]) };
  }
  if (equipmentType === EQUIPMENT_TYPES.BUSHING) {
    return { ...IEC_A11_BUSHING };
  }
  return { ...QD1901_BANG12_TI };
}

function pickNonNull(obj) {
  const out = {};
  Object.keys(obj || {}).forEach((k) => {
    if (obj[k] !== null && obj[k] !== undefined) out[k] = obj[k];
  });
  return out;
}


// ---------------------------------------------------------------------------
// 3) Chọn tiêu chuẩn áp dụng: ưu tiên tiêu chuẩn nhà sản xuất (nếu có cấu hình đầy
//    đủ cho loại thiết bị đó); nếu không, áp dụng tiêu chuẩn CHẶT HƠN giữa QĐ1901
//    và bảng tham khảo tương ứng của IEC 60599 Annex A (theo yêu cầu người dùng);
//    nếu QĐ1901 không có bảng tương ứng (sứ xuyên), dùng trực tiếp IEC Annex A.
// ---------------------------------------------------------------------------

/**
 * Ngưỡng LOẠI BỎ (condemning limit) — khác với ngưỡng tuyệt đối "Đạt/Không đạt" ở trên:
 * đây là ngưỡng nghiêm trọng hơn, do TỪNG NHÀ SẢN XUẤT tự quy định riêng (QĐ1901/IEC
 * không có khái niệm này), dùng để cảnh báo mức nguy hiểm cao hơn mức "không đạt" thông
 * thường (ví dụ: khuyến cáo ngừng vận hành/loại bỏ dầu hoặc thiết bị). Không bắt buộc
 * cấu hình đủ 7 khí — nhà sản xuất có thể chỉ đặt ngưỡng loại bỏ cho 1 vài khí quan
 * trọng (thường là C2H2, H2), các khí còn lại để trống sẽ không bị kiểm tra.
 * Độc lập với việc ngưỡng tuyệt đối của NSX có được cấu hình đủ 7 khí hay không.
 */
function resolveCondemningLimits(measurement, manufacturerStandards) {
  const match = (manufacturerStandards || []).find(
    (s) => s.manufacturer === measurement.manufacturer && s.equipmentType === measurement.equipmentType
  );
  if (!match || !match.condemning) return null;
  const hasAny = GASES.some((g) => match.condemning[g] !== undefined && match.condemning[g] !== null && match.condemning[g] !== "");
  return hasAny ? match.condemning : null;
}

/**
 * @param {LogicMeasurement} measurement { equipmentType, manufacturer, mbaSubtype?, instrumentSubtype? }
 * @param {ManufacturerGasStandard[]|null|undefined} manufacturerStandards danh sách { manufacturer, equipmentType, limits, rate, condemning, source } do người dùng cấu hình
 * @returns {{ limits: object, rate: object, sourceLabel: string, isManufacturer: boolean, pdThreshold: number, typical: object, condemning: object|null }}
 */
function resolveStandard(measurement, manufacturerStandards) {
  const equipmentType = measurement.equipmentType;
  const pdThreshold = pdThresholdForType(equipmentType);
  const typical = typicalReferenceStandard(equipmentType, measurement);
  const condemning = resolveCondemningLimits(measurement, manufacturerStandards);

  const match = (manufacturerStandards || []).find(
    (s) => s.manufacturer === measurement.manufacturer && s.equipmentType === equipmentType
  );
  if (match && match.limits && GASES.every((g) => match.limits[g] !== undefined && match.limits[g] !== null && match.limits[g] !== "")) {
    return {
      limits: match.limits,
      rate: match.rate && GASES.every((g) => match.rate[g]) ? match.rate : QD1901_BANG65_RATE,
      sourceLabel: `Tiêu chuẩn nhà sản xuất: ${match.manufacturer}${match.source ? " (" + match.source + ")" : ""}`,
      isManufacturer: true,
      pdThreshold,
      typical,
      condemning,
    };
  }

  if (equipmentType === EQUIPMENT_TYPES.MBA) {
    const subtype = measurement.mbaSubtype || MBA_SUBTYPES.NO_OLTC;
    const iecTable = IEC_A2_POWER_TRANSFORMER[subtype] || IEC_A2_POWER_TRANSFORMER[MBA_SUBTYPES.NO_OLTC];
    const blended = elementWiseMin(QD1901_BANG64_MBA, iecTable);
    return {
      limits: blended,
      rate: QD1901_BANG65_RATE,
      sourceLabel: `Chặt hơn giữa ${REGULATION_CITATIONS.BANG64_MBA} và ${REGULATION_CITATIONS.IEC_A2} (${subtype})`,
      isManufacturer: false,
      pdThreshold,
      typical,
      condemning,
    };
  }

  if (equipmentType === EQUIPMENT_TYPES.TI || equipmentType === EQUIPMENT_TYPES.TU) {
    // QĐ1901 Bảng 12 và IEC Annex A.4.4 Table A.8 "maximum admissible values" trùng khớp
    // hoàn toàn cho cả CT và VT — không có gì để "chặt hơn", dùng chung một bộ.
    const blended = elementWiseMin(QD1901_BANG12_TI, IEC_A8_INSTRUMENT_MAX);
    return {
      limits: blended,
      rate: QD1901_BANG65_RATE,
      sourceLabel: `${REGULATION_CITATIONS.BANG12_TI} = ${REGULATION_CITATIONS.IEC_A8} (giá trị tối đa cho phép, máy biến áp đo lường kiểu kín)`,
      isManufacturer: false,
      pdThreshold,
      typical,
      condemning,
    };
  }

  if (equipmentType === EQUIPMENT_TYPES.BUSHING) {
    return {
      limits: { ...IEC_A11_BUSHING },
      rate: QD1901_BANG65_RATE,
      sourceLabel: `${REGULATION_CITATIONS.IEC_A11_BUSHING} (khoảng giá trị điển hình 90%, sứ xuyên) — QĐ1901 chưa có bảng riêng cho sứ xuyên`,
      isManufacturer: false,
      pdThreshold,
      typical,
      condemning,
    };
  }

  return {
    limits: defaultAbsoluteStandard(equipmentType),
    rate: QD1901_BANG65_RATE,
    sourceLabel: `${REGULATION_CITATIONS.BANG12_TI} — mặc định do chưa xác định loại thiết bị/chưa có tiêu chuẩn nhà sản xuất`,
    isManufacturer: false,
    pdThreshold,
    typical,
    condemning,
  };
}

// ---------------------------------------------------------------------------
// 4) Tổng khí cháy (TCG) & đánh giá giá trị tuyệt đối
// ---------------------------------------------------------------------------

function computeTCG(gases) {
  return (
    num(gases.H2) + num(gases.CH4) + num(gases.C2H6) + num(gases.C2H4) + num(gases.C2H2) + num(gases.CO)
  ); // TCG không tính CO2
}

function num(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Đánh giá từng khí so với ngưỡng áp dụng (limits).
 * @returns {Array<{gas, value, limit, verdict}>}
 */
function evaluateAbsolute(gases, limits, kphGases) {
  const isKph = (g) => Boolean(kphGases && (kphGases[g] || (Array.isArray(kphGases) && kphGases.includes(g))));
  return GASES.map((gas) => {
    const value = num(gases[gas]);
    const limit = limits[gas];
    const hasLimit = limit !== undefined && limit !== null && limit !== "";
    const gasIsKph = isKph(gas);
    const verdict = !hasLimit ? "Không có ngưỡng" : (gasIsKph || value <= limit) ? "Đạt" : "Không đạt";
    return { gas, value, limit: hasLimit ? limit : null, verdict, isKph: gasIsKph };
  });
}

function overallVerdict(evalRows) {
  const failing = evalRows.filter((r) => r.verdict === "Không đạt");
  if (failing.length === 0) return "Đạt";
  return "Không đạt: " + failing.map((r) => r.gas).join(", ");
}

/**
 * Đánh giá theo ngưỡng LOẠI BỎ (condemning limit) của nhà sản xuất — chỉ kiểm tra
 * các khí mà nhà sản xuất có cấu hình (bỏ qua khí không cấu hình, khác với
 * evaluateAbsolute() vốn duyệt đủ 7 khí).
 * @param {object} gases
 * @param {object|null} condemningLimits { gas: value, ... } — kết quả từ resolveStandard().condemning
 * @returns {Array<{gas, value, limit, exceeded}>}
 */
function evaluateCondemning(gases, condemningLimits) {
  if (!condemningLimits) return [];
  return GASES.filter((g) => condemningLimits[g] !== undefined && condemningLimits[g] !== null && condemningLimits[g] !== "").map((g) => {
    const value = num(gases[g]);
    const limit = condemningLimits[g];
    return { gas: g, value, limit, exceeded: value > limit };
  });
}

function condemningExceededRows(condemningRows) {
  return (condemningRows || []).filter((r) => r.exceeded);
}

// Số khí vượt giá trị ĐIỂN HÌNH theo loại thiết bị/phân nhóm (dùng để xét điều kiện áp
// dụng tỷ lệ khí), tách biệt với ngưỡng áp dụng đã chọn (có thể là NSX/chặt hơn) — theo
// đúng nguyên tắc "điển hình" của Điều 54 QĐ1901 / mục 6.1(c) IEC60599.
function countExceedTypical(gases, equipmentType, subtypeOrMeasurement) {
  const measurement = typeof subtypeOrMeasurement === "object" && subtypeOrMeasurement !== null
    ? subtypeOrMeasurement
    : {};
  const typical = typicalReferenceStandard(equipmentType, measurement);
  return GASES.filter((g) => typical[g] !== null && typical[g] !== undefined && num(gases[g]) > typical[g]).length;
}


// ---------------------------------------------------------------------------
// 5) Tỷ lệ khí cơ bản & mã chẩn đoán (Bảng 66, QĐ1901/Điều 54 = Table 1, IEC 60599:2022 —
//    xem 5.4 "DGA interpretation table"; Table 2 IEC 60599:2022 chỉ là bảng đơn giản hóa
//    3 mã PD/D/T, KHÔNG khớp Bảng 66 vốn có đủ 6 mã PD/D1/D2/T1/T2/T3 theo 3 tỷ số khí)
// ---------------------------------------------------------------------------

function computeRatios(gases) {
  const c2h2 = num(gases.C2H2), c2h4 = num(gases.C2H4), c2h6 = num(gases.C2H6), h2 = num(gases.H2), ch4 = num(gases.CH4);
  const co = num(gases.CO), co2 = num(gases.CO2);
  const r1 = c2h4 === 0 ? (c2h2 === 0 ? 0 : 999) : c2h2 / c2h4; // C2H2/C2H4
  const r2 = h2 === 0 ? 999 : ch4 / h2; // CH4/H2
  const r3 = c2h6 === 0 ? 999 : c2h4 / c2h6; // C2H4/C2H6
  // CO2/CO — CHỈ dùng cho Table A.10 (sứ xuyên, Annex A.5.3), KHÁC với tỷ lệ CO2/CO đã có
  // sẵn ở diagnoseAdditionalRatios() (Điều 54 QĐ1901/mục 5.5, ngưỡng <3/>10, áp dụng chung
  // mọi thiết bị, chỉ mang tính khuyến cáo) — Table A.10 dùng ngưỡng RIÊNG <1/>20, là 1 MÃ
  // chẩn đoán chính thức trong bảng, không phải khuyến cáo phụ — không gộp chung 2 hàm.
  const r4 = co === 0 ? (co2 === 0 ? null : 999) : co2 / co; // CO2/CO
  return { c2h2_c2h4: r1, ch4_h2: r2, c2h4_c2h6: r3, co2_co: r4 };
}

// Chuỗi "không xác định" DÙNG CHUNG — nhiều nơi so sánh ĐÚNG BẰNG chuỗi này để biết chẩn
// đoán có kết luận rõ ràng hay không (diagnosisIsConclusive(), buildRecommendations()) —
// khai báo 1 lần ở đây để tránh gõ sai lệch chuỗi giữa các nơi.
const NO_DIAGNOSIS = "Không xác định (ngoài Bảng 66/hỗn hợp khiếm khuyết)";

/**
 * Tra mã khiếm khuyết theo Bảng 66 / Table 1 IEC 60599:2022 (mục 5.4).
 * @param {{c2h2_c2h4:number, ch4_h2:number, c2h4_c2h6:number}} ratios
 * @param {number} pdThreshold ngưỡng CH4/H2 cho PD — mặc định 0,1; dùng 0,2 cho TI/TU
 *   (Annex A.4.3, xác nhận lại tại Table 1 Note 3) hoặc 0,07 cho sứ xuyên (Annex
 *   A.5.3/Table A.10, xác nhận lại tại Table 1 Note 3) thay vì luôn cố định 0,1.
 */
function diagnoseRatios(ratios, pdThreshold) {
  const g = ratios.c2h2_c2h4, h = ratios.ch4_h2, i = ratios.c2h4_c2h6;
  const pd = pdThreshold === undefined || pdThreshold === null ? DEFAULT_PD_THRESHOLD : pdThreshold;
  const T = QD1901_BANG66_TABLE1; // ngưỡng cấu hình được (dga-logic-core.js)
  const isD1 = g > T.D1.g_min && h >= T.D1.h_min && h <= T.D1.h_max && i > T.D1.i_min;
  const isD2 = g >= T.D2.g_min && g <= T.D2.g_max && h >= T.D2.h_min && h <= T.D2.h_max && i > T.D2.i_min;
  if (h < pd && i < T.PD.i_max) return "PD - Phóng điện cục bộ";
  // Vùng chồng lấn = khớp ĐỒNG THỜI cả D1 VÀ D2.
  if (isD1 && isD2) return "D1/D2 - Phóng điện (vùng chồng lấn)";
  if (isD1) return "D1 - Phóng điện năng lượng thấp";
  if (isD2) return "D2 - Phóng điện năng lượng cao";
  if (h > T.T1.h_min && i < T.T1.i_max) return "T1 - Tăng nhiệt, t<300°C";
  if (g < T.T2.g_max && h > T.T2.h_min && i >= T.T2.i_min && i <= T.T2.i_max) return "T2 - Tăng nhiệt, 300-700°C";
  if (g < T.T3.g_max && h > T.T3.h_min && i > T.T3.i_min) return "T3 - Tăng nhiệt, t>700°C";
  return NO_DIAGNOSIS;
}

/**
 * Bảng đơn giản hóa PD / D / T của Điều 54 QĐ1901 (ngay dưới Bảng 66 = Table 2 IEC 60599):
 * "nếu tỷ lệ không nằm trong giới hạn của bảng trên, sử dụng bảng dưới để xác định lỗi khiếm
 * khuyết SƠ BỘ giữa phóng điện cục bộ (PD), phóng điện (D) và lỗi tăng nhiệt (T)":
 *   PD — CH4/H2 < 0,2      D — C2H2/C2H4 > 0,2      T — C2H2/C2H4 < 0,2
 * Chỉ dùng khi diagnoseRatios() trả NO_DIAGNOSIS. Kết quả là chẩn đoán SƠ BỘ — KHÔNG thay
 * NO_DIAGNOSIS trong luồng "đổi loại sự cố" (computeOverallStatus) để tránh Báo động giả.
 * @returns {{codes: string[], text: string, label: string}|null} null nếu không tính được tỷ số
 */
function diagnoseSimplifiedPDT(ratios) {
  if (!ratios) return null;
  const g = ratios.c2h2_c2h4, h = ratios.ch4_h2;
  const P = QD1901_BANG66_PDT;
  const codes = [];
  if (Number.isFinite(h) && h < P.pd_h_max) codes.push("PD");
  if (Number.isFinite(g) && g > P.dt_g) codes.push("D");
  else if (Number.isFinite(g) && g < P.dt_g) codes.push("T");
  if (codes.length === 0) return null;
  const names = { PD: "PD — phóng điện cục bộ", D: "D — phóng điện", T: "T — lỗi tăng nhiệt" };
  const text = codes.map((c) => names[c]).join(" + ");
  return { codes, text, label: `Sơ bộ (bảng PD/D/T, Điều 54): ${text}` };
}

/**
 * Bước "kiểm tra nhiễm khí từ OLTC" của lưu đồ Điều 54 (sau khi khí vượt điển hình và tốc độ
 * tăng cao): "Tính tỷ lệ C2H2/H2, nếu C2H2/H2 > 2 - 3, nghi ngờ nhiễm khí từ OLTC". Văn bản cho
 * ngưỡng là KHOẢNG 2–3 nên chia 2 mức: > 3 nghi ngờ rõ, 2–3 có thể.
 * @returns {{ratio:number|null, level:"none"|"possible"|"likely"}}
 */
function oltcContaminationCheck(gases) {
  const h2 = num(gases.H2), c2h2 = num(gases.C2H2);
  if (h2 <= 0) return { ratio: null, level: "none" };
  const ratio = c2h2 / h2;
  const O = DIEU54_OLTC_C2H2_H2;
  return { ratio: Math.round(ratio * 100) / 100, level: ratio > O.likely ? "likely" : ratio > O.possible ? "possible" : "none" };
}

/**
 * Nhánh "hàm lượng khí THẤP HƠN khoảng giá trị điển hình" của lưu đồ Điều 54 (Bảng 64, MBA) ->
 * "kiểm tra lỗi lấy mẫu, đo lường hoặc do xử lý dầu gần đây, tiếp tục theo dõi định kỳ".
 * Chỉ coi là "thấp hơn khoảng điển hình" khi TẤT CẢ 7 khí đều dưới cận dưới Bảng 64 — từng khí
 * riêng lẻ thấp (VD C2H2 = 0) là bình thường ở MBA khỏe nên không nhắc.
 * @returns {boolean}
 */
function gasesBelowTypicalLow(gases, equipmentType) {
  if (equipmentType !== EQUIPMENT_TYPES.MBA) return false;
  return GASES.every((g) => num(gases[g]) < QD1901_BANG64_MBA_LOW[g]);
}

// ---------------------------------------------------------------------------
// 5bis) Sứ xuyên (bushing) — Table A.10 IEC 60599:2022, Annex A.5.3 "Simplified
//    interpretation scheme for bushings". KHÁC hẳn Table 1/Bảng 66 (6 mã LOẠI TRỪ
//    NHAU, phải khớp ĐỒNG THỜI cả 3 tỷ số): Table A.10 có 4 mã ĐỘC LẬP, mỗi mã chỉ
//    xét ĐÚNG 1 tỷ số — 1 lần đo có thể khớp 0, 1, hoặc nhiều mã cùng lúc:
//      PD — CH4/H2 < 0,07
//      D  — C2H2/C2H4 > 1        (gộp chung, không tách D1/D2 như Table 1)
//      T  — C2H4/C2H6 > 1        (gộp chung, không tách T1/T2/T3 như Table 1)
//      TP — CO2/CO < 1 hoặc > 20 (nghi liên quan cách điện giấy — bảng gốc IEC không
//           định nghĩa rõ chữ viết tắt "TP"; diễn giải hướng <1 hay >20 nên đối chiếu
//           thêm mục 5.5: CO2/CO<3 thường nghi carbon hóa giấy, CO2/CO>10 có thể là
//           quá nhiệt nhẹ (<160°C) giấy/oxy hóa dầu — Table A.10 dùng ngưỡng riêng,
//           nghiêm ngặt hơn <1/>20)
//    Nguyên văn ngay dưới Table A.10: "In cases where a single characteristic fault
//    cannot be attributed using this simplified table... the general Table 1 should
//    be used" — nên khi KHÔNG mã nào khớp, phải tự rơi về Table 1 (xem
//    diagnoseGasFault() bên dưới), đúng yêu cầu của bảng gốc, KHÔNG trả về rỗng.
// ---------------------------------------------------------------------------

function diagnoseBushingRatios(ratios) {
  const A = IEC_A10_BUSHING_RATIOS;
  const codes = [];
  if (ratios.ch4_h2 < A.pd_h_max) codes.push("PD");
  if (ratios.c2h2_c2h4 > A.d_g_min) codes.push("D");
  if (ratios.c2h4_c2h6 > A.t_i_min) codes.push("T");
  if (ratios.co2_co !== null && (ratios.co2_co < A.tp_low || ratios.co2_co > A.tp_high)) codes.push("TP");
  return codes;
}

/** Số thập phân kiểu Việt Nam (0.07 -> "0,07") cho câu hiển thị có ngưỡng cấu hình được. */
function vnNum(v) {
  return String(v).replace(".", ",");
}

// Nhãn mã Table A.10 — getter để luôn hiện ĐÚNG ngưỡng đang cấu hình (IEC_A10_BUSHING_RATIOS).
const BUSHING_CODE_LABELS = {
  get PD() { return `PD (phóng điện cục bộ — CH4/H2 < ${vnNum(IEC_A10_BUSHING_RATIOS.pd_h_max)})`; },
  get D() { return `D (phóng điện — C2H2/C2H4 > ${vnNum(IEC_A10_BUSHING_RATIOS.d_g_min)})`; },
  get T() { return `T (tăng nhiệt — C2H4/C2H6 > ${vnNum(IEC_A10_BUSHING_RATIOS.t_i_min)})`; },
  get TP() { return "TP (nghi liên quan cách điện giấy — CO2/CO bất thường)"; },
};

/**
 * Điểm vào DUY NHẤT nên dùng để chẩn đoán mã khiếm khuyết theo tỷ lệ khí — thay cho gọi
 * thẳng diagnoseRatios(), vì tự chọn ĐÚNG bảng theo loại thiết bị:
 *  - Sứ xuyên: thử Table A.10 (Annex A.5.3) trước — có ≥1 mã khớp thì liệt kê ĐẦY ĐỦ các
 *    mã khớp (đúng bản chất 4 mã độc lập, không chỉ chọn 1 mã); KHÔNG mã nào khớp thì tự
 *    rơi về Table 1 (diagnoseRatios, ngưỡng PD 0,07) như bảng gốc yêu cầu — nếu Table 1
 *    cũng không kết luận được, trả nguyên NO_DIAGNOSIS (không bọc thêm chữ) để các nơi so
 *    sánh đúng-bằng-chuỗi (diagnosisIsConclusive()...) vẫn hoạt động đúng.
 *  - Các loại khác (MBA/TI/TU/Khác): dùng thẳng Table 1/Bảng 66 như trước nay — với TI/TU,
 *    đây CHÍNH LÀ điều Annex A.4.3 chỉ định (Table 1 + ngưỡng PD 0,2), không phải 1 bảng
 *    riêng khác — xem pdThresholdForType().
 * @param {object} gases {H2,CH4,C2H6,C2H4,C2H2,CO,CO2}
 * @param {string} equipmentType EQUIPMENT_TYPES.*
 * @param {number} pdThreshold ngưỡng CH4/H2 cho PD khi dùng/rơi về Table 1
 * @returns {string}
 */
function diagnoseGasFault(gases, equipmentType, pdThreshold, kphGases) {
  const isKph = (g) => Boolean(kphGases && (kphGases[g] || (Array.isArray(kphGases) && kphGases.includes(g))));
  // Nếu có truyền kphGases và có khí liên quan KPH trong khi không khí nào vượt giá trị điển hình:
  // theo Điều 54 QĐ1901 & IEC 60599 mục 6.1(c), tỷ số khí không có hiệu lực chẩn đoán sự cố.
  if (kphGases && (isKph("C2H2") || isKph("C2H4") || isKph("CH4") || isKph("H2") || isKph("C2H6"))) {
    const exceedCount = countExceedTypical(gases, equipmentType);
    if (exceedCount === 0) {
      return "Không áp dụng (các khí đều trong khoảng điển hình / dưới ngưỡng phát hiện — Điều 54 QĐ1901 & IEC 60599)";
    }
  }
  // Mẫu không có khí nào (5 khí dùng cho tỷ số đều = 0): mọi tỷ số đều 0/0 — không được
  // suy ra mã sự cố (computeRatios() quy ước x/0 = 999 nên sẽ ra nhầm "T3").
  if (["H2", "CH4", "C2H6", "C2H4", "C2H2"].every((g) => num(gases[g]) === 0)) return NO_DIAGNOSIS;
  const ratios = computeRatios(gases);
  if (equipmentType === EQUIPMENT_TYPES.BUSHING) {
    const codes = diagnoseBushingRatios(ratios);
    if (codes.length > 0) {
      return `Bảng A.10 (sứ xuyên): ${codes.join(" + ")} — ${codes.map((c) => BUSHING_CODE_LABELS[c]).join("; ")}`;
    }
    const fallback = diagnoseRatios(ratios, pdThreshold);
    return fallback === NO_DIAGNOSIS ? NO_DIAGNOSIS : `${fallback} (rơi về Table 1 — không mã nào khớp Table A.10)`;
  }
  return diagnoseRatios(ratios, pdThreshold);
}

/**
 * Điều kiện áp dụng tỷ lệ khí theo Điều 54 QĐ1901 / mục 6.1(c) IEC60599:
 * tỷ lệ chỉ có ý nghĩa chẩn đoán khi có ít nhất 1 khí vượt giá trị điển hình.
 */
function ratioApplicability(exceedCount) {
  return exceedCount > 0
    ? "Đủ điều kiện – có khí vượt giá trị điển hình"
    : "Chưa đủ điều kiện chính thức – tỷ lệ chỉ mang tính tham khảo (Điều 54 QĐ1901/mục 6.1(c) IEC60599)";
}


// ---------------------------------------------------------------------------
// 6) Tam giác Duval (Duval Triangle 1) — IEC 60599:2022 Annex B, Figure B.3 (số Annex B
//    và Figure B.3 không đổi giữa 2 bản 1999/2022 — chỉ Annex A bị dịch số)
//    Chẩn đoán dạng sự cố bằng %CH4, %C2H4, %C2H2 (quy về tổng = 100%).
//    Ranh giới vùng lấy đúng theo bảng "Limits of zones" gốc trong Annex B, Figure B.3
//    (đã đối chiếu trực tiếp với file IEC 60599-2022.pdf do người dùng cung cấp — xem
//    ảnh chụp trang 37 của bản PDF gốc — phát hiện và sửa 2024-xx: bản cũ trong code
//    dùng nhầm 10%/38% thay vì đúng 20%/40% theo bảng gốc, và thiếu hẳn ràng buộc trên
//    của D2 theo %C2H2 (29%) cũng như vùng T3 mở rộng theo %C2H2 (15%)):
//      PD: %CH4 ≥ 98
//      D1: %C2H4 ≤ 23  và %C2H2 ≥ 13                (không giới hạn trên của %C2H2)
//      D2: %C2H4 > 23 và %C2H2 ≥ 13, TRỪ phần (%C2H4 > 40 và %C2H2 < 29) — 4 đường biên đúng như
//          Bảng 67 Điều 54 (23% C2H4, 13% C2H2, 40% C2H4, 29% C2H2); D2 kéo xuống tận cạnh đáy
//          (%CH4 = 0) như Biểu đồ 3. (Bản cũ chỉ lấy ô 13–29% C2H2 × 23–40% C2H4 nên xếp nhầm toàn
//          bộ vùng %C2H2 > 29, %C2H4 > 23 vào "D+T" — sửa 11/2026 khi rà soát theo Điều 54.)
//      T1: %C2H2 ≤ 4  và %C2H4 ≤ 20
//      T2: %C2H2 ≤ 4  và 20 < %C2H4 ≤ 50
//      T3: (%C2H2 ≤ 4 và %C2H4 > 50) — dải hẹp sát cạnh %C2H2=0 —
//          hoặc (%C2H2 ≤ 15 và %C2H4 > 50) — vùng mở rộng của T3 theo đúng dòng T3
//          trong bảng "Limits of zones" (15 % C2H2, 50 % C2H4)
//    Phần diện tích còn lại (4 < %C2H2 < 13 với %C2H4 ≤ 50; hoặc 13 ≤ %C2H2 < 29 với %C2H4 > 40,
//    ngoài T3) là vùng ranh giới "D+T" mà chính hình vẽ gốc IEC 60599:2022
//    (Figure B.3) cũng ghi chú là chồng lấn/không phân định rõ giữa phóng điện và
//    tăng nhiệt — công cụ trả về nhãn riêng cho vùng này thay vì gán cứng vào D2
//    hoặc T3.
// ---------------------------------------------------------------------------

/**
 * Quy đổi 3 khí về % trên tổng (CH4 + C2H4 + C2H2) = 100%.
 * @returns {{ pctCH4:number, pctC2H4:number, pctC2H2:number } | null} null nếu tổng = 0
 */
function normalizeDuval(gases) {
  const ch4 = num(gases.CH4), c2h4 = num(gases.C2H4), c2h2 = num(gases.C2H2);
  const sum = ch4 + c2h4 + c2h2;
  if (sum <= 0) return null;
  return {
    pctCH4: (ch4 / sum) * 100,
    pctC2H4: (c2h4 / sum) * 100,
    pctC2H2: (c2h2 / sum) * 100,
  };
}

/**
 * Phân vùng Tam giác Duval 1 theo bảng "Limits of zones", Annex B, Figure B.3, IEC 60599:2022.
 * @param {{pctCH4:number, pctC2H4:number, pctC2H2:number}} pct
 * @returns {{ zone: string, label: string }}
 */
function classifyDuval1(pct) {
  const { pctCH4: m, pctC2H4: e, pctC2H2: a } = pct;
  const L = QD1901_BANG67_DUVAL; // ranh giới vùng cấu hình được (dga-logic-core.js)

  if (m >= L.pd_ch4) return { zone: "PD", label: "PD - Phóng điện cục bộ (Tam giác Duval)" };

  if (a <= L.t_c2h2) {
    if (e <= L.t1_c2h4) return { zone: "T1", label: "T1 - Tăng nhiệt, t<300°C (Tam giác Duval)" };
    if (e <= L.t2_c2h4) return { zone: "T2", label: "T2 - Tăng nhiệt, 300-700°C (Tam giác Duval)" };
    return { zone: "T3", label: "T3 - Tăng nhiệt, t>700°C (Tam giác Duval)" };
  }

  if (a >= L.d_c2h2 && e > L.d1_c2h4 && (e <= L.d2_c2h4 || a >= L.d2_c2h2)) {
    return { zone: "D2", label: "D2 - Phóng điện năng lượng cao (Tam giác Duval)" };
  }
  if (a >= L.d_c2h2 && e <= L.d1_c2h4) {
    return { zone: "D1", label: "D1 - Phóng điện năng lượng thấp (Tam giác Duval)" };
  }

  if (a <= L.t3_c2h2 && e > L.t2_c2h4) {
    return { zone: "T3", label: "T3 - Tăng nhiệt, t>700°C (Tam giác Duval, vùng %C2H4 cao)" };
  }

  return {
    zone: "D+T",
    label: "D+T - Vùng chồng lấn phóng điện/tăng nhiệt (ranh giới không phân định rõ trong Tam giác Duval gốc IEC60599 Annex B)",
  };
}

/**
 * Tọa độ (x,y) để vẽ điểm trên tam giác đều (đỉnh CH4 ở trên, C2H2 dưới-trái, C2H4 dưới-phải),
 * cạnh đáy = 100 đơn vị, chiều cao = 100*sqrt(3)/2 ≈ 86,6 đơn vị.
 */
function duvalPlotXY(pct) {
  const h = 50 * Math.sqrt(3);
  const x = (pct.pctCH4 / 100) * 50 + (pct.pctC2H4 / 100) * 100;
  const y = (pct.pctCH4 / 100) * h;
  return { x, y };
}

/**
 * Đa giác 7 vùng Tam giác Duval 1 dựng từ Bảng 67 HIỆN HÀNH (QD1901_BANG67_DUVAL — Admin cấu hình được), cùng
 * ranh giới với classifyDuval1(). Mỗi đỉnh là [a, e] = [%C2H2, %C2H4] (%CH4 = 100 − a − e).
 * label: [a, e] chỗ ghi mã vùng — TÍNH từ đa giác (duvalZoneLabelPoint()), không ghi cứng, nên đổi Bảng 67 thì
 * nhãn dời theo. PD (dải rất hẹp sát đỉnh CH4) có small: true — nơi vẽ ghi nhãn cạnh đỉnh, ngoài vùng.
 * Dùng chung cho tab Khí hòa tan, Xu hướng, Điều 54 (ui-dieu54-charts.js) và bản di động.
 * @returns {Array<{code:string, key:string, poly:number[][], label:number[], small?:boolean}>}
 */
let _duvalZonesCache = { key: "", zones: /** @type {any[]} */ ([]) };
function duvalZones() {
  const L = QD1901_BANG67_DUVAL;
  const cacheKey = JSON.stringify(L);
  if (_duvalZonesCache.key === cacheKey) return _duvalZonesCache.zones.map((z) => ({ ...z, poly: z.poly.map((p) => p.slice()), label: z.label.slice() }));
  const pdA = 100 - L.pd_ch4, t = L.t_c2h2, t1 = L.t1_c2h4, t2 = L.t2_c2h4, t3 = L.t3_c2h2;
  const d = L.d_c2h2, d1 = L.d1_c2h4, d2e = L.d2_c2h4, d2a = L.d2_c2h2;
  const zones = [
    { code: "PD", key: "PD", poly: [[0, 0], [0, pdA], [pdA, 0]], small: true },
    { code: "T1", key: "T1", poly: [[0, pdA], [0, t1], [t, t1], [t, 0], [pdA, 0]] },
    { code: "T2", key: "T2", poly: [[0, t1], [0, t2], [t, t2], [t, t1]] },
    { code: "T3", key: "T3", poly: [[0, t2], [0, 100], [t3, 100 - t3], [t3, t2]] },
    { code: "D1", key: "D1", poly: [[d, 0], [100, 0], [100 - d1, d1], [d, d1]] },
    { code: "D2", key: "D2", poly: [[d, d1], [100 - d1, d1], [d2a, 100 - d2a], [d2a, d2e], [d, d2e]] },
    { code: "D+T", key: "DT", poly: [[t, 0], [d, 0], [d, d2e], [d2a, d2e], [d2a, 100 - d2a], [t3, 100 - t3], [t3, t2], [t, t2]] },
  ];
  _duvalZonesCache = { key: cacheKey, zones: zones.map((z) => ({ ...z, label: duvalZoneLabelPoint(z.poly) })) };
  return duvalZones();
}

/**
 * Điểm ghi nhãn của 1 vùng = điểm nằm SÂU NHẤT trong đa giác (xa các cạnh nhất, đo trên tam giác đều thật), nên
 * luôn nằm trong vùng kể cả vùng lõm (D+T). Đa giác cho theo [a, e]; trả về [a, e].
 * @param {number[][]} poly
 * @returns {number[]}
 */
function duvalZoneLabelPoint(poly) {
  const xy = poly.map(([a, e]) => {
    const p = duvalPlotXY({ pctCH4: 100 - a - e, pctC2H4: e, pctC2H2: a });
    return [p.x, p.y];
  });
  const inside = (x, y) => {
    let r = false;
    for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
      const [xi, yi] = xy[i], [xj, yj] = xy[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
    }
    return r;
  };
  const edgeDist = (x, y) => {
    let best = Infinity;
    for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
      const [x1, y1] = xy[j], [x2, y2] = xy[i];
      const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
      const k = len2 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(x - (x1 + k * dx), y - (y1 + k * dy)));
    }
    return best;
  };
  // Trọng tâm diện tích — dùng để chọn giữa các điểm sâu gần bằng nhau (dải đều như T2 -> nhãn ở giữa dải).
  let A2 = 0, cx = 0, cy = 0;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) {
    const c = xy[j][0] * xy[i][1] - xy[i][0] * xy[j][1];
    A2 += c; cx += (xy[j][0] + xy[i][0]) * c; cy += (xy[j][1] + xy[i][1]) * c;
  }
  cx /= 3 * A2; cy /= 3 * A2;
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const step = Math.max(0.05, Math.min(maxX - minX, maxY - minY) / 40);
  const cand = [];
  for (let x = minX; x <= maxX; x += step) {
    for (let y = minY; y <= maxY; y += step) if (inside(x, y)) cand.push([x, y, edgeDist(x, y)]);
  }
  if (!cand.length) return [poly[0][0], poly[0][1]];
  const bd = Math.max(...cand.map((c) => c[2]));
  let best = cand[0], bestC = Infinity;
  cand.forEach((c) => {
    if (c[2] < bd * 0.97) return;
    const dc = Math.hypot(c[0] - cx, c[1] - cy);
    if (dc < bestC) { bestC = dc; best = c; }
  });
  const [bx, by] = best;
  const m = (by / (50 * Math.sqrt(3))) * 100;
  const e = bx - m / 2;
  return [100 - m - e, e];
}

/**
 * Hàm tiện ích tổng hợp: từ 1 bộ khí -> % chuẩn hóa + phân vùng (hoặc null nếu không đủ dữ liệu).
 */
function diagnoseDuval1(gases, kphGases) {
  const isKph = (g) => Boolean(kphGases && (kphGases[g] || (Array.isArray(kphGases) && kphGases.includes(g))));
  if (kphGases && isKph("C2H2") && isKph("C2H4")) {
    return null;
  }
  const pct = normalizeDuval(gases);
  if (!pct) return null;
  const result = classifyDuval1(pct);
  return { ...pct, ...result, xy: duvalPlotXY(pct) };
}


// ---------------------------------------------------------------------------
// 5b) Bảng 66 — PHẦN TRÊN (9 dòng, mốc 0,1 – 1 – 3) của Điều 54 QĐ1901. Phần DƯỚI của cùng Bảng 66
//     (PD/D1/D2/T1/T2/T3 = Table 1 IEC 60599) tra bằng diagnoseRatios() ở trên.
//     Văn bản không nói rõ cận nào được tính vào → quy ước: CẬN DƯỚI TÍNH VÀO, CẬN TRÊN KHÔNG TÍNH
//     (vd "0,1–1" = 0,1 ≤ x < 1; ">1" = x ≥ 1; "<0,1" = x < 0,1). Mỗi khoảng [lo, hi], null = không giới hạn.
//     Tổ hợp không khớp dòng nào (vd <0,1 / <0,1 / 1–3) → "Ngoài bảng".
//     family: nhóm màu dùng chung với mã IEC/Duval để hiển thị (N = bình thường).
// ---------------------------------------------------------------------------
const QD1901_BANG66_CODE9 = [
  { id: 1, short: "Bình thường", family: "N", label: "Tình trạng bình thường", g: [null, 0.1], h: [0.1, 1], i: [null, 1],
    example: "Tình trạng già hoá bình thường." },
  { id: 2, short: "PD thấp", family: "PD", label: "Phóng điện cục bộ năng lượng thấp", g: [null, 0.1], h: [null, 0.1], i: [null, 1],
    example: "Phóng điện trong các khoảng khí tạo ra bởi dầu không thấm hết hoặc ẩm cách điện." },
  { id: 3, short: "PD cao", family: "PD", label: "Phóng điện cục bộ năng lượng cao", g: [0.1, 3], h: [null, 0.1], i: [null, 1],
    example: "Phóng điện trong các khoảng khí tạo ra bởi dầu không thấm hết hoặc ẩm cách điện và dẫn đến để lại vết hoặc thủng cách điện." },
  { id: 4, short: "PĐ thấp", family: "D1", label: "Phóng điện năng lượng thấp", g: [0.1, null], h: [0.1, 1], i: [1, 3],
    example: "Phát tia lửa điện liên tục trong dầu giữa các chỗ nối điện thế khác nhau hoặc điện thế trôi. Chọc thủng dầu giữa các chất liệu cứng." },
  { id: 5, short: "PĐ cao", family: "D2", label: "Phóng điện năng lượng cao", g: [0.1, 3], h: [0.1, 1], i: [3, null],
    example: "Phóng điện hồ quang; tia lửa điện; chọc thủng dầu giữa các cuộn dây hoặc các bối dây hoặc giữa các bối dây với đất." },
  { id: 6, short: "Nhiệt <150", family: "T1", label: "Khuyết tật nhiệt độ thấp (<150°C)", g: [null, 0.1], h: [0.1, 1], i: [1, 3],
    example: "Quá nhiệt dây dẫn điện." },
  { id: 7, short: "Nhiệt 150–300", family: "T1", label: "Khuyết tật tăng nhiệt trong khoảng nhiệt độ thấp (150–300°C)", g: [null, 0.1], h: [1, null], i: [null, 1],
    example: "Quá nhiệt cục bộ lõi từ do tập trung từ thông. Sự tăng nhiệt của điểm nóng." },
  { id: 8, short: "Nhiệt 300–700", family: "T2", label: "Khuyết tật tăng nhiệt trong khoảng nhiệt độ trung bình (300–700°C)", g: [null, 0.1], h: [1, null], i: [1, 3],
    example: "Quá nhiệt cục bộ lõi từ do tập trung từ thông. Sự tăng nhiệt và tiếp tục tăng cao của điểm nóng." },
  { id: 9, short: "Nhiệt >700", family: "T3", label: "Khuyết tật tăng nhiệt trong khoảng nhiệt độ cao (>700°C)", g: [null, 0.1], h: [1, null], i: [3, null],
    example: "Điểm nóng trong lõi từ; quá nhiệt đồng do dòng Phucô, tiếp điểm kém; dòng quẩn trong lõi từ hoặc vỏ máy." },
];
// Các mốc của phần 9 dòng — vạch ngang trên đồ thị xu hướng 3 tỷ số.
const BANG66_CODE9_MARKS = [0.1, 1, 3];

function bang66NumText(v) {
  return String(v).replace(".", ",");
}

function bang66BandText(band) {
  const [lo, hi] = band;
  if (lo === null) return `< ${bang66NumText(hi)}`;
  if (hi === null) return `> ${bang66NumText(lo)}`;
  return `${bang66NumText(lo)}–${bang66NumText(hi)}`;
}

function bang66InBand(v, band) {
  const [lo, hi] = band;
  return (lo === null || v >= lo) && (hi === null || v < hi);
}

function bang66RatiosOk(ratios) {
  return Boolean(ratios) && ["c2h2_c2h4", "ch4_h2", "c2h4_c2h6"].every((k) => Number.isFinite(ratios[k]));
}

/**
 * Tra phần 9 dòng của Bảng 66. Trả về từng dòng kèm kết quả từng ô (để hiển thị đối chiếu) và dòng khớp.
 * @param {{c2h2_c2h4:number, ch4_h2:number, c2h4_c2h6:number}} ratios giá trị THỰC (không dùng quy ước 999)
 * @returns {{rows:Array, match:{id:number, short:string, family:string, label:string}|null}|null} null nếu thiếu tỷ số
 */
function diagnoseBang66Code9(ratios) {
  if (!bang66RatiosOk(ratios)) return null;
  const v = { g: ratios.c2h2_c2h4, h: ratios.ch4_h2, i: ratios.c2h4_c2h6 };
  const rows = QD1901_BANG66_CODE9.map((r) => {
    const cells = {};
    ["g", "h", "i"].forEach((k) => { cells[k] = { text: bang66BandText(r[k]), ok: bang66InBand(v[k], r[k]) }; });
    return { id: r.id, short: r.short, family: r.family, label: r.label, example: r.example, cells, match: cells.g.ok && cells.h.ok && cells.i.ok };
  });
  return { rows, match: rows.find((r) => r.match) || null };
}

/**
 * Từng ô của bảng sơ bộ PD/D/T (ngay dưới Bảng 66) — cùng điều kiện với diagnoseSimplifiedPDT(). Ô "–" = không xét.
 * @returns {Array<{code, label, cells:{g,h,i}, match:boolean}>|null}
 */
function bang66PdtCells(ratios) {
  if (!bang66RatiosOk(ratios)) return null;
  const P = QD1901_BANG66_PDT;
  const t = bang66NumText;
  const ns = { ok: true, ns: true, text: "–" };
  const g = ratios.c2h2_c2h4, h = ratios.ch4_h2;
  const defs = [
    { code: "PD", label: "Phóng điện cục bộ", cells: { g: ns, h: { ok: h < P.pd_h_max, text: `< ${t(P.pd_h_max)}` }, i: ns } },
    { code: "D", label: "Phóng điện", cells: { g: { ok: g > P.dt_g, text: `> ${t(P.dt_g)}` }, h: ns, i: ns } },
    { code: "T", label: "Lỗi tăng nhiệt", cells: { g: { ok: g < P.dt_g, text: `< ${t(P.dt_g)}` }, h: ns, i: ns } },
  ];
  return defs.map((d) => ({ ...d, match: d.cells.g.ok && d.cells.h.ok && d.cells.i.ok }));
}

/**
 * Từng ô của phần DƯỚI Bảng 66 (PD/D1/D2/T1/T2/T3 = Table 1 IEC 60599) — cùng điều kiện so sánh với
 * diagnoseRatios() (ngưỡng hiện hành QD1901_BANG66_TABLE1, ngưỡng PD theo loại thiết bị). Ô "NS" = không xét.
 * @returns {Array<{code, label, cells:{g,h,i}, match:boolean}>|null}
 */
function bang66IecCells(ratios, pdThreshold) {
  if (!bang66RatiosOk(ratios)) return null;
  const T = QD1901_BANG66_TABLE1;
  const pd = pdThreshold === undefined || pdThreshold === null ? DEFAULT_PD_THRESHOLD : pdThreshold;
  const t = bang66NumText;
  const lt = (x) => ({ test: (v) => v < x, text: `< ${t(x)}` });
  const gt = (x) => ({ test: (v) => v > x, text: `> ${t(x)}` });
  const rng = (a, b) => ({ test: (v) => v >= a && v <= b, text: `${t(a)}–${t(b)}` });
  const ns = { test: () => true, text: "NS", ns: true };
  const defs = [
    { code: "PD", label: "Phóng điện cục bộ", g: ns, h: lt(pd), i: lt(T.PD.i_max) },
    { code: "D1", label: "Phóng điện năng lượng thấp", g: gt(T.D1.g_min), h: rng(T.D1.h_min, T.D1.h_max), i: gt(T.D1.i_min) },
    { code: "D2", label: "Phóng điện năng lượng cao", g: rng(T.D2.g_min, T.D2.g_max), h: rng(T.D2.h_min, T.D2.h_max), i: gt(T.D2.i_min) },
    { code: "T1", label: "Lỗi tăng nhiệt ở nhiệt độ thấp (<300°C)", g: ns, h: gt(T.T1.h_min), i: lt(T.T1.i_max) },
    { code: "T2", label: "Lỗi tăng nhiệt ở nhiệt độ trung bình (300–700°C)", g: lt(T.T2.g_max), h: gt(T.T2.h_min), i: rng(T.T2.i_min, T.T2.i_max) },
    { code: "T3", label: "Lỗi tăng nhiệt ở nhiệt độ cao (>700°C)", g: lt(T.T3.g_max), h: gt(T.T3.h_min), i: gt(T.T3.i_min) },
  ];
  const v = { g: ratios.c2h2_c2h4, h: ratios.ch4_h2, i: ratios.c2h4_c2h6 };
  return defs.map((d) => {
    /** @type {{g:{text:string, ok:boolean, ns:boolean}, h:{text:string, ok:boolean, ns:boolean}, i:{text:string, ok:boolean, ns:boolean}}} */
    const cells = /** @type {any} */ ({});
    ["g", "h", "i"].forEach((k) => { cells[k] = { text: d[k].text, ok: d[k].test(v[k]), ns: Boolean(d[k].ns) }; });
    return { code: d.code, label: d.label, cells, match: cells.g.ok && cells.h.ok && cells.i.ok };
  });
}

// ---------------------------------------------------------------------------
// 6b) Diễn biến LOẠI khiếm khuyết theo thời gian (tab Xu hướng): 3 tỷ số Bảng 66 / Table 1
//     IEC 60599 + vị trí trên Tam giác Duval 1 của từng lần đo.
//     Tỷ số cho biết LOẠI khiếm khuyết, không cho biết mức độ (mức độ xem nồng độ/tốc độ tăng).
//     Theo dõi theo thời gian để thấy khiếm khuyết có đổi bản chất không (vd T2 → T3, T → D).
//     - basis "abs": tỷ số trên giá trị đo (khí tích lũy trong dầu).
//     - basis "delta": tỷ số trên PHẦN TĂNG giữa 2 lần đo liên tiếp — IEC 60599 khuyến nghị khi
//       khí tăng đáng kể, để tách khí của khiếm khuyết đang hoạt động khỏi khí cũ còn trong dầu.
//       Không tính qua lần lọc/thay dầu (chuỗi bị đặt lại).
//     - applicable: chỉ có giá trị chẩn đoán chính thức khi có khí vượt giá trị điển hình
//       (Điều 54 QĐ1901 / mục 6.1(c) IEC 60599 — cùng điều kiện ratioApplicability()).
//     - Tỷ số < RATIO_TREND_FLOOR (kể cả tử số = 0/KPH, tỷ số thực = 0): không vẽ được/không có ý nghĩa
//       trên trục log (mốc nhỏ nhất của Bảng 66 là 0,1) → value = RATIO_TREND_FLOOR, censored = true
//       ("< 0,01"), raw giữ giá trị thật để tra Bảng 66. Mẫu số ≤ 0: không tính (null) — KHÔNG
//       dùng quy ước 999 của computeRatios() vì sẽ thành điểm giả trên đồ thị.
// ---------------------------------------------------------------------------

const RATIO_TREND_FLOOR = 0.01;
const RATIO_TREND_DEFS = [
  { key: "c2h2_c2h4", num: "C2H2", den: "C2H4" },
  { key: "ch4_h2", num: "CH4", den: "H2" },
  { key: "c2h4_c2h6", num: "C2H4", den: "C2H6" },
];

/** Các mốc chi tiết của phần PD/D1/D2/T1/T2/T3 Bảng 66 + bảng sơ bộ PD/D/T ngay dưới (hiện hành, kể cả khi đã
 *  cấu hình lại) cho từng tỷ số — để kẻ vạch ngang. */
function bang66RatioThresholds(pdThreshold) {
  const T = QD1901_BANG66_TABLE1;
  const P = QD1901_BANG66_PDT;
  const pd = pdThreshold === undefined || pdThreshold === null ? DEFAULT_PD_THRESHOLD : pdThreshold;
  const uniq = (arr) => Array.from(new Set(arr.filter((v) => Number.isFinite(v) && v > 0))).sort((a, b) => a - b);
  return {
    c2h2_c2h4: uniq([T.D1.g_min, T.D2.g_min, T.D2.g_max, T.T2.g_max, T.T3.g_max, P.dt_g]),
    ch4_h2: uniq([pd, T.D1.h_min, T.D1.h_max, T.D2.h_min, T.D2.h_max, T.T1.h_min, P.pd_h_max]),
    c2h4_c2h6: uniq([T.PD.i_max, T.D1.i_min, T.D2.i_min, T.T1.i_max, T.T2.i_max, T.T3.i_min]),
  };
}

function faultRatioPoint(n, d) {
  if (!(d > 0) || !(n >= 0)) return null;
  const raw = n / d;
  if (raw < RATIO_TREND_FLOOR) return { value: RATIO_TREND_FLOOR, raw, censored: true };
  return { value: raw, raw, censored: false };
}

/**
 * @param {Array<{date:number, gases:Object, treated?:boolean, exceedCount:number}>} series lần đo của
 *   CÙNG 1 thiết bị/pha, đã sắp tăng dần theo ngày. treated = lần đo này ngay sau lọc/thay dầu.
 * @param {{basis?: "abs"|"delta", pdThreshold?: number}} [opts]
 * @returns {Array<{date:number, prevDate:number|null, gases:Object, ratios:Object, code:string|null,
 *   codeLabel:string|null, duval:Object|null, applicable:boolean}>}
 */
function buildFaultEvolution(series, opts) {
  const basis = opts && opts.basis === "delta" ? "delta" : "abs";
  const pd = opts && opts.pdThreshold !== undefined && opts.pdThreshold !== null ? opts.pdThreshold : DEFAULT_PD_THRESHOLD;
  const rows = [];
  (series || []).forEach((cur, i) => {
    let gases;
    let prevDate = null;
    if (basis === "abs") {
      gases = {};
      GASES.forEach((g) => { gases[g] = num(cur.gases[g]); });
    } else {
      if (i === 0 || cur.treated) return;
      const prev = series[i - 1];
      prevDate = prev.date;
      gases = {};
      GASES.forEach((g) => { gases[g] = num(cur.gases[g]) - num(prev.gases[g]); });
      if (!["H2", "CH4", "C2H6", "C2H4", "C2H2"].some((g) => gases[g] > 0)) return;
    }

    const ratios = {};
    RATIO_TREND_DEFS.forEach((d) => { ratios[d.key] = faultRatioPoint(gases[d.num], gases[d.den]); });

    let code = null;
    let codeLabel = null;
    if (RATIO_TREND_DEFS.every((d) => ratios[d.key])) {
      codeLabel = diagnoseRatios({
        c2h2_c2h4: ratios.c2h2_c2h4.raw, ch4_h2: ratios.ch4_h2.raw, c2h4_c2h6: ratios.c2h4_c2h6.raw,
      }, pd);
      code = codeLabel === NO_DIAGNOSIS ? "Ngoài bảng" : codeLabel.split(" - ")[0];
    }
    // Điều 54: tỷ lệ không nằm trong bảng trên → dùng bảng sơ bộ PD/D/T ngay dưới.
    let codeSimplified = null;
    if (code === "Ngoài bảng") {
      const simp = diagnoseSimplifiedPDT({ c2h2_c2h4: ratios.c2h2_c2h4.raw, ch4_h2: ratios.ch4_h2.raw });
      codeSimplified = simp ? simp.codes.join("+") : null;
    }
    // Phần 9 dòng của Bảng 66 (mốc 0,1 – 1 – 3) — tra trên giá trị THỰC (raw), kể cả tỷ số < 0,01.
    let code9 = null;
    if (RATIO_TREND_DEFS.every((d) => ratios[d.key])) {
      const res = diagnoseBang66Code9({ c2h2_c2h4: ratios.c2h2_c2h4.raw, ch4_h2: ratios.ch4_h2.raw, c2h4_c2h6: ratios.c2h4_c2h6.raw });
      code9 = res.match
        ? { id: res.match.id, short: res.match.short, family: res.match.family, label: res.match.label }
        : { id: null, short: "Ngoài bảng", family: null, label: "Không khớp dòng nào của phần 9 dòng Bảng 66" };
    }

    let duval = null;
    if (gases.CH4 >= 0 && gases.C2H4 >= 0 && gases.C2H2 >= 0) {
      const pct = normalizeDuval(gases);
      if (pct) duval = { ...pct, ...classifyDuval1(pct), xy: duvalPlotXY(pct) };
    }

    rows.push({ index: i, date: cur.date, prevDate, gases, ratios, code, codeLabel, codeSimplified, code9, duval, applicable: (cur.exceedCount || 0) > 0 });
  });
  return rows;
}

// ---------------------------------------------------------------------------
// 7) Tốc độ tăng hàm lượng khí giữa 2 lần đo (ppm/năm, Bảng 65, Điều 54 QĐ1901)
// ---------------------------------------------------------------------------

/**
 * @param {object} prevGases, {object} currGases  cùng đơn vị ppm
 * @param {number} deltaDays  số ngày giữa 2 lần đo
 * @param {object} rateRanges { gas: [lo, hi] } ppm/năm — mặc định Bảng 65 hoặc NSX nếu có cấu hình
 * @param {string} equipmentType dùng để ghi chú áp dụng chính thức (MBA) hay tham khảo (khác)
 */
function computeRateOfChange(prevGases, currGases, deltaDays, rateRanges, equipmentType, kphGases) {
  if (!deltaDays || deltaDays <= 0) return null;
  const official = equipmentType === EQUIPMENT_TYPES.MBA;
  const isKph = (g) => Boolean(kphGases && (kphGases[g] || (Array.isArray(kphGases) && kphGases.includes(g))));
  return GASES.map((gas) => {
    const before = num(prevGases[gas]);
    const after = num(currGases[gas]);
    const delta = after - before;
    const gasIsKph = isKph(gas);
    const ratePerYear = gasIsKph ? 0 : (delta / deltaDays) * 365;
    const ratePerMonth = gasIsKph || before === 0 ? null : (delta / before) / (deltaDays / 30) * 100;
    const [lo, hi] = (rateRanges && rateRanges[gas]) || QD1901_BANG65_RATE[gas];
    let verdict;
    if (gasIsKph) verdict = "Dưới ngưỡng phát hiện (KPH) — bình thường";
    else if (delta < 0) verdict = "Giảm — có thể do lọc/xử lý/thay dầu, hoặc khiếm khuyết cũ ngừng phát triển";
    else if (ratePerYear > hi) verdict = `⚠ Vượt cận trên ${REGULATION_CITATIONS.BANG65_RATE} — nghi khiếm khuyết đang phát triển`;
    // Điều 54: "Nếu độ tăng hàm lượng khí thấp hơn khoảng giá trị tốc độ tăng hàm lượng khí điển hình,
    // kiểm tra lỗi đo lường hoặc do xử lý dầu gần đây, tiếp tục theo dõi định kỳ".
    else if (ratePerYear < lo) verdict = `Dưới cận dưới ${REGULATION_CITATIONS.BANG65_RATE} — kiểm tra lỗi đo lường hoặc do xử lý dầu gần đây; tiếp tục theo dõi định kỳ`;
    else verdict = `Trong khoảng điển hình ${REGULATION_CITATIONS.BANG65_RATE}`;
    return {
      gas, before, after, delta,
      ratePerYear: round1(ratePerYear),
      ratePerMonth: ratePerMonth === null ? null : round1(ratePerMonth),
      rangeLo: lo, rangeHi: hi, verdict,
      officialForEquipment: official,
      isKph: gasIsKph,
    };
  });
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/**
 * Tốc độ sinh khí (%/tháng) của TỔNG lượng khí cháy (TCG) giữa 2 lần đo — cùng công
 * thức ratePerMonth với computeRateOfChange() ở trên. Khác chỗ: Bảng 65 (Điều 54
 * QĐ1901) chỉ quy định khoảng tham chiếu ppm/năm cho TỪNG khí riêng lẻ, KHÔNG có
 * khoảng tham chiếu cho TCG — nên hàm này chỉ trả về số liệu %/tháng để tham khảo
 * (dùng khi xuất BBTN, xem tcg_toc ở bbtn-export.js), không có rangeLo/rangeHi/verdict
 * như computeRateOfChange().
 * @param {number} prevTcg, {number} currTcg  ppm (kết quả computeTCG())
 * @param {number} deltaDays  số ngày giữa 2 lần đo
 */
function computeTcgRateOfChange(prevTcg, currTcg, deltaDays) {
  if (!deltaDays || deltaDays <= 0) return null;
  const before = num(prevTcg);
  const after = num(currTcg);
  const delta = after - before;
  const ratePerMonth = before === 0 ? null : (delta / before) / (deltaDays / 30) * 100;
  return {
    before: round1(before),
    after: round1(after),
    delta: round1(delta),
    ratePerMonth: ratePerMonth === null ? null : round1(ratePerMonth),
  };
}


// ---------------------------------------------------------------------------
// 7bis) "Đánh giá các tỷ lệ bổ sung" (Điều 54 QĐ1901, ngay sau Bảng 66) + Tổng hàm
//   lượng khí hòa tan (Bảng 63) — CẢ HAI đều KHÁC bộ 3 tỷ lệ chính (computeRatios()/
//   diagnoseRatios() ở trên, dùng để tra mã khiếm khuyết Bảng 66): đây là 2 chỉ tiêu
//   PHỤ, chỉ mang tính tham khảo bổ sung, KHÔNG dùng để tra mã PD/D1/D2/T1/T2/T3.
// ---------------------------------------------------------------------------



/**
 * Tổng hàm lượng khí hòa tan (%) theo Bảng 63 — CỘNG DỒN CẢ N2, O2, khác hẳn TCG ở
 * computeTCG() (chỉ cộng 6 khí cháy, không có CO2 lẫn N2/O2). Quy đổi ppm -> %: 1% =
 * 10.000 ppm (cùng đơn vị nồng độ thể tích khí/dầu, μL/L). Bắt buộc có CẢ N2 LẪN O2 vì
 * N2 thường chiếm tỷ trọng lớn nhất trong tổng khí hòa tan (hàng chục nghìn ppm ở thiết
 * bị thở tự do với khí quyển) — thiếu 1 trong 2 sẽ làm tổng bị tính thấp giả tạo, không
 * dùng để so Bảng 63 được.
 * @param {object} gases 7 khí GASES (ppm)
 * @param {number|null} n2, {number|null} o2  ppm, hoặc null nếu chưa nhập
 * @returns {number|null} % (null nếu thiếu N2 hoặc O2)
 */
function computeTotalDissolvedGasPercent(gases, n2, o2) {
  if (n2 === null || n2 === undefined || o2 === null || o2 === undefined) return null;
  const sum = GASES.reduce((s, g) => s + num(gases[g]), 0) + num(n2) + num(o2);
  return sum / 10000;
}

/**
 * Đánh giá Bảng 63 — CHỈ trả verdict Đạt/Không đạt khi applicable=true (đúng điều kiện
 * áp dụng của Bảng 63: dầu mới/sau sửa chữa thay dầu hoặc lọc dầu). Khi applicable=false
 * (dầu đang vận hành định kỳ thông thường) vẫn trả limit để tham khảo nhưng verdict=null
 * — không tự kết luận đạt/không đạt cho trường hợp Bảng 63 không áp dụng chính thức.
 * @param {number|null} totalPercent kết quả computeTotalDissolvedGasPercent()
 * @param {"110-220"|"500"} voltageClass
 * @param {boolean} applicable
 */
function evaluateBang63(totalPercent, voltageClass, applicable) {
  const limit = QD1901_BANG63_TDGC[voltageClass] ?? null;
  if (totalPercent === null || limit === null) return { limit, verdict: null, applicable: !!applicable };
  const verdict = applicable ? (totalPercent < limit ? "Đạt" : "Không đạt") : null;
  return { limit, verdict, applicable: !!applicable };
}

/**
 * "Đánh giá các tỷ lệ bổ sung", Điều 54 QĐ1901 (đoạn ngay sau Bảng 66):
 *  - CO2/CO: luôn tính được (CO, CO2 là 2 trong 7 khí bắt buộc).
 *  - O2/N2: chỉ tính được khi có CẢ N2 VÀ O2 (tùy chọn — xem computeTotalDissolvedGasPercent()).
 * CHỈ dùng đúng các mốc/điều kiện QĐ1901 nêu rõ để kết luận; giá trị nằm ngoài các mốc
 * đó chỉ hiển thị con số kèm ghi chú giới hạn, không tự suy diễn thêm ngưỡng ngoài văn
 * bản gốc (văn bản chỉ cho 1 mốc tham khảo O2/N2 ~ 0,5 "bình thường", không có thang đầy đủ).
 * @param {GasReading} gases 7 khí GASES (ppm)
 * @param {number|null} n2  ppm, hoặc null nếu chưa nhập
 * @param {number|null} o2  ppm, hoặc null nếu chưa nhập
 */
function diagnoseAdditionalRatios(gases, n2, o2) {
  const co = num(gases.CO), co2 = num(gases.CO2);
  const co2_co = co === 0 ? (co2 === 0 ? null : 999) : co2 / co;
  const R = DIEU54_ADDITIONAL_RATIOS; // ngưỡng cấu hình được (dga-logic-core.js)
  const vn = (v) => Number(v).toLocaleString("vi-VN");
  let co2coNote;
  let co2coCase = null; // "carbonization" (CO2/CO thấp + CO cao) | "overheat" (CO2/CO cao + CO2 cao) | null
  if (co2_co === null) {
    co2coNote = "Không đủ dữ liệu để tính (CO và CO2 đều bằng 0).";
  } else if (co2_co < R.co2co_low && co > R.co_min) {
    co2coCase = "carbonization";
    co2coNote = `CO2/CO < ${vn(R.co2co_low)} và CO > ${vnNum(R.co_min)} ppm — có khả năng liên quan đến giấy cách điện bị carbon hóa, cần xác nhận bằng phân tích furanic hoặc đo độ trùng hợp giấy.`;
  } else if (co2_co > R.co2co_high && co2 > R.co2_min) {
    co2coCase = "overheat";
    co2coNote = `CO2/CO > ${vn(R.co2co_high)} và CO2 > ${vn(R.co2_min)} ppm — có thể do quá nhiệt nhẹ (<160°C) hoặc oxy hóa dầu, đặc biệt ở máy biến áp hở.`;
  } else {
    co2coNote = `Không rơi vào 2 điều kiện cảnh báo bổ sung của Điều 54 (CO2/CO<${vn(R.co2co_low)} và CO>${vnNum(R.co_min)} ppm; hoặc CO2/CO>${vn(R.co2co_high)} và CO2>${vn(R.co2_min)} ppm).`;
  }

  const hasN2O2 = n2 !== null && n2 !== undefined && o2 !== null && o2 !== undefined && num(n2) > 0;
  let o2_n2 = null;
  let o2n2Note = "Chưa nhập đủ N2/O2 — bỏ qua tỷ lệ O2/N2.";
  if (hasN2O2) {
    o2_n2 = num(o2) / num(n2);
    if (o2_n2 < R.o2n2_low) {
      o2n2Note = `O2/N2 < ${vn(R.o2n2_low)} — tiêu thụ oxy quá mức do oxy hóa dầu hoặc lão hóa giấy cách điện.`;
    } else {
      o2n2Note = `QĐ1901 chỉ nêu mốc tham khảo O2/N2 ~ ${vn(R.o2n2_normal)} là bình thường ở thiết bị có tiếp xúc với không khí; văn bản không có thang đầy đủ để phân loại chính xác các giá trị khác — cần đối chiếu thêm kết cấu bình dầu phụ (có màng ngăn hay không) và thực tế vận hành trước khi kết luận.`;
    }
  }

  return {
    co2_co: co2_co === null ? null : round1(co2_co),
    co2coNote,
    co2coCase,
    // O2/N2 hiển thị: CẮT (không làm tròn) ở 3 chữ số — làm tròn có thể đẩy 0,2998 thành "0,3" trong khi
    // số thực vẫn < 0,3 (có cảnh báo), gây mâu thuẫn. Cắt bớt thì số < 0,3 luôn hiện ra < 0,3.
    o2_n2: o2_n2 === null ? null : Math.floor(o2_n2 * 1000 + 1e-9) / 1000, // +1e-9: bù sai số dấu phẩy động (4,35*1000 = 4349,999…)
    // Giá trị CHƯA làm tròn — dùng để so ngưỡng (dieu54AdditionalFlags), tránh bỏ sót VD O2/N2 = 0,27
    o2_n2_raw: o2_n2,
    co2_co_raw: co2_co,
    o2n2Note,
  };
}

// ---------------------------------------------------------------------------
// 8) Khuyến cáo tổng hợp — tổng hợp kết luận tuyệt đối + chẩn đoán tỷ lệ (Bảng 66) +
//    chẩn đoán Tam giác Duval + tốc độ sinh khí.
//    Chỉ mang tính hỗ trợ; không thay thế nguyên tắc đánh giá tổng thể tại Điều 3, QĐ1901.
// ---------------------------------------------------------------------------

/** Trích các cảnh báo THEO ĐIỀU KIỆN cụ thể mà Điều 54 QĐ1901 nêu rõ (Tỷ lệ bổ sung
 *  CO2/CO, O2/N2, và Tổng hàm lượng khí hòa tan Bảng 63) — tách riêng khỏi
 *  buildRecommendations() để dùng CHUNG cho khuyến cáo ở tab "DGA" VÀ rà soát tự động ở
 *  tab "Cảnh báo" (computeGasAlerts(), ui-alerts.js), tránh định nghĩa lại điều kiện ở
 *  2 nơi rồi lệch nhau. Chỉ trả về khi rơi vào điều kiện cảnh báo QĐ1901 nêu rõ (không
 *  lặp lại ghi chú "bình thường"/"chưa đủ dữ liệu" — những ghi chú đó đã hiển thị đầy đủ
 *  trong bảng kết quả riêng ở tab "DGA"). Trả về mảng chuỗi, rỗng nếu không có gì đáng
 *  cảnh báo. */
/** Cờ cảnh báo tỷ lệ bổ sung Điều 54: { co2co, o2n2 } — true khi rơi vào điều kiện cảnh báo. */
function dieu54AdditionalFlags(additionalRatios) {
  const a = additionalRatios;
  return {
    co2co: !!(a && a.co2_co !== null && a.co2coNote && a.co2coNote.startsWith("CO2/CO")),
    // So bằng SỐ THỰC chưa làm tròn (o2_n2_raw) với ngưỡng — o2_n2 chỉ làm tròn để HIỂN THỊ
    o2n2: !!(a && Number.isFinite(a.o2_n2_raw) && a.o2_n2_raw < DIEU54_ADDITIONAL_RATIOS.o2n2_low),
  };
}

/** Điều 54 chỉ quy định cho MBA/Kháng dầu ("Phân tích khí hòa tan trong dầu MBA") — TI/TU, sứ xuyên,
 *  loại khác KHÔNG áp tỷ lệ bổ sung/Bảng 63. equipmentType không truyền -> coi như áp dụng (tương thích cũ). */
function dieu54Applies(equipmentType) {
  return equipmentType === undefined || equipmentType === null || equipmentType === "" || equipmentType === EQUIPMENT_TYPES.MBA;
}

function dieu54AdvisoryMessages({ additionalRatios, bang63, equipmentType }) {
  const msgs = [];
  if (!dieu54Applies(equipmentType)) return msgs;
  const flags = dieu54AdditionalFlags(additionalRatios);
  if (flags.co2co) msgs.push(`Tỷ lệ bổ sung CO2/CO (Điều 54): ${additionalRatios.co2coNote}`);
  if (flags.o2n2) msgs.push(`Tỷ lệ bổ sung O2/N2 (Điều 54): ${additionalRatios.o2n2Note}`);
  if (bang63 && bang63.verdict === "Không đạt") {
    msgs.push(
      `⚠ Tổng hàm lượng khí hòa tan vượt ngưỡng ${REGULATION_CITATIONS.BANG63_TDGC} (cấp điện áp áp dụng: <${bang63.limit}%) — áp dụng cho dầu mới/sau ` +
      `sửa chữa có thay dầu hoặc lọc dầu; khuyến cáo kiểm tra lại quy trình xử lý dầu (chân không hóa/lọc khí) trước khi ` +
      `đưa thiết bị vào vận hành chính thức.`
    );
  }
  return msgs;
}

/** Hành động khuyến cáo RIÊNG cho từng điều kiện Điều 54 (cột "Khuyến cáo" tab "Cảnh báo"):
 *  CO2/CO thấp + CO cao (carbon hóa giấy), CO2/CO cao + CO2 cao (quá nhiệt nhẹ/oxy hóa dầu),
 *  O2/N2 thấp (tiêu thụ oxy), Bảng 63. Ngưỡng lấy từ DIEU54_ADDITIONAL_RATIOS (cấu hình được).
 *  Trả về mảng chuỗi — rỗng nếu không rơi vào điều kiện nào / thiết bị không phải MBA/Kháng. */
function dieu54ActionMessages({ additionalRatios, bang63, equipmentType }) {
  const acts = [];
  if (!dieu54Applies(equipmentType)) return acts;
  const a = additionalRatios;
  const R = DIEU54_ADDITIONAL_RATIOS;
  const vn = (v) => Number(v).toLocaleString("vi-VN");
  const flags = dieu54AdditionalFlags(a);
  if (flags.co2co && a.co2coCase === "carbonization") {
    acts.push(
      `CO2/CO = ${vn(a.co2_co)} < ${vn(R.co2co_low)} và CO > ${vnNum(R.co_min)} ppm (nghi giấy cách điện bị carbon hóa): ` +
      `lấy mẫu dầu phân tích hợp chất furan (2-FAL) và/hoặc đo độ trùng hợp giấy (DP) để xác nhận; rút ngắn chu kỳ ` +
      `lấy mẫu DGA, theo dõi tốc độ tăng CO, CO2; đối chiếu chẩn đoán Bảng 66/Tam giác Duval (sự cố nhiệt/phóng điện có liên quan giấy).`
    );
  } else if (flags.co2co && a.co2coCase === "overheat") {
    acts.push(
      `CO2/CO = ${vn(a.co2_co)} > ${vn(R.co2co_high)} và CO2 > ${vn(R.co2_min)} ppm (nghi quá nhiệt nhẹ <160°C hoặc oxy hóa dầu): ` +
      `kiểm tra chế độ mang tải, nhiệt độ dầu/cuộn dây và hệ thống làm mát (quạt, bơm, bộ tản nhiệt); với MBA hở (bình dầu ` +
      `phụ không màng ngăn) kiểm tra bình hút ẩm/silicagel; thí nghiệm chỉ số axit, sức căng bề mặt, tgδ dầu để đánh giá mức oxy hóa; theo dõi xu hướng CO2.`
    );
  }
  if (flags.o2n2) {
    acts.push(
      `O2/N2 = ${vn(a.o2_n2)} < ${vn(R.o2n2_low)} (tiêu thụ oxy quá mức do oxy hóa dầu hoặc lão hóa giấy): ` +
      `thí nghiệm chất lượng dầu (chỉ số axit, sức căng bề mặt, tgδ, cặn bùn) và phân tích furan để đánh giá lão hóa giấy; ` +
      `đối chiếu kết cấu bình dầu phụ (MBA kín/có màng ngăn thường có O2 thấp) và xu hướng O2, N2 các lần đo trước khi kết luận.`
    );
  }
  if (bang63 && bang63.verdict === "Không đạt") {
    acts.push(
      `Tổng hàm lượng khí hòa tan vượt ${REGULATION_CITATIONS.BANG63_TDGC} (<${bang63.limit}%): kiểm tra lại quy trình xử lý dầu ` +
      `(chân không hóa/lọc khí) trước khi đưa thiết bị vào vận hành chính thức.`
    );
  }
  return acts;
}

function buildRecommendations({ overallOk, exceedCount, diagnosis, duval, rateRows, condemningRows, additionalRatios, bang63, equipmentType, bushingCodes, gases }) {
  const recs = [];
  const rateWarnings = (rateRows || []).filter((r) => r.verdict && r.verdict.startsWith("⚠"));
  const condemnExceeded = condemningExceededRows(condemningRows);

  if (condemnExceeded.length > 0) {
    recs.push(
      `⚠ CẢNH BÁO NGHIÊM TRỌNG — VƯỢT NGƯỠNG LOẠI BỎ do nhà sản xuất quy định ở ${condemnExceeded.length} khí ` +
      `(${condemnExceeded.map((r) => `${r.gas}: ${r.value} > ${r.limit}`).join("; ")}) — đây là ngưỡng nghiêm trọng ` +
      `hơn mức "không đạt" thông thường; khuyến cáo báo cáo ngay cấp có thẩm quyền và xem xét ngừng vận hành/xử lý ` +
      `khẩn cấp theo quy trình nội bộ, không chờ đến chu kỳ giám sát tiếp theo.`
    );
  }
  if (overallOk && exceedCount === 0 && rateWarnings.length === 0 && condemnExceeded.length === 0) {
    recs.push("Kết quả trong giới hạn/khoảng điển hình — tiếp tục giám sát định kỳ theo chu kỳ quy định (Điều 3, 7, QĐ1901).");
  }
  if (!overallOk) {
    recs.push("Có khí vượt ngưỡng đạt/không đạt — đề nghị lấy mẫu bổ sung xác nhận (điện áp đánh thủng, tgδ, hàm lượng nước) và báo cáo cấp có thẩm quyền theo Điều 6, QĐ1901.");
  }
  if (equipmentType === EQUIPMENT_TYPES.BUSHING) {
    // Sứ xuyên: khuyến cáo riêng theo TỪNG mã Table A.10 đã khớp (có thể nhiều mã cùng
    // lúc — xem diagnoseBushingRatios()/diagnoseGasFault()) — KHÔNG dùng logic PD/D1/D2/T
    // chung bên dưới (dành cho Table 1/Bảng 66, cấu trúc 6 mã loại trừ nhau khác hẳn).
    if (bushingCodes && bushingCodes.length > 0) {
      const bushingMsgs = {
        PD: `Mã chẩn đoán Bảng A.10 (sứ xuyên, Annex A.5.3): PD — phóng điện cục bộ (CH4/H2 < ${vnNum(IEC_A10_BUSHING_RATIOS.pd_h_max)}) — khuyến cáo đo phóng điện cục bộ bổ sung nếu điều kiện cho phép.`,
        D: `Mã chẩn đoán Bảng A.10 (sứ xuyên, Annex A.5.3): D — phóng điện (C2H2/C2H4 > ${vnNum(IEC_A10_BUSHING_RATIOS.d_g_min)}) — khuyến cáo kiểm tra cách điện, siết lại kết nối, xem xét thí nghiệm điện môi bổ sung.`,
        T: `Mã chẩn đoán Bảng A.10 (sứ xuyên, Annex A.5.3): T — tăng nhiệt (C2H4/C2H6 > ${vnNum(IEC_A10_BUSHING_RATIOS.t_i_min)}) — khuyến cáo kiểm tra mối nối/tiếp xúc, tải vận hành, và nhiệt độ điểm nóng nếu có điều kiện đo.`,
        TP: "Mã chẩn đoán Bảng A.10 (sứ xuyên, Annex A.5.3): TP — CO2/CO bất thường (nghi liên quan cách điện giấy) — đối chiếu thêm mục 5.5 IEC60599:2022 (CO2/CO<3 thường nghi carbon hóa giấy, CO2/CO>10 có thể là quá nhiệt nhẹ giấy/oxy hóa dầu) và cân nhắc thử nghiệm furan nếu cần xác nhận thêm.",
      };
      bushingCodes.forEach((c) => { if (bushingMsgs[c]) recs.push(bushingMsgs[c]); });
    } else if (exceedCount > 0 && diagnosis && diagnosis !== NO_DIAGNOSIS) {
      recs.push(`Không mã nào khớp Bảng A.10 (sứ xuyên) — đã tự động dùng lại Table 1/Bảng 66 theo đúng chỉ dẫn của bảng gốc ("the general Table 1 should be used"): "${diagnosis}". Nên đối chiếu thêm ý kiến chuyên gia/nhà sản xuất sứ xuyên khi rơi vào trường hợp này (xem Note 5, Annex A.5.4 IEC60599:2022).`);
    }
  } else if (exceedCount > 0 && diagnosis && diagnosis !== NO_DIAGNOSIS) {
    if (diagnosis.startsWith("PD")) recs.push("Mã chẩn đoán Bảng 66: PD (phóng điện cục bộ) — khuyến cáo đo phóng điện cục bộ (PD) bổ sung nếu điều kiện cho phép.");
    else if (diagnosis.startsWith("D1") || diagnosis.startsWith("D2")) recs.push("Mã chẩn đoán Bảng 66: phóng điện (D1/D2) — khuyến cáo kiểm tra cách điện, siết lại kết nối, xem xét thí nghiệm điện môi bổ sung.");
    else if (diagnosis.startsWith("T")) recs.push("Mã chẩn đoán Bảng 66: tăng nhiệt (T1/T2/T3) — khuyến cáo kiểm tra mối nối/tiếp xúc, tải vận hành, và nhiệt độ điểm nóng nếu có điều kiện đo.");
  }
  if (duval && duval.zone) {
    if (duval.zone === "D+T") {
      recs.push("Tam giác Duval rơi vào vùng chồng lấn phóng điện/tăng nhiệt (D+T, ranh giới không phân định rõ trong hình gốc IEC60599 Annex B) — nên đối chiếu thêm với mã Bảng 66/Bảng A.10 và các pha/lần đo khác trước khi kết luận dạng sự cố.");
    } else if (equipmentType === EQUIPMENT_TYPES.BUSHING && bushingCodes && bushingCodes.length > 0) {
      // So khớp theo "họ" mã (Table A.10 gộp D1/D2 → "D", T1/T2/T3 → "T"; Duval Triangle 1
      // vẫn áp dụng nguyên cho sứ xuyên — Annex B: "Duval's triangle 1 for transformers,
      // bushings and cables" — nên chỉ cần khớp họ, không cần khớp đúng D1 hay D2...).
      const duvalFamily = duval.zone.startsWith("PD") ? "PD" : duval.zone.startsWith("D") ? "D" : duval.zone.startsWith("T") ? "T" : null;
      if (duvalFamily && bushingCodes.includes(duvalFamily)) {
        recs.push(`Tam giác Duval cho cùng họ kết quả với Bảng A.10 (mã ${duvalFamily}, Duval mã ${duval.zone}) — tăng độ tin cậy của chẩn đoán.`);
      } else {
        recs.push(`Lưu ý: Tam giác Duval cho mã ${duval.zone}, khác với các mã đã khớp Bảng A.10 (${bushingCodes.join(", ")}) ở trên — hai phương pháp có thể lệch nhau khi khí ở gần ranh giới vùng; nên đối chiếu thêm dữ liệu vận hành/pha khác trước khi kết luận.`);
      }
    } else if (diagnosis && diagnosis.startsWith(duval.zone)) {
      recs.push(`Tam giác Duval cho cùng kết quả với Bảng 66 (${duval.zone}) — tăng độ tin cậy của chẩn đoán.`);
    } else if (!diagnosis || !diagnosis.startsWith(duval.zone.split("/")[0])) {
      recs.push(`Lưu ý: Tam giác Duval cho mã ${duval.zone}, khác với mã tra theo Bảng 66/Ba tỷ số khí cơ bản ở trên — hai phương pháp có thể lệch nhau khi khí ở gần ranh giới vùng; nên đối chiếu thêm dữ liệu vận hành/pha khác trước khi kết luận.`);
    }
  }
  // Bảng 66 không khớp mã nào -> bảng đơn giản hóa PD/D/T (Điều 54) để xác định lỗi SƠ BỘ.
  if (gases && equipmentType !== EQUIPMENT_TYPES.BUSHING && diagnosis === NO_DIAGNOSIS) {
    const simple = diagnoseSimplifiedPDT(computeRatios(gases));
    if (simple) {
      recs.push(`Tỷ số khí không nằm trong giới hạn Bảng 66 — theo bảng đơn giản hóa của Điều 54, lỗi khiếm khuyết sơ bộ: ${simple.text}; đối chiếu thêm Tam giác Duval và biểu đồ tỷ số khí.`);
    }
  }
  // Lưu đồ Điều 54: khí vượt điển hình + tốc độ tăng cao -> kiểm tra nhiễm khí từ OLTC (C2H2/H2 > 2–3).
  if (gases && equipmentType === EQUIPMENT_TYPES.MBA && exceedCount > 0) {
    const oltc = oltcContaminationCheck(gases);
    if (oltc.level !== "none") {
      recs.push(
        `C2H2/H2 = ${vnNum(oltc.ratio)} ${oltc.level === "likely" ? `> ${vnNum(DIEU54_OLTC_C2H2_H2.likely)}` : `trong khoảng ${vnNum(DIEU54_OLTC_C2H2_H2.possible)}–${vnNum(DIEU54_OLTC_C2H2_H2.likely)}`} — ${oltc.level === "likely" ? "nghi ngờ rõ" : "có thể"} nhiễm khí từ khoang OLTC (Điều 54): lấy mẫu dầu khoang OLTC, phân tích khí hòa tan so sánh với khoang dầu chính, trừ khí nền từ OLTC để tính lại hàm lượng khí trong khoang dầu chính trước khi tra tỷ số khí; kiểm tra tiếp điểm chuyển nấc và độ kín giữa 2 khoang.`
      );
    }
  }
  // Lưu đồ Điều 54: hàm lượng khí thấp hơn khoảng điển hình.
  if (gases && gasesBelowTypicalLow(gases, equipmentType)) {
    recs.push("Hàm lượng tất cả các khí đều thấp hơn khoảng giá trị điển hình (Bảng 64) — kiểm tra lỗi lấy mẫu, đo lường hoặc do xử lý dầu gần đây; tiếp tục theo dõi định kỳ (Điều 54).");
  }
  if (rateWarnings.length > 0) {
    recs.push(`Tốc độ sinh khí vượt ${REGULATION_CITATIONS.BANG65_RATE} ở ${rateWarnings.length} khí (${rateWarnings.map((r) => r.gas).join(", ")}) — nghi khiếm khuyết đang phát triển, khuyến cáo rút ngắn chu kỳ giám sát và lấy mẫu DGA lại sớm hơn dự kiến.`);
  }
  if (exceedCount === 0 && diagnosis) {
    recs.push("Chưa đủ điều kiện áp dụng chính thức tỷ lệ khí (chưa có khí vượt giá trị điển hình) — mã chẩn đoán Bảng 66/Bảng A.10/Tam giác Duval ở trên chỉ mang tính tham khảo.");
  }
  // Tỷ lệ bổ sung + Tổng hàm lượng khí hòa tan (Điều 54) — xem dieu54AdvisoryMessages().
  recs.push(...dieu54AdvisoryMessages({ additionalRatios, bang63, equipmentType }));
  return recs;
}


// ---------------------------------------------------------------------------
// 8bis) Trạng thái tổng thể — số hóa lưu đồ đánh giá DGA (Hình 1, mục 9, IEC
//    60599:2022) thành 1 thuật toán 3 mức duy nhất, hiển thị nổi bật ở đầu kết quả
//    phân tích và giải thích chi tiết ở tab "Quy trình đánh giá":
//      - "normal" (Bình thường): tất cả khí dưới giá trị điển hình VÀ tốc độ tăng khí
//        bình thường — nhánh phải của lưu đồ gốc ("Report as typical DGA/healthy
//        equipment").
//      - "alert" (Cảnh báo — ALERT condition): có khí vượt giá trị điển hình hoặc tốc
//        độ tăng bất thường, nhưng CHƯA vượt ngưỡng tuyệt đối/loại bỏ và loại sự cố
//        (nếu xác định được) chưa đổi khác so với lần đo liền trước.
//      - "alarm" (Báo động — ALARM condition): vượt ngưỡng tuyệt đối (Không đạt
//        QĐ1901/IEC hoặc tiêu chuẩn nhà sản xuất), HOẶC vượt ngưỡng loại bỏ nhà sản
//        xuất, HOẶC loại sự cố theo Bảng 66 đổi khác so với lần đo liền trước — đúng
//        nhánh "Gas concentration above alarm values... or change in fault type" của
//        lưu đồ gốc.
//    CHỈ mang tính hỗ trợ tự động; KHÔNG thay thế nguyên tắc đánh giá tổng thể tại
//    Điều 3 QĐ1901 (so với pha khác/thiết bị cùng loại/giá trị xuất xưởng/hướng dẫn
//    nhà sản xuất/diễn biến vận hành thực tế — những yếu tố phần mềm không có đủ dữ
//    liệu để tự động hóa).
// ---------------------------------------------------------------------------

function diagnosisIsConclusive(diagnosis) {
  return !!diagnosis && diagnosis !== NO_DIAGNOSIS && !diagnosis.startsWith("Không áp dụng");
}

/**
 * @param {object} p
 * @param {boolean} p.overallOk kết quả overallVerdict() === "Đạt"
 * @param {number} p.exceedCount kết quả countExceedTypical()
 * @param {string} p.diagnosis kết quả diagnoseRatios() của lần đo hiện tại
 * @param {string|null} p.priorDiagnosis kết quả diagnoseRatios() của lần đo liền trước (nếu có)
 * @param {Array|null} p.rateRows kết quả computeRateOfChange() (nếu có lần đo trước)
 * @param {Array} p.condemningRows kết quả evaluateCondemning()
 * @returns {{level:"normal"|"alert"|"alarm", label:string, reasons:string[], action:string}}
 */
function computeOverallStatus({ overallOk, exceedCount, diagnosis, priorDiagnosis, rateRows, condemningRows }) {
  const condemnExceeded = condemningExceededRows(condemningRows);
  const rateWarnings = (rateRows || []).filter((r) => r.verdict && r.verdict.startsWith("⚠"));
  const faultTypeChanged =
    diagnosisIsConclusive(diagnosis) && diagnosisIsConclusive(priorDiagnosis) && diagnosis !== priorDiagnosis;

  const alarmReasons = [];
  if (condemnExceeded.length > 0) {
    alarmReasons.push(
      `Vượt ngưỡng LOẠI BỎ do nhà sản xuất quy định ở ${condemnExceeded.length} khí (${condemnExceeded.map((r) => r.gas).join(", ")}).`
    );
  }
  if (!overallOk) {
    alarmReasons.push('Có khí vượt ngưỡng tuyệt đối đang áp dụng ("Không đạt") — xem bảng "Đánh giá giá trị tuyệt đối từng khí".');
  }
  if (faultTypeChanged) {
    alarmReasons.push(`Loại sự cố theo Bảng 66 đổi khác so với lần đo liền trước: "${priorDiagnosis}" → "${diagnosis}".`);
  }
  if (alarmReasons.length > 0) {
    return {
      level: "alarm",
      label: "BÁO ĐỘNG (ALARM)",
      reasons: alarmReasons,
      action: "Hành động ngay: lấy mẫu bổ sung xác nhận, kiểm tra hiện trường, cân nhắc giám sát trực tuyến/sửa chữa, và báo cáo cấp có thẩm quyền theo Điều 6 QĐ1901.",
    };
  }

  const alertReasons = [];
  if (exceedCount > 0) {
    alertReasons.push(`Có ${exceedCount} khí vượt giá trị điển hình (Bảng 64 QĐ1901/Điều 54, hoặc Annex A IEC 60599:2022 theo loại thiết bị).`);
  }
  if (rateWarnings.length > 0) {
    alertReasons.push(`Tốc độ tăng khí vượt khoảng điển hình ${REGULATION_CITATIONS.BANG65_RATE} ở ${rateWarnings.length} khí (${rateWarnings.map((r) => r.gas).join(", ")}).`);
  }
  if (alertReasons.length > 0) {
    return {
      level: "alert",
      label: "CẢNH BÁO (ALERT)",
      reasons: alertReasons,
      action: "Tăng tần suất lấy mẫu, cân nhắc giám sát trực tuyến; đối chiếu mã chẩn đoán Bảng 66/Tam giác Duval để theo dõi sát diễn biến.",
    };
  }

  return {
    level: "normal",
    label: "BÌNH THƯỜNG",
    reasons: ["Tất cả khí dưới giá trị điển hình; tốc độ tăng khí (nếu có lần đo trước để so sánh) trong khoảng bình thường."],
    action: "Tiếp tục giám sát định kỳ theo chu kỳ quy định (Điều 3, 7 QĐ1901).",
  };
}

