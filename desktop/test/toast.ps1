# Prints what the app's notifications on Windows say, and presses a button on one, in the notification center (try.ts):
# a machine that nobody sits at shows none by themselves.
param([string]$Press)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -Namespace Win -Name Hands -MemberDefinition @'
[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
'@
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
[Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('com.useagentbook.desktop') | ForEach-Object { "toast: $($_.Content.GetXml())" }
if (-not $Press) { exit }

function Key([int]$key, [int]$up) { [Win.Hands]::keybd_event([byte]$key, 0, [uint32]$up, [UIntPtr]::Zero) }
# Windows and N, or A before Windows 11: the notification center opens, in front.
$letter = if ([Environment]::OSVersion.Version.Build -lt 22000) { 0x41 } else { 0x4E }
Key 0x5B 0; Key $letter 0; Key $letter 2; Key 0x5B 2
Start-Sleep -Milliseconds 3000
$center = [System.Windows.Automation.AutomationElement]::FromHandle([Win.Hands]::GetForegroundWindow())
"in front: $($center.Current.Name) ($($center.Current.ClassName))"
# The page has the same buttons.
if ((Get-Process -Id $center.Current.ProcessId).ProcessName -like 'agentbook*') { 'no notification center'; exit 1 }
function All { $center.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition) }
function Tell { All | Where-Object { $_.Current.Name -or $_.Current.AutomationId } | ForEach-Object { "  $($_.Current.ControlType.ProgrammaticName -replace 'ControlType.', ''): $($_.Current.Name -replace '\s+', ' ') ($($_.Current.AutomationId))" } }
function Named([string]$like) { All | Where-Object { $_.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and ($_.Current.Name -match $like -or $_.Current.AutomationId -match $like) } | Select-Object -First 1 }
function Click($e) {
  $r = $e.Current.BoundingRectangle
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point ([int]($r.X + $r.Width / 2)), ([int]($r.Y + $r.Height / 2))
  Start-Sleep -Milliseconds 300
  [Win.Hands]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [Win.Hands]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 1200
}
$button = Named "^$Press$"
if (-not $button) {
  Tell
  # Folded up: a notification's buttons come once it's opened.
  $more = Named 'expand|settings and more|see more|show more'
  if ($more) { "opened by: $($more.Current.Name) ($($more.Current.AutomationId))"; Click $more }
  $button = Named "^$Press$"
}
if (-not $button) { "no button $Press"; Tell; exit 1 }
Click $button
"pressed: $Press"
