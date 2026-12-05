# Gera o pacote para os atendentes: dist\AssistenteSuporte-<versao>.zip
#
#   powershell -ExecutionPolicy Bypass -File distribuicao\empacotar.ps1
#
# Conteudo do zip:
#   AssistenteSuporte-<versao>\
#     extensao\              -> carregar no navegador ("Carregar sem compactacao")
#     ConectorAnyDesk.exe    -> dois cliques instala o conector do AnyDesk
#     COMO-INSTALAR.html     -> guia de instalacao
#
# Compila o conector na hora (compilador C# que ja vem no Windows) e so copia os arquivos que a
# extensao usa: nada de tests\, .git\, .claude\ ou arquivos de desenvolvimento.

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
Set-Location $raiz

$versao = (Get-Content -Raw -Encoding UTF8 'manifest.json' | ConvertFrom-Json).version
$nome = "AssistenteSuporte-$versao"
$dist = Join-Path $raiz 'dist'
$pasta = Join-Path $dist $nome
$zip = Join-Path $dist "$nome.zip"

# Arquivos da extensao (os que o manifest.json e as paginas usam)
$arquivosExtensao = @(
  'manifest.json', 'background.js', 'content.js', 'anydesk.js', 'historico-comum.js', 'historico.js',
  'offscreen.html', 'offscreen.js', 'popup.html', 'popup.js'
)
$pastasExtensao = @('icones', 'lib')

if (Test-Path $pasta) { Remove-Item -Recurse -Force $pasta }
if (Test-Path $zip) { Remove-Item -Force $zip }
New-Item -ItemType Directory -Force (Join-Path $pasta 'extensao') | Out-Null

foreach ($a in $arquivosExtensao) {
  if (-not (Test-Path $a)) { throw "Falta o arquivo da extensao: $a" }
  Copy-Item $a (Join-Path $pasta 'extensao')
}
foreach ($p in $pastasExtensao) { Copy-Item -Recurse $p (Join-Path $pasta 'extensao') }

# Conector: compila a partir do codigo-fonte (nunca empacota um .exe antigo esquecido na pasta)
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:exe /r:System.Management.dll /r:System.Windows.Forms.dll `
  "/out:$(Join-Path $pasta 'ConectorAnyDesk.exe')" 'conector-anydesk\ConectorAnyDesk.cs'
if ($LASTEXITCODE -ne 0) { throw 'Falhou a compilacao do conector' }

# Guia com a versao preenchida
$guia = Get-Content -Raw -Encoding UTF8 'distribuicao\guia-instalacao.html'
$guia = $guia.Replace('{{VERSAO}}', $versao)
[System.IO.File]::WriteAllText((Join-Path $pasta 'COMO-INSTALAR.html'), $guia, (New-Object System.Text.UTF8Encoding $false))

# Compress-Archive (e o ZipFile do .NET rodando no PowerShell 5.1) gravam os caminhos com "\",
# fora do padrao zip: outros programas extraem errado. Aqui cada entrada e criada com "/".
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$arquivoZip = [System.IO.Compression.ZipFile]::Open($zip, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($f in Get-ChildItem -Recurse -File $pasta) {
    $relativo = $f.FullName.Substring($dist.Length + 1).Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $arquivoZip, $f.FullName, $relativo, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally {
  $arquivoZip.Dispose()
}

$hash = (Get-FileHash -Algorithm SHA256 $zip).Hash
$tamanho = [math]::Round((Get-Item $zip).Length / 1MB, 1)
$conector = (Get-Item (Join-Path $pasta 'ConectorAnyDesk.exe')).VersionInfo.FileVersion
Write-Output "Pacote: $zip"
Write-Output "Versao da extensao: $versao | conector: $conector | $tamanho MB"
Write-Output "SHA-256: $hash"
