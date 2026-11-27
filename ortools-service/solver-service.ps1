<#
VardiyaPro çözücüsünü bu bilgisayarda hizmet gibi çalıştırır (yönetici yetkisi gerekmez).

  pwsh ortools-service\solver-service.ps1 install    # oturum açılınca kendiliğinden başlasın ve şimdi başlat
  pwsh ortools-service\solver-service.ps1 status     # görev, süreç ve /health durumu
  pwsh ortools-service\solver-service.ps1 stop       # durdur (bir sonraki oturumda yine başlar)
  pwsh ortools-service\solver-service.ps1 start      # yeniden başlat (kod ya da dal değişince)
  pwsh ortools-service\solver-service.ps1 expose     # Tailscale üzerinden https ile aç (yalnız kendi ağın)
  pwsh ortools-service\solver-service.ps1 unexpose   # Tailscale yayınını kapat
  pwsh ortools-service\solver-service.ps1 uninstall  # otomatik başlatmayı kaldır ve durdur

Sunucu yalnız 127.0.0.1'i dinler. Tailscale yayını ayrı bir HTTPS portu kullanır (varsayılan 8443);
başka yayınlara dokunmaz, `serve reset` ve Funnel kullanılmaz. Çalışan kod bu klasördeki dosyalardır:
dal değiştirirsen çözücü de (bir sonraki başlatmada) değişir.
#>
param(
  [Parameter(Mandatory)][ValidateSet('install', 'uninstall', 'start', 'stop', 'status', 'expose', 'unexpose')][string]$Action,
  [int]$Port = 8090,
  [int]$HttpsPort = 8443
)
$ErrorActionPreference = 'Stop'
$TaskName = 'VardiyaPro Cozucu'
$Dir = $PSScriptRoot
$Supervisor = Join-Path $Dir 'supervise.pyw'
$Shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'VardiyaPro Cozucu.lnk'

function Get-Pythonw {
  $cmd = Get-Command pythonw.exe -ErrorAction SilentlyContinue
  if (-not $cmd) { throw 'pythonw.exe bulunamadı. Python 3.12 kurulu ve PATH içinde olmalı.' }
  & (Join-Path (Split-Path $cmd.Source) 'python.exe') -c 'import ortools' 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'ortools kurulu değil: python -m pip install ortools==9.15.6755' }
  $cmd.Source
}

function Get-SolverProcess {
  # Yalnız bu klasörden başlatılmış gözetleyici ve sunucu
  Get-CimInstance Win32_Process -Filter "Name='pythonw.exe' OR Name='python.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Dir) -and $_.CommandLine -match "(supervise\.pyw|dev_server\.py)`"?\s+$Port\b" }
}

function Stop-Solver {
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  # Önce gözetleyici (yeniden başlatmasın), sonra sunucu
  Get-SolverProcess | Sort-Object { $_.CommandLine -notmatch 'supervise' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

function Test-Health {
  param([int]$Seconds = 10)
  $until = (Get-Date).AddSeconds($Seconds)
  do {
    try { return (Invoke-RestMethod "http://127.0.0.1:$Port/health" -TimeoutSec 2).status -eq 'ok' } catch { Start-Sleep -Milliseconds 300 }
  } while ((Get-Date) -lt $until)
  $false
}

function Start-Solver {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { Start-ScheduledTask -TaskName $TaskName }
  else { Start-Process -FilePath (Get-Pythonw) -ArgumentList "`"$Supervisor`"", $Port -WorkingDirectory $Dir }
  if (Test-Health) { "Çözücü çalışıyor: http://127.0.0.1:$Port" } else { throw "Çözücü yanıt vermiyor. Günlük: $env:LOCALAPPDATA\VardiyaPro\solver" }
}

function Get-Tailscale {
  $cmd = Get-Command tailscale.exe -ErrorAction SilentlyContinue
  $path = if ($cmd) { $cmd.Source } else { Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe' }
  if (-not (Test-Path $path)) { throw 'Tailscale bulunamadı.' }
  $path
}

switch ($Action) {
  'install' {
    $pythonw = Get-Pythonw
    Stop-Solver
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    try {
      Register-ScheduledTask -Force -TaskName $TaskName -Description 'VardiyaPro CP-SAT çözücüsü (127.0.0.1)' `
        -Action (New-ScheduledTaskAction -Execute $pythonw -Argument "`"$Supervisor`" $Port" -WorkingDirectory $Dir) `
        -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $user) `
        -Principal (New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited) `
        -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
          -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew) |
        Out-Null
      Remove-Item $Shortcut -ErrorAction SilentlyContinue
      "Görev Zamanlayıcı'ya eklendi: $TaskName (oturum açılınca başlar)"
    }
    catch {
      # Görev eklenemiyorsa Başlangıç klasörüne kısayol (yine yönetici gerekmez)
      $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
      $link.TargetPath = $pythonw
      $link.Arguments = "`"$Supervisor`" $Port"
      $link.WorkingDirectory = $Dir
      $link.Save()
      "Görev eklenemedi ($($_.Exception.Message.Trim())). Başlangıç klasörüne kısayol kondu: $Shortcut"
    }
    Start-Solver
  }
  'uninstall' {
    Stop-Solver
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item $Shortcut -ErrorAction SilentlyContinue
    'Otomatik başlatma kaldırıldı, çözücü durduruldu.'
  }
  'start' { Stop-Solver; Start-Solver }
  'stop' { Stop-Solver; 'Çözücü durduruldu.' }
  'status' {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    "Görev: $(if ($task) { $task.State } else { 'yok' })   Başlangıç kısayolu: $(if (Test-Path $Shortcut) { 'var' } else { 'yok' })"
    Get-SolverProcess | ForEach-Object { "Süreç $($_.ProcessId): $(if ($_.CommandLine -match 'supervise') { 'gözetleyici' } else { 'sunucu' })" }
    "Sağlık: $(if (Test-Health -Seconds 2) { 'çalışıyor' } else { 'yanıt yok' })"
    & (Get-Tailscale) serve status
  }
  'expose' {
    $ts = Get-Tailscale
    $current = (& $ts serve status --json | Out-String | ConvertFrom-Json)
    $taken = $current.TCP.PSObject.Properties.Name -contains "$HttpsPort"
    $ours = $current.Web.PSObject.Properties | Where-Object { $_.Name.EndsWith(":$HttpsPort") -and $_.Value.Handlers.'/'.Proxy -eq "http://127.0.0.1:$Port" }
    if ($taken -and -not $ours) { throw "$HttpsPort portunda başka bir Tailscale yayını var; dokunulmadı. -HttpsPort ile başka port ver." }
    & $ts serve --bg "--https=$HttpsPort" "http://127.0.0.1:$Port"
    if ($LASTEXITCODE -ne 0) { throw 'tailscale serve başarısız oldu.' }
    & $ts serve status
  }
  'unexpose' {
    & (Get-Tailscale) serve "--https=$HttpsPort" off
    & (Get-Tailscale) serve status
  }
}
