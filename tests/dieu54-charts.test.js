/* Biểu đồ Điều 54 (src/presentation/tabs/ui-dieu54-charts.js) phải vẽ ĐÚNG ranh giới vùng mà logic chẩn đoán đang dùng:
 *  - Tam giác Duval: mọi điểm bên trong 1 vùng vẽ -> classifyDuval1() trả đúng mã vùng đó (Bảng 67).
 *  - Biểu đồ 2 (3 trục): điểm bên trong 1 khối -> diagnoseRatios() trả đúng mã (Bảng 66).
 *  - Hình dựng được (không có NaN) ở cả giao diện sáng/tối. */
const DGA = require("../src/domain/dga-logic");
const C = require("../src/presentation/tabs/ui-dieu54-charts");

function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Duyệt lưới %C2H2/%C2H4, so vùng VẼ với classifyDuval1() (bỏ điểm sát ranh giới hiện hành). */
function checkDuvalGrid() {
  const L = DGA.QD1901_BANG67_DUVAL;
  const nearBoundary = (v, marks) => marks.some((b) => Math.abs(v - b) < 0.3);
  const zonesDrawn = C.d54DuvalZones();
  let checked = 0;
  for (let a = 0.25; a < 100; a += 0.5) {
    for (let e = 0.25; a + e < 100; e += 0.5) {
      const m = 100 - a - e;
      if (nearBoundary(a, [L.t_c2h2, L.d_c2h2, L.t3_c2h2, L.d2_c2h2]) || nearBoundary(e, [L.t1_c2h4, L.d1_c2h4, L.d2_c2h4, L.t2_c2h4]) || Math.abs(m - L.pd_ch4) < 0.3) continue;
      const zones = zonesDrawn.filter((z) => pointInPoly([a, e], z.poly));
      expect([a, e, zones.length]).toEqual([a, e, 1]);
      expect([a, e, zones[0].code]).toEqual([a, e, DGA.classifyDuval1({ pctCH4: m, pctC2H4: e, pctC2H2: a }).zone]);
      checked++;
    }
  }
  return checked;
}

afterEach(() => DGA.getRegulationConfigRegistry().forEach((it) => DGA.resetRegulationConfigItem(it.key)));

describe("Hình vẽ theo ngưỡng Admin cấu hình (Cấu hình > Quy định)", () => {
  test("đổi Bảng 67: tam giác Duval vẽ lại vẫn khớp classifyDuval1()", () => {
    DGA.applyRegulationConfigOverride("BANG67_DUVAL", { values: { d1_c2h4: 30, d2_c2h4: 45, t1_c2h4: 25, t3_c2h2: 18, d_c2h2: 15 } });
    expect(checkDuvalGrid()).toBeGreaterThan(15000);
  });
  test("đổi Bảng 66: khối Biểu đồ 2 dời theo, tâm khối vẫn đúng mã", () => {
    DGA.applyRegulationConfigOverride("BANG66_TABLE1", { values: { T2: { i_max: 3 }, T3: { i_min: 3 } } });
    const t3 = C.d54Chart2Zones().find((z) => z.code === "T3");
    expect(t3.x[0]).toBe(3);
    const lo = C.D54_CHART2.range[0], hi = C.D54_CHART2.range[1];
    const mid = ([a, b]) => Math.sqrt((a === 0 ? lo : a) * (b === Infinity ? hi : b));
    expect(DGA.diagnoseRatios({ c2h4_c2h6: mid(t3.x), ch4_h2: mid(t3.y), c2h2_c2h4: mid(t3.z) })).toMatch(/^T3/);
  });
  test("Biểu đồ 1: D1, D2 và phần chồng lấn D1/D2 không đè nhau, phủ đúng hợp của D1 và D2", () => {
    ["left", "right"].forEach((side) => {
      const z = C.d54Chart1Zones(side).filter((q) => ["D1", "D2", "D1/D2"].includes(q.code));
      for (let i = 0; i < z.length; i++) for (let j = i + 1; j < z.length; j++) {
        const a = z[i].r, b = z[j].r;
        const overlap = Math.max(a[0], b[0]) < Math.min(a[1], b[1]) && Math.max(a[2], b[2]) < Math.min(a[3], b[3]);
        expect([side, z[i].code, z[j].code, overlap]).toEqual([side, z[i].code, z[j].code, false]);
      }
    });
  });
});

describe("Tam giác Duval vẽ khớp classifyDuval1() (Bảng 67)", () => {
  test("lưới điểm %C2H2/%C2H4 bước 0,5% (bỏ sát ranh giới)", () => {
    expect(checkDuvalGrid()).toBeGreaterThan(15000);
  });
  test("ví dụ Điều 54 (C2H2 20%, C2H4 30%, CH4 50%) nằm trong vùng D2", () => {
    expect(DGA.classifyDuval1({ pctCH4: 50, pctC2H4: 30, pctC2H2: 20 }).zone).toBe("D2");
    expect(C.d54DuvalZones().find((z) => pointInPoly([20, 30], z.poly)).code).toBe("D2");
  });

  test("đỉnh tam giác: CH4 ở trên (xa), C2H2 bên trái, C2H4 bên phải", () => {
    const [cx, cy] = C.d54DuvalXY(0, 0), [lx, ly] = C.d54DuvalXY(100, 0), [rx] = C.d54DuvalXY(0, 100);
    expect(cy).toBeGreaterThan(ly);
    expect(lx).toBeLessThan(cx);
    expect(rx).toBeGreaterThan(cx);
  });
});

describe("Biểu đồ 2 (3 trục) vẽ khớp diagnoseRatios() (Bảng 66)", () => {
  // Lấy điểm giữa (thang log) của khối, thay Infinity/0 bằng mép trục.
  const lo = C.D54_CHART2.range[0], hi = C.D54_CHART2.range[1];
  const mid = ([a, b]) => Math.sqrt((a === 0 ? lo : a) * (b === Infinity ? hi : b));
  // Khối D1 và D2 chồng nhau một phần (vùng "D1/D2") nên tâm khối có thể rơi vào phần chồng lấn.
  const expectCode = { PD: /^PD -/, D1: /^D1(\/D2)? -/, D2: /^(D1\/)?D2 -/, T1: /^T1 -/, T2: /^T2 -/, T3: /^T3 -/ };
  test.each(C.d54Chart2Zones().map((z) => [z.code, z]))("tâm khối %s", (code, z) => {
    const out = DGA.diagnoseRatios({ c2h4_c2h6: mid(z.x), ch4_h2: mid(z.y), c2h2_c2h4: mid(z.z) });
    expect(out).toMatch(expectCode[code]);
  });
  test("phần D1 không chồng D2 (C2H4/C2H6 ∈ (1; 2)) -> chỉ D1", () => {
    expect(DGA.diagnoseRatios({ c2h4_c2h6: 1.5, ch4_h2: 0.3, c2h2_c2h4: 5 })).toMatch(/^D1 -/);
  });
});

describe("Dựng hình không lỗi", () => {
  const themes = [false, true].map((dark) => ({
    dark,
    zone: { PD: "#7c3aed", D1: "#f97316", D2: "#dc2626", D12: "#e8590c", T1: "#eab308", T2: "#f59e0b", T3: "#b45309", DT: "#db2777", PDT1: "#a78bfa" },
    text: "#000000", muted: "#555555", grid: "#cccccc", floor: "rgba(0,0,0,0.03)", point: "#0369a1", example: "#000000",
  }));
  const current = { c2h2_c2h4: 0.05, ch4_h2: 2, c2h4_c2h6: 3 };
  const view = { yaw: -0.4, pitch: 0.9, focal: 7, scale: 170, cx: 260, cy: 200 };
  const allFinite = (scene) => scene.items.every((it) => {
    const pts = it.type === "poly" ? it.pts : it.type === "line" ? [it.a, it.b] : [it.p];
    return pts.every((p) => {
      const q = C.d54Project(p, view);
      return Number.isFinite(q.x) && Number.isFinite(q.y);
    });
  });
  test.each(themes)("giao diện dark=%#", (th) => {
    expect(allFinite(C.d54BuildChart1("left", th, current))).toBe(true);
    expect(allFinite(C.d54BuildChart1("right", th, current))).toBe(true);
    expect(allFinite(C.d54BuildChart2(th, current))).toBe(true);
    expect(allFinite(C.d54BuildDuval(th, { example: true, current: { pctC2H2: 20, pctC2H4: 30, pctCH4: 50 } }))).toBe(true);
  });
});

describe("Nhãn vùng Tam giác Duval tính từ đa giác (DGA.duvalZones())", () => {
  const labelsOk = () => DGA.duvalZones().forEach((z) => {
    const [a, e] = z.label;
    expect([z.code, pointInPoly([a, e], z.poly)]).toEqual([z.code, true]);
    expect([z.code, DGA.classifyDuval1({ pctCH4: 100 - a - e, pctC2H4: e, pctC2H2: a }).zone]).toEqual([z.code, z.code]);
  });
  test("đủ 7 vùng, mỗi nhãn nằm trong đúng vùng của nó (Bảng 67 mặc định)", () => {
    expect(DGA.duvalZones().map((z) => z.code)).toEqual(["PD", "T1", "T2", "T3", "D1", "D2", "D+T"]);
    labelsOk();
  });
  test("đổi Bảng 67: nhãn dời theo và vẫn nằm trong đúng vùng", () => {
    const before = DGA.duvalZones().find((z) => z.code === "D1").label;
    DGA.applyRegulationConfigOverride("BANG67_DUVAL", { values: { d1_c2h4: 30, d2_c2h4: 45, t1_c2h4: 25, t3_c2h2: 18, d_c2h2: 15 } });
    expect(DGA.duvalZones().find((z) => z.code === "D1").label).not.toEqual(before);
    labelsOk();
  });
  test("vị trí nhãn đúng phía tam giác: T ở cạnh %C2H2 thấp, D1 ở phía %C2H2 cao", () => {
    const lab = Object.fromEntries(DGA.duvalZones().map((z) => [z.code, z.label]));
    ["T1", "T2"].forEach((c) => expect(lab[c][0]).toBeLessThan(DGA.QD1901_BANG67_DUVAL.t_c2h2));
    expect(lab.D1[0]).toBeGreaterThan(DGA.QD1901_BANG67_DUVAL.d_c2h2);
    expect(lab.D1[1]).toBeLessThan(DGA.QD1901_BANG67_DUVAL.d1_c2h4);
  });
  test("d54DuvalZones() (tab Xu hướng / Điều 54) dùng cùng đa giác và nhãn; PD không có nhãn trong vùng", () => {
    const a = C.d54DuvalZones(), b = DGA.duvalZones();
    expect(a.map((z) => z.poly)).toEqual(b.map((z) => z.poly));
    expect(a.find((z) => z.code === "PD").label).toBeUndefined();
    expect(a.find((z) => z.code === "D2").label).toEqual(b.find((z) => z.code === "D2").label);
  });
});
