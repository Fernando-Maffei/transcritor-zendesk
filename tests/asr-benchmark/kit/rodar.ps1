# Bancada de transcricao para outra maquina (kit portatil, sem instalar nada).
# Roda os motores nos audios do kit, mede tempo e memoria e grava em resultados\.
# Depois: mande a pasta resultados (ou o resultados.zip) de volta para a analise.

$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot
$repeticoes = 2

function Sair([string]$texto, [int]$codigo) {
  Write-Host $texto
  Read-Host 'Aperte Enter para fechar' | Out-Null
  exit $codigo
}

# O whisper.cpp nao abre caminhos com acento (ex.: "Area de Trabalho" com acento)
if ($raiz -match '[^\x00-\x7F]') {
  Sair "ERRO: esta pasta esta num caminho com acento:`n  $raiz`nMova a pasta inteira para C:\bancada e rode de novo." 1
}

$cli = Join-Path $raiz 'whisper.cpp\whisper-cli.exe'
$modelos = Join-Path $raiz 'modelos'
$audios = Join-Path $raiz 'audios'
$saida = Join-Path $raiz 'resultados'
$tmp = Join-Path $raiz 'tmp'
foreach ($p in @($cli, $modelos, $audios)) { if (-not (Test-Path $p)) { Sair "ERRO: falta $p (o kit esta incompleto)" 1 } }
New-Item -ItemType Directory -Force $saida, $tmp | Out-Null

# ---------- Dados da maquina (sem nome de usuario nem nome do computador) ----------
$proc = Get-CimInstance Win32_Processor
$nucleos = ($proc | Measure-Object -Property NumberOfCores -Sum).Sum
$logicos = ($proc | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum
$maquina = [ordered]@{
  cpu      = ($proc | Select-Object -First 1).Name.Trim()
  nucleos  = $nucleos
  logicos  = $logicos
  ram_gb   = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
  gpus     = ((Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name }) -join '; ')
  windows  = (Get-CimInstance Win32_OperatingSystem).Caption
  threads  = $nucleos
  data     = (Get-Date -Format s)
}
$utf8 = New-Object System.Text.UTF8Encoding $false
[IO.File]::WriteAllText((Join-Path $saida 'maquina.json'), ($maquina | ConvertTo-Json), $utf8)
Write-Host "Maquina: $($maquina.cpu) | $nucleos nucleos | $($maquina.ram_gb) GB"

# ---------- Motores (mesmos parametros da bancada principal) ----------
$motores = @(
  @{ nome = 'maquina-whispercpp-large-v3-turbo-q8_0-cpu-vad'
     args = @('-m', (Join-Path $modelos 'ggml-large-v3-turbo-q8_0.bin'), '-l', 'pt', '-bs', '5', '-mc', '0',
              '--vad', '-vm', (Join-Path $modelos 'ggml-silero-v6.2.0.bin')) },
  @{ nome = 'maquina-whispercpp-small-q8_0-cpu'
     args = @('-m', (Join-Path $modelos 'ggml-small-q8_0.bin'), '-l', 'pt', '-bs', '5', '-mc', '0') }
)

function Aspas([string]$a) { if ($a -match '\s') { '"' + $a + '"' } else { $a } }

function DuracaoWav([string]$arquivo) {
  # WAV 16 kHz mono 16-bit: (tamanho - cabecalho de 44 bytes) / 32000 bytes por segundo
  [math]::Round(((Get-Item $arquivo).Length - 44) / 32000.0, 2)
}

function Mediana([double[]]$v) {
  if (-not $v -or $v.Count -eq 0) { return $null }
  $o = $v | Sort-Object
  if ($o.Count % 2) { return $o[[int][math]::Floor($o.Count / 2)] }
  return ($o[$o.Count / 2 - 1] + $o[$o.Count / 2]) / 2
}

$lista = Import-Csv (Join-Path $audios 'lista.csv')
$total = $motores.Count * $lista.Count * $repeticoes
$feitos = 0
$inicio = Get-Date

foreach ($m in $motores) {
  $pastaMotor = Join-Path $saida $m.nome
  New-Item -ItemType Directory -Force $pastaMotor | Out-Null
  Write-Host "`n=== $($m.nome) ==="
  foreach ($item in $lista) {
    $wav = Join-Path $audios $item.wav
    $rodadas = @()
    for ($r = 1; $r -le $repeticoes; $r++) {
      $base = Join-Path $tmp ([guid]::NewGuid().ToString('N'))
      $argumentos = @('-t', $nucleos, '-f', $wav, '-otxt', '-of', $base) + $m.args
      $linha = ($argumentos | ForEach-Object { Aspas ([string]$_) }) -join ' '
      $relogio = [Diagnostics.Stopwatch]::StartNew()
      $p = Start-Process -FilePath $cli -ArgumentList $linha -NoNewWindow -PassThru `
        -RedirectStandardError "$base.err" -RedirectStandardOutput "$base.out"
      $pico = 0
      while (-not $p.HasExited) {
        try { $p.Refresh(); if ($p.PeakWorkingSet64 -gt $pico) { $pico = $p.PeakWorkingSet64 } } catch { }
        Start-Sleep -Milliseconds 100
      }
      $p.WaitForExit()
      $relogio.Stop()
      $erros = if (Test-Path "$base.err") { Get-Content -Raw "$base.err" } else { '' }
      if (-not (Test-Path "$base.txt")) {
        Write-Host "  $($item.arquivo): ERRO (o motor nao gerou texto)"
        [IO.File]::WriteAllText((Join-Path $pastaMotor ($item.wav -replace '\.wav$', '.erro.txt')), $erros, $utf8)
        break
      }
      $carga = $null; $totalMs = $null
      if ($erros -match 'load time\s*=\s*([\d.]+)\s*ms') { $carga = [double]$Matches[1] / 1000 }
      if ($erros -match 'total time\s*=\s*([\d.]+)\s*ms') { $totalMs = [double]$Matches[1] / 1000 }
      $rodadas += [pscustomobject]@{
        texto = ((Get-Content -Raw -Encoding UTF8 "$base.txt") -replace '\s+', ' ').Trim()
        parede = $relogio.Elapsed.TotalSeconds
        carga = $carga
        transcricao = if ($totalMs -ne $null -and $carga -ne $null) { $totalMs - $carga } else { $null }
        ram = [math]::Round($pico / 1MB, 0)
      }
      Remove-Item -Force "$base.*" -ErrorAction SilentlyContinue
      $feitos++
      $decorrido = ((Get-Date) - $inicio).TotalMinutes
      $faltam = if ($feitos) { $decorrido / $feitos * ($total - $feitos) } else { 0 }
      Write-Host ("  {0} [{1}/{2}] {3:N1}s  (faltam ~{4:N0} min)" -f $item.arquivo, $r, $repeticoes, $relogio.Elapsed.TotalSeconds, $faltam)
    }
    if ($rodadas.Count -eq 0) { continue }
    $duracao = DuracaoWav $wav
    $trans = Mediana ($rodadas | Where-Object { $_.transcricao -ne $null } | ForEach-Object { $_.transcricao })
    $resultado = [ordered]@{
      motor = $m.nome
      arquivo = $item.arquivo
      texto = $rodadas[0].texto
      textos_diferentes_entre_rodadas = (@($rodadas | ForEach-Object { $_.texto } | Select-Object -Unique).Count -gt 1)
      duracao_audio_s = $duracao
      repeticoes = $rodadas.Count
      parede_mediana_s = Mediana ($rodadas | ForEach-Object { $_.parede })
      carga_mediana_s = Mediana ($rodadas | Where-Object { $_.carga -ne $null } | ForEach-Object { $_.carga })
      transcricao_mediana_s = $trans
      rtf = if ($trans -ne $null -and $duracao -gt 0) { $trans / $duracao } else { $null }
      ram_pico_mb = ($rodadas | Measure-Object -Property ram -Maximum).Maximum
      threads = $nucleos
      data = (Get-Date -Format s)
    }
    [IO.File]::WriteAllText((Join-Path $pastaMotor ($item.wav -replace '\.wav$', '.json')), ($resultado | ConvertTo-Json), $utf8)
  }
}

Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
$zip = Join-Path $raiz 'resultados.zip'
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path $saida -DestinationPath $zip
Sair ("`nPronto em {0:N0} min. Mande de volta o arquivo:`n  $zip" -f ((Get-Date) - $inicio).TotalMinutes) 0
