import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { handleSchedule } from '@vercel/schedules';

const require = createRequire(import.meta.url);
const XLSX = require('../xlsx.full.min.js');

const DEFAULT_SUPABASE_URL = 'https://iifsrpgbwawonqezqyjm.supabase.co';
const DEFAULT_SUPABASE_KEY = 'sb_publishable_avA5fyO_frmOu58SEEYMiA_kSt0f-Q7';
const DEFAULT_TABLE_PREFIX = 'multi_';

const SHOLAT_FARDHU = ['Subuh', 'Dzuhur', 'Ashar', 'Maghrib', 'Isya'];
const URUTAN = ['Subuh', 'Dhuha', 'Dzuhur', 'Ashar', 'Maghrib', 'Isya'];

function loadSupabaseConfig() {
  let url = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  let key = process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_KEY;
  let prefix = process.env.TABLE_PREFIX || DEFAULT_TABLE_PREFIX;
  try {
    const cfgPath = path.join(process.cwd(), 'config.js');
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, 'utf8');
      const mUrl = raw.match(/SUPABASE_URL:\s*["']([^"']+)["']/);
      const mKey = raw.match(/SUPABASE_ANON_KEY:\s*["']([^"']+)["']/);
      const mPref = raw.match(/TABLE_PREFIX:\s*["']([^"']+)["']/);
      if (mUrl && !process.env.SUPABASE_URL) url = mUrl[1];
      if (mKey && !process.env.SUPABASE_ANON_KEY) key = mKey[1];
      if (mPref && !process.env.TABLE_PREFIX) prefix = mPref[1];
    }
  } catch (e) {
    console.warn('Gagal membaca config.js, memakai default:', e.message);
  }
  return { url: url.trim(), key: key.trim(), prefix: prefix.trim() };
}

function getJakartaNowParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
  const parts = {};
  for (const p of fmt.formatToParts(date)) {
    parts[p.type] = p.value;
  }
  const dateStr = `${parts.year}-${parts.month}-${parts.day}`;
  const timeStr = `${parts.hour}:${parts.minute}:${parts.second}`;
  return { dateStr, timeStr, stamp: `${dateStr} ${parts.hour}:${parts.minute} WIB` };
}

function shiftDateStr(ymd, deltaDays) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function buildDateRange(startTgl, endTgl) {
  const list = [];
  let cur = new Date(`${startTgl}T00:00:00Z`);
  const stop = new Date(`${endTgl}T00:00:00Z`);
  let safety = 0;
  while (cur <= stop && safety < 366) {
    list.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    safety++;
  }
  return list;
}

async function sbRequest(cfg, tablePath, opts = {}) {
  const headers = {
    apikey: cfg.key,
    Authorization: `Bearer ${cfg.key}`,
    'Content-Type': 'application/json',
    ...(opts.headers || {})
  };
  const res = await fetch(`${cfg.url}/rest/v1/${tablePath}`, {
    ...opts,
    headers
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Supabase ${tablePath} (${res.status}): ${txt}`);
  }
  return res.json();
}

async function sbFetchAll(cfg, tablePath) {
  const all = [];
  let page = 0;
  const pageSize = 1000;
  while (true) {
    const delim = tablePath.includes('?') ? '&' : '?';
    const rows = await sbRequest(cfg, `${tablePath}${delim}limit=${pageSize}&offset=${page * pageSize}`);
    if (!Array.isArray(rows) || rows.length === 0) break;
    all.push(...rows);
    if (rows.length < pageSize) break;
    page++;
  }
  return all;
}

function safeSheetName(name, existingNames) {
  const clean = String(name || 'Kelas').replace(/[\\\/\?\*\:\[\]]/g, '_').trim().slice(0, 31) || 'Sheet';
  let finalName = clean;
  let counter = 2;
  while (existingNames && existingNames[finalName]) {
    const suffix = `_${counter}`;
    finalName = clean.slice(0, 31 - suffix.length) + suffix;
    counter++;
  }
  if (existingNames) existingNames[finalName] = true;
  return finalName;
}

function buildDhuhaRangeSheet(students, kelasName, startTgl, endTgl, daftarTanggal, absenMap) {
  const rows = [
    ['LAPORAN KEHADIRAN SHOLAT SUNNAH DHUHA'],
    [`Kelas: ${kelasName}`, `Periode: ${startTgl} s.d. ${endTgl} (${daftarTanggal.length} Hari)`, `Jumlah Siswa: ${students.length}`],
    ["Catatan: H = Hadir Tepat Waktu, T = Terlambat, R = Halangan Syar'i, – = Belum Absen"],
    []
  ];
  const cols = ['No', 'NIS', 'Nama Siswa', 'JK'];
  daftarTanggal.forEach((t) => cols.push(`${t.slice(8, 10)}/${t.slice(5, 7)}`));
  cols.push('Hadir (H)', 'Telat (T)', 'Halangan (R)', 'Belum (–)', '% Kehadiran');
  rows.push(cols);

  const hadirPerTgl = Object.fromEntries(daftarTanggal.map((t) => [t, 0]));
  let totH = 0, totT = 0, totR = 0, totB = 0;

  students.forEach((sw, idx) => {
    let h = 0, t = 0, r = 0, b = 0;
    const cells = daftarTanggal.map((tgl) => {
      const d = absenMap[sw.nis]?.[tgl]?.Dhuha;
      if (!d) { b++; return '–'; }
      if (d.status === 'Hadir') { h++; hadirPerTgl[tgl]++; return d.jam ? `H (${d.jam.slice(0, 5)})` : 'H'; }
      if (d.status === 'Terlambat') { t++; hadirPerTgl[tgl]++; return d.jam ? `T (${d.jam.slice(0, 5)})` : 'T'; }
      if (d.status === 'Halangan') { r++; return 'R'; }
      b++;
      return '–';
    });
    totH += h; totT += t; totR += r; totB += b;
    const pct = daftarTanggal.length ? Math.round(((h + t) / daftarTanggal.length) * 100) : 0;
    rows.push([idx + 1, sw.nis, sw.nama, sw.jk || '-', ...cells, h, t, r, b, `${pct}%`]);
  });

  rows.push([]);
  const kap = students.length * daftarTanggal.length;
  const avgPct = kap ? Math.round(((totH + totT) / kap) * 100) : 0;
  rows.push(['TOTAL HADIR KELAS', '', '', '', ...daftarTanggal.map((t) => hadirPerTgl[t]), totH, totT, totR, totB, `${avgPct}%`]);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 5 }, { wch: 14 }, { wch: 28 }, { wch: 6 },
    ...daftarTanggal.map(() => ({ wch: 11 })),
    { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 10 }, { wch: 13 }
  ];
  return ws;
}

function buildFardhuRangeSheet(students, kelasName, startTgl, endTgl, daftarTanggal, absenMap, sholatList, jenis) {
  const judul = jenis === 'lengkap' ? 'REKAPITULASI PRESENSI SHOLAT LENGKAP (6 WAKTU)' : 'REKAPITULASI PRESENSI SHOLAT FARDHU (5 WAKTU)';
  const targetPerSiswa = daftarTanggal.length * sholatList.length;
  const rows = [
    [judul],
    [`Kelas: ${kelasName}`, `Periode: ${startTgl} s.d. ${endTgl} (${daftarTanggal.length} Hari)`, `Target Sholat / Siswa: ${targetPerSiswa}`],
    [],
    ['No', 'NIS', 'Nama Siswa', 'JK', ...sholatList.map((s) => `Hadir ${s}`), 'Total Hadir', `Target (${targetPerSiswa})`, '% Kehadiran']
  ];

  const sumPerSholat = Object.fromEntries(sholatList.map((s) => [s, 0]));
  let grandHadir = 0;

  students.forEach((sw, idx) => {
    const hMap = Object.fromEntries(sholatList.map((s) => [s, 0]));
    let hTot = 0;
    daftarTanggal.forEach((tgl) => {
      sholatList.forEach((s) => {
        const d = absenMap[sw.nis]?.[tgl]?.[s];
        if (d && (d.status === 'Hadir' || d.status === 'Terlambat')) {
          hMap[s]++;
          sumPerSholat[s]++;
          hTot++;
          grandHadir++;
        }
      });
    });
    const pct = targetPerSiswa ? Math.round((hTot / targetPerSiswa) * 100) : 0;
    rows.push([idx + 1, sw.nis, sw.nama, sw.jk || '-', ...sholatList.map((s) => hMap[s]), hTot, targetPerSiswa, `${pct}%`]);
  });

  rows.push([]);
  const grandTarget = students.length * targetPerSiswa;
  const avgPct = grandTarget ? Math.round((grandHadir / grandTarget) * 100) : 0;
  rows.push(['TOTAL KEHADIRAN KELAS', '', '', '', ...sholatList.map((s) => sumPerSholat[s]), grandHadir, grandTarget, `${avgPct}%`]);

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 5 }, { wch: 14 }, { wch: 28 }, { wch: 6 },
    ...sholatList.map(() => ({ wch: 14 })),
    { wch: 14 }, { wch: 14 }, { wch: 14 }
  ];
  return ws;
}

function buildRekapSekolahSheet(perKelas, listKelas, startTgl, endTgl, daftarTanggal, absenMap, jenis, sholatList) {
  const judul = jenis === 'dhuha'
    ? 'REKAPITULASI KEHADIRAN SHOLAT SUNNAH DHUHA'
    : (jenis === 'lengkap' ? 'REKAPITULASI KEHADIRAN SHOLAT LENGKAP (6 WAKTU)' : 'REKAPITULASI KEHADIRAN SHOLAT FARDHU (5 WAKTU)');

  const rows = [
    [judul],
    [`Periode: ${startTgl} s.d. ${endTgl} (${daftarTanggal.length} Hari)`, `Total Kelas: ${listKelas.length}`],
    []
  ];

  if (jenis === 'dhuha') {
    rows.push(['No', 'Nama Kelas', 'Jumlah Siswa', 'Total Hadir Dhuha', 'Terlambat', 'Halangan', 'Belum Absen', '% Kehadiran Kelas']);
    let totSiswa = 0, totH = 0, totT = 0, totR = 0, totB = 0;
    listKelas.forEach((k, idx) => {
      const stList = perKelas[k];
      let h = 0, t = 0, r = 0, b = 0;
      stList.forEach((sw) => {
        daftarTanggal.forEach((tgl) => {
          const d = absenMap[sw.nis]?.[tgl]?.Dhuha;
          if (!d) b++;
          else if (d.status === 'Hadir') h++;
          else if (d.status === 'Terlambat') t++;
          else if (d.status === 'Halangan') r++;
          else b++;
        });
      });
      totSiswa += stList.length; totH += h; totT += t; totR += r; totB += b;
      const kap = stList.length * daftarTanggal.length;
      const pct = kap ? Math.round(((h + t) / kap) * 100) : 0;
      rows.push([idx + 1, k, stList.length, h, t, r, b, `${pct}%`]);
    });
    rows.push([]);
    const kapAll = totSiswa * daftarTanggal.length;
    const pctAll = kapAll ? Math.round(((totH + totT) / kapAll) * 100) : 0;
    rows.push(['TOTAL KESELURUHAN', '', totSiswa, totH, totT, totR, totB, `${pctAll}%`]);
  } else {
    rows.push(['No', 'Nama Kelas', 'Jumlah Siswa', ...sholatList.map((s) => `Hadir ${s}`), 'Total Hadir', `Target (${daftarTanggal.length * sholatList.length}/siswa)`, '% Kehadiran Kelas']);
    let totSiswaAll = 0, totHadirGlobal = 0;
    const sumPerSholat = Object.fromEntries(sholatList.map((s) => [s, 0]));

    listKelas.forEach((k, idx) => {
      const stList = perKelas[k];
      const hMap = Object.fromEntries(sholatList.map((s) => [s, 0]));
      let totalHadirKelas = 0;
      stList.forEach((sw) => {
        daftarTanggal.forEach((tgl) => {
          sholatList.forEach((s) => {
            const d = absenMap[sw.nis]?.[tgl]?.[s];
            if (d && (d.status === 'Hadir' || d.status === 'Terlambat')) {
              hMap[s]++;
              sumPerSholat[s]++;
              totalHadirKelas++;
            }
          });
        });
      });
      totSiswaAll += stList.length;
      totHadirGlobal += totalHadirKelas;
      const cap = stList.length * daftarTanggal.length * sholatList.length;
      const pct = cap ? Math.round((totalHadirKelas / cap) * 100) : 0;
      rows.push([idx + 1, k, stList.length, ...sholatList.map((s) => hMap[s]), totalHadirKelas, cap, `${pct}%`]);
    });

    rows.push([]);
    const capGlobal = totSiswaAll * daftarTanggal.length * sholatList.length;
    const pctGlobal = capGlobal ? Math.round((totHadirGlobal / capGlobal) * 100) : 0;
    rows.push(['TOTAL KESELURUHAN', '', totSiswaAll, ...sholatList.map((s) => sumPerSholat[s]), totHadirGlobal, capGlobal, `${pctGlobal}%`]);
  }

  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 6 }, { wch: 20 }, { wch: 14 }, { wch: 16 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 16 }];
  return ws;
}

function buildGabunganSheet(students, startTgl, endTgl, daftarTanggal, absenMap, jenis, sholatList) {
  const judul = jenis === 'dhuha'
    ? 'LAPORAN PRESENSI SHOLAT SUNNAH DHUHA - SELURUH SISWA'
    : (jenis === 'lengkap' ? 'LAPORAN PRESENSI SHOLAT LENGKAP (6 WAKTU) - SELURUH SISWA' : 'LAPORAN PRESENSI SHOLAT FARDHU (5 WAKTU) - SELURUH SISWA');
  const rows = [
    [judul],
    [`Periode: ${startTgl} s.d. ${endTgl} (${daftarTanggal.length} Hari)`, `Total Siswa: ${students.length}`],
    []
  ];

  if (jenis === 'dhuha') {
    rows.push(['No', 'NIS', 'Nama Siswa', 'Kelas', 'JK', ...daftarTanggal.map((t) => `${t.slice(8, 10)}/${t.slice(5, 7)}`), 'Hadir (H)', 'Telat (T)', 'Halangan (R)', 'Belum (–)', '% Kehadiran']);
    students.forEach((sw, idx) => {
      let h = 0, t = 0, r = 0, b = 0;
      const cells = daftarTanggal.map((tgl) => {
        const d = absenMap[sw.nis]?.[tgl]?.Dhuha;
        if (!d) { b++; return '–'; }
        if (d.status === 'Hadir') { h++; return d.jam ? `H (${d.jam.slice(0, 5)})` : 'H'; }
        if (d.status === 'Terlambat') { t++; return d.jam ? `T (${d.jam.slice(0, 5)})` : 'T'; }
        if (d.status === 'Halangan') { r++; return 'R'; }
        b++;
        return '–';
      });
      const pct = daftarTanggal.length ? Math.round(((h + t) / daftarTanggal.length) * 100) : 0;
      rows.push([idx + 1, sw.nis, sw.nama, sw.kelas || '-', sw.jk || '-', ...cells, h, t, r, b, `${pct}%`]);
    });
  } else {
    const target = daftarTanggal.length * sholatList.length;
    rows.push(['No', 'NIS', 'Nama Siswa', 'Kelas', 'JK', ...sholatList.map((s) => `Hadir ${s}`), 'Total Hadir', `Target (${target})`, '% Kehadiran']);
    students.forEach((sw, idx) => {
      const hMap = Object.fromEntries(sholatList.map((s) => [s, 0]));
      let hTot = 0;
      daftarTanggal.forEach((tgl) => {
        sholatList.forEach((s) => {
          const d = absenMap[sw.nis]?.[tgl]?.[s];
          if (d && (d.status === 'Hadir' || d.status === 'Terlambat')) {
            hMap[s]++;
            hTot++;
          }
        });
      });
      const pct = target ? Math.round((hTot / target) * 100) : 0;
      rows.push([idx + 1, sw.nis, sw.nama, sw.kelas || '-', sw.jk || '-', ...sholatList.map((s) => hMap[s]), hTot, target, `${pct}%`]);
    });
  }
  return XLSX.utils.aoa_to_sheet(rows);
}

function buildLogDetailSheet(records, judul, labelKelas, startTgl, endTgl) {
  const rows = [
    [judul || 'LOG RIWAYAT TRANSAKSI PRESENSI SHOLAT'],
    [`Target: ${labelKelas || 'Semua Kelas'}`, `Periode: ${startTgl} s.d. ${endTgl}`, `Total Transaksi: ${records.length}`],
    [],
    ['No', 'Tanggal', 'Jam', 'NIS', 'Nama Siswa', 'Kelas', 'Sholat', 'Status', 'Jarak (m)', 'Keterangan', 'Link Foto', 'Link Maps']
  ];
  records.forEach((r, idx) => {
    rows.push([
      idx + 1,
      r.tanggal || '-',
      (r.jam || '').slice(0, 8),
      r.nis,
      r.nama,
      r.kelas || '-',
      r.sholat,
      r.status,
      r.jarak != null ? String(r.jarak) : '-',
      r.keterangan || '-',
      r.foto_url || '-',
      r.maps_link || '-'
    ]);
  });
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [
    { wch: 5 }, { wch: 13 }, { wch: 10 }, { wch: 14 }, { wch: 28 },
    { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 25 }, { wch: 35 }, { wch: 35 }
  ];
  return ws;
}

function buildWeeklyWorkbook(students, records, daftarTanggal, startTgl, endTgl, jenis, format) {
  const sholatList = jenis === 'dhuha' ? ['Dhuha'] : (jenis === 'lengkap' ? URUTAN : SHOLAT_FARDHU);
  const absenMap = {};
  const ringkasan = { Hadir: 0, Terlambat: 0, Halangan: 0, total: records.length };

  records.forEach((r) => {
    if (jenis !== 'dhuha' || r.sholat === 'Dhuha') {
      if (jenis === 'fardhu' && !SHOLAT_FARDHU.includes(r.sholat)) return;
      if (ringkasan[r.status] !== undefined) ringkasan[r.status]++;
    }
    if (!absenMap[r.nis]) absenMap[r.nis] = {};
    if (!absenMap[r.nis][r.tanggal]) absenMap[r.nis][r.tanggal] = {};
    absenMap[r.nis][r.tanggal][r.sholat] = {
      status: r.status,
      jam: r.jam || ''
    };
  });

  const perKelas = {};
  students.forEach((sw) => {
    const k = sw.kelas ? String(sw.kelas).trim() : 'Tanpa Kelas';
    if (!perKelas[k]) perKelas[k] = [];
    perKelas[k].push(sw);
  });
  const listKelas = Object.keys(perKelas).sort();

  const wb = XLSX.utils.book_new();
  const usedNames = {};

  if (format === 'gabungan') {
    XLSX.utils.book_append_sheet(wb, buildGabunganSheet(students, startTgl, endTgl, daftarTanggal, absenMap, jenis, sholatList), safeSheetName('Semua Siswa', usedNames));
  } else {
    XLSX.utils.book_append_sheet(wb, buildRekapSekolahSheet(perKelas, listKelas, startTgl, endTgl, daftarTanggal, absenMap, jenis, sholatList), safeSheetName('Rekap Semua Kelas', usedNames));
    listKelas.forEach((k) => {
      const wsKelas = jenis === 'dhuha'
        ? buildDhuhaRangeSheet(perKelas[k], k, startTgl, endTgl, daftarTanggal, absenMap)
        : buildFardhuRangeSheet(perKelas[k], k, startTgl, endTgl, daftarTanggal, absenMap, sholatList, jenis);
      XLSX.utils.book_append_sheet(wb, wsKelas, safeSheetName(k, usedNames));
    });
  }

  const filteredRecords = jenis === 'dhuha'
    ? records.filter((r) => r.sholat === 'Dhuha')
    : (jenis === 'fardhu' ? records.filter((r) => SHOLAT_FARDHU.includes(r.sholat)) : records);

  if (filteredRecords.length) {
    XLSX.utils.book_append_sheet(wb, buildLogDetailSheet(filteredRecords, 'DETAIL LOG ABSEN MINGGUAN', 'Semua Kelas', startTgl, endTgl), safeSheetName('Log Detail', usedNames));
  }

  const totalSlots = students.length * daftarTanggal.length * sholatList.length;
  const persen = totalSlots ? Math.round(((ringkasan.Hadir + ringkasan.Terlambat) / totalSlots) * 100) : 0;

  return {
    wb,
    ringkasan: { ...ringkasan, totalSiswa: students.length, totalKelas: listKelas.length, persen }
  };
}

function formatCaption(template, vars) {
  const defaultTemplate =
    "Assalamu'alaikum Wr. Wb.\n" +
    "Yth. Bapak/Ibu Guru PAI *{sekolah}*,\n\n" +
    "Berikut kami kirimkan otomatis *Laporan Presensi Ibadah Mingguan (Excel)* untuk periode *{periode}*:\n" +
    "• Total Siswa Aktif: *{total_siswa}* siswa ({total_kelas} kelas)\n" +
    "• Hadir Tepat Waktu: *{hadir}*\n" +
    "• Terlambat: *{terlambat}* | Halangan: *{halangan}*\n" +
    "• Persentase Kehadiran: *{persen}%*\n\n" +
    "File Excel terlampir siap dibuka. Jazakumullahu khairan katsiran.\n" +
    "_(Dikirim otomatis setiap Malam Minggu pukul 19.00 WIB oleh Sistem SIIP)_";

  const raw = (template && template.trim()) ? template : defaultTemplate;
  return raw
    .replace(/\{sekolah\}/gi, vars.sekolah)
    .replace(/\{periode\}/gi, vars.periode)
    .replace(/\{total_siswa\}/gi, String(vars.total_siswa))
    .replace(/\{total_kelas\}/gi, String(vars.total_kelas))
    .replace(/\{hadir\}/gi, String(vars.hadir))
    .replace(/\{terlambat\}/gi, String(vars.terlambat))
    .replace(/\{halangan\}/gi, String(vars.halangan))
    .replace(/\{persen\}/gi, String(vars.persen));
}

async function saveSchoolSettings(cfg, sid, pairs) {
  const body = Object.entries(pairs).map(([parameter, nilai]) => ({
    sekolah_id: sid,
    parameter,
    nilai: String(nilai)
  }));
  await sbRequest(cfg, `${cfg.prefix}pengaturan?on_conflict=sekolah_id,parameter`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify(body)
  });
}

async function sendFonnteExcel(waToken, targets, caption, filename, xlsxBuffer) {
  const formData = new FormData();
  formData.append('target', targets);
  formData.append('message', caption);
  formData.append('countryCode', '62');
  formData.append('filename', filename);
  formData.append(
    'file',
    new Blob([xlsxBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename
  );

  const res = await fetch('https://api.fonnte.com/send', {
    method: 'POST',
    headers: { Authorization: waToken },
    body: formData
  });
  return res.json();
}

export const POST = handleSchedule(async (metadata) => {
  const cfg = loadSupabaseConfig();
  const nowWib = getJakartaNowParts();
  const endTgl = nowWib.dateStr;
  const startTgl = shiftDateStr(endTgl, -6);
  const daftarTanggal = buildDateRange(startTgl, endTgl);

  console.log(`[SIIP Weekly Schedule] name=${metadata.name} exec=${metadata.executionId} WIB=${nowWib.stamp} range=${startTgl}..${endTgl}`);

  const schools = await sbRequest(cfg, `${cfg.prefix}sekolah?status=eq.Aktif&order=sekolah_id.asc`);
  if (!Array.isArray(schools) || schools.length === 0) {
    console.log('[SIIP Weekly Schedule] Tidak ada sekolah aktif.');
    return;
  }

  for (const s of schools) {
    const sid = s.sekolah_id;
    try {
      const pengRows = await sbRequest(cfg, `${cfg.prefix}pengaturan?sekolah_id=eq.${encodeURIComponent(sid)}`);
      const peng = {};
      if (Array.isArray(pengRows)) {
        pengRows.forEach((r) => { peng[r.parameter] = r.nilai; });
      }

      if (peng.wa_laporan_mingguan_aktif !== 'YA') continue;
      if (!peng.wa_token || !peng.wa_guru_pai) {
        await saveSchoolSettings(cfg, sid, {
          wa_laporan_last_sent_at: nowWib.stamp,
          wa_laporan_last_status: '⚠️ Gagal otomatis: Token Fonnte atau No. WA Guru PAI belum diisi.'
        });
        continue;
      }

      if (peng.wa_laporan_last_auto_week === endTgl || peng.wa_laporan_last_exec_id === metadata.executionId) {
        console.log(`[SIIP Weekly Schedule] Skip duplikat ${sid} untuk ${endTgl}`);
        continue;
      }

      const students = await sbFetchAll(cfg, `${cfg.prefix}siswa?sekolah_id=eq.${encodeURIComponent(sid)}&status=eq.Aktif&order=kelas.asc,nama.asc`);
      if (!students.length) {
        await saveSchoolSettings(cfg, sid, {
          wa_laporan_last_auto_week: endTgl,
          wa_laporan_last_exec_id: metadata.executionId,
          wa_laporan_last_sent_at: nowWib.stamp,
          wa_laporan_last_status: `ℹ️ Dilewati (${nowWib.stamp}): Belum ada siswa aktif.`
        });
        continue;
      }

      const records = await sbFetchAll(
        cfg,
        `${cfg.prefix}absen_sholat?sekolah_id=eq.${encodeURIComponent(sid)}&tanggal=gte.${startTgl}&tanggal=lte.${endTgl}&order=tanggal.asc,jam.asc`
      );

      const jenis = ['fardhu', 'lengkap', 'dhuha'].includes(peng.wa_laporan_jenis) ? peng.wa_laporan_jenis : 'fardhu';
      const format = peng.wa_laporan_format === 'gabungan' ? 'gabungan' : 'multi_sheet';

      const { wb, ringkasan } = buildWeeklyWorkbook(students, records, daftarTanggal, startTgl, endTgl, jenis, format);
      const xlsxBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });

      const namaSekolah = (peng.nama_sekolah || s.nama || sid).trim();
      const safeSchoolSlug = namaSekolah.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || sid;
      const jenisLabel = jenis === 'dhuha' ? 'Dhuha' : (jenis === 'lengkap' ? 'Lengkap_6Waktu' : 'Fardhu_5Waktu');
      const filename = `Laporan_Mingguan_${jenisLabel}_${safeSchoolSlug}_${startTgl}_sd_${endTgl}.xlsx`;

      const targets = peng.wa_guru_pai
        .split(/[\n,;]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .join(',');

      const caption = formatCaption(peng.wa_laporan_pesan, {
        sekolah: namaSekolah,
        periode: `${startTgl} s.d. ${endTgl}`,
        total_siswa: ringkasan.totalSiswa,
        total_kelas: ringkasan.totalKelas,
        hadir: ringkasan.Hadir,
        terlambat: ringkasan.Terlambat,
        halangan: ringkasan.Halangan,
        persen: ringkasan.persen
      });

      const fonnteRes = await sendFonnteExcel(peng.wa_token.trim(), targets, caption, filename, xlsxBuffer);
      if (fonnteRes && fonnteRes.status) {
        await saveSchoolSettings(cfg, sid, {
          wa_laporan_last_auto_week: endTgl,
          wa_laporan_last_exec_id: metadata.executionId,
          wa_laporan_last_sent_at: nowWib.stamp,
          wa_laporan_last_status: `✅ Terkirim otomatis ke ${targets} (${nowWib.stamp}) • Periode ${startTgl} s.d. ${endTgl}`
        });
        console.log(`[SIIP Weekly Schedule] SUCCESS ${sid} -> ${targets}`);
      } else {
        const reason = (fonnteRes && (fonnteRes.reason || fonnteRes.detail)) || 'Gagal mengirim via Fonnte';
        await saveSchoolSettings(cfg, sid, {
          wa_laporan_last_sent_at: nowWib.stamp,
          wa_laporan_last_status: `❌ Gagal otomatis (${nowWib.stamp}): ${reason}`
        });
        console.error(`[SIIP Weekly Schedule] FAILED ${sid}:`, reason);
      }
    } catch (err) {
      console.error(`[SIIP Weekly Schedule] ERROR ${sid}:`, err);
      try {
        await saveSchoolSettings(cfg, sid, {
          wa_laporan_last_sent_at: nowWib.stamp,
          wa_laporan_last_status: `❌ Error server (${nowWib.stamp}): ${err.message}`
        });
      } catch (innerErr) {
        console.error('Failed saving error status:', innerErr);
      }
    }
  }
});
