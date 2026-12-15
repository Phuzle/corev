# Install corev from the latest GitHub release (Windows).
#   irm https://corev.phuzle.com/install.ps1 | iex
# Options (env): $env:COREV_VERSION = "v0.1.0"; $env:COREV_INSTALL_DIR = "$HOME\.corev\bin"; $env:COREV_EDITION = "enterprise"
$ErrorActionPreference = "Stop"
$repo = "phuzle/corev"
$dir = if ($env:COREV_INSTALL_DIR) { $env:COREV_INSTALL_DIR } else { Join-Path $HOME ".corev\bin" }
$base = if ($env:COREV_VERSION) { "https://github.com/$repo/releases/download/$($env:COREV_VERSION)" } else { "https://github.com/$repo/releases/latest/download" }
$bin = switch ($env:COREV_EDITION) { { -not $_ -or $_ -eq "personal" } { "corev" } "enterprise" { "corev-enterprise" } default { throw "corev: COREV_EDITION is personal or enterprise" } }
$file = "${bin}_windows_amd64.zip"

$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("corev-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  Write-Host "downloading $file..."
  Invoke-WebRequest "$base/$file" -OutFile "$tmp\$file" -UseBasicParsing
  Invoke-WebRequest "$base/checksums.txt" -OutFile "$tmp\checksums.txt" -UseBasicParsing
  $want = (Get-Content "$tmp\checksums.txt" | Where-Object { $_ -match "\s$([regex]::Escape($file))$" }) -replace '\s.*$', ''
  $got = (Get-FileHash "$tmp\$file" -Algorithm SHA256).Hash.ToLower()
  if (-not $want -or $want -ne $got) { throw "corev: checksum mismatch for $file" }
  Expand-Archive "$tmp\$file" -DestinationPath $tmp -Force
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  Copy-Item "$tmp\$bin.exe" "$dir\$bin.exe" -Force
} finally {
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "installed $bin $(& "$dir\$bin.exe" version) to $dir\$bin.exe"
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (($userPath -split ";") -notcontains $dir) {
  [Environment]::SetEnvironmentVariable("Path", "$userPath;$dir", "User")
  Write-Host "added $dir to your PATH (open a new terminal)"
}
Write-Host "start it with: $bin"
