$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$BuildScript = Join-Path $PSScriptRoot "build.ps1"
$ApkDir = Join-Path $Root "apk"
if (-not (Test-Path $ApkDir)) {
    New-Item -ItemType Directory -Path $ApkDir -Force | Out-Null
}

# Daftar bawaan fallback jika offline
$Schools = @(
    @{ sekolah_id = "SCH_001"; nama = "SMK Negeri 1 Magelang"; logo = "logo-smkn1.png" },
    @{ sekolah_id = "SCH_002"; nama = "SMA Negeri 1 Magelang"; logo = "icon-512.png" },
    @{ sekolah_id = "SCH_003"; nama = "SMP Negeri 1 Magelang"; logo = "icon-512.png" }
)

# Ambil daftar sekolah aktif langsung dari Supabase SIIP multi
try {
    $SbUrl = "https://iifsrpgbwawonqezqyjm.supabase.co/rest/v1/multi_sekolah?select=sekolah_id,nama,logo,status&order=created_at.asc"
    $SbKey = "sb_publishable_avA5fyO_frmOu58SEEYMiA_kSt0f-Q7"
    $Resp = Invoke-RestMethod -Uri $SbUrl -Headers @{ apikey = $SbKey; Authorization = "Bearer $SbKey" } -TimeoutSec 10
    if ($Resp -and $Resp.Count -gt 0) {
        $CloudList = @()
        foreach ($r in $Resp) {
            if ($r.status -ne "Nonaktif") {
                $CloudList += @{
                    sekolah_id = [string]$r.sekolah_id
                    nama       = [string]$r.nama
                    logo       = [string]$r.logo
                }
            }
        }
        if ($CloudList.Count -gt 0) {
            $Schools = $CloudList
            Write-Host "Loaded $($Schools.Count) schools from Supabase SIIP multi."
        }
    }
} catch {
    Write-Host "Warning: Could not reach Supabase, using fallback school list: $($_.Exception.Message)"
}

# 1. Build APK Umum Multi-Sekolah
Write-Host "`n>>> Building general APK: SIIP_Multi_Sekolah.apk"
powershell -ExecutionPolicy Bypass -File $BuildScript `
    -AppUrl "https://siip-multi-sekolah.vercel.app" `
    -PackageName "com.siip.multisekolah" `
    -AppName "SIIP Multi-Sekolah" `
    -OutputApkName "SIIP_Multi_Sekolah.apk"
if ($LASTEXITCODE -ne 0) { throw "Failed building SIIP_Multi_Sekolah.apk" }

$ManifestSchools = @{}

# 2. Build APK Khusus Per-Sekolah
foreach ($s in $Schools) {
    $sid = $s.sekolah_id.Trim()
    if (-not $sid) { continue }

    $cleanPkgSeg = ($sid.ToLower() -replace '[^a-z0-9]', '')
    if (-not $cleanPkgSeg) { $cleanPkgSeg = "school" }
    $pkgName = "com.siip.school.s$cleanPkgSeg"

    $shortName = $s.nama.Trim()
    $shortName = $shortName -replace 'Sekolah Menengah Kejuruan Negeri', 'SMKN'
    $shortName = $shortName -replace 'Sekolah Menengah Atas Negeri', 'SMAN'
    $shortName = $shortName -replace 'Sekolah Menengah Pertama Negeri', 'SMPN'
    $shortName = $shortName -replace 'Madrasah Aliyah Negeri', 'MAN'
    $shortName = $shortName -replace 'Madrasah Tsanawiyah Negeri', 'MTsN'
    if ($shortName.Length -gt 22) { $shortName = $shortName.Substring(0, 22).Trim() }
    $appLabel = "SIIP $shortName"

    $iconFile = "icon-512.png"
    if ($s.logo -and -not ($s.logo -match '^https?:|^data:')) {
        $cand = Join-Path $Root $s.logo
        if (Test-Path $cand) { $iconFile = $s.logo }
    }

    $apkRel = "apk\SIIP_$sid.apk"
    $targetUrl = "https://siip-multi-sekolah.vercel.app/?sekolah=$sid"

    Write-Host "`n>>> Building dedicated APK for $sid ($($s.nama)) -> $apkRel"
    powershell -ExecutionPolicy Bypass -File $BuildScript `
        -AppUrl $targetUrl `
        -PackageName $pkgName `
        -AppName $appLabel `
        -OutputApkName $apkRel `
        -SchoolId $sid `
        -IconFile $iconFile
    if ($LASTEXITCODE -ne 0) { throw "Failed building $apkRel" }

    $apkFileObj = Get-Item (Join-Path $Root $apkRel)
    $ManifestSchools[$sid] = @{
        file    = "apk/SIIP_$sid.apk"
        name    = $appLabel
        package = $pkgName
        url     = $targetUrl
        size_mb = [math]::Round($apkFileObj.Length / 1MB, 2)
    }
}

$manifestJson = @{
    generated_at = (Get-Date).ToString("o")
    schools      = $ManifestSchools
} | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $ApkDir "apk_manifest.json"), $manifestJson, (New-Object System.Text.UTF8Encoding($false)))

Write-Host "`nALL PER-SCHOOL APKS BUILT SUCCESSFULLY ($($ManifestSchools.Count) schools + general APK)!"
