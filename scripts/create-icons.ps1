$dir = Join-Path $PSScriptRoot "..\icons"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Add-Type -AssemblyName System.Drawing
foreach ($size in @(16, 32, 48, 128)) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $bg = [System.Drawing.Color]::FromArgb(255, 12, 15, 23)
  $g.Clear($bg)
  $w = [Math]::Max(1, [int]($size / 16))
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 232, 93, 4)), $w
  $pad = [Math]::Max(2, [int]($size / 8))
  $g.DrawRectangle($pen, $pad, $pad, $size - 2 * $pad - 1, $size - 2 * $pad - 1)
  $g.Dispose()
  $path = Join-Path $dir "icon$size.png"
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}
