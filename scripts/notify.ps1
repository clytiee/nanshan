# Windows toast notification: task done / need user confirmation.
# Run under Windows PowerShell 5.1 (pwsh 7 cannot load WinRT types):
#   C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\notify.ps1 -Title "..." -Message "..."
# Skips when the assistant/console window is in the foreground (user is watching). -Force always shows.
param(
  [string]$Title = '豆包',
  [string]$Message = '任务完成',
  [switch]$Force
)

if (-not $Force) {
  try {
    $sig = @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class FgWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string Title() {
    IntPtr h = GetForegroundWindow();
    var sb = new StringBuilder(512);
    GetWindowText(h, sb, 512);
    return sb.ToString();
  }
}
"@
    Add-Type -TypeDefinition $sig
    $fg = [FgWin]::Title()
    if ($fg -match '豆包|Doubao|WorkBuddy|治理控台|收录检查台') { exit 2 }
  } catch { }
}

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]

$esc = { param($s) [System.Security.SecurityElement]::Escape($s) }
$xml = @"
<toast>
  <visual>
    <binding template="ToastGeneric">
      <text>$(& $esc $Title)</text>
      <text>$(& $esc $Message)</text>
    </binding>
  </visual>
  <audio silent="true"/>
</toast>
"@

$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
$toast = New-Object Windows.UI.Notifications.ToastNotification -ArgumentList $doc

$appIds = @(
  '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe',
  'Microsoft.Windows.PowerShell',
  'Microsoft.PowerShell'
)
foreach ($id in $appIds) {
  try {
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show($toast)
    exit 0
  } catch { }
}

try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $n = New-Object System.Windows.Forms.NotifyIcon
  $n.Icon = [System.Drawing.SystemIcons]::Information
  $n.Visible = $true
  $n.ShowBalloonTip(6000, $Title, $Message, 'Info')
  Start-Sleep -Seconds 6
  $n.Dispose()
} catch {
  Write-Error "notify failed: $_"
  exit 1
}