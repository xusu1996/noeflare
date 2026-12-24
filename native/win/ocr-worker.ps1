# NoefLare Windows Native OCR & Origin Worker (Windows PowerShell 5.1)
# Uses built-in WinRT Windows.Media.Ocr.OcrEngine (zero extra binary download).
# Protocol: UTF-8 (no BOM) newline-delimited JSON on stdin / stdout.

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom
$OutputEncoding = $utf8NoBom

function Emit-Json($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 8
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

# Load WinRT assemblies (Windows PowerShell 5.1 built-in projection)
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  [void][Windows.Storage.FileAccessMode, Windows.Storage, ContentType = WindowsRuntime]
  [void][Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.ExifOrientationMode, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.ColorManagementMode, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.BitmapInterpolationMode, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
  [void][Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
  [void][Windows.Media.Ocr.OcrResult, Windows.Media.Ocr, ContentType = WindowsRuntime]
  [void][Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
} catch {
  Emit-Json @{ ok = $false; event = 'fatal'; code = 'NO_WINRT'; error = $_.Exception.Message }
  exit 1
}

# Generic WinRT IAsyncOperation<T> -> Task<T> await helper
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and
  $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRT($op, [Type]$resultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($resultType)
  $task = $asTask.Invoke($null, @($op))
  $task.Wait(-1) | Out-Null
  return $task.Result
}

# Lightweight Win32 foreground window metadata helper (no elevation, never reads input fields)
try {
  Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class NoefLareWinOrigin {
  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  private static extern int GetWindowTextLengthW(IntPtr hWnd);

  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  public static string[] Capture(int excludePid) {
    try {
      IntPtr hWnd = GetForegroundWindow();
      if (hWnd == IntPtr.Zero) return new string[] { "", "", "" };
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == 0 || (excludePid > 0 && pid == (uint)excludePid)) return new string[] { "", "", "" };
      int len = GetWindowTextLengthW(hWnd);
      string title = "";
      if (len > 0 && len < 1024) {
        StringBuilder sb = new StringBuilder(len + 1);
        GetWindowTextW(hWnd, sb, sb.Capacity);
        title = sb.ToString();
      }
      string procName = "";
      string appName = "";
      try {
        Process p = Process.GetProcessById((int)pid);
        procName = p.ProcessName ?? "";
        try {
          string desc = p.MainModule != null ? p.MainModule.FileVersionInfo.FileDescription : "";
          appName = !string.IsNullOrWhiteSpace(desc) ? desc.Trim() : procName;
        } catch {
          appName = procName;
        }
      } catch {}
      return new string[] { appName, title, procName };
    } catch {
      return new string[] { "", "", "" };
    }
  }
}
"@ -ErrorAction SilentlyContinue
} catch {}

# Pick best installed OCR language (prefer zh-Hans)
function Select-OcrEngine {
  $available = @()
  try {
    foreach ($lang in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
      $available += $lang.LanguageTag
    }
  } catch {}

  $engine = $null
  foreach ($tag in @('zh-Hans-CN', 'zh-Hans', 'zh-CN')) {
    try {
      $lang = New-Object Windows.Globalization.Language($tag)
      if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lang)) {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
        if ($null -ne $engine) { break }
      }
    } catch {}
  }
  if ($null -eq $engine) {
    try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() } catch {}
  }
  if ($null -eq $engine -and $available.Count -gt 0) {
    try {
      $lang = New-Object Windows.Globalization.Language($available[0])
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    } catch {}
  }
  return @{
    engine = $engine
    language = if ($null -ne $engine) { $engine.RecognizerLanguage.LanguageTag } else { '' }
    available = [object[]]@($available)
  }
}

$ocrState = Select-OcrEngine
Emit-Json @{
  event = 'ready'
  granted = ($null -ne $ocrState.engine)
  language = $ocrState.language
  availableLanguages = $ocrState.available
}

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $trimmed = $line.Trim()
  if ($trimmed.Length -eq 0) { continue }

  try {
    $req = $trimmed | ConvertFrom-Json
  } catch {
    Emit-Json @{ ok = $false; error = 'Invalid JSON request' }
    continue
  }

  $id = $req.id
  $cmd = [string]$req.cmd

  if ($cmd -eq 'quit') {
    Emit-Json @{ id = $id; ok = $true }
    break
  }

  if ($cmd -eq 'status') {
    $ocrState = Select-OcrEngine
    $hasLang = ($null -ne $ocrState.engine)
    $resp = @{
      id = $id
      ok = $true
      granted = $hasLang
      language = $ocrState.language
      availableLanguages = $ocrState.available
    }
    if (-not $hasLang) { $resp.code = 'NO_OCR_LANG' }
    Emit-Json $resp
    continue
  }

  if ($cmd -eq 'origin') {
    $exPid = 0
    if ($null -ne $req.excludePid) { $exPid = [int]$req.excludePid }
    $info = @('', '', '')
    try {
      $info = [NoefLareWinOrigin]::Capture($exPid)
    } catch {}
    Emit-Json @{
      id = $id
      ok = $true
      appName = [string]$info[0]
      title = [string]$info[1]
      processName = [string]$info[2]
    }
    continue
  }

  if ($cmd -eq 'ocr') {
    $imgPath = [string]$req.imagePath
    if (-not (Test-Path -LiteralPath $imgPath)) {
      Emit-Json @{ id = $id; ok = $false; error = 'Image file not found' }
      continue
    }
    if ($null -eq $ocrState.engine) {
      $ocrState = Select-OcrEngine
    }
    if ($null -eq $ocrState.engine) {
      Emit-Json @{
        id = $id
        ok = $false
        code = 'NO_OCR_LANG'
        error = '未检测到 Windows OCR 语言包，请在「系统设置 → 时间和语言 → 语言和区域」中添加中文（简体）语音/光学字符识别功能。'
      }
      continue
    }

    $stream = $null
    $bitmap = $null
    try {
      $fullPath = [System.IO.Path]::GetFullPath($imgPath)
      $file = Await-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($fullPath)) ([Windows.Storage.StorageFile])
      $stream = Await-WinRT ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
      $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])

      $origW = [double]$decoder.PixelWidth
      $origH = [double]$decoder.PixelHeight
      $maxDim = [double][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
      $scale = 1.0
      if ($origW -gt $maxDim -or $origH -gt $maxDim) {
        $scale = [Math]::Min($maxDim / $origW, $maxDim / $origH)
      }

      if ($scale -lt 0.999) {
        $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
        $transform.ScaledWidth = [uint32][Math]::Max(1, [Math]::Round($origW * $scale))
        $transform.ScaledHeight = [uint32][Math]::Max(1, [Math]::Round($origH * $scale))
        $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
        $bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync(
          [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
          [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
          $transform,
          [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
          [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
        )) ([Windows.Graphics.Imaging.SoftwareBitmap])
      } else {
        $bitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert(
          $bitmap,
          [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
          [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
        )
      }

      $inv = 1.0 / $scale
      $result = Await-WinRT ($ocrState.engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $outLines = New-Object System.Collections.ArrayList
      foreach ($ol in $result.Lines) {
        $words = New-Object System.Collections.ArrayList
        foreach ($w in $ol.Words) {
          $r = $w.BoundingRect
          [void]$words.Add(@{
            text = [string]$w.Text
            x = [Math]::Round([double]$r.X * $inv, 2)
            y = [Math]::Round([double]$r.Y * $inv, 2)
            w = [Math]::Round([double]$r.Width * $inv, 2)
            h = [Math]::Round([double]$r.Height * $inv, 2)
          })
        }
        [void]$outLines.Add(@{
          text = [string]$ol.Text
          words = [object[]]@($words)
        })
      }

      Emit-Json @{
        id = $id
        ok = $true
        width = [int]$origW
        height = [int]$origH
        language = $ocrState.language
        lines = [object[]]@($outLines)
      }
    } catch {
      Emit-Json @{ id = $id; ok = $false; error = $_.Exception.Message }
    } finally {
      if ($null -ne $bitmap) { try { $bitmap.Dispose() } catch {} }
      if ($null -ne $stream) { try { $stream.Dispose() } catch {} }
    }
    continue
  }

  Emit-Json @{ id = $id; ok = $false; error = "Unknown command: $cmd" }
}
