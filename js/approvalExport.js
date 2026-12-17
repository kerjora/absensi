import { supabase } from "./supabaseClient.js";
import { toast, fmtTime, fmtJam, roundOvertimeHours, dateOnlyISO, todayISO, fetchAllRows, isSuper } from "./core.js";
import { esc } from "./approvalHelper.js";
import { displayProfileValue } from "./biodata.js";
import { fetchSpecialLeaveRules, leaveTypeLabel } from "./leaveRules.js";
import { KIND_LABEL } from "./modules/employee-dinas-luar.js";
import { CATEGORY_LABEL } from "./modules/employee-reimburse.js";

// =======================================================================
// Export Excel untuk semua halaman Approval, dengan rentang tanggal.
// Data diambil ulang dari server (tidak terpotong batas tampilan halaman),
// dan tetap dibatasi hak akses (RLS) seperti yang terlihat di halaman.
// =======================================================================

const STATUS_LABEL = {
  pending: "Menunggu", approved: "Disetujui", rejected: "Ditolak", dibatalkan: "Dibatalkan",
  cancelled: "Dibatalkan", lunas: "Lunas", stopped: "Dihentikan", paid: "Sudah dibayar",
  pending_partner: "Menunggu rekan", declined: "Ditolak rekan",
  waiting: "Menunggu giliran", skipped: "Dilewati",
};
const label = s => STATUS_LABEL[s] || s || "-";
const pick = (...keys) => keys.map(k => [k, label(k)]);
const BASIC = pick("pending", "approved", "rejected");

const person = p => ({ "Nama": p?.full_name || "-", "Kode Karyawan": p?.employee_code || "", "Departemen": p?.department || "" });
const withProfile = fk => `*, profiles!${fk}(full_name, department, employee_code)`;

// Sel tanggal asli Excel (bisa diurutkan/difilter), bukan teks.
export function excelDate(value) {
  if (!value) return "";
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dateOnlyISO(new Date(value));
  const [y, m, d] = iso.split("-").map(Number);
  return { t: "n", v: (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000, z: "dd/mm/yyyy" };
}

// eventCols: [mulai, selesai] tanggal kejadian; tanpa ini hanya tanggal pengajuan.
export const CONFIGS = {
  izin: {
    title: "Approval Izin", file: "approval-izin", table: "leave_requests",
    select: withProfile("leave_requests_user_id_fkey"), kind: "leave",
    eventLabel: "Tanggal izin", eventCols: ["start_date", "end_date"],
    statuses: pick("pending", "approved", "rejected", "dibatalkan"),
    prepare: async () => ({ rules: await fetchSpecialLeaveRules() }),
    row: (r, { rules }) => ({
      "Jenis": leaveTypeLabel(r, rules),
      "Tanggal Mulai": excelDate(r.start_date), "Tanggal Selesai": excelDate(r.end_date),
      "Jumlah Hari": Math.round((new Date(r.end_date) - new Date(r.start_date)) / 86400000) + 1,
      "Alasan": r.reason, "Alasan Pembatalan": r.cancel_reason || "",
    }),
  },
  lembur: {
    title: "Approval Lembur", file: "approval-lembur", table: "overtime_requests",
    select: withProfile("overtime_requests_user_id_fkey"), kind: "overtime",
    eventLabel: "Tanggal lembur", eventCols: ["date", "date"], statuses: BASIC,
    row: r => ({
      "Tanggal Lembur": excelDate(r.date), "Jenis Hari": r.is_hari_libur ? "Hari Libur" : "Hari Biasa",
      "Jam Mulai": r.start_time?.slice(0, 5), "Jam Selesai": r.end_time?.slice(0, 5),
      "Total Jam": fmtJam(r.total_jam ?? roundOvertimeHours(r.start_time, r.end_time)),
      "Keterangan": r.reason,
    }),
  },
  koreksi: {
    title: "Approval Koreksi Absen", file: "approval-koreksi-absen", table: "attendance_correction_requests",
    select: withProfile("attendance_correction_requests_user_id_fkey"), kind: "koreksi",
    eventLabel: "Tanggal absen", eventCols: ["attendance_date", "attendance_date"], statuses: BASIC,
    row: r => ({
      "Tanggal Absen": excelDate(r.attendance_date),
      "Jenis": r.correction_type === "masuk" ? "Lupa Absen Masuk" : "Lupa Absen Pulang",
      "Jam Seharusnya": fmtTime(r.corrected_time), "Alasan": r.reason,
    }),
  },
  dinasLuar: {
    title: "Approval Dinas Luar", file: "approval-dinas-luar", table: "field_work_requests",
    select: withProfile("field_work_requests_user_id_fkey"),
    steps: ["field_work_approvals", "request_id"],
    eventLabel: "Tanggal dinas", eventCols: ["start_date", "end_date"],
    statuses: pick("pending", "approved", "rejected", "cancelled"),
    row: r => ({
      "Jenis": KIND_LABEL[r.kind] || r.kind,
      "Tanggal Mulai": excelDate(r.start_date), "Tanggal Selesai": excelDate(r.end_date),
      "Tujuan": r.destination || "", "Alasan": r.reason,
    }),
  },
  kasbon: {
    title: "Approval Kasbon", file: "approval-kasbon", table: "employee_loans",
    select: withProfile("employee_loans_user_id_fkey"),
    steps: ["loan_approvals", "loan_id"],
    statuses: pick("pending", "approved", "lunas", "rejected", "stopped", "cancelled"),
    prepare: async rows => ({
      paid: (await fetchByIds("loan_installments", "loan_id, amount, status", "loan_id", rows.map(r => r.id)))
        .filter(i => i.status === "paid")
        .reduce((map, i) => map.set(i.loan_id, (map.get(i.loan_id) || 0) + Number(i.amount)), new Map()),
    }),
    row: (r, { paid }) => ({
      "Nominal": Number(r.amount), "Tenor (bulan)": r.tenor, "Mulai Potong": r.start_period, "Keperluan": r.purpose,
      "Sudah Dipotong": paid.get(r.id) || 0,
      "Sisa": ["approved", "lunas"].includes(r.status) ? Number(r.amount) - (paid.get(r.id) || 0) : 0,
    }),
  },
  reimburse: {
    title: "Approval Reimbursement", file: "approval-reimbursement", table: "expense_claims",
    select: withProfile("expense_claims_user_id_fkey"),
    steps: ["expense_approvals", "claim_id"],
    eventLabel: "Tanggal nota", eventCols: ["expense_date", "expense_date"],
    statuses: pick("pending", "approved", "paid", "rejected", "cancelled"),
    row: r => ({
      "Tanggal Nota": excelDate(r.expense_date),
      "Kategori": CATEGORY_LABEL[r.category] || r.category,
      "Nominal": Number(r.amount), "Keterangan": r.description, "Periode Bayar": r.pay_period || "",
    }),
  },
  tukarShift: {
    title: "Approval Tukar Shift", file: "approval-tukar-shift", table: "shift_swaps", select: "*",
    steps: ["shift_swap_approvals", "swap_id"],
    eventLabel: "Tanggal tukar", eventCols: ["swap_date", "swap_date"],
    statuses: pick("pending_partner", "pending", "approved", "rejected", "declined", "cancelled"),
    prepare: async () => {
      const { data, error } = await supabase.from("work_schedules").select("id, name");
      if (error) throw error;
      return { shifts: Object.fromEntries((data || []).map(s => [s.id, s.name])) };
    },
    person: r => ({ "Pemohon": r.requester_name || "-", "Rekan": r.partner_name || "-" }),
    row: (r, { shifts }) => ({
      "Tanggal Tukar": excelDate(r.swap_date),
      "Shift Pemohon": shifts[r.requester_schedule_id] || "-", "Shift Rekan": shifts[r.partner_schedule_id] || "-",
      "Alasan": r.reason,
    }),
  },
  profil: {
    title: "Approval Perubahan Data", file: "approval-perubahan-data", table: "profile_change_requests",
    select: withProfile("profile_change_requests_user_id_fkey"), statuses: BASIC,
    row: r => ({
      "Data": r.field_label,
      "Nilai Lama": displayProfileValue(r.field_key, r.old_value),
      "Nilai Baru": displayProfileValue(r.field_key, r.new_value),
      "Alasan": r.reason, "Tanggal Diproses": excelDate(r.reviewed_at),
    }),
  },
};

// Ambil baris turunan per 100 id supaya URL request tidak kepanjangan.
async function fetchByIds(table, columns, idColumn, ids, extra = q => q) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    out.push(...await fetchAllRows(() => extra(supabase.from(table).select(columns).in(idColumn, chunk)).order("id")));
  }
  return out;
}

export async function buildRows(cfg, user, { from, to, basis, status }) {
  let rows = await fetchAllRows(() => {
    let q = supabase.from(cfg.table).select(cfg.select);
    if (basis === "event" && cfg.eventCols) {
      // Pengajuan multi-hari ikut bila periodenya beririsan dengan rentang.
      const [start, end] = cfg.eventCols;
      q = q.gte(end, from).lte(start, to);
    } else {
      q = q.gte("created_at", new Date(`${from}T00:00:00`).toISOString())
        .lte("created_at", new Date(`${to}T23:59:59.999`).toISOString());
    }
    if (status !== "all") q = q.eq("status", status);
    if (cfg.kind) q = q.neq("user_id", user.id);
    return q.order("created_at", { ascending: true }).order("id");
  });

  // Izin/Lembur/Koreksi: selain Super Admin hanya yang melibatkan dia sebagai approver.
  if (cfg.kind && !isSuper(user.role)) {
    const mine = await fetchAllRows(() => supabase.from("request_approvals").select("request_id")
      .eq("request_type", cfg.kind).contains("approver_ids", [user.id]).order("id"));
    const ids = new Set(mine.map(s => s.request_id));
    rows = rows.filter(r => ids.has(r.id));
  }
  if (!rows.length) return [];

  const stepsBy = {};
  const [stepTable, stepKey] = cfg.kind ? ["request_approvals", "request_id"] : cfg.steps || [];
  if (stepTable) {
    const steps = await fetchByIds(stepTable, "*", stepKey, rows.map(r => r.id),
      q => (cfg.kind ? q.eq("request_type", cfg.kind) : q));
    steps.sort((a, b) => a.step_order - b.step_order)
      .forEach(s => { (stepsBy[s[stepKey]] ||= []).push(s); });
  }

  const ctx = cfg.prepare ? await cfg.prepare(rows) : {};
  return rows.map((r, i) => ({
    "No": i + 1,
    ...(cfg.person ? cfg.person(r) : person(r.profiles)),
    ...cfg.row(r, ctx),
    "Status": label(r.status),
    "Tanggal Pengajuan": excelDate(r.created_at),
    ...(stepTable ? {
      "Tahap Approval": (stepsBy[r.id] || [])
        .map(s => `${s.step_order}. ${s.approver_names || "-"} (${label(s.status)})`).join("; "),
    } : {}),
    "Catatan": r.review_notes || "",
  }));
}

export function makeWorkbook(rows) {
  const headers = Object.keys(rows[0]);
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows.map(r => headers.map(h => r[h]))]);
  ws["!cols"] = headers.map(h => ({
    wch: Math.min(50, Math.max(h.length, ...rows.map(r => (typeof r[h] === "object" ? 10 : String(r[h] ?? "").length))) + 2),
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Data");
  return wb;
}

export function openExportDialog(key, user) {
  const cfg = CONFIGS[key];
  const today = todayISO();
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.innerHTML = `
    <div class="modal-box ap-modal">
      <h3>Export Excel — ${esc(cfg.title)}</h3>
      <form>
        <div class="form-row"><label>Dari tanggal
          <input type="date" name="from" required value="${esc(today.slice(0, 8))}01"></label></div>
        <div class="form-row"><label>Sampai tanggal
          <input type="date" name="to" required value="${esc(today)}"></label></div>
        ${cfg.eventCols ? `<div class="form-row"><label>Rentang berdasarkan
          <select name="basis">
            <option value="event">${esc(cfg.eventLabel)}</option>
            <option value="created">Tanggal pengajuan</option>
          </select></label></div>`
          : `<p class="muted small">Rentang dihitung dari tanggal pengajuan.</p>`}
        <div class="form-row"><label>Status
          <select name="status">
            <option value="all">Semua status</option>
            ${cfg.statuses.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}
          </select></label></div>
        <div class="modal-actions">
          <button type="button" class="btn-secondary" data-x="cancel">Batal</button>
          <button type="submit" class="btn-primary" data-x="ok">Download Excel</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(modal);

  const onKey = e => { if (e.key === "Escape") close(); };
  const close = () => { document.removeEventListener("keydown", onKey); modal.remove(); };
  document.addEventListener("keydown", onKey);
  modal.querySelector('[data-x="cancel"]').addEventListener("click", close);
  modal.addEventListener("mousedown", e => { if (e.target === modal) close(); });

  modal.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(e.target));
    const { from, to } = values;
    if (!from || !to || from > to) { toast("Tanggal awal tidak boleh melewati tanggal akhir", "error"); return; }
    if (typeof XLSX === "undefined") { toast("Library Excel belum termuat, coba refresh halaman.", "error"); return; }
    const btn = modal.querySelector('[data-x="ok"]');
    btn.disabled = true;
    btn.textContent = "Menyiapkan…";
    try {
      const rows = await buildRows(cfg, user, { basis: "created", ...values });
      if (!modal.isConnected) return; // dibatalkan saat memuat
      if (!rows.length) {
        toast("Tidak ada data pada rentang tanggal tersebut", "error");
      } else {
        XLSX.writeFile(makeWorkbook(rows), `${cfg.file}_${from}_sd_${to}.xlsx`);
        toast(`${rows.length} data diexport`, "success");
        close();
        return;
      }
    } catch (err) {
      console.error(err);
      toast("Gagal export: " + err.message, "error");
    }
    btn.disabled = false;
    btn.textContent = "Download Excel";
  });
}
