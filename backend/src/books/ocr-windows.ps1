<#
  OCR local de PDF usando apenas componentes nativos do Windows 10/11:
    - Windows.Data.Pdf      (renderização das páginas)
    - Windows.Media.Ocr     (reconhecimento de texto, idioma pt-BR)
  Nenhum dado sai da máquina.

  Uso: powershell -NoProfile -ExecutionPolicy Bypass -File ocr-windows.ps1 -Pdf <arquivo> -Saida <json> [-ImagensDir <pasta>] [-Largura 2400]
  Saída (UTF-8, JSON Lines, uma linha por página):
    {"pagina":1,"largura":2400,"altura":1350,"linhas":[{"t":"texto","x":0,"y":0,"w":0,"h":0}]}
#>
param(
  [Parameter(Mandatory = $true)][string]$Pdf,
  [Parameter(Mandatory = $true)][string]$Saida,
  [string]$ImagensDir = '',
  [int]$Largura = 2400,
  [int]$LarguraImagem = 1400
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapEncoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]

$metodos = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asTaskOp = ($metodos | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskAction = ($metodos | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]

function Aguardar($op, [Type]$tipo) {
  $t = $asTaskOp.MakeGenericMethod($tipo).Invoke($null, @($op))
  $null = $t.Wait(-1)
  return $t.Result
}
function AguardarAcao($acao) {
  $t = $asTaskAction.Invoke($null, @($acao))
  $null = $t.Wait(-1)
}

$lang = New-Object Windows.Globalization.Language 'pt-BR'
$ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
if ($null -eq $ocr) { throw 'OCR pt-BR indisponível neste Windows.' }

$caminho = (Resolve-Path -LiteralPath $Pdf).Path
$arquivo = Aguardar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($caminho)) ([Windows.Storage.StorageFile])
$doc = Aguardar ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($arquivo)) ([Windows.Data.Pdf.PdfDocument])
$total = [int]$doc.PageCount
if ($ImagensDir -ne '') { New-Item -ItemType Directory -Force -Path $ImagensDir | Out-Null }

function JsonStr([string]$v) {
  $sb = New-Object System.Text.StringBuilder ($v.Length + 2)
  $null = $sb.Append('"')
  foreach ($c in $v.ToCharArray()) {
    $n = [int]$c
    if ($c -eq '"') { $null = $sb.Append('\"') }
    elseif ($c -eq '\') { $null = $sb.Append('\\') }
    elseif ($n -lt 32) { $null = $sb.Append(' ') }
    else { $null = $sb.Append($c) }
  }
  $null = $sb.Append('"')
  return $sb.ToString()
}

# JSON Lines: uma linha por página, gravada à medida que avança
# (ConvertTo-Json do PowerShell 5.1 é lento demais para isso).
$escritor = New-Object System.IO.StreamWriter($Saida, $false, (New-Object System.Text.UTF8Encoding($false)))
for ($i = 0; $i -lt $total; $i++) {
  $pag = $doc.GetPage([uint32]$i)
  try {
    # Respeita o limite do OCR (10000 px) mantendo a proporção.
    $proporcao = $pag.Size.Height / [Math]::Max(1, $pag.Size.Width)
    $w = [Math]::Min($Largura, [int](9900 / [Math]::Max(1, $proporcao)))
    $opcoes = New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $opcoes.DestinationWidth = [uint32]$w
    $fluxo = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    AguardarAcao ($pag.RenderToStreamAsync($fluxo, $opcoes))
    $decoder = Aguardar ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($fluxo)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Aguardar ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $bmp = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bmp, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)
    $res = Aguardar ($ocr.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])

    $linhas = New-Object System.Collections.Generic.List[string]
    foreach ($l in $res.Lines) {
      $x1 = [double]::MaxValue; $y1 = [double]::MaxValue; $x2 = 0; $y2 = 0
      foreach ($p in $l.Words) {
        $r = $p.BoundingRect
        $x1 = [Math]::Min($x1, $r.X); $y1 = [Math]::Min($y1, $r.Y)
        $x2 = [Math]::Max($x2, $r.X + $r.Width); $y2 = [Math]::Max($y2, $r.Y + $r.Height)
      }
      $linhas.Add(('{{"t":{0},"x":{1},"y":{2},"w":{3},"h":{4}}}' -f (JsonStr $l.Text), [int]$x1, [int]$y1, [int]($x2 - $x1), [int]($y2 - $y1)))
    }

    if ($ImagensDir -ne '') {
      # Miniatura JPEG para conferência visual (não vai para o banco nem para o git).
      $saidaImg = Join-Path $ImagensDir ('p{0:D3}.jpg' -f ($i + 1))
      $fs = [System.IO.File]::Create($saidaImg)
      try {
        $ras = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
        $enc = Aguardar ([Windows.Graphics.Imaging.BitmapEncoder]::CreateAsync([Windows.Graphics.Imaging.BitmapEncoder]::JpegEncoderId, $ras)) ([Windows.Graphics.Imaging.BitmapEncoder])
        $enc.SetSoftwareBitmap($bmp)
        $escala = [Math]::Min(1.0, $LarguraImagem / [double]$bmp.PixelWidth)
        $enc.BitmapTransform.ScaledWidth = [uint32][Math]::Max(1, [int]($bmp.PixelWidth * $escala))
        $enc.BitmapTransform.ScaledHeight = [uint32][Math]::Max(1, [int]($bmp.PixelHeight * $escala))
        $enc.BitmapTransform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
        AguardarAcao ($enc.FlushAsync())
      } finally { $fs.Dispose() }
    }

    $escritor.WriteLine(('{{"pagina":{0},"largura":{1},"altura":{2},"linhas":[{3}]}}' -f ($i + 1), [int]$bmp.PixelWidth, [int]$bmp.PixelHeight, ($linhas -join ',')))
    $escritor.Flush()
    $bmp.Dispose(); $fluxo.Dispose()
  } catch {
    $escritor.WriteLine(('{{"pagina":{0},"erro":{1},"linhas":[]}}' -f ($i + 1), (JsonStr $_.Exception.Message)))
  } finally {
    $pag.Dispose()
  }
}

$escritor.Close()
Write-Output ("OK {0} paginas" -f $total)
# Objetos WinRT mantêm o processo vivo após o fim do script: encerra explicitamente.
[Environment]::Exit(0)
