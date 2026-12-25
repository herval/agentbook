# Types into the window in front, as a keyboard does (try.ts), and says which window that is.
# -Jiggle: only moves the mouse for so many seconds, as a hand still on it.
param([string]$Text, [int]$Back, [switch]$Enter, [switch]$Escape, [int]$Jiggle)
Add-Type -Namespace Win -Name Keys -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern short VkKeyScanW(char c);
[DllImport("user32.dll")] public static extern uint MapVirtualKeyW(uint code, uint type);
[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);
[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, System.UIntPtr e);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(System.IntPtr w, System.Text.StringBuilder s, int most);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(System.IntPtr w, System.Text.StringBuilder s, int most);
'@
if ($Jiggle) {
  'jiggling'
  for ($i = 0; $i -lt $Jiggle * 50; $i++) { [Win.Keys]::mouse_event(1, 1 - 2 * ($i % 2), 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 20 }
  exit
}
$name, $class = (New-Object System.Text.StringBuilder 200), (New-Object System.Text.StringBuilder 200)
$front = [Win.Keys]::GetForegroundWindow()
[void][Win.Keys]::GetWindowTextW($front, $name, 200); [void][Win.Keys]::GetClassNameW($front, $class, 200)
"keys to: $name ($class)"
function Send([int]$key, [int]$up) { [Win.Keys]::keybd_event([byte]$key, [byte][Win.Keys]::MapVirtualKeyW([uint32]$key, 0), [uint32]$up, [UIntPtr]::Zero) }
function Press([int]$key, [bool]$shift) {
  if ($shift) { Send 0x10 0 }
  Send $key 0; Send $key 2
  if ($shift) { Send 0x10 2 }
  Start-Sleep -Milliseconds 40
}
for ($i = 0; $i -lt $Back; $i++) { Press 0x08 $false }
foreach ($c in $Text.ToCharArray()) { $k = [Win.Keys]::VkKeyScanW($c); Press ($k -band 0xff) (($k -band 0x100) -ne 0) }
if ($Enter) { Press 0x0D $false }
if ($Escape) { Press 0x1B $false }
