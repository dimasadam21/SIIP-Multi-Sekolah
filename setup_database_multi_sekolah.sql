-- ==============================================================================
-- SKEMA & SETUP DATABASE APLIKASI S I I P (EDISI MULTI-SEKOLAH & SUPER ADMIN)
-- ==============================================================================
-- Seluruh tabel di sini ber-prefix "multi_" dan 100% TERISOLASI dari aplikasi
-- SIIP sebelumnya, serta dipisahkan per sekolah menggunakan kolom "sekolah_id".
-- Data siswa dimulai KOSONG (0 siswa) siap diisi masing-masing sekolah.
--
-- CARA PENGGUNAAN:
-- 1. Buka Supabase Dashboard (https://supabase.com/dashboard)
-- 2. Buka menu "SQL Editor" di bilah kiri, lalu klik "New query"
-- 3. Salin seluruh isi skrip ini, tempel ke SQL Editor, lalu klik "Run"
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ==============================================================================
-- 1. TABEL MASTER SEKOLAH (MULTI-SEKOLAH)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.multi_sekolah (
    sekolah_id VARCHAR(50) PRIMARY KEY,
    npsn VARCHAR(30) UNIQUE,
    nama VARCHAR(150) NOT NULL,
    jenjang VARCHAR(20) DEFAULT 'SMK',
    alamat TEXT DEFAULT '',
    logo TEXT DEFAULT 'icon-192.png',
    admin_user VARCHAR(50) DEFAULT 'admin',
    admin_pass TEXT NOT NULL DEFAULT '123',
    radius_meter INTEGER DEFAULT 150,
    latitude DOUBLE PRECISION DEFAULT -7.4725,
    longitude DOUBLE PRECISION DEFAULT 110.2198,
    wajib_radius VARCHAR(10) DEFAULT 'TIDAK',
    status VARCHAR(20) DEFAULT 'Aktif' CHECK (status IN ('Aktif', 'Nonaktif')),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW())
);

INSERT INTO public.multi_sekolah (sekolah_id, npsn, nama, jenjang, alamat, logo, admin_user, admin_pass, radius_meter, latitude, longitude, wajib_radius)
VALUES
    ('SCH_001', '20328888', 'SMK Negeri 1 Magelang', 'SMK', 'Jl. Cawang No. 2, Magelang, Jawa Tengah', 'logo-smkn1.png', 'admin', '123', 150, -7.4725, 110.2198, 'TIDAK'),
    ('SCH_002', '20327777', 'SMA Negeri 1 Magelang', 'SMA', 'Jl. Cempaka No. 1, Magelang, Jawa Tengah', 'icon-192.png', 'admin_sman1', 'SIIP-2026A', 200, -7.4812, 110.2245, 'TIDAK'),
    ('SCH_003', '20326666', 'SMP Negeri 1 Magelang', 'SMP', 'Jl. Pahlawan No. 5, Magelang, Jawa Tengah', 'icon-192.png', 'admin_smpn1', 'SIIP-2026B', 150, -7.4689, 110.2154, 'TIDAK')
ON CONFLICT (sekolah_id) DO NOTHING;

-- ==============================================================================
-- 2. TABEL PENGATURAN SISTEM PER SEKOLAH
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.multi_pengaturan (
    id SERIAL PRIMARY KEY,
    sekolah_id VARCHAR(50) NOT NULL REFERENCES public.multi_sekolah(sekolah_id) ON DELETE CASCADE,
    parameter VARCHAR(100) NOT NULL,
    nilai TEXT NOT NULL,
    deskripsi TEXT,
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    CONSTRAINT uq_multi_sekolah_parameter UNIQUE (sekolah_id, parameter)
);

-- ==============================================================================
-- 3. TABEL SISWA PER SEKOLAH (KOSONG / SIAP DIISI)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.multi_siswa (
    siswa_id VARCHAR(80) PRIMARY KEY,
    sekolah_id VARCHAR(50) NOT NULL REFERENCES public.multi_sekolah(sekolah_id) ON DELETE CASCADE,
    nis VARCHAR(30) NOT NULL,
    nama VARCHAR(150) NOT NULL,
    kelas VARCHAR(30) NOT NULL,
    jurusan VARCHAR(50) DEFAULT '',
    jk VARCHAR(10) NOT NULL CHECK (jk IN ('L', 'P')),
    status VARCHAR(20) DEFAULT 'Aktif' CHECK (status IN ('Aktif', 'Nonaktif', 'Lulus', 'Pindah')),
    password TEXT NOT NULL,
    no_hp VARCHAR(30) DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    CONSTRAINT uq_multi_sekolah_nis UNIQUE (sekolah_id, nis)
);

CREATE INDEX IF NOT EXISTS idx_multi_siswa_sekolah ON public.multi_siswa (sekolah_id);

-- ==============================================================================
-- 4. TABEL PRESENSI SHOLAT PER SEKOLAH (TERISOLASI)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.multi_absen_sholat (
    absen_id VARCHAR(120) PRIMARY KEY,
    sekolah_id VARCHAR(50) NOT NULL REFERENCES public.multi_sekolah(sekolah_id) ON DELETE CASCADE,
    nis VARCHAR(30) NOT NULL,
    nama VARCHAR(150) NOT NULL,
    kelas VARCHAR(30) NOT NULL,
    jk VARCHAR(10) NOT NULL,
    tanggal DATE NOT NULL DEFAULT CURRENT_DATE,
    sholat VARCHAR(20) NOT NULL CHECK (sholat IN ('Subuh', 'Dhuha', 'Dzuhur', 'Ashar', 'Maghrib', 'Isya')),
    jam TIME NOT NULL DEFAULT CURRENT_TIME,
    status VARCHAR(30) NOT NULL CHECK (status IN ('Hadir', 'Terlambat', 'Halangan')),
    keterangan TEXT DEFAULT '',
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    jarak DOUBLE PRECISION,
    maps_link TEXT DEFAULT '',
    foto_url TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    CONSTRAINT uq_multi_sekolah_siswa_tanggal_sholat UNIQUE (sekolah_id, nis, tanggal, sholat)
);

CREATE INDEX IF NOT EXISTS idx_multi_absen_sekolah_tgl ON public.multi_absen_sholat (sekolah_id, tanggal);

-- ==============================================================================
-- 5. TABEL JURNAL RAMADHAN PER SEKOLAH
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.multi_ramadhan_kegiatan (
    id SERIAL PRIMARY KEY,
    sekolah_id VARCHAR(50) NOT NULL REFERENCES public.multi_sekolah(sekolah_id) ON DELETE CASCADE,
    hari_ke INTEGER NOT NULL,
    judul TEXT NOT NULL,
    deskripsi TEXT DEFAULT '',
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    CONSTRAINT uq_multi_ramadhan_keg UNIQUE (sekolah_id, hari_ke)
);

CREATE TABLE IF NOT EXISTS public.multi_ramadhan_siswa (
    id VARCHAR(100) PRIMARY KEY DEFAULT 'MRMD_' || (EXTRACT(EPOCH FROM NOW()) * 1000)::BIGINT::TEXT || '_' || LPAD(FLOOR(RANDOM() * 9000 + 1000)::TEXT, 4, '0'),
    sekolah_id VARCHAR(50) NOT NULL REFERENCES public.multi_sekolah(sekolah_id) ON DELETE CASCADE,
    nis VARCHAR(30) NOT NULL,
    nama VARCHAR(150) NOT NULL,
    kelas VARCHAR(30) NOT NULL,
    hari_ke INTEGER NOT NULL,
    tanggal DATE,
    kegiatan_judul TEXT DEFAULT '',
    catatan_siswa TEXT DEFAULT '',
    bukti_url TEXT DEFAULT '',
    file_type VARCHAR(30) DEFAULT '',
    file_name TEXT DEFAULT '',
    status_verifikasi VARCHAR(30) DEFAULT 'Menunggu',
    catatan_guru TEXT DEFAULT '',
    updated_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    created_at TIMESTAMPTZ DEFAULT TIMEZONE('asia/jakarta', NOW()),
    CONSTRAINT uq_multi_ramadhan_siswa UNIQUE (sekolah_id, nis, hari_ke)
);

-- ==============================================================================
-- 6. STORAGE BUCKET MANDIRI FOTO PRESENSI MULTI-SEKOLAH
-- ==============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'foto_absen_multi',
    'foto_absen_multi',
    true,
    5242880,
    ARRAY['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE SET public = true;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'objects' AND policyname = 'Public Access Multi Absen') THEN
        CREATE POLICY "Public Access Multi Absen" ON storage.objects FOR SELECT USING (bucket_id = 'foto_absen_multi');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'objects' AND policyname = 'Public Upload Multi Absen') THEN
        CREATE POLICY "Public Upload Multi Absen" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'foto_absen_multi');
    END IF;
END $$;

-- ==============================================================================
-- 7. ROW LEVEL SECURITY (RLS)
-- ==============================================================================
ALTER TABLE public.multi_sekolah ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.multi_pengaturan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.multi_siswa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.multi_absen_sholat ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.multi_ramadhan_kegiatan ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.multi_ramadhan_siswa ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    DROP POLICY IF EXISTS "Akses Penuh Multi Sekolah" ON public.multi_sekolah;
    CREATE POLICY "Akses Penuh Multi Sekolah" ON public.multi_sekolah FOR ALL USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS "Akses Penuh Multi Pengaturan" ON public.multi_pengaturan;
    CREATE POLICY "Akses Penuh Multi Pengaturan" ON public.multi_pengaturan FOR ALL USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS "Akses Penuh Multi Siswa" ON public.multi_siswa;
    CREATE POLICY "Akses Penuh Multi Siswa" ON public.multi_siswa FOR ALL USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS "Akses Penuh Multi Absen" ON public.multi_absen_sholat;
    CREATE POLICY "Akses Penuh Multi Absen" ON public.multi_absen_sholat FOR ALL USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS "Akses Penuh Multi Ramadhan Keg" ON public.multi_ramadhan_kegiatan;
    CREATE POLICY "Akses Penuh Multi Ramadhan Keg" ON public.multi_ramadhan_kegiatan FOR ALL USING (true) WITH CHECK (true);

    DROP POLICY IF EXISTS "Akses Penuh Multi Ramadhan Siswa" ON public.multi_ramadhan_siswa;
    CREATE POLICY "Akses Penuh Multi Ramadhan Siswa" ON public.multi_ramadhan_siswa FOR ALL USING (true) WITH CHECK (true);
END $$;

-- ==============================================================================
-- 8. IZIN AKSES DATA API EKSPLISIT (AMAN MESKI AUTO-GRANT DIMATIKAN)
-- ==============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.multi_sekolah,
    public.multi_pengaturan,
    public.multi_siswa,
    public.multi_absen_sholat,
    public.multi_ramadhan_kegiatan,
    public.multi_ramadhan_siswa
TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
