<#
  把 extension/ 部署到网站版服务器。

  站点版与扩展版的差异只有一处：poem.html / settings.html / history.html
  各多一行 <script src="shim.js"></script>（chrome.* API 的桩），
  shim.js 本身是站点专属文件，不在仓库里。压包覆盖会把这行冲掉，
  所以脚本在解包后自动补回，缺失时才插入，已存在则不动。

  用法：
    pwsh scripts/deploy-site.ps1                 # 完整部署
    pwsh scripts/deploy-site.ps1 -DryRun         # 只压包，不上传

  依赖：本机 tar（Win10+ 自带）、ssh/scp、服务器 root + pem 免密。
#>
param(
  [string]$Server = '47.101.149.228',
  [string]$User = 'root',
  [string]$Key = "$env:USERPROFILE\.ssh\elementimage.pem",
  [string]$RemoteRoot = '/var/www/nanshan',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$ext = Join-Path $repo 'extension'
if (-not (Test-Path $ext)) { throw "找不到 extension 目录：$ext" }

$pkg = Join-Path $env:TEMP 'nanshan-deploy.tgz'
if (Test-Path $pkg) { Remove-Item $pkg -Force }

Write-Host "打包 $ext -> $pkg"
& tar -czf $pkg -C $ext --exclude manifest.json --exclude 'popup.*' .
if ($LASTEXITCODE -ne 0) { throw '打包失败' }
$size = [math]::Round((Get-Item $pkg).Length / 1MB, 1)
Write-Host "包大小 ${size}MB"

if ($DryRun) { Write-Host 'DryRun：跳过上传'; return }

# 远端执行脚本（必须 LF 换行）
$remote = @'
set -e
ROOT="$1"
PKG="$2"
[ -f "$PKG" ] || { echo "包不存在：$PKG"; exit 1; }
[ -d "$ROOT" ] || { echo "站点目录不存在：$ROOT"; exit 1; }

BAK="$ROOT.bak-$(date +%Y%m%d-%H%M)"
echo "备份 -> $BAK"
cp -a "$ROOT" "$BAK"

tar -xzf "$PKG" -C "$ROOT" --overwrite

for f in poem.html settings.html history.html; do
  if [ -f "$ROOT/$f" ] && ! grep -q 'shim.js' "$ROOT/$f"; then
    sed -i '9i\  <script src="shim.js"></script>' "$ROOT/$f"
    echo "注入 shim.js -> $f"
  fi
done
[ -f "$ROOT/shim.js" ] || echo "警告：$ROOT/shim.js 不存在，网站版会因 chrome.storage 缺失报错"

chown -R www-data:www-data "$ROOT"

if [ -f "$ROOT/data/index.json" ]; then
  echo -n "index: "
  grep -o '"total":[0-9]*' "$ROOT/data/index.json" | head -1
fi
echo "完成：$BAK"
'@
$remoteFile = Join-Path $env:TEMP 'nanshan-deploy.sh'
[IO.File]::WriteAllText($remoteFile, ($remote -replace "`r`n", "`n"))

Write-Host '上传包与部署脚本'
& scp -i $Key -o StrictHostKeyChecking=no $pkg "${User}@${Server}:/tmp/nanshan-deploy.tgz"
if ($LASTEXITCODE -ne 0) { throw 'scp 失败（包）' }
& scp -i $Key -o StrictHostKeyChecking=no $remoteFile "${User}@${Server}:/tmp/nanshan-deploy.sh"
if ($LASTEXITCODE -ne 0) { throw 'scp 失败（脚本）' }

# 站点专属文件：仓库 server/ 是唯一副本，若存在就一并推上去（丢了整站白屏）
foreach ($f in 'shim.js', 'index.html') {
  $src = Join-Path $repo "server\$f"
  if (Test-Path $src) {
    & scp -i $Key -o StrictHostKeyChecking=no $src "${User}@${Server}:${RemoteRoot}/$f"
    if ($LASTEXITCODE -ne 0) { throw "scp 失败（$f）" }
    Write-Host "同步站点文件 $f"
  }
}

Write-Host '远端解包'
& ssh -i $Key -o StrictHostKeyChecking=no "$User@$Server" "bash /tmp/nanshan-deploy.sh '$RemoteRoot' /tmp/nanshan-deploy.tgz"
if ($LASTEXITCODE -ne 0) { throw '远端部署失败' }
