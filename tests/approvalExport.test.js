// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

const calls = [];
const tables = {};
// Tiruan query builder Supabase: mencatat filter, mengembalikan isi `tables`.
function from(table) {
  const q = {};
  for (const m of ["select", "eq", "neq", "gte", "lte", "in", "order", "contains"]) {
    q[m] = (...args) => { calls.push([table, m, ...args]); return q; };
  }
  q.range = async () => ({ data: tables[table] || [], error: null });
  q.then = resolve => resolve({ data: tables[table] || [], error: null });
  return q;
}
vi.mock("../js/supabaseClient.js", () => ({ supabase: { from } }));
const { CONFIGS, buildRows, excelDate } = await import("../js/approvalExport.js");

const range = { from: "2026-12-01", to: "2026-12-31", status: "all" };

describe("export approval", () => {
  it("tanggal jadi sel tanggal Excel", () => {
    expect(excelDate("2026-12-07")).toEqual({ t: "n", v: 46363, z: "dd/mm/yyyy" });
    expect(excelDate(null)).toBe("");
  });

  it("rentang tanggal izin memakai irisan periode + memuat tahap approval", async () => {
    calls.length = 0;
    tables.leave_requests = [{ id: "a", user_id: "u2", type: "izin", start_date: "2026-12-07", end_date: "2026-12-07", status: "pending", reason: "Sakit gigi", created_at: "2026-12-09T03:00:00Z", profiles: { full_name: "FARIZAL" } }];
    tables.request_approvals = [{ request_id: "a", step_order: 1, approver_names: "Histwo", status: "pending" }];
    const rows = await buildRows(CONFIGS.izin, { id: "u1", role: "super_admin" }, { ...range, basis: "event" });
    expect(calls).toContainEqual(["leave_requests", "gte", "end_date", "2026-12-01"]);
    expect(calls).toContainEqual(["leave_requests", "lte", "start_date", "2026-12-31"]);
    expect(rows[0]).toMatchObject({ Nama: "FARIZAL", "Jumlah Hari": 1, Status: "Menunggu", "Tahap Approval": "1. Histwo (Menunggu)" });
  });

  it("selain Super Admin hanya pengajuan yang melibatkan dirinya", async () => {
    tables.overtime_requests = [{ id: "x", date: "2026-12-02", start_time: "17:00", end_time: "19:00", status: "approved", created_at: "2026-12-02T03:00:00Z" }];
    tables.request_approvals = [];
    expect(await buildRows(CONFIGS.lembur, { id: "u1", role: "admin_hr" }, { ...range, basis: "event" })).toEqual([]);
  });

  it("semua menu bisa menyusun baris", async () => {
    for (const cfg of Object.values(CONFIGS)) {
      tables[cfg.table] = [{ id: "z", status: "approved", amount: 50000, start_date: "2026-12-01", end_date: "2026-12-02", date: "2026-12-01", start_time: "17:00", end_time: "18:00", created_at: "2026-12-01T00:00:00Z" }];
      tables.request_approvals = [{ request_id: "z", step_order: 1, status: "approved" }];
      const rows = await buildRows(cfg, { id: "u1", role: "super_admin" }, { ...range, basis: "created" });
      expect(rows).toHaveLength(1);
    }
  });
});
