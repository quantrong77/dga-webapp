/**
 * Code.gs — biến 1 Google Sheet thành "database" cho web app đánh giá DGA.
 *
 * CÁCH DÙNG (xem chi tiết trong README.md, mục "Dùng Google Sheets thay Supabase"):
 *  1. Tạo 1 Google Sheet mới (trống) tại sheets.google.com.
 *  2. Vào Tiện ích mở rộng (Extensions) > Apps Script.
 *  3. Xóa hết code mẫu trong Code.gs, dán TOÀN BỘ nội dung file này vào.
 *  4. Bấm biểu tượng đĩa mềm (Lưu dự án).
 *  5. Bấm Deploy (Triển khai) > New deployment (Triển khai mới):
 *     - Select type (chọn loại): Web app
 *     - Execute as (thực thi với quyền của): Me (tài khoản của bạn)
 *     - Who has access (ai được truy cập): Anyone (Bất kỳ ai) — bắt buộc, để web app
 *       gọi được mà không cần đăng nhập Google
 *     - Bấm Deploy, cấp quyền khi được hỏi (Authorize access)
 *  6. Copy "Web app URL" (dạng https://script.google.com/macros/s/AKfycb.../exec)
 *     dán vào GSHEET_WEBAPP_URL trong file config.js của web app.
 *
 * Script này TỰ TẠO các sheet (measurements, manufacturer_standards, stations,
 * users, sessions, oil_tests, oltc_oil_tests, instrument_oil_tests, feedback,
 * regulation_config) kèm tiêu đề cột trong chính Google Sheet bạn vừa tạo — không
 * cần tạo tay.
 *
 * ĐĂNG NHẬP / PHÂN QUYỀN (3 vai trò — admin/user/viewer, xem VALID_ROLES):
 *  - Mọi người dùng phải Đăng ký (email + mật khẩu) rồi Đăng nhập mới xem được
 *    dữ liệu. Mật khẩu được băm (SHA-256 + salt ngẫu nhiên riêng từng user)
 *    trước khi lưu vào sheet "users" — KHÔNG lưu mật khẩu gốc.
 *  - Email trong hằng số ADMIN_EMAIL bên dưới sẽ TỰ ĐỘNG được cấp quyền "admin"
 *    ngay khi đăng ký (chỉ áp dụng đúng email đó). Mọi email khác tự đăng ký
 *    (mật khẩu hoặc Google) nhận role "pending" — CHỜ DUYỆT, không đọc/ghi được gì
 *    cho tới khi Admin duyệt ở tab "Quản trị" (xem NEW_ACCOUNT_APPROVAL). Tài khoản
 *    có từ trước và tài khoản do Admin tạo KHÔNG phải chờ duyệt.
 *  - CHẾ ĐỘ ĐĂNG KÝ (REGISTRATION_MODE bên dưới) quyết định ai tự đăng ký được:
 *    "open" (mặc định, ai cũng đăng ký được), "domain" (chỉ email đúng
 *    ALLOWED_EMAIL_DOMAIN), hoặc "closed" (không ai tự đăng ký được nữa — Admin
 *    phải tạo tài khoản qua tab "Quản trị", xem actionAdminCreateUser()). Áp
 *    dụng cho cả đăng ký bằng mật khẩu VÀ lần đầu đăng nhập Google (xem
 *    checkRegistrationAllowed()) — riêng ADMIN_EMAIL luôn được phép, tránh tự
 *    khóa chính Admin ra khỏi hệ thống lúc mới cài đặt.
 *  - QUÊN MẬT KHẨU: người dùng đã đăng nhập tự đổi được mật khẩu (actionChangePassword,
 *    cần biết mật khẩu cũ); nếu quên hẳn, Admin đặt lại mật khẩu TẠM cho họ qua tab
 *    "Quản trị" (actionAdminResetPassword) — cả 2 thao tác đều hủy MỌI phiên đăng
 *    nhập cũ của tài khoản đó (đăng xuất khỏi mọi thiết bị), phòng trường hợp lý do
 *    đổi/đặt lại mật khẩu là thiết bị bị mất hoặc mật khẩu bị lộ. Mật khẩu TẠM (Admin tạo
 *    tài khoản/đặt lại) bắt buộc phải đổi ngay ở lần đăng nhập đầu (cột must_change_password,
 *    xem requireSession()) — vì nó đã được gửi qua kênh ngoài (Zalo/điện thoại...).
 *  - Sai mật khẩu MAX_FAILED_LOGINS lần liên tiếp → tạm khóa đăng nhập bằng mật khẩu của
 *    email đó LOGIN_LOCKOUT_SECONDS (chống dò mật khẩu).
 *  - Mọi thao tác ghi vào Sheet được tuần tự hóa bằng LockService (xem doPost()).
 *  - Đăng nhập thành công trả về 1 "token" phiên (lưu 30 ngày). Token này bắt
 *    buộc phải gửi kèm mọi request đọc/ghi dữ liệu sau đó.
 *  - PHÂN QUYỀN GHI cho measurements/oil_tests/oltc_oil_tests/instrument_oil_tests (xem prepareOwnedRecord()):
 *    role "user" được TỰ NHẬP bản ghi mới, và SỬA lại bản ghi do chính mình đã
 *    nhập (không sửa được bản ghi của người khác); role "admin" sửa được TẤT
 *    CẢ bản ghi; role "viewer" CHỈ ĐỌC — không nhập/sửa được gì (xem requireWriter(),
 *    chặn ngay trong prepareOwnedRecord() trước khi role "user"/"admin" được xét
 *    tới), vẫn gửi góp ý được ở tab "Người dùng phản hồi" (addFeedback không gọi
 *    requireWriter, coi góp ý là vô hại). XÓA (deleteMeasurement/deleteOilTest/
 *    deleteOltcOilTest) luôn yêu cầu "admin", bất kể ai đã tạo bản ghi đó. Mỗi bản
 *    ghi được "lưu vết": cột created_by (người nhập, không đổi sau khi tạo),
 *    updated_by/updated_at (người sửa gần nhất, lúc nào) — hiển thị ở cột "Người
 *    nhập" trong bảng lịch sử trên web app. Các thao tác GHI khác (Tiêu chuẩn, Trạm,
 *    Quản trị user) vẫn yêu cầu "admin" như cũ (requireAdmin).
 *
 * LƯU Ý BẢO MẬT: vì "Who has access" phải để "Anyone" để web app gọi được từ
 * trình duyệt, ai có URL này về lý thuyết vẫn gọi được API thô (giống cơ chế
 * "anon key" của Supabase) — nhưng giờ mọi thao tác ĐỌC/GHI đều bị chặn ở phía
 * server (hàm này) nếu không có token hợp lệ / không đủ quyền, nên không thể
 * bỏ qua màn hình đăng nhập để đọc/ghi dữ liệu được nữa. Mật khẩu vẫn nên đủ
 * mạnh vì đây không phải hạ tầng bảo mật cấp doanh nghiệp như Supabase Auth.
 */

const SHEET_MEASUREMENTS = "measurements";
const SHEET_STANDARDS = "manufacturer_standards";
const SHEET_STATIONS = "stations";
// "Cấu hình quy định" (tab riêng trên web app, xem src/presentation/tabs/ui-regulation-config.js +
// dga-logic.js mục 9, REGULATION_CONFIG_REGISTRY) — mỗi dòng ứng với ĐÚNG 1 bảng ngưỡng
// (id = key trong registry, VD "BANG64_MBA"), khác STANDARD_HEADERS (nhiều dòng tự do
// theo nhà sản xuất). "values_json" là CHUỖI JSON (không phải object) vì Google Sheets
// lưu theo ô — client (storage.js) tự parse/stringify, Code.gs chỉ lưu/trả nguyên chuỗi.
const SHEET_REGULATION_CONFIG = "regulation_config";
const REGULATION_CONFIG_HEADERS = ["id", "citation", "values_json", "updated_at"];

const MEASUREMENT_HEADERS = [
  "id", "tram", "thiet_bi", "equipment_type", "mba_subtype", "manufacturer",
  "pha", "lan_do", "sample_date", "h2", "ch4", "c2h6", "c2h4", "c2h2", "co", "co2",
  "ghi_chu", "created_at",
  // "Lưu vết" (audit) — thêm ở CUỐI (xem lưu ý ở STANDARD_HEADERS): created_by = email
  // người đã NHẬP bản ghi này (không đổi sau khi tạo, kể cả khi Admin sửa lại số liệu);
  // updated_by/updated_at = email + thời điểm SỬA gần nhất (bằng created_by/created_at
  // ở lần lưu đầu tiên). Xem prepareOwnedRecord(). Bản ghi cũ trước khi có 2 cột này sẽ
  // để trống — hiển thị "—" ở cột "Người nhập" trên web app, không suy diễn ngược.
  "created_by", "updated_by", "updated_at",
  // Biên bản thí nghiệm (BBTN, file PDF) đính kèm — thêm ở CUỐI (xem lưu ý ở
  // STANDARD_HEADERS). bbtn_file_id/bbtn_url là id/link Google Drive của file (xem
  // actionUploadAttachment()); bbtn_name là tên file gốc lúc tải lên, hiển thị lại ở
  // web app. Cả 3 để trống nếu lần đo chưa đính kèm BBTN nào.
  "bbtn_file_id", "bbtn_url", "bbtn_name",
  // Thông số kỹ thuật thiết bị (nameplate, tùy chọn) — thêm ở CUỐI (xem lưu ý ngay
  // trên) — chỉ dùng để điền vào "Báo cáo phân tích kỹ thuật (docx)" phía web app
  // (xem tech-report-export.js), KHÔNG dùng để tính toán/đánh giá DGA. Bản ghi lưu
  // trước khi có 8 cột này sẽ để trống — web app hiển thị "—"/bỏ trống dòng tương
  // ứng trong báo cáo, không suy diễn ngược.
  "kieu_may", "nam_sx", "nam_van_hanh", "dien_ap_dm",
  "so_che_tao", "loai_dau", "ket_cau_cach_dien", "hien_trang_van_hanh",
  // Thông tin thí nghiệm bổ sung (tùy chọn) — thêm ở CUỐI (xem lưu ý ngay trên) — tự
  // đọc được từ BBTN (bbtn-import.js) hoặc nhập tay, dùng để điền vào "Xuất BBTN (docx)"
  // phía web app (xem bbtn-export.js), KHÔNG dùng để tính toán/đánh giá DGA. Khác nhóm
  // 8 cột "nameplate" ở trên vì đây là thông tin của TỪNG LẦN đo (ngày thí nghiệm/lý do/
  // điều kiện môi trường có thể khác nhau giữa các lần đo cùng thiết bị). Bản ghi lưu
  // trước khi có 4 cột này sẽ để trống — không suy diễn ngược.
  "ngay_thi_nghiem", "ly_do_thi_nghiem", "nhiet_do", "do_am",
  // N2, O2 (ppm, tùy chọn) + điều kiện áp dụng Bảng 63 — thêm ở CUỐI (xem lưu ý ngay
  // trên). Dùng cho "Đánh giá các tỷ lệ bổ sung" (tỷ lệ O2/N2) và Tổng hàm lượng khí
  // hòa tan (Bảng 63, Điều 54 QĐ1901 — cộng CẢ 9 khí kể cả N2/O2, KHÔNG dùng để tính
  // TCG/đánh giá tuyệt đối/Bảng 66 như 7 khí chính), xem dga-logic.js. Để trống (N2/O2
  // rỗng) thì 2 mục này tự ẩn/bỏ qua ở webapp, không ảnh hưởng các đánh giá khác.
  // bang63_voltage_class: "110-220" hoặc "500". bang63_applicable: boolean — cùng cách
  // lưu true/false trực tiếp đã dùng cho has_membrane_n2 (OILTEST_HEADERS) ở trên.
  "n2", "o2", "bang63_voltage_class", "bang63_applicable",
  // Lưu vết CHỈNH SỬA SỐ LIỆU (khác created_by/updated_by/updated_at ở trên — đó là AI
  // sửa/lúc nào chung chung; đây là KHÍ NÀO đã đổi giá trị) — thêm ở CUỐI (xem lưu ý ngay
  // trên). edited_fields: "H2:12|CO2:2000" (field:GIÁ TRỊ CŨ, chỉ field vừa đổi ở lần sửa
  // gần nhất) — web app dùng tô nền đỏ đúng ô đã sửa ở tab "Lịch sử đo". edited_at: thời
  // điểm ISO của lần sửa SỐ LIỆU gần nhất (không đổi nếu lần sửa sau chỉ sửa Ghi chú).
  // edit_log: TOÀN BỘ lịch sử các lần sửa số liệu, mỗi dòng 1 lần sửa (mới nhất ở đầu),
  // xem diffTrackedGasFields() ở app-core.js phía web app. Cả 3 để trống nếu bản ghi chưa
  // từng bị sửa số liệu kể từ lúc nhập lần đầu.
  "edited_fields", "edited_at", "edit_log",
  // Xử lý dầu (lọc/thay) thực hiện GIỮA lần đo liền trước và lần đo này — thêm ở CUỐI (xem lưu ý
  // ngay trên). "loc_dau" | "thay_dau" | "khong" (người dùng đã xác nhận KHÔNG xử lý dầu) | rỗng
  // (chưa xác nhận). Web app hỏi khi khí giảm đột ngột (detectGasDrop() ở dga-logic-forecast.js);
  // dự báo xu hướng chỉ dùng số liệu từ lần xử lý dầu gần nhất. Bản ghi cũ để trống.
  "xu_ly_dau",
];

// QUAN TRỌNG: mọi cột MỚI phải thêm vào CUỐI mảng này, KHÔNG bao giờ chèn giữa —
// getOrCreateSheet() bên dưới chỉ tự nâng cấp HÀNG TIÊU ĐỀ (đổi tên cột theo vị trí
// cột), KHÔNG dịch chuyển dữ liệu các dòng đã có; chèn giữa sẽ làm toàn bộ dữ liệu
// từ cột đó trở đi bị lệch/sai nghĩa ở các dòng đã lưu trước đó trên Google Sheet.
const STANDARD_HEADERS = [
  "id", "manufacturer", "equipment_type", "source",
  "h2", "ch4", "c2h6", "c2h4", "c2h2", "co", "co2",
  // Ngưỡng LOẠI BỎ (condemning limit) — nghiêm trọng hơn ngưỡng tuyệt đối ở trên, không
  // bắt buộc điền đủ 7 khí. QĐ1901/IEC60599 không quy định mức này.
  "loaibo_h2", "loaibo_ch4", "loaibo_c2h6", "loaibo_c2h4", "loaibo_c2h2", "loaibo_co", "loaibo_co2",
  "rate_h2_lo", "rate_h2_hi", "rate_ch4_lo", "rate_ch4_hi",
  "rate_c2h6_lo", "rate_c2h6_hi", "rate_c2h4_lo", "rate_c2h4_hi",
  "rate_c2h2_lo", "rate_c2h2_hi", "rate_co_lo", "rate_co_hi",
  "rate_co2_lo", "rate_co2_hi",
  // Tiêu chuẩn DẦU (chỉ dùng khi standard_type = "dau") — 1 bản ghi ứng với 1 tổ hợp
  // cấp điện áp + trạng thái dầu cụ thể, giống cấu trúc Bảng 54/55/58 QĐ1901.
  "oil_voltage_class", "oil_state", "oil_moisture_ppm", "oil_tgd_90c_percent", "oil_bdv_kv",
  // "standard_type": "khi" (khí hòa tan — record cũ trước khi có cột này, hoặc để
  // trống, cũng được coi là "khi") hoặc "dau" (dầu cách điện). Thêm ở CUỐI (xem lưu ý trên).
  "standard_type",
  "created_at",
  // Ngưỡng LOẠI BỎ (mức 2, tùy chọn) của tiêu chuẩn dầu — CHỈ dùng khi equipment_type =
  // TI/TU (dầu TI/TU không có oil_voltage_class/oil_state — QĐ1901 Điều 10/11 không quy
  // định bảng số, chỉ dẫn chiếu "theo quy định nhà sản xuất", xem evaluateInstrumentOilTest()
  // ở dga-logic.js). Thêm ở CUỐI (xem lưu ý trên) — record cũ (MBA) để trống 3 cột này.
  "oil_moisture_loaibo_ppm", "oil_tgd_90c_loaibo_percent", "oil_bdv_loaibo_kv",
  // tgδ đo ở 20°C (nhiệt độ phòng, tùy chọn — một số NSX như Arteche đo thêm ngoài tgδ
  // 90°C) — chỉ áp dụng TI/TU, giống 2 mức bình thường/loại bỏ của các hạng mục khác.
  // Thêm ở CUỐI (xem lưu ý trên) — record cũ để trống 2 cột này.
  "oil_tgd_20c_percent", "oil_tgd_20c_loaibo_percent",
  // Ngưỡng loại bỏ tgδ20°C RIÊNG cho thiết bị U.H.V (tùy chọn, VD Arteche: tài liệu NSX
  // ghi ngưỡng loại bỏ thấp hơn cho thiết bị U.H.V nhưng không nêu rõ mốc kV — người
  // dùng xác nhận áp dụng khi Um ≥ mốc oil_tgd_20c_uhv_um_kv) — xem evaluateInstrumentOilTest()
  // ở dga-logic.js. Thêm ở CUỐI (xem lưu ý trên) — record cũ/NSX khác để trống 2 cột này.
  "oil_tgd_20c_loaibo_uhv_percent", "oil_tgd_20c_uhv_um_kv",
];

// Danh mục Trạm (MaTram/TenTram) — dùng để gợi ý/tìm kiếm ở ô "Trạm".
const STATION_HEADERS = ["id", "ma_tram", "ten_tram", "created_at"];

// Thí nghiệm dầu MBA — Độ ẩm (Điều 50/Bảng 58), tgδ ở 90°C (Điều 47/Bảng 55),
// điện áp chọc thủng (Điều 46/Bảng 54). Chỉ áp dụng MBA/Kháng dầu theo QĐ1901.
const SHEET_OILTESTS = "oil_tests";
const OILTEST_HEADERS = [
  "id", "tram", "thiet_bi", "voltage_class", "oil_state", "has_membrane_n2",
  "sample_date", "moisture_ppm", "tgd_90c_percent", "bdv_kv", "ghi_chu",
  // "manufacturer": thêm ở CUỐI, trước created_at (xem lưu ý ở STANDARD_HEADERS).
  "manufacturer", "created_at",
  // "Lưu vết" (audit) — xem chú thích đầy đủ ở MEASUREMENT_HEADERS, cùng cơ chế.
  "created_by", "updated_by", "updated_at",
  // "oil_sample_point"/"phase": thêm ở CUỐI (xem lưu ý ở STANDARD_HEADERS) — điểm lấy
  // mẫu dầu cách điện THÙNG DẦU CHÍNH: "chung" (mặc định, đa số MBA/Kháng ≤220kV dùng
  // 1 thùng dầu chung 3 pha) hoặc "pharieng" (MBA/Kháng 3 pha RỜI, mỗi pha 1 thùng dầu/
  // 1 mẫu riêng — thường gặp ở 500kV, xem OIL_SAMPLE_POINTS ở dga-logic.js). "phase":
  // "A"/"B"/"C" khi oil_sample_point="pharieng", để trống khi "chung". Bản ghi lưu
  // trước khi có 2 cột này để trống — web app mặc định coi là "chung" (xem
  // oilPhaseIdentity()/oilSamplePointLabel() ở ui-oil.js/ui-alerts.js — || "chung").
  "oil_sample_point", "phase",
  // Chỉ tiêu lý-hóa BỔ SUNG (QĐ1901 Điều 48–56, IEC 60422:2024 — src/domain/dga-logic-oil-extended.js) + BBTN
  // đính kèm (1 file dùng chung cho các pha cùng biên bản, nối bằng bbtn_group_id). Thêm ở CUỐI (xem lưu ý
  // ở STANDARD_HEADERS) — bản ghi cũ để trống các cột này, getOrCreateSheet() tự nâng cấp hàng tiêu đề.
  "acid_mgkoh", "flash_point_c", "mech_visual", "mech_impurity_percent", "particles_6um", "particles_14um",
  "resistivity_90c_e12", "furfural_ppm", "color_iso2049", "appearance", "ift_mnm", "corrosive_sulfur",
  "pcb_mgkg", "sediment_percent", "sludge_percent", "inhibitor_pct_original", "passivator_mgkg", "oil_inhibited",
  "ox_method", "ox_sludge_percent", "ox_acid_mgkoh", "ox_tgd", "bbtn_group_id", "bbtn_file_id",
  "bbtn_url", "bbtn_name",
  // Axit – kiềm hòa tan (chỉ tiêu ghi trên BBTN PTC3) — thêm ở CUỐI.
  "acid_base_soluble",
  // Thông số kỹ thuật thiết bị (chuỗi JSON: hang_sx, nam_sx, dien_ap_dm, cong_suat, so_che_tao, nam_van_hanh,
  // loai_dau) — web app tự điền lại khi chọn đúng thiết bị ở tab con "Lập BBTN". Thêm ở CUỐI.
  "device_info",
];

// Thí nghiệm dầu khoang điều áp dưới tải (OLTC) — Điều 37/Bảng 49. Sheet TÁCH RIÊNG
// khỏi oil_tests (dầu thùng dầu chính) vì cấu trúc dữ liệu khác nhau (thêm điểm lấy
// mẫu + pha) — đây là sheet MỚI hoàn toàn nên không có rủi ro lệch cột như đã gặp ở
// STANDARD_HEADERS/OILTEST_HEADERS trước đây (xem ghi chú cảnh báo ở STANDARD_HEADERS).
const SHEET_OLTC_OILTESTS = "oltc_oil_tests";
const OLTC_OILTEST_HEADERS = [
  "id", "tram", "thiet_bi",
  // "oltc_sample_point": "trungtinh" (điểm cuối trung tính, 3 pha chung 1 mẫu) hoặc
  // "pharieng" (một pha / điểm không trung tính, mỗi pha A/B/C 1 mẫu riêng).
  "oltc_sample_point",
  // "phase": "A"/"B"/"C" khi oltc_sample_point="pharieng", để trống khi "trungtinh".
  "phase",
  "voltage_class", "oil_state", "has_membrane_n2",
  "sample_date", "moisture_ppm", "tgd_90c_percent", "bdv_kv", "ghi_chu",
  "manufacturer", "created_at",
  // "Lưu vết" (audit) — xem chú thích đầy đủ ở MEASUREMENT_HEADERS, cùng cơ chế.
  "created_by", "updated_by", "updated_at",
  // Chỉ tiêu lý-hóa bổ sung (Điều 37: dầu OLTC mới đánh giá như dầu thùng chính) + BBTN đính kèm dùng chung
  // với phần thùng chính cùng biên bản (bbtn_group_id). Thêm ở CUỐI — bản ghi cũ để trống.
  "acid_mgkoh", "flash_point_c", "mech_visual", "mech_impurity_percent", "particles_6um", "particles_14um",
  "resistivity_90c_e12", "furfural_ppm", "color_iso2049", "acid_base_soluble", "ox_method", "bbtn_group_id",
  "bbtn_file_id", "bbtn_url", "bbtn_name",
];

// Thí nghiệm dầu cách điện TI/TU (biến dòng điện/biến điện áp kiểu kín, cách điện
// dầu) — QĐ1901 Điều 10 (Bảng 9 mục 12) / Điều 11 (Bảng 14 mục 11) đều chỉ dẫn chiếu
// "theo quy định nhà sản xuất", KHÔNG có bảng số mặc định như dầu MBA — bắt buộc phải
// có tiêu chuẩn nhà sản xuất (STANDARD_HEADERS, standard_type="dau", equipment_type=
// TI/TU) mới đánh giá được, xem evaluateInstrumentOilTest() ở dga-logic.js. Sheet MỚI
// hoàn toàn nên không có rủi ro lệch cột (xem ghi chú cảnh báo ở STANDARD_HEADERS).
const SHEET_INSTRUMENT_OILTESTS = "instrument_oil_tests";
const INSTRUMENT_OILTEST_HEADERS = [
  "id", "tram", "thiet_bi",
  // "equipment_type": "TI (biến dòng điện)" hoặc "TU (biến điện áp)".
  "equipment_type",
  // "phase": "A"/"B"/"C" hoặc "chung3pha" (đa số TI/TU là 1 pha/1 thiết bị vật lý
  // riêng, nhưng vẫn cho chọn "chung3pha" nếu đơn vị gộp chung).
  "phase",
  // "manufacturer": BẮT BUỘC phải khớp 1 tiêu chuẩn dầu TI/TU đã cấu hình mới đánh giá
  // được (khác dầu MBA vốn có QĐ1901 làm mặc định khi không chọn NSX).
  "manufacturer",
  "sample_date", "moisture_ppm", "tgd_90c_percent", "bdv_kv", "ghi_chu", "created_at",
  // "Lưu vết" (audit) — xem chú thích đầy đủ ở MEASUREMENT_HEADERS, cùng cơ chế.
  "created_by", "updated_by", "updated_at",
  // tgδ đo ở 20°C (nhiệt độ phòng, tùy chọn — một số NSX như Arteche đo thêm ngoài tgδ
  // 90°C) — xem oil_tgd_20c_percent ở STANDARD_HEADERS. Thêm ở CUỐI (xem lưu ý trên).
  "tgd_20c_percent",
  // Cấp điện áp Um (kV) của chính TI/TU — tùy chọn, dùng để đối chiếu THAM KHẢO với
  // IEC 60422:2024 Bảng 7 (Category D >170kV / E ≤170kV, xem dga-logic-iec60422-
  // 2024.js) — KHÔNG dùng cho đánh giá theo tiêu chuẩn nhà sản xuất ở trên. Thêm ở
  // CUỐI (xem lưu ý trên).
  "um_kv",
  // BBTN 3 pha chung 1 biên bản (src/data/io/oil-bbtn.js) — thêm ở CUỐI (xem lưu ý trên). Mỗi pha 1
  // dòng; bbtn_group_id nối các pha cùng biên bản; bbtn_info là CHUỖI JSON thông tin chung của
  // biên bản (số chế tạo, loại dầu, lý do, kết luận...) để xuất lại đúng biên bản đó; bbtn_*
  // còn lại là file PDF đính kèm dùng chung cho cả 3 pha. Bản ghi nhập từng pha lẻ để trống.
  "bbtn_group_id", "bbtn_info", "bbtn_file_id", "bbtn_url", "bbtn_name",
];

// Tài khoản người dùng — mật khẩu KHÔNG lưu gốc, chỉ lưu password_hash (SHA-256
// của salt+mật khẩu) và password_salt (chuỗi ngẫu nhiên riêng từng user). Tài khoản
// đăng nhập bằng Google (auth_provider = "google") không có password_hash/salt.
const SHEET_USERS = "users";
const USER_HEADERS = [
  "id", "email", "password_hash", "password_salt", "role", "created_at", "last_login",
  // "auth_provider": thêm ở CUỐI (xem lưu ý ở STANDARD_HEADERS) — "password" (mặc định,
  // record cũ/để trống cũng hiểu là "password") hoặc "google".
  "auth_provider",
  // "must_change_password": thêm ở CUỐI — "1" khi mật khẩu hiện tại là mật khẩu TẠM do Admin
  // cấp (actionAdminCreateUser()/actionAdminResetPassword()); khi còn cờ này, requireSession()
  // chặn MỌI thao tác đọc/ghi (trừ me/changePassword/logout) cho tới khi người dùng tự đổi
  // sang mật khẩu riêng — mật khẩu tạm đã đi qua kênh ngoài (Zalo/điện thoại...) nên coi như
  // không còn bí mật. Record cũ/để trống = không bắt đổi.
  "must_change_password",
  // "stations": thêm ở CUỐI — các Trạm user PHỤ TRÁCH (Admin gán ở tab Quản trị, actionSetUserStations()),
  // mỗi trạm 1 dòng trong ô. Dùng để giới hạn XUẤT EXCEL của user về đúng trạm của họ (client). Admin không cần
  // gán (xuất được tất cả). Record cũ/để trống = chưa được gán trạm nào.
  "stations",
];

// Phiên đăng nhập — mỗi lần Đăng nhập/Đăng ký thành công tạo 1 dòng token mới.
const SHEET_SESSIONS = "sessions";
const SESSION_HEADERS = ["token", "email", "created_at", "expires_at"];

// Góp ý người dùng (tab "Người dùng phản hồi") — nội dung tự do + 1 ảnh minh họa tùy
// chọn (lưu trên Drive, xem actionUploadAttachment() — dùng CHUNG hàm với BBTN nhưng
// khác thư mục, xem tham số "folder"). Không có khái niệm "sửa lại" (chỉ tạo mới +
// Admin xóa), nên vẫn dùng prepareOwnedRecord() để gắn created_by nhưng không cho sửa.
const SHEET_FEEDBACK = "feedback";
const FEEDBACK_HEADERS = [
  "id", "content", "image_file_id", "image_url", "image_name", "created_at",
  "created_by", "updated_by", "updated_at",
];

// Email này TỰ ĐỘNG được cấp quyền "admin" ngay khi đăng ký (dù đăng ký bằng mật khẩu
// hay bằng Google) — đổi thành email Admin thật của bạn nếu khác. Mọi email khác phải chờ
// Admin duyệt (xem NEW_ACCOUNT_APPROVAL), hoặc là "user" ngay nếu tắt bước duyệt.
const ADMIN_EMAIL = "quantrong77@gmail.com";

// 3 vai trò hợp lệ — "viewer" chỉ đọc được dữ liệu (xem requireWriter()), không nhập/sửa
// đo khí/dầu; vẫn gửi góp ý được. Dùng ở actionSetUserRole()/actionAdminCreateUser() để
// không lỡ lưu 1 giá trị role rác nào đó gửi lên từ client.
const VALID_ROLES = ["admin", "user", "viewer"];

// Duyệt tài khoản mới: true = người tự đăng ký nhận role "pending", requireSession() chặn MỌI
// thao tác đọc/ghi (trừ me/changePassword/logout) cho tới khi Admin đổi sang 1 trong VALID_ROLES.
// false = vào thẳng với role "user" (hành vi trước đây).
const NEW_ACCOUNT_APPROVAL = true;
const PENDING_ROLE = "pending";

// Chế độ đăng ký tài khoản mới — đổi giá trị này rồi Deploy lại (không cần sửa gì khác):
//  - "open"   : ai cũng tự đăng ký được (mặc định) — vẫn phải chờ duyệt, xem NEW_ACCOUNT_APPROVAL.
//  - "domain" : chỉ email đúng ALLOWED_EMAIL_DOMAIN bên dưới mới tự đăng ký được
//               (vd "evn.com.vn" — không gõ dấu "@").
//  - "closed" : không ai tự đăng ký được nữa (kể cả đăng nhập Google lần đầu) — Admin
//               phải chủ động tạo tài khoản qua tab "Quản trị" (actionAdminCreateUser()).
// ADMIN_EMAIL LUÔN được phép đăng ký/đăng nhập bất kể chế độ này (xem checkRegistrationAllowed()).
const REGISTRATION_MODE = "open";
const ALLOWED_EMAIL_DOMAIN = ""; // chỉ dùng khi REGISTRATION_MODE = "domain", vd "evn.com.vn"

// OAuth 2.0 Client ID cho "Đăng nhập bằng Google" (Google Identity Services) — tạo tại
// https://console.cloud.google.com/apis/credentials (loại "OAuth client ID" > "Web
// application"). Để TRỐNG ("") thì nút "Đăng nhập bằng Google" sẽ tự ẩn ở giao diện,
// mọi thứ khác hoạt động bình thường như trước (chỉ đăng nhập email/mật khẩu).
const GOOGLE_CLIENT_ID = "";

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // phiên đăng nhập hết hạn sau 30 ngày

// Thời gian tối đa chờ khóa ghi (xem doPost()) trước khi báo "máy chủ đang bận".
const WRITE_LOCK_TIMEOUT_MS = 20000;

// Chống dò mật khẩu: sau MAX_FAILED_LOGINS lần nhập sai mật khẩu LIÊN TIẾP của cùng 1 email,
// tạm khóa đăng nhập bằng mật khẩu email đó trong LOGIN_LOCKOUT_SECONDS (đếm bằng CacheService,
// tự hết hạn — không cần Admin mở khóa). Áp dụng cho cả login và changePassword (mật khẩu cũ).
const MAX_FAILED_LOGINS = 5;
const LOGIN_LOCKOUT_SECONDS = 15 * 60;

// Cache CHỈ áp dụng cho listRows() (đọc toàn bộ 1 sheet) — mỗi lần đọc trực tiếp từ
// Google Sheets tốn ~200-500ms, trong khi đọc từ CacheService (bộ nhớ đệm cấp script,
// dùng CHUNG cho mọi lượt gọi web app, không phân biệt user) chỉ ~50-100ms. 20 phút là
// "lưới an toàn" tối đa nếu lỡ có chỗ ghi nào quên gọi clearSheetCache() — trên thực tế
// cache luôn được xóa NGAY khi có ghi thành công (xem clearSheetCache(), gọi từ
// upsertRow()/deleteRow()/createSession() — KHÔNG map thủ công theo tên action trong
// doPost() như 1 cách làm khác đã cân nhắc, vì cách đó rất dễ quên khi thêm action ghi
// mới về sau, dẫn đến cache "sessions"/"users" không được xóa và làm SAI luôn cả luồng
// đăng nhập — xem cảnh báo chi tiết ở clearSheetCache()).
const LIST_CACHE_TTL_SECONDS = 1200;

function doGet(e) {
  try {
    const action = e.parameter.action;
    const token = e.parameter.token;

    // Công khai, KHÔNG cần token — màn hình đăng nhập gọi TRƯỚC khi biết đăng ký còn mở
    // hay không, để ẩn/hiện link "Đăng ký" và gợi ý domain cho phép (xem setupAuthForms(),
    // ui-auth.js).
    if (action === "registrationInfo") return jsonOut({ mode: REGISTRATION_MODE, domain: ALLOWED_EMAIL_DOMAIN });

    if (action === "me") return jsonOut(actionMe(token));

    // Các action ĐỌC dữ liệu: chỉ cần đã đăng nhập (bất kỳ role nào).
    if (action === "listMeasurements") { requireSession(token); return jsonOut(listRows(SHEET_MEASUREMENTS, MEASUREMENT_HEADERS)); }
    if (action === "listStandards") { requireSession(token); return jsonOut(listRows(SHEET_STANDARDS, STANDARD_HEADERS)); }
    if (action === "listStations") { requireSession(token); return jsonOut(listRows(SHEET_STATIONS, STATION_HEADERS)); }
    if (action === "listOilTests") { requireSession(token); return jsonOut(listRows(SHEET_OILTESTS, OILTEST_HEADERS)); }
    if (action === "listOltcOilTests") { requireSession(token); return jsonOut(listRows(SHEET_OLTC_OILTESTS, OLTC_OILTEST_HEADERS)); }
    if (action === "listInstrumentOilTests") { requireSession(token); return jsonOut(listRows(SHEET_INSTRUMENT_OILTESTS, INSTRUMENT_OILTEST_HEADERS)); }
    if (action === "listFeedback") { requireSession(token); return jsonOut(listRows(SHEET_FEEDBACK, FEEDBACK_HEADERS)); }
    if (action === "listRegulationConfig") { requireSession(token); return jsonOut(listRows(SHEET_REGULATION_CONFIG, REGULATION_CONFIG_HEADERS)); }
    // Danh sách user: chỉ Admin xem được (dùng cho tab "Quản trị").
    if (action === "listUsers") { requireAdmin(token); return jsonOut(listPublicUsers()); }
    // Nội dung 1 file đính kèm (BBTN/ảnh góp ý) — để web app hiện PDF trong khung đối chiếu cạnh số liệu
    // (trình duyệt không nhúng/tải thẳng được link Google Drive). Xem actionGetAttachment().
    if (action === "getAttachment") { requireSession(token); return jsonOut(actionGetAttachment(e.parameter.id)); }
    // Trạng thái bản sao Supabase (tab "Quản trị") — xem actionSupabaseSyncStatus().
    if (action === "supabaseSyncStatus") { requireAdmin(token); return jsonOut(actionSupabaseSyncStatus()); }

    return jsonOut({ error: "unknown action: " + action });
  } catch (err) {
    return jsonOut({ error: String((err && err.message) || err) });
  }
}

function doPost(e) {
  let lock = null;
  try {
    const body = JSON.parse(e.postData.contents);
    const action = body.action;
    const token = body.token;
    let result;

    // Google Sheets KHÔNG có giao dịch (transaction): 2 request ghi chạy song song có thể cùng
    // thấy "id chưa tồn tại" rồi cùng appendRow (trùng dòng), hoặc deleteRow() theo chỉ số dòng
    // đã bị request khác làm lệch (xóa NHẦM dòng). Khóa cấp script tuần tự hóa MỌI thao tác ghi
    // vào Sheet. uploadAttachment chỉ ghi Drive (không đụng Sheet) và có thể mất vài giây với
    // file lớn nên không giữ khóa, tránh chặn người khác lâu.
    if (action !== "uploadAttachment") {
      lock = LockService.getScriptLock();
      if (!lock.tryLock(WRITE_LOCK_TIMEOUT_MS)) {
        lock = null;
        return jsonOut({ error: "Máy chủ đang bận xử lý thao tác ghi khác, vui lòng thử lại sau vài giây." });
      }
    }

    // Đăng ký/đăng nhập/đăng xuất: không cần token sẵn có.
    if (action === "register") result = actionRegister(body);
    else if (action === "login") result = actionLogin(body);
    else if (action === "googleLogin") result = actionGoogleLogin(body);
    else if (action === "logout") result = actionLogout(body);
    // measurements/oil_tests/oltc_oil_tests/instrument_oil_tests: NHẬP MỚI cho mọi role đã đăng nhập, SỬA bị
    // giới hạn theo chủ bản ghi (Admin sửa được tất cả) — xem prepareOwnedRecord(). XÓA
    // vẫn luôn yêu cầu "admin" (requireAdmin), bất kể ai đã tạo bản ghi đó.
    else if (action === "addMeasurement") { result = upsertRow(SHEET_MEASUREMENTS, MEASUREMENT_HEADERS, prepareOwnedRecord(token, SHEET_MEASUREMENTS, MEASUREMENT_HEADERS, body.record)); }
    else if (action === "deleteMeasurement") { requireAdmin(token); result = deleteRow(SHEET_MEASUREMENTS, body.id); }
    // Tải lên 1 file Biên bản thí nghiệm (BBTN, PDF) đính kèm 1 lần đo — bất kỳ ai đã
    // đăng nhập đều tải lên được (cùng quyền với "tự nhập lần đo mới"), KHÔNG cần là
    // Admin hay chủ bản ghi — xem actionUploadAttachment(). Client tự ghép bbtn_url/
    // bbtn_name/bbtn_file_id trả về vào record rồi mới gọi addMeasurement().
    else if (action === "uploadAttachment") { result = actionUploadAttachment(token, body); }
    else if (action === "saveStandard") { requireAdmin(token); result = upsertRow(SHEET_STANDARDS, STANDARD_HEADERS, body.record); }
    else if (action === "deleteStandard") { requireAdmin(token); result = deleteRow(SHEET_STANDARDS, body.id); }
    else if (action === "saveStation") { requireAdmin(token); result = upsertRow(SHEET_STATIONS, STATION_HEADERS, body.record); }
    else if (action === "deleteStation") { requireAdmin(token); result = deleteRow(SHEET_STATIONS, body.id); }
    else if (action === "addOilTest") { result = upsertRow(SHEET_OILTESTS, OILTEST_HEADERS, prepareOwnedRecord(token, SHEET_OILTESTS, OILTEST_HEADERS, body.record)); }
    else if (action === "deleteOilTest") { requireAdmin(token); result = deleteRow(SHEET_OILTESTS, body.id); }
    else if (action === "addOltcOilTest") { result = upsertRow(SHEET_OLTC_OILTESTS, OLTC_OILTEST_HEADERS, prepareOwnedRecord(token, SHEET_OLTC_OILTESTS, OLTC_OILTEST_HEADERS, body.record)); }
    else if (action === "deleteOltcOilTest") { requireAdmin(token); result = deleteRow(SHEET_OLTC_OILTESTS, body.id); }
    else if (action === "addInstrumentOilTest") { result = upsertRow(SHEET_INSTRUMENT_OILTESTS, INSTRUMENT_OILTEST_HEADERS, prepareOwnedRecord(token, SHEET_INSTRUMENT_OILTESTS, INSTRUMENT_OILTEST_HEADERS, body.record)); }
    else if (action === "deleteInstrumentOilTest") { requireAdmin(token); result = deleteRow(SHEET_INSTRUMENT_OILTESTS, body.id); }
    // Góp ý: bất kỳ ai đã đăng nhập đều gửi được — KỂ CẢ role "viewer" (khác dữ liệu thiết
    // bị, xem requireFn=requireSession thay vì mặc định requireWriter); xóa luôn yêu cầu
    // Admin, giống mọi thao tác xóa khác trong app.
    else if (action === "addFeedback") { result = upsertRow(SHEET_FEEDBACK, FEEDBACK_HEADERS, prepareOwnedRecord(token, SHEET_FEEDBACK, FEEDBACK_HEADERS, body.record, requireSession)); }
    else if (action === "deleteFeedback") { requireAdmin(token); result = deleteRow(SHEET_FEEDBACK, body.id); }
    // "Cấu hình quy định" — CHỈ Admin sửa được (giống Tiêu chuẩn NSX), mọi người dùng đã
    // đăng nhập đều ĐỌC được (đã cho phép ở doGet action listRegulationConfig).
    else if (action === "saveRegulationConfig") { requireAdmin(token); result = upsertRow(SHEET_REGULATION_CONFIG, REGULATION_CONFIG_HEADERS, body.record); }
    else if (action === "deleteRegulationConfig") { requireAdmin(token); result = deleteRow(SHEET_REGULATION_CONFIG, body.id); }
    else if (action === "setUserRole") { requireAdmin(token); result = actionSetUserRole(body); }
    else if (action === "setUserStations") { requireAdmin(token); result = actionSetUserStations(body); }
    else if (action === "deleteUser") { requireAdmin(token); result = actionDeleteUser(body); }
    // Đổi mật khẩu tự phục vụ (cần biết mật khẩu cũ — xác thực bên trong actionChangePassword())
    // và 2 thao tác chỉ Admin làm được (đặt lại mật khẩu quên/tạo tài khoản mới trực tiếp) —
    // xem chú thích đầy đủ ở đầu file (mục "QUÊN MẬT KHẨU") và 3 hàm bên dưới.
    else if (action === "changePassword") result = actionChangePassword(token, body);
    else if (action === "adminResetPassword") { requireAdmin(token); result = actionAdminResetPassword(body); }
    else if (action === "adminCreateUser") { requireAdmin(token); result = actionAdminCreateUser(body); }
    // Đồng bộ toàn bộ Google Sheets → Supabase (bản sao song song) — giữ khóa ghi suốt quá trình
    // để không có bản ghi mới chen vào giữa lúc đang chép.
    else if (action === "syncSupabase") { requireAdmin(token); result = syncAllToSupabase(); }
    else result = { error: "unknown action: " + action };
    return jsonOut(result);
  } catch (err) {
    return jsonOut({ error: String((err && err.message) || err) });
  } finally {
    if (lock) lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// Đăng ký / đăng nhập / phiên đăng nhập / phân quyền
// ---------------------------------------------------------------------------

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

/** Chuỗi hex ngẫu nhiên dùng làm salt, token phiên và mật khẩu tạm. Token phiên/mật khẩu tạm
 *  là bí mật thật sự nên KHÔNG dùng Math.random() (bộ sinh số giả ngẫu nhiên, đoán được từ vài
 *  giá trị đã lộ) — lấy entropy từ Utilities.getUuid() (UUID v4 sinh bằng SecureRandom của Java,
 *  ~122 bit ngẫu nhiên mỗi lần gọi), trộn qua SHA-256 cho đủ độ dài. byteLen tối đa 32. */
function randomHex(byteLen) {
  const seed = Utilities.getUuid() + "|" + Utilities.getUuid() + "|" + Date.now() + "|" + Math.random();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed);
  return digest.map((b) => ("0" + (b & 0xff).toString(16)).slice(-2)).join("").slice(0, byteLen * 2);
}

function failedLoginKey(email) {
  return "login_fail_" + normalizeEmail(email);
}

/** null nếu email này còn được thử mật khẩu, hoặc chuỗi lỗi nếu đang bị tạm khóa. */
function checkLoginThrottle(email) {
  const count = Number(CacheService.getScriptCache().get(failedLoginKey(email)) || 0);
  if (count >= MAX_FAILED_LOGINS) {
    return "Nhập sai mật khẩu quá " + MAX_FAILED_LOGINS + " lần — tài khoản tạm khóa đăng nhập bằng mật khẩu " +
      Math.round(LOGIN_LOCKOUT_SECONDS / 60) + " phút. Thử lại sau hoặc liên hệ Admin.";
  }
  return null;
}

function recordFailedLogin(email) {
  const cache = CacheService.getScriptCache();
  const count = Number(cache.get(failedLoginKey(email)) || 0) + 1;
  cache.put(failedLoginKey(email), String(count), LOGIN_LOCKOUT_SECONDS);
}

function clearFailedLogins(email) {
  CacheService.getScriptCache().remove(failedLoginKey(email));
}

/** true nếu tài khoản đang dùng mật khẩu TẠM do Admin cấp (xem cột must_change_password). */
function mustChangePassword(user) {
  return String((user && user.must_change_password) || "") === "1";
}

// Băm mật khẩu: PBKDF2-HMAC-SHA256, lưu trong cột password_hash dạng tự mô tả "pbkdf2_sha256$<số vòng>$<64 hex>"
// (salt vẫn ở cột password_salt — KHÔNG thêm cột). Trước đây: SHA-256 MỘT vòng của "salt|mật khẩu" (64 hex), dò
// rất nhanh nếu lộ sheet users. Bản cũ vẫn đăng nhập được (verifyPassword) và được băm lại ngay khi đăng nhập
// thành công. Cùng định dạng với backend/onpremise/auth.js (máy chủ nội bộ dùng 600 000 vòng) — số vòng đọc từ
// chính chuỗi băm nên 2 bên kiểm được mật khẩu của nhau.
// Apps Script không có PBKDF2 sẵn: mỗi vòng là 1 lần gọi Utilities.computeHmacSha256Signature → số vòng phải nhỏ
// hơn nhiều so với Node. Đo trên Apps Script thật bằng benchmarkPasswordHash() (chạy tay trong trình soạn thảo)
// rồi chỉnh PASSWORD_HASH_ITERATIONS sao cho 1 lần băm ~0,5–1 s; người dùng sẽ được băm lại khi đăng nhập.
const PASSWORD_HASH_PREFIX = "pbkdf2_sha256";
const PASSWORD_HASH_ITERATIONS = 10000;
const PASSWORD_HASH_MAX_ITERATIONS = 1000000; // chuỗi băm sửa tay với số vòng khổng lồ → coi là sai (tránh treo)

function bytesToHex(bytes) {
  return bytes.map((b) => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
}

function legacySha256Password(password, salt) {
  return bytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + "|" + password));
}

/** PBKDF2-HMAC-SHA256, 1 khối 32 byte (RFC 8018): U1 = HMAC(P, S‖INT(1)), Ui = HMAC(P, Ui-1), T = U1 ⊕ … ⊕ Uc. */
function pbkdf2Sha256Hex(password, salt, iterations) {
  const key = Utilities.newBlob(String(password)).getBytes();
  let u = Utilities.computeHmacSha256Signature(Utilities.newBlob(String(salt)).getBytes().concat([0, 0, 0, 1]), key);
  const t = u.slice();
  for (let i = 1; i < iterations; i++) {
    u = Utilities.computeHmacSha256Signature(u, key);
    for (let j = 0; j < t.length; j++) t[j] ^= u[j];
  }
  return bytesToHex(t);
}

function hashPassword(password, salt, iterations) {
  const n = iterations || PASSWORD_HASH_ITERATIONS;
  return PASSWORD_HASH_PREFIX + "$" + n + "$" + pbkdf2Sha256Hex(password, salt, n);
}

/** true nếu mật khẩu khớp chuỗi băm đã lưu (dạng PBKDF2 mới hoặc SHA-256 một vòng cũ). */
function verifyPassword(password, salt, stored) {
  if (!stored) return false;
  const parts = String(stored).split("$");
  if (parts[0] === PASSWORD_HASH_PREFIX) {
    const n = Number(parts[1]);
    if (parts.length !== 3 || !Number.isInteger(n) || n < 1 || n > PASSWORD_HASH_MAX_ITERATIONS) return false;
    return hashPassword(password, salt, n) === String(stored);
  }
  return legacySha256Password(password, salt) === String(stored);
}

/** Cần băm lại sang dạng mới không (dạng cũ). Không băm lại chuỗi PBKDF2 có số vòng khác (VD tạo ở máy chủ nội bộ
 *  600 000 vòng) — số vòng lớn hơn vẫn an toàn hơn, chỉ chậm hơn khi kiểm. */
function passwordNeedsRehash(stored) {
  return String(stored || "").split("$")[0] !== PASSWORD_HASH_PREFIX;
}

/** Chạy tay trong trình soạn thảo Apps Script (Run → benchmarkPasswordHash) để chọn PASSWORD_HASH_ITERATIONS. */
function benchmarkPasswordHash() {
  const t0 = Date.now();
  hashPassword("thu-mat-khau", "0123456789abcdef", PASSWORD_HASH_ITERATIONS);
  const ms = Date.now() - t0;
  Logger.log(PASSWORD_HASH_ITERATIONS + " vòng: " + ms + " ms (mục tiêu ~500–1000 ms)");
  return ms;
}

function findUserByEmail(email) {
  const norm = normalizeEmail(email);
  return listRows(SHEET_USERS, USER_HEADERS).find((u) => normalizeEmail(u.email) === norm) || null;
}

function listPublicUsers() {
  return listRows(SHEET_USERS, USER_HEADERS).map((u) => ({
    email: u.email, role: u.role, created_at: u.created_at, last_login: u.last_login,
    stations: parseUserStations(u.stations),
  }));
}

/** Ô "stations" (mỗi trạm 1 dòng) -> mảng tên trạm, bỏ dòng trống/trùng. */
function parseUserStations(cell) {
  const out = [];
  String(cell || "").split(/\r?\n/).forEach((x) => {
    const name = x.trim();
    if (name && out.indexOf(name) < 0) out.push(name);
  });
  return out;
}

/** Admin gán danh sách Trạm phụ trách cho 1 user (ghi đè danh sách cũ). */
function actionSetUserStations(body) {
  const email = normalizeEmail(body.email);
  const user = findUserByEmail(email);
  if (!user) return { error: "Không tìm thấy user." };
  const list = Array.isArray(body.stations) ? body.stations : [];
  const stations = parseUserStations(list.map((x) => String(x || "").replace(/[\r\n]+/g, " ")).join("\n"));
  upsertRow(SHEET_USERS, USER_HEADERS, Object.assign({}, user, { stations: stations.join("\n") }));
  return { email: email, stations: stations };
}

/** Kiểm tra REGISTRATION_MODE — trả về null nếu được phép tự đăng ký/tự tạo tài khoản qua
 *  Google lần đầu, hoặc 1 chuỗi lỗi (tiếng Việt, hiện thẳng cho người dùng) nếu bị chặn.
 *  ADMIN_EMAIL luôn được phép bất kể chế độ, để không tự khóa Admin ra khỏi hệ thống. */
function checkRegistrationAllowed(email) {
  if (normalizeEmail(email) === normalizeEmail(ADMIN_EMAIL)) return null;
  if (REGISTRATION_MODE === "closed") {
    return "Đăng ký tài khoản mới hiện đang ĐÓNG — liên hệ Admin để được cấp tài khoản (tab \"Quản trị\").";
  }
  if (REGISTRATION_MODE === "domain") {
    const domain = normalizeEmail(ALLOWED_EMAIL_DOMAIN);
    if (!domain || !normalizeEmail(email).endsWith("@" + domain)) {
      return "Chỉ email thuộc domain @" + (ALLOWED_EMAIL_DOMAIN || "?") +
        " mới tự đăng ký được — liên hệ Admin nếu bạn dùng email khác.";
    }
  }
  return null;
}

/** Role của tài khoản TỰ đăng ký (mật khẩu hoặc Google lần đầu). */
function roleForNewAccount(email) {
  if (normalizeEmail(email) === normalizeEmail(ADMIN_EMAIL)) return "admin";
  return NEW_ACCOUNT_APPROVAL ? PENDING_ROLE : "user";
}

function actionRegister(body) {
  const email = normalizeEmail(body.email);
  const password = String(body.password || "");
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Email không hợp lệ." };
  if (password.length < 6) return { error: "Mật khẩu phải có ít nhất 6 ký tự." };
  if (findUserByEmail(email)) return { error: "Email này đã được đăng ký." };
  const gate = checkRegistrationAllowed(email);
  if (gate) return { error: gate };

  const salt = randomHex(16);
  const role = roleForNewAccount(email);
  const record = {
    id: "u_" + Utilities.getUuid(),
    email: email,
    password_hash: hashPassword(password, salt),
    password_salt: salt,
    role: role,
    created_at: new Date().toISOString(),
    last_login: new Date().toISOString(),
  };
  upsertRow(SHEET_USERS, USER_HEADERS, record);
  return createSession(email, role);
}

function actionLogin(body) {
  const email = normalizeEmail(body.email);
  const password = String(body.password || "");
  const throttled = checkLoginThrottle(email);
  if (throttled) return { error: throttled };
  const user = findUserByEmail(email);
  if (!user || !user.password_hash || !verifyPassword(password, user.password_salt, user.password_hash)) {
    recordFailedLogin(email);
    return { error: "Email hoặc mật khẩu không đúng." };
  }
  clearFailedLogins(email);
  const loginPatch = { last_login: new Date().toISOString() };
  if (passwordNeedsRehash(user.password_hash)) {
    // Nâng cấp dần: băm lại bằng PBKDF2 lúc biết mật khẩu đúng (salt mới), không bắt người dùng đặt lại.
    loginPatch.password_salt = randomHex(16);
    loginPatch.password_hash = hashPassword(password, loginPatch.password_salt);
  }
  upsertRow(SHEET_USERS, USER_HEADERS, Object.assign({}, user, loginPatch));
  return Object.assign(createSession(email, user.role), { mustChangePassword: mustChangePassword(user) });
}

/**
 * Đăng nhập/Đăng ký bằng Google — nhận 1 ID token (JWT) do thư viện Google Identity
 * Services (GIS) ở trình duyệt trả về sau khi người dùng chọn tài khoản Google và
 * đồng ý. Xác thực token bằng chính endpoint "tokeninfo" của Google (không cần thư
 * viện giải mã JWT/kiểm tra chữ ký riêng — Apps Script gọi thẳng qua UrlFetchApp).
 * Nếu email đăng nhập lần đầu qua Google, TỰ ĐỘNG tạo tài khoản (không cần mật khẩu,
 * password_hash/salt để trống) — coi như "đăng ký" luôn, không cần bước riêng.
 */
function actionGoogleLogin(body) {
  const idToken = String(body.idToken || "");
  if (!idToken) return { error: "Thiếu Google ID token." };
  if (!GOOGLE_CLIENT_ID) {
    return { error: "Server chưa cấu hình GOOGLE_CLIENT_ID — Admin cần điền hằng số này ở đầu Code.gs rồi Deploy lại." };
  }

  let payload;
  try {
    const res = UrlFetchApp.fetch(
      "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(idToken),
      { muteHttpExceptions: true }
    );
    if (res.getResponseCode() !== 200) {
      return { error: "Xác thực Google thất bại (token không hợp lệ hoặc đã hết hạn) — vui lòng thử đăng nhập lại." };
    }
    payload = JSON.parse(res.getContentText());
  } catch (err) {
    return { error: "Không gọi được máy chủ xác thực Google: " + String((err && err.message) || err) };
  }

  if (payload.aud !== GOOGLE_CLIENT_ID) {
    return { error: "Token Google không khớp với ứng dụng này (sai Client ID)." };
  }
  if (payload.email_verified !== "true" && payload.email_verified !== true) {
    return { error: "Email Google chưa được xác minh." };
  }

  const email = normalizeEmail(payload.email);
  if (!email) return { error: "Không lấy được email từ tài khoản Google." };

  const now = new Date().toISOString();
  let user = findUserByEmail(email);
  if (!user) {
    // Chỉ chặn ở lần TẠO tài khoản mới (đăng nhập Google lần đầu) — người đã có tài
    // khoản từ trước vẫn đăng nhập lại bình thường dù sau này đổi REGISTRATION_MODE.
    const gate = checkRegistrationAllowed(email);
    if (gate) return { error: gate };
    const role = roleForNewAccount(email);
    user = {
      id: "u_" + Utilities.getUuid(),
      email: email,
      password_hash: "",
      password_salt: "",
      role: role,
      created_at: now,
      last_login: now,
      auth_provider: "google",
    };
    upsertRow(SHEET_USERS, USER_HEADERS, user);
  } else {
    upsertRow(SHEET_USERS, USER_HEADERS, Object.assign({}, user, {
      last_login: now,
      auth_provider: user.auth_provider || "google",
    }));
  }
  return Object.assign(createSession(email, user.role), { mustChangePassword: mustChangePassword(user) });
}

function actionLogout(body) {
  if (body && body.token) deleteRow(SHEET_SESSIONS, body.token);
  return { ok: true };
}

function createSession(email, role) {
  const token = randomHex(24);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  const sh = getOrCreateSheet(SHEET_SESSIONS, SESSION_HEADERS);
  sh.appendRow([token, email, now.toISOString(), expires.toISOString()]);
  // Ghi trực tiếp bằng appendRow() (KHÔNG qua upsertRow()) nên phải tự xóa cache ở đây —
  // BẮT BUỘC, nếu không token vừa cấp sẽ "vô hình" với requireSession() cho tới khi cache
  // hết hạn (xem cảnh báo chi tiết ở clearSheetCache()).
  clearSheetCache(SHEET_SESSIONS);
  return { token: token, email: email, role: role };
}

/** Ném lỗi nếu token thiếu/không hợp lệ/hết hạn, tài khoản đang chờ duyệt, hoặc còn phải đổi
 *  mật khẩu tạm (trừ khi allowRestricted — chỉ actionMe()/actionChangePassword() dùng); trả về
 *  bản ghi user nếu hợp lệ. */
function requireSession(token, allowRestricted) {
  if (!token) throw new Error("Chưa đăng nhập.");
  const session = listRows(SHEET_SESSIONS, SESSION_HEADERS).find((s) => String(s.token) === String(token));
  if (!session) throw new Error("Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại.");
  if (new Date(session.expires_at) < new Date()) throw new Error("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.");
  const user = findUserByEmail(session.email);
  if (!user) throw new Error("Tài khoản không tồn tại.");
  if (!allowRestricted && user.role === PENDING_ROLE) {
    throw new Error("Tài khoản của bạn đang chờ Admin duyệt — chưa xem/nhập được dữ liệu.");
  }
  if (!allowRestricted && mustChangePassword(user)) {
    throw new Error("Bạn đang dùng mật khẩu tạm do Admin cấp — vui lòng đổi mật khẩu trước khi tiếp tục.");
  }
  return user;
}

function requireAdmin(token) {
  const user = requireSession(token);
  if (user.role !== "admin") throw new Error("Chỉ Admin mới được thực hiện thao tác này.");
  return user;
}

/** Như requireSession(), nhưng còn chặn role "viewer" — dùng cho các action GHI dữ liệu
 *  thiết bị (đo khí hòa tan/dầu MBA/dầu OLTC/dầu TI-TU, xem prepareOwnedRecord() ngay dưới).
 *  Viewer vẫn ĐỌC được mọi dữ liệu (mọi action list* vẫn chỉ gọi requireSession) và vẫn
 *  gửi góp ý được (addFeedback KHÔNG gọi hàm này, xem doPost) — chỉ dữ liệu thiết bị mới
 *  bị chặn, đúng nghĩa "chỉ xem" của vai trò này. */
function requireWriter(token) {
  const user = requireSession(token);
  if (user.role === "viewer") throw new Error("Tài khoản của bạn chỉ có quyền xem, không nhập/sửa được dữ liệu.");
  return user;
}

/** Chuẩn bị 1 bản ghi measurements/oil_tests/oltc_oil_tests/instrument_oil_tests/feedback
 *  trước khi upsertRow(), áp dụng đúng quy tắc phân quyền + "lưu vết" mô tả ở đầu file: bất
 *  kỳ user nào đã đăng nhập (role "user" hay "admin") đều được NHẬP bản ghi MỚI (record.id
 *  chưa có dòng nào trùng); khi record.id trùng 1 dòng đã có (tức đang SỬA), chỉ Admin hoặc
 *  đúng người có email trùng created_by của dòng đó mới được phép — nếu không, ném lỗi
 *  (client hiển thị nguyên văn qua storageErrorMessage()). created_by luôn giữ nguyên giá
 *  trị gốc khi sửa (không cho "đổi chủ" bản ghi); updated_by/updated_at luôn được ghi đè
 *  bằng người/lúc đang thực hiện lần lưu này — kể cả lần tạo mới.
 *  @param {function} requireFn requireWriter (mặc định, chặn viewer — dùng cho dữ liệu
 *    thiết bị) hoặc requireSession (cho phép cả viewer — dùng cho addFeedback ở doPost,
 *    coi góp ý là vô hại, xem chú thích "viewer" ở đầu file). */
function prepareOwnedRecord(token, sheetName, headers, record, requireFn) {
  const user = (requireFn || requireWriter)(token);
  if (!record || !record.id) throw new Error("Thiếu id bản ghi.");
  const sh = getOrCreateSheet(sheetName, headers);
  const idx = findRowIndexById(sh, record.id);
  const now = new Date().toISOString();
  if (idx > 0) {
    const existing = rowToObject(headers, sh.getRange(idx, 1, 1, headers.length).getValues()[0]);
    const ownerEmail = normalizeEmail(existing.created_by);
    // Bản ghi CŨ (trước khi có created_by, ownerEmail rỗng) coi như không ai "sở hữu"
    // được — chỉ Admin sửa được, an toàn hơn là mở cho bất kỳ user nào nhận là của mình.
    if (user.role !== "admin" && ownerEmail !== normalizeEmail(user.email)) {
      throw new Error(
        existing.created_by
          ? "Bạn chỉ được sửa bản ghi do chính mình nhập (bản ghi này do " + existing.created_by + " nhập)."
          : "Bản ghi này được nhập trước khi có tính năng phân quyền theo người nhập — chỉ Admin sửa được."
      );
    }
    return Object.assign({}, record, {
      created_by: existing.created_by || user.email, // giữ nguyên người nhập gốc
      updated_by: user.email,
      updated_at: now,
    });
  }
  return Object.assign({}, record, { created_by: user.email, updated_by: user.email, updated_at: now });
}

function actionMe(token) {
  const user = requireSession(token, true);
  // hasPassword: để client biết tài khoản này ĐÃ có mật khẩu chưa (tài khoản trước giờ
  // chỉ đăng nhập Google thì password_hash rỗng) — dùng hiện gợi ý #changePasswordGoogleHint
  // TRƯỚC khi user bấm "Đổi mật khẩu" (xem setupChangePassword() ở ui-auth.js), thay vì để
  // họ nhập xong mới nhận lỗi "Mật khẩu hiện tại không đúng" khó hiểu.
  return {
    email: user.email, role: user.role, hasPassword: !!user.password_hash, mustChangePassword: mustChangePassword(user),
    stations: parseUserStations(user.stations),
  };
}

function actionSetUserRole(body) {
  const email = normalizeEmail(body.email);
  // "pending" = đưa về chờ duyệt (khóa tài khoản), phải nhận đúng — không để rơi về "user".
  const role = body.role === PENDING_ROLE || VALID_ROLES.indexOf(body.role) >= 0 ? body.role : "user";
  const user = findUserByEmail(email);
  if (!user) return { error: "Không tìm thấy user." };
  upsertRow(SHEET_USERS, USER_HEADERS, Object.assign({}, user, { role: role }));
  return { email: email, role: role };
}

function actionDeleteUser(body) {
  const email = normalizeEmail(body.email);
  const user = findUserByEmail(email);
  if (!user) return { error: "Không tìm thấy user." };
  return deleteRow(SHEET_USERS, user.id);
}

const MIN_PASSWORD_LENGTH = 6; // giống ngưỡng đã dùng ở actionRegister()

/** Mật khẩu TẠM ngẫu nhiên (12 ký tự hex, ~48 bit) — dùng cho actionAdminResetPassword()/
 *  actionAdminCreateUser(), CHỈ trả về ĐÚNG 1 LẦN trong response cho Admin copy gửi cho
 *  người dùng qua kênh khác (app không có email server để tự gửi) — KHÔNG lưu lại ở đâu
 *  ngoài password_hash (đã băm) của tài khoản đó. */
function generateTempPassword() {
  return randomHex(6);
}

/** Hủy TOÀN BỘ phiên đăng nhập đang có của 1 email (đăng xuất khỏi mọi thiết bị) — gọi
 *  sau khi đổi/đặt lại mật khẩu, phòng trường hợp lý do đổi mật khẩu là thiết bị bị mất
 *  hoặc mật khẩu cũ đã bị lộ (phiên cũ dùng mật khẩu cũ không còn ý nghĩa bảo vệ). */
function deleteAllSessionsForEmail(email) {
  const norm = normalizeEmail(email);
  listRows(SHEET_SESSIONS, SESSION_HEADERS)
    .filter((s) => normalizeEmail(s.email) === norm)
    .forEach((s) => deleteRow(SHEET_SESSIONS, s.token));
}

/** Tự đổi mật khẩu (user ĐÃ đăng nhập, phải biết đúng mật khẩu cũ). Tài khoản trước giờ
 *  chỉ đăng nhập Google (chưa từng có mật khẩu, password_hash rỗng) KHÔNG tự đặt mật khẩu
 *  lần đầu qua đây được (không có "mật khẩu cũ" nào để xác thực) — nhờ Admin dùng
 *  actionAdminResetPassword() để mở thêm lối vào bằng mật khẩu cho tài khoản đó. Hủy mọi
 *  phiên KHÁC rồi cấp lại 1 phiên MỚI ngay (không đăng xuất người vừa đổi) — client PHẢI
 *  thay token đang lưu bằng token mới trả về (xem Auth.changePassword(), storage.js). */
function actionChangePassword(token, body) {
  const user = requireSession(token, true);
  const oldPassword = String(body.oldPassword || "");
  const newPassword = String(body.newPassword || "");
  const throttled = checkLoginThrottle(user.email);
  if (throttled) return { error: throttled };
  if (!user.password_hash || !verifyPassword(oldPassword, user.password_salt, user.password_hash)) {
    recordFailedLogin(user.email);
    return { error: "Mật khẩu hiện tại không đúng." };
  }
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return { error: "Mật khẩu mới phải có ít nhất " + MIN_PASSWORD_LENGTH + " ký tự." };
  }
  if (newPassword === oldPassword) {
    return { error: "Mật khẩu mới phải khác mật khẩu hiện tại." };
  }
  clearFailedLogins(user.email);
  const salt = randomHex(16);
  upsertRow(SHEET_USERS, USER_HEADERS, Object.assign({}, user, {
    password_hash: hashPassword(newPassword, salt),
    password_salt: salt,
    must_change_password: "",
  }));
  deleteAllSessionsForEmail(user.email);
  return createSession(user.email, user.role);
}

/** Admin đặt lại mật khẩu cho 1 tài khoản (quên mật khẩu, không tự đổi được — xem
 *  actionChangePassword()) — sinh 1 mật khẩu TẠM (generateTempPassword()), trả về trong
 *  response để Admin relay cho người dùng, và hủy mọi phiên cũ của tài khoản đó (đăng
 *  xuất khỏi mọi thiết bị). Dùng được cả cho tài khoản trước đó chỉ đăng nhập Google
 *  (auth_provider chuyển thành "password" từ đây — Admin đặt lại luôn mở thêm lối vào
 *  bằng mật khẩu, không xóa mất khả năng đăng nhập Google cũ). */
function actionAdminResetPassword(body) {
  const email = normalizeEmail(body.email);
  const user = findUserByEmail(email);
  if (!user) return { error: "Không tìm thấy user." };
  const tempPassword = generateTempPassword();
  const salt = randomHex(16);
  upsertRow(SHEET_USERS, USER_HEADERS, Object.assign({}, user, {
    password_hash: hashPassword(tempPassword, salt),
    password_salt: salt,
    auth_provider: "password",
    must_change_password: "1",
  }));
  deleteAllSessionsForEmail(email);
  clearFailedLogins(email);
  return { email: email, tempPassword: tempPassword };
}

/** Admin tạo tài khoản mới trực tiếp (không qua form "Đăng ký") — dùng khi
 *  REGISTRATION_MODE không phải "open" (bắt buộc phải làm vậy để cấp tài khoản), hoặc
 *  đơn giản Admin muốn chủ động cấp trước cho người dùng. Trả về mật khẩu TẠM giống
 *  actionAdminResetPassword() ở trên. */
function actionAdminCreateUser(body) {
  const email = normalizeEmail(body.email);
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Email không hợp lệ." };
  if (findUserByEmail(email)) return { error: "Email này đã có tài khoản." };
  const role = VALID_ROLES.indexOf(body.role) >= 0 ? body.role : "user";
  const tempPassword = generateTempPassword();
  const salt = randomHex(16);
  const now = new Date().toISOString();
  const record = {
    id: "u_" + Utilities.getUuid(),
    email: email,
    password_hash: hashPassword(tempPassword, salt),
    password_salt: salt,
    role: role,
    created_at: now,
    last_login: "",
    auth_provider: "password",
    must_change_password: "1",
  };
  upsertRow(SHEET_USERS, USER_HEADERS, record);
  return { email: email, role: role, tempPassword: tempPassword };
}

// ---------------------------------------------------------------------------
// Biên bản thí nghiệm (BBTN, file PDF) đính kèm lần đo — lưu vào 1 thư mục riêng
// trên Google Drive của tài khoản đã Deploy Web App này (Execute as "Me"), chia sẻ
// "Anyone with link, Viewer" để web app mở/xem được mà không cần đăng nhập Drive.
// ---------------------------------------------------------------------------
const BBTN_FOLDER_NAME = "DGA_BBTN_DinhKem";
const MAX_BBTN_BASE64_CHARS = 20 * 1024 * 1024; // ~15MB file gốc (base64 dài hơn ~1.37 lần)

/** name mặc định BBTN_FOLDER_NAME nếu không truyền — dùng CHUNG cho mọi loại file đính
 *  kèm qua actionUploadAttachment() (BBTN, ảnh góp ý...), chỉ khác tên thư mục Drive để
 *  không lẫn các loại file khác mục đích vào cùng 1 chỗ (xem tham số "folder" bên dưới). */
function getOrCreateBbtnFolder(name) {
  const folderName = name || BBTN_FOLDER_NAME;
  const folders = DriveApp.getFoldersByName(folderName);
  if (folders.hasNext()) return folders.next();
  return DriveApp.createFolder(folderName);
}

/** Nhận { token, measurementId, filename, mimeType, base64Data, folder } — yêu cầu ĐÃ
 *  đăng nhập (bất kỳ role nào, giống quyền "tự nhập lần đo mới" — xem prepareOwnedRecord()),
 *  KHÔNG yêu cầu là chủ bản ghi vì tại thời điểm tải lên, bản ghi liên quan (lần đo/góp ý)
 *  có thể còn chưa được lưu (client tải file lên TRƯỚC, rồi mới gộp url trả về vào record).
 *  "folder" tùy chọn — tên thư mục Drive đích, mặc định BBTN_FOLDER_NAME nếu bỏ trống (giữ
 *  đúng hành vi cũ cho BBTN); uploadFeedbackImage() ở storage.js truyền
 *  "DGA_Feedback_DinhKem" để tách riêng ảnh góp ý khỏi BBTN. Trả về { id, url, name } —
 *  client tự gộp vào record dưới tên phù hợp (bbtn_* hoặc image_*) trước khi lưu. */
function actionUploadAttachment(token, body) {
  requireSession(token);
  const filename = String(body.filename || "bien_ban_thi_nghiem.pdf");
  const mimeType = String(body.mimeType || "application/pdf");
  const base64Data = String(body.base64Data || "");
  if (!base64Data) return { error: "Thiếu dữ liệu file." };
  if (base64Data.length > MAX_BBTN_BASE64_CHARS) {
    return { error: "File quá lớn (giới hạn khoảng 15MB)." };
  }
  let file;
  try {
    const bytes = Utilities.base64Decode(base64Data);
    const blob = Utilities.newBlob(bytes, mimeType, filename);
    const folder = getOrCreateBbtnFolder(body.folder);
    file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    const msg = String((err && err.message) || err);
    // Lỗi "không có quyền ... DriveApp" nghĩa là script CHƯA được cấp quyền truy cập
    // Google Drive (thường gặp lần đầu sau khi thêm tính năng đính kèm BBTN, vì code cũ
    // chưa từng gọi DriveApp nên chưa từng xin quyền này). Dán thêm hướng dẫn khắc phục
    // ngay trong thông báo lỗi để người dùng tự xử lý được mà không cần hỏi lại.
    if (/quyền|permission|authoriz/i.test(msg) && /Drive/i.test(msg)) {
      return {
        error:
          "Tải file lên Google Drive thất bại: " + msg +
          "\n\nCÁCH KHẮC PHỤC: Mở script.google.com, vào đúng dự án Apps Script đang deploy web app này → " +
          "chọn hàm \"getOrCreateBbtnFolder\" ở ô dropdown trên thanh công cụ → bấm nút Run (▶) → " +
          "khi hiện \"Authorization required\", bấm Continue/Review permissions rồi Allow (chấp nhận quyền Google Drive) → " +
          "sau đó vào Deploy > Manage deployments > sửa (biểu tượng bút chì) deployment đang dùng > Version chọn \"New version\" > Deploy lại " +
          "(chỉ chạy thử trong editor KHÔNG tự cập nhật bản deploy /exec đang chạy).",
      };
    }
    return { error: "Tải file lên Google Drive thất bại: " + msg };
  }
  return { id: file.getId(), url: file.getUrl(), name: filename };
}

// Thư mục Drive mà getAttachment được phép đọc — đúng các thư mục actionUploadAttachment() ghi vào.
const ATTACHMENT_READ_FOLDERS = [BBTN_FOLDER_NAME, "DGA_Feedback_DinhKem"];
const MAX_ATTACHMENT_READ_BYTES = 15 * 1024 * 1024;

/** Trả { name, mimeType, base64Data } của 1 file đính kèm theo id Drive. CHỈ đọc file nằm trong
 *  ATTACHMENT_READ_FOLDERS (không biến web app thành cổng đọc mọi file trên Drive của tài khoản deploy). */
function actionGetAttachment(id) {
  const fileId = String(id || "");
  if (!/^[A-Za-z0-9_-]{10,}$/.test(fileId)) return { error: "id file không hợp lệ." };
  let file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (err) {
    return { error: "Không tìm thấy file đính kèm." };
  }
  let allowed = false;
  const parents = file.getParents();
  while (parents.hasNext()) {
    if (ATTACHMENT_READ_FOLDERS.indexOf(parents.next().getName()) >= 0) { allowed = true; break; }
  }
  if (!allowed) return { error: "File này không phải file đính kèm của ứng dụng." };
  if (file.getSize() > MAX_ATTACHMENT_READ_BYTES) return { error: "File quá lớn để hiển thị trong khung đối chiếu." };
  const blob = file.getBlob();
  return { name: file.getName(), mimeType: blob.getContentType(), base64Data: Utilities.base64Encode(blob.getBytes()) };
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    return sh;
  }
  // Tự nâng cấp hàng tiêu đề nếu code đã thêm cột mới (vd: loaibo_*) sau khi sheet này
  // đã tồn tại từ trước — chỉ ghi lại hàng tiêu đề, KHÔNG đụng đến dữ liệu các dòng dưới.
  const existingHeaders = sh.getLastColumn() > 0 ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0] : [];
  const needsUpdate = headers.some((h, i) => existingHeaders[i] !== h);
  if (needsUpdate) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sh;
}

/** Đọc toàn bộ 1 sheet, có cache (xem LIST_CACHE_TTL_SECONDS + clearSheetCache() ở trên).
 *  Cache HIT: bỏ qua luôn cả getOrCreateSheet() (kể cả bước tự nâng cấp hàng tiêu đề) vì
 *  chỉ ảnh hưởng hàng tiêu đề hiển thị trực tiếp trên Google Sheet, KHÔNG ảnh hưởng dữ
 *  liệu trả về (rowToObject() dùng đúng mảng `headers` truyền vào, không đọc lại hàng
 *  tiêu đề thật trên sheet) — an toàn để bỏ qua khi có cache. */
function listRows(sheetName, headers) {
  const cache = CacheService.getScriptCache();
  const cacheKey = "cache_" + sheetName;
  const cachedData = cache.get(cacheKey);
  if (cachedData !== null) {
    try {
      return JSON.parse(cachedData);
    } catch (e) {
      Logger.log("Lỗi parse cache của " + sheetName + ", tiến hành đọc lại từ Sheet.");
    }
  }

  const sh = getOrCreateSheet(sheetName, headers);
  const lastRow = sh.getLastRow();
  const freshData =
    lastRow < 2
      ? []
      : sh
          .getRange(2, 1, lastRow - 1, headers.length)
          .getValues()
          .filter((row) => row[0] !== "" && row[0] !== null) // bỏ dòng trống (id rỗng)
          .map((row) => rowToObject(headers, row));

  try {
    cache.put(cacheKey, JSON.stringify(freshData), LIST_CACHE_TTL_SECONDS);
  } catch (e) {
    // Mỗi giá trị cache tối đa 100KB (giới hạn CacheService) — sheet càng nhiều dòng
    // (vd measurements có edit_log tích lũy nhiều lần sửa) càng dễ vượt mức này theo
    // thời gian. Bỏ qua an toàn: request này vẫn trả đúng dữ liệu tươi, chỉ là lần đọc
    // KẾ TIẾP sẽ lại phải đọc thẳng từ Sheet (không cache được sheet đó nữa cho đến khi
    // dữ liệu gọn lại) — không có gì bị mất/sai.
    Logger.log("Vượt hạn mức dung lượng cache 100KB tại sheet: " + sheetName);
  }
  return freshData;
}

/** Xóa cache của 1 sheet — gọi NGAY sau khi ghi/xóa thành công (upsertRow()/deleteRow()/
 *  createSession() bên dưới), KHÔNG suy ra sheet cần xóa từ tên action trong doPost().
 *  Lý do: từng cân nhắc cách map "tên action" → "sheet cần xóa cache" ngay trong doPost(),
 *  nhưng cách đó bắt buộc phải nhớ cập nhật danh sách map mỗi khi thêm 1 action ghi mới —
 *  quên 1 trường hợp là đủ gây lỗi khó phát hiện. Nguy hiểm nhất là sheet "sessions": mỗi
 *  lượt đăng nhập/đăng ký tạo 1 dòng session MỚI qua sh.appendRow() (createSession(), TÁCH
 *  RIÊNG khỏi upsertRow()) — nếu quên xóa cache "sessions" đúng lúc, token vừa cấp sẽ
 *  KHÔNG xuất hiện trong danh sách session đã cache, khiến requireSession() báo "Phiên
 *  đăng nhập không hợp lệ" ngay sau khi vừa đăng nhập thành công, cho đến khi cache tự hết
 *  hạn (tối đa LIST_CACHE_TTL_SECONDS). Gắn việc xóa cache NGAY tại nơi ghi dữ liệu (thay
 *  vì tại nơi định tuyến action) đảm bảo mọi đường ghi — kể cả các action ghi mới thêm sau
 *  này — tự động đúng mà không cần nhớ cập nhật thêm chỗ nào khác. */
function clearSheetCache(sheetName) {
  CacheService.getScriptCache().remove("cache_" + sheetName);
}

/** Google Sheets TỰ ĐỘNG nhận diện 1 ô ghi dạng chuỗi "yyyy-MM-dd" (VD sample_date do
 *  <input type="date"> gửi lên) là NGÀY THÁNG và âm thầm đổi ô đó thành kiểu Date — lần
 *  đọc lại sau (getValues()) trả về đối tượng Date (thời điểm 00:00 giờ LOCAL theo múi
 *  giờ spreadsheet) thay vì chuỗi gốc. JSON.stringify() một Date sẽ tự gọi toISOString()
 *  → chuyển sang UTC, bị lệch nhiều giờ so với 00:00 local (múi giờ VN UTC+7 → hiện
 *  "...T17:00:00.000Z" của NGÀY HÔM TRƯỚC) — client hiện nguyên chuỗi đó ra bảng, trông
 *  như dữ liệu sai/thiếu. Format lại đúng "yyyy-MM-dd" theo múi giờ spreadsheet để khôi
 *  phục lại ĐÚNG ngày người dùng đã nhập, không lệch ngày. Các trường thời điểm khác
 *  trong app (created_at/updated_at/...) luôn được ghi bằng new Date().toISOString() —
 *  chuỗi có "T"/"Z" mà Sheets KHÔNG tự nhận diện là ngày/giờ nên không bị ảnh hưởng. */
function rowToObject(headers, row) {
  const obj = {};
  const tz = Session.getScriptTimeZone();
  headers.forEach((h, i) => {
    let v = row[i];
    if (v instanceof Date) v = Utilities.formatDate(v, tz, "yyyy-MM-dd");
    obj[h] = v === "" ? null : v;
  });
  return obj;
}

function findRowIndexById(sh, id) {
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return -1;
  const ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2; // +2: header row + 1-index
  }
  return -1;
}

/** Thêm mới nếu id chưa tồn tại, cập nhật (ghi đè cả dòng) nếu đã tồn tại. */
function upsertRow(sheetName, headers, record) {
  if (!record || !record.id) return { error: "missing record.id" };
  const sh = getOrCreateSheet(sheetName, headers);
  const rowValues = headers.map((h) => {
    const v = record[h];
    return v === undefined || v === null ? "" : v;
  });
  const existingRowIdx = findRowIndexById(sh, record.id);
  if (existingRowIdx > 0) {
    sh.getRange(existingRowIdx, 1, 1, headers.length).setValues([rowValues]);
  } else {
    sh.appendRow(rowValues);
  }
  clearSheetCache(sheetName); // xem lưu ý an toàn ở clearSheetCache()
  mirrorUpsertToSupabase(sheetName, headers, record);
  return record;
}

function headersForSheet(sheetName) {
  if (sheetName === SHEET_MEASUREMENTS) return MEASUREMENT_HEADERS;
  if (sheetName === SHEET_STATIONS) return STATION_HEADERS;
  if (sheetName === SHEET_USERS) return USER_HEADERS;
  if (sheetName === SHEET_SESSIONS) return SESSION_HEADERS;
  if (sheetName === SHEET_OILTESTS) return OILTEST_HEADERS;
  if (sheetName === SHEET_OLTC_OILTESTS) return OLTC_OILTEST_HEADERS;
  if (sheetName === SHEET_INSTRUMENT_OILTESTS) return INSTRUMENT_OILTEST_HEADERS;
  if (sheetName === SHEET_FEEDBACK) return FEEDBACK_HEADERS;
  if (sheetName === SHEET_REGULATION_CONFIG) return REGULATION_CONFIG_HEADERS;
  return STANDARD_HEADERS;
}

/** id có thể là cột "id" (measurements/standards/stations/users) hoặc cột "token"
 *  (sessions) — findRowIndexById luôn so khớp theo CỘT ĐẦU TIÊN của sheet đó. */
function deleteRow(sheetName, id) {
  const headers = headersForSheet(sheetName);
  const sh = getOrCreateSheet(sheetName, headers);
  const idx = findRowIndexById(sh, id);
  if (idx > 0) {
    sh.deleteRow(idx);
    clearSheetCache(sheetName); // xem lưu ý an toàn ở clearSheetCache()
    mirrorDeleteToSupabase(sheetName, id);
  }
  return { deleted: idx > 0, id: id };
}

// ---------------------------------------------------------------------------
// Bản sao SONG SONG trên Supabase — Google Sheets vẫn là database CHÍNH (đọc/ghi/đăng nhập
// đều ở đây); mỗi lần ghi/xóa thành công vào 1 sheet dữ liệu nghiệp vụ, script ghi/xóa theo
// đúng bản ghi đó sang bảng cùng tên trên Supabase.
//
// Gọi Supabase từ PHÍA MÁY CHỦ bằng service_role key cất trong Script Properties (Apps Script
// > Project Settings > Script properties: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) — key này
// KHÔNG bao giờ xuống trình duyệt, nên Supabase có thể khóa RLS hoàn toàn với anon key (xem
// backend/supabase/mirror-setup.sql). Chưa đặt 2 thuộc tính đó = tắt đồng bộ, app chạy như cũ.
//
// Lỗi phía Supabase (mất mạng, sai cột...) KHÔNG làm hỏng thao tác chính trên Google Sheets —
// chỉ ghi lại vào sheet SHEET_SUPABASE_SYNC_LOG; chạy syncAllToSupabase() (Admin bấm ở tab
// "Quản trị", hoặc chạy hàm trong trình soạn thảo Apps Script) để đồng bộ lại toàn bộ.
// Sheet users/sessions (mật khẩu băm, token) KHÔNG bao giờ được sao sang Supabase.
// ---------------------------------------------------------------------------
const SUPABASE_MIRROR_SHEETS = [
  SHEET_MEASUREMENTS, SHEET_STANDARDS, SHEET_STATIONS, SHEET_OILTESTS, SHEET_OLTC_OILTESTS,
  SHEET_INSTRUMENT_OILTESTS, SHEET_FEEDBACK, SHEET_REGULATION_CONFIG,
];
const SHEET_SUPABASE_SYNC_LOG = "supabase_sync_log";
const SUPABASE_SYNC_LOG_HEADERS = ["time", "table", "op", "id", "error"];
const SUPABASE_BATCH_SIZE = 200;

/** { url, key } nếu đã cấu hình Script Properties, null nếu chưa (= tắt đồng bộ). */
function supabaseMirrorConfig() {
  const props = PropertiesService.getScriptProperties();
  // Chỉ cần "https://<mã>.supabase.co" — lỡ dán kèm "/rest/v1/" (link ở trang Data API) cũng tự cắt bỏ.
  const url = String(props.getProperty("SUPABASE_URL") || "").trim().replace(/\/+$/, "").replace(/\/rest\/v1$/i, "");
  const key = String(props.getProperty("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  return url && key ? { url: url, key: key } : null;
}

/** Supabase có 2 loại khóa: khóa MỚI "sb_secret_..." (Settings > API Keys) chỉ gửi qua header
 *  apikey — không phải JWT nên KHÔNG đặt vào Authorization; khóa CŨ service_role (JWT "eyJ...",
 *  tab Legacy API Keys) thì gửi thêm Authorization: Bearer như trước. */
function supabaseAuthHeader(key) {
  return /^sb_secret_/.test(key) ? {} : { Authorization: "Bearer " + key };
}

/** Gọi Supabase REST (PostgREST). Ném lỗi nếu HTTP >= 300; trả về JSON (hoặc null). */
function supabaseRequest(cfg, method, path, payload, extraHeaders) {
  const options = {
    method: method,
    contentType: "application/json",
    headers: Object.assign({
      apikey: cfg.key,
      Prefer: "resolution=merge-duplicates,return=minimal",
    }, supabaseAuthHeader(cfg.key), extraHeaders || {}),
    muteHttpExceptions: true,
  };
  if (payload !== undefined) options.payload = JSON.stringify(payload);
  const res = UrlFetchApp.fetch(cfg.url + "/rest/v1/" + path, options);
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code >= 300) throw new Error("Supabase HTTP " + code + ": " + String(text).slice(0, 300));
  return text ? JSON.parse(text) : null;
}

/** Chỉ lấy đúng các cột của sheet; ô trống ("") thành null (Postgres không nhận "" cho cột số/ngày). */
function toSupabaseRow(headers, record) {
  const row = {};
  headers.forEach((h) => {
    const v = record[h];
    row[h] = v === undefined || v === null || v === "" ? null : v;
  });
  return row;
}

function logSupabaseSyncError(table, op, id, err) {
  try {
    const sh = getOrCreateSheet(SHEET_SUPABASE_SYNC_LOG, SUPABASE_SYNC_LOG_HEADERS);
    sh.appendRow([new Date().toISOString(), table, op, String(id || ""), String((err && err.message) || err)]);
    clearSheetCache(SHEET_SUPABASE_SYNC_LOG);
  } catch (e) {
    Logger.log("Không ghi được nhật ký đồng bộ Supabase: " + e);
  }
}

function mirrorUpsertToSupabase(sheetName, headers, record) {
  if (SUPABASE_MIRROR_SHEETS.indexOf(sheetName) < 0) return;
  const cfg = supabaseMirrorConfig();
  if (!cfg) return;
  try {
    supabaseRequest(cfg, "post", sheetName + "?on_conflict=id", [toSupabaseRow(headers, record)]);
  } catch (err) {
    logSupabaseSyncError(sheetName, "upsert", record.id, err);
  }
}

function mirrorDeleteToSupabase(sheetName, id) {
  if (SUPABASE_MIRROR_SHEETS.indexOf(sheetName) < 0) return;
  const cfg = supabaseMirrorConfig();
  if (!cfg) return;
  try {
    supabaseRequest(cfg, "delete", sheetName + "?id=eq." + encodeURIComponent(String(id)));
  } catch (err) {
    logSupabaseSyncError(sheetName, "delete", id, err);
  }
}

/** Danh sách id đang có trên 1 bảng Supabase (phân trang 1000 dòng/lần — giới hạn mặc định của PostgREST). */
function listSupabaseIds(cfg, table) {
  const ids = [];
  for (let offset = 0; ; offset += 1000) {
    const rows = supabaseRequest(cfg, "get", table + "?select=id&order=id&limit=1000&offset=" + offset, undefined, { Prefer: "count=none" }) || [];
    rows.forEach((r) => ids.push(String(r.id)));
    if (rows.length < 1000) return ids;
  }
}

/** Đồng bộ TOÀN BỘ Google Sheets → Supabase: upsert mọi dòng, xóa các dòng chỉ còn bên Supabase
 *  (đã bị xóa ở Sheets) — sau khi chạy, Supabase là bản sao đúng của Sheets. Dùng lần đầu bật đồng
 *  bộ (chép dữ liệu cũ) và sau khi nhật ký supabase_sync_log báo lỗi. Trả về số dòng từng bảng. */
function syncAllToSupabase() {
  const cfg = supabaseMirrorConfig();
  if (!cfg) {
    return { error: "Chưa cấu hình đồng bộ Supabase — đặt SUPABASE_URL và SUPABASE_SERVICE_ROLE_KEY trong Script properties (Apps Script > Project Settings)." };
  }
  const summary = {};
  SUPABASE_MIRROR_SHEETS.forEach((sheetName) => {
    const headers = headersForSheet(sheetName);
    const rows = listRows(sheetName, headers);
    try {
      for (let i = 0; i < rows.length; i += SUPABASE_BATCH_SIZE) {
        const batch = rows.slice(i, i + SUPABASE_BATCH_SIZE).map((r) => toSupabaseRow(headers, r));
        supabaseRequest(cfg, "post", sheetName + "?on_conflict=id", batch);
      }
      const keep = {};
      rows.forEach((r) => { keep[String(r.id)] = true; });
      const extra = listSupabaseIds(cfg, sheetName).filter((id) => !keep[id]);
      for (let i = 0; i < extra.length; i += 100) {
        const list = extra.slice(i, i + 100).map((id) => '"' + id.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"').join(",");
        supabaseRequest(cfg, "delete", sheetName + "?id=in.(" + encodeURIComponent(list) + ")");
      }
      summary[sheetName] = { upserted: rows.length, deleted: extra.length };
    } catch (err) {
      logSupabaseSyncError(sheetName, "syncAll", "", err);
      summary[sheetName] = { error: String((err && err.message) || err) };
    }
  });
  Logger.log(JSON.stringify(summary));
  return { summary: summary };
}

/** Trạng thái đồng bộ cho tab "Quản trị": đã cấu hình chưa + vài lỗi gần nhất. */
function actionSupabaseSyncStatus() {
  const cfg = supabaseMirrorConfig();
  const errors = listRows(SHEET_SUPABASE_SYNC_LOG, SUPABASE_SYNC_LOG_HEADERS).slice(-10).reverse();
  return { enabled: !!cfg, url: cfg ? cfg.url : "", recentErrors: errors };
}
