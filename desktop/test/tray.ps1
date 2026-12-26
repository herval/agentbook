# Clicks the app's icon in Windows' tray (try.ts): the right button's click opens the menu. Prints what's there.
param([string]$Name = 'agentbook')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -Namespace Win -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e);'
$all = [System.Windows.Automation.TreeScope]::Descendants
$root = [System.Windows.Automation.AutomationElement]::RootElement
$button = New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ControlTypeProperty), ([System.Windows.Automation.ControlType]::Button)
function Buttons($class) {
  $w = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, (New-Object System.Windows.Automation.PropertyCondition ([System.Windows.Automation.AutomationElement]::ClassNameProperty), $class))
  if ($w) { $w.FindAll($all, $button) }
}
function Icon { foreach ($c in 'Shell_TrayWnd', 'TopLevelWindowForOverflowXamlIsland', 'NotifyIconOverflowWindow') { Buttons $c | Where-Object { $_.Current.Name -like "$Name*" -and $_.Current.AutomationId -notlike '*Appid*' } } }
function Click($e, [bool]$right) {
  $r = $e.Current.BoundingRectangle
  [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point ([int]($r.X + $r.Width / 2)), ([int]($r.Y + $r.Height / 2))
  Start-Sleep -Milliseconds 300
  $down, $up = if ($right) { 8, 16 } else { 2, 4 }
  [Win.Mouse]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero); [Win.Mouse]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
}
Buttons 'Shell_TrayWnd' | ForEach-Object { "bar: $($_.Current.Name) ($($_.Current.AutomationId))" }
$icon = Icon | Select-Object -First 1
if (-not $icon) {
  # Among the hidden ones, as Windows keeps a new icon.
  $more = Buttons 'Shell_TrayWnd' | Where-Object { $_.Current.Name -like '*hidden icons*' } | Select-Object -First 1
  if ($more) { Click $more $false; Start-Sleep -Milliseconds 1200 }
  $icon = Icon | Select-Object -First 1
}
if (-not $icon) { 'no icon'; exit 1 }
"icon: $($icon.Current.Name)"
Click $icon $true
